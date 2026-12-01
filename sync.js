'use strict';
/* Sync engine. The app keeps editing its plain in-memory projects (S) and calls save().
   After every save this compares S with what the server last had, queues the differences
   (kept on the device, so it works offline), and sends them when online.
   Changes from other people arrive live and are merged into S, one item at a time. */

const Sync = (() => {
  const B = window.Backend;
  const KINDS = { expense: 'expenses', task: 'tasks', item: 'items', guest: 'guests', activity: 'activity' };
  let ready = !B, user = null, snap = {}, queue = {}, status = 'local', flushing = false, unsub = null, renderT, flushT;

  const cloudKey = () => `planner.cloud.${user.id}`;
  const enabled = () => !!B;
  const signedIn = () => !!user;

  // ── serialize S into server rows, keyed by identity ──
  function projectRow(p) { return { id: p.id, data: { name: p.name, date: p.date || null, budget: p.budget || 0, currency: p.currency, cats: p.cats || [], muted: !!p.muted } }; }
  function memberRow(p, x) { return { project_id: p.id, id: x.id, email: (x.email || `noemail+${x.id}@invalid`).toLowerCase(), name: x.name || null, role: x.role, sees_budget: x.role === 'owner' || !!x.seesBudget, note: x.note || null, ...(x.userId ? { user_id: x.userId } : {}) }; }
  function entityData(kind, e) {
    if (kind !== 'expense' || !e.receipt) return e;
    const { data, ...rest } = e.receipt; // photo itself goes to file storage, not the row
    return { ...e, receipt: rest.path ? rest : { ...rest, pending: true } };
  }
  function rows() {
    const out = {};
    for (const p of S.projects) {
      out[`p:${p.id}`] = { table: 'projects', row: projectRow(p) };
      for (const x of p.people) out[`m:${p.id}:${x.id}`] = { table: 'members', row: memberRow(p, x) };
      for (const [kind, arr] of Object.entries(KINDS))
        for (const e of p[arr] || []) out[`e:${p.id}:${e.id}`] = { table: 'entities', row: { project_id: p.id, id: e.id, kind, data: entityData(kind, e) } };
    }
    for (const k in out) out[k].json = JSON.stringify(out[k].row);
    return out;
  }

  // ── local changes → queue ──
  function changed() {
    if (!user) return;
    const cur = rows();
    for (const [k, v] of Object.entries(cur)) if (snap[k] !== v.json) { queue[k] = { op: 'upsert', table: v.table, row: v.row }; snap[k] = v.json; }
    for (const k of Object.keys(snap)) if (!cur[k]) {
      const old = JSON.parse(snap[k]);
      queue[k] = k.startsWith('p:') ? { op: 'deleteProject', id: old.id } : k.startsWith('m:') ? { op: 'deleteMember', pid: old.project_id, id: old.id } : { op: 'upsert', table: 'entities', row: { ...old, deleted: true } };
      delete snap[k];
    }
    persist();
    clearTimeout(flushT); flushT = setTimeout(flush, 300);
  }
  function persist() {
    if (!user) return;
    try { localStorage.setItem(cloudKey(), JSON.stringify({ S, snap, queue })); } catch { window.toast?.('Storage is full on this device.'); }
    setStatus();
  }

  // ── queue → server ──
  async function flush() {
    if (!user || flushing || !navigator.onLine) return setStatus();
    flushing = true; setStatus('syncing');
    try {
      for (let guard = 0; guard < 5 && Object.keys(queue).length; guard++) {
        const batch = Object.entries(queue);
        const groups = [
          ['projects', batch.filter(([, o]) => o.op === 'upsert' && o.table === 'projects')],
          ['members', batch.filter(([, o]) => o.op === 'upsert' && o.table === 'members')],
          ['entities', batch.filter(([, o]) => o.op === 'upsert' && o.table === 'entities')],
        ];
        for (const [table, ops] of groups) {
          if (!ops.length) continue;
          if (table === 'entities') await uploadReceipts(ops);
          await send(ops, () => B.upsert(table, ops.map(([, o]) => o.row)));
        }
        for (const item of batch.filter(([, o]) => o.op === 'deleteMember')) await send([item], () => B.deleteMember(item[1].pid, item[1].id));
        for (const item of batch.filter(([, o]) => o.op === 'deleteProject')) await send([item], () => B.deleteProject(item[1].id));
      }
      status = 'synced';
    } catch (e) {
      status = navigator.onLine ? 'error' : 'offline';
      console.warn('sync paused:', e.message);
      setTimeout(flush, 15000);
    } finally { flushing = false; persist(); }
  }
  async function send(ops, fn) {
    try { await fn(); }
    catch (e) {
      if (!(e instanceof PermissionError)) throw e;
      window.toast?.('You don’t have permission to change that. It was undone.');
      for (const [k, o] of ops) if (queue[k] === o) delete queue[k];
      setTimeout(pull, 50);
      return;
    }
    for (const [k, o] of ops) if (queue[k] === o) delete queue[k]; // keep anything edited again meanwhile
  }
  async function uploadReceipts(ops) {
    for (const [, o] of ops) {
      const r = o.row.data?.receipt; if (!r?.pending) continue;
      const p = S.projects.find(x => x.id === o.row.project_id), e = p?.expenses.find(x => x.id === o.row.id);
      if (!e?.receipt?.data) continue;
      const path = `${p.id}/${e.id}-${Date.now()}.${e.receipt.type === 'application/pdf' ? 'pdf' : 'jpg'}`;
      await B.uploadReceipt(path, await (await fetch(e.receipt.data)).blob());
      e.receipt.path = path;
      o.row = { ...o.row, data: entityData('expense', e) };
      snap[`e:${p.id}:${e.id}`] = JSON.stringify(o.row);
    }
  }

  // ── server → S ──
  function build(data, local) {
    const keepReceipts = {};
    for (const p of local?.projects || []) for (const e of p.expenses || []) if (e.receipt?.path && e.receipt.data) keepReceipts[e.receipt.path] = e.receipt.data;
    const ps = {};
    for (const r of data.projects) ps[r.id] = { id: r.id, owner: r.owner, ...r.data, people: [], expenses: [], tasks: [], items: [], guests: [], activity: [] };
    for (const m of data.members) ps[m.project_id]?.people.push(memberToPerson(m));
    for (const r of data.entities) { const p = ps[r.project_id]; if (p && KINDS[r.kind]) p[KINDS[r.kind]].push(entityFromRow(r, keepReceipts)); }
    for (const p of Object.values(ps)) { sortPeople(p); p.activity.sort((a, b) => b.at - a.at); }
    return Object.values(ps);
  }
  const memberToPerson = m => ({ id: m.id, name: m.name || (m.email.endsWith('@invalid') ? 'Someone' : m.email.split('@')[0]), email: m.email.endsWith('@invalid') ? '' : m.email, role: m.role, seesBudget: m.sees_budget, note: m.note || '', userId: m.user_id || null });
  const sortPeople = p => p.people.sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : 0));
  function entityFromRow(r, keep = {}) { const e = r.data; if (e.receipt?.path && keep[e.receipt.path]) e.receipt.data = keep[e.receipt.path]; return e; }

  async function pull() {
    if (!user) return;
    try {
      const data = await B.pull();
      const queued = { ...queue };
      S.projects = build(data, S);
      snap = {}; for (const [k, v] of Object.entries(rows())) snap[k] = v.json;
      // Re-apply edits made on this device that haven't reached the server yet.
      for (const [k, o] of Object.entries(queued)) applyQueued(k, o);
      persist(); status = 'synced'; scheduleRender();
      if (Object.keys(queue).length) flush();
    } catch (e) { status = navigator.onLine ? 'error' : 'offline'; console.warn('pull failed:', e.message); setStatus(); }
  }
  function applyQueued(k, o) {
    if (o.op === 'deleteProject') { S.projects = S.projects.filter(p => p.id !== o.id); return; }
    if (o.op === 'deleteMember') { const p = S.projects.find(x => x.id === o.pid); if (p) p.people = p.people.filter(x => x.id !== o.id); return; }
    if (o.table === 'projects') { let p = S.projects.find(x => x.id === o.row.id); if (!p) { p = { id: o.row.id, owner: user.id, people: [], expenses: [], tasks: [], items: [], guests: [], activity: [] }; S.projects.push(p); } Object.assign(p, o.row.data); return; }
    const p = S.projects.find(x => x.id === o.row.project_id); if (!p) return;
    if (o.table === 'members') { p.people = p.people.filter(x => x.id !== o.row.id); p.people.push(memberToPerson(o.row)); sortPeople(p); return; }
    const arr = KINDS[o.row.kind]; p[arr] = p[arr].filter(x => x.id !== o.row.id);
    if (!o.row.deleted) p[arr].push(o.row.data);
  }

  function onRemote(table, type, row) {
    if (table === 'members' || type === 'DELETE') return pullSoon(); // rare: re-read who's in which project
    if (table === 'projects') {
      const p = S.projects.find(x => x.id === row.id);
      if (!p) return row.deleted ? null : pullSoon(); // a project shared with me just now
      if (queue[`p:${row.id}`]) return;
      if (row.deleted) { S.projects = S.projects.filter(x => x !== p); delete snap[`p:${row.id}`]; if (route().id === p.id) { toast(`“${p.name}” was deleted by its owner`); location.hash = '#/'; } }
      else { Object.assign(p, row.data); p.owner = row.owner; snap[`p:${p.id}`] = JSON.stringify(projectRow(p)); }
      return remoteDone();
    }
    const k = `e:${row.project_id}:${row.id}`;
    if (queue[k]) return; // my newer edit wins and is on its way
    const p = S.projects.find(x => x.id === row.project_id), arr = KINDS[row.kind]; if (!p || !arr) return;
    const i = p[arr].findIndex(x => x.id === row.id);
    if (row.deleted) { if (i >= 0) p[arr].splice(i, 1); delete snap[k]; }
    else {
      const old = i >= 0 ? p[arr][i] : null, e = entityFromRow(row, old?.receipt?.data && old.receipt.path ? { [old.receipt.path]: old.receipt.data } : {});
      if (i >= 0) p[arr][i] = e; else { if (row.kind === 'activity') p[arr].unshift(e); else p[arr].push(e); }
      snap[k] = JSON.stringify({ project_id: p.id, id: e.id, kind: row.kind, data: entityData(row.kind, e) });
    }
    remoteDone();
  }
  let pullT; const pullSoon = () => { clearTimeout(pullT); pullT = setTimeout(pull, 250); };
  function remoteDone() { persist(); scheduleRender(); }
  function scheduleRender() { clearTimeout(renderT); renderT = setTimeout(() => { const typing = document.activeElement?.matches?.('input,textarea,select') && !ui.sheet; if (!typing || document.activeElement.id === 'gsearch') render(); else renderT = setTimeout(scheduleRender, 1500); }, 60); }

  // ── sign in / out ──
  async function start(u) {
    user = u; localStorage.setItem('planner.session', u.id);
    let cached = null; try { cached = JSON.parse(localStorage.getItem(cloudKey())); } catch {}
    S = cached?.S || { v: 1, me: { name: u.name }, projects: [], rates: S?.rates || {} };
    S.me = { name: u.name || S.me?.name || '' };
    snap = cached?.snap || {}; queue = cached?.queue || {};
    status = 'syncing'; render();
    try { await B.claim(S.me.name); } catch {}
    unsub?.(); unsub = B.subscribe(onRemote, pull);
    await pull();
    offerUpload();
  }
  // Projects made on this device before signing in (not the samples) can move into the account.
  function offerUpload() {
    let local = [];
    try { local = (JSON.parse(localStorage.getItem('planner.v1'))?.projects || []).filter(p => !p.sample && !S.projects.some(x => x.id === p.id)); } catch {}
    const asked = `planner.uploadAsked.${user.id}`;
    if (!local.length || localStorage.getItem(asked)) return;
    localStorage.setItem(asked, '1');
    setTimeout(() => {
      if (!confirm(`Move the ${local.length} project${local.length > 1 ? 's' : ''} on this device into your account, so they sync and can be shared?`)) return;
      adopt(local);
      try { const l = JSON.parse(localStorage.getItem('planner.v1')); l.projects = l.projects.filter(p => !local.some(x => x.id === p.id)); localStorage.setItem('planner.v1', JSON.stringify(l)); } catch {}
      render(); toast(`${local.length} project${local.length > 1 ? 's' : ''} added to your account`);
    }, 300);
  }
  function stop() {
    unsub?.(); unsub = null; user = null; snap = {}; queue = {}; status = 'local';
    localStorage.removeItem('planner.session');
    S = loadLocal(); render();
  }

  // Bring projects made before signing in into the account.
  function adopt(localProjects) {
    for (const p of localProjects) {
      const ownerId = 'm_' + uid();
      const swap = id => id === 'me' ? ownerId : id;
      p.people = p.people.map(x => x.id === 'me' ? { id: ownerId, name: S.me.name || user.email.split('@')[0], email: user.email, role: 'owner', seesBudget: true } : x);
      for (const t of p.tasks) t.assignee = swap(t.assignee);
      for (const it of p.items) it.who = swap(it.who);
      delete p.sample; p.owner = user.id;
      S.projects.push(p);
    }
    save();
  }

  function setStatus(s) {
    if (s) status = s;
    const n = Object.keys(queue).length;
    const el = document.getElementById('syncStatus'); if (!el) return;
    el.textContent = !user ? '' : !navigator.onLine ? `Offline${n ? ` · ${n} change${n > 1 ? 's' : ''} waiting` : ''}` : status === 'syncing' || n ? 'Syncing…' : status === 'error' ? 'Sync paused, retrying' : 'Synced';
    el.className = 'sync ' + (!navigator.onLine || status === 'error' ? 'warn' : '');
  }
  addEventListener('online', () => { setStatus(); pull(); });
  addEventListener('offline', () => setStatus('offline'));

  async function init() {
    if (!B) return;
    B.onAuthChange(u => { if (u && (!user || u.id !== user.id)) start(u); else if (!u && user) stop(); });
    let u = null; try { u = await B.user(); } catch (e) { console.warn('session check failed:', e.message); }
    ready = true;
    if (u) await start(u); else if (localStorage.getItem('planner.session')) stop(); else render();
  }

  return {
    init, changed, enabled, signedIn, adopt, pull, setStatus,
    get user() { return user; },
    get ready() { return ready; },
    get pending() { return Object.keys(queue).length; },
    cachedSession() { // open straight into the account's saved copy, before the network answers
      const id = localStorage.getItem('planner.session'); if (!id || !B) return null;
      try { const c = JSON.parse(localStorage.getItem(`planner.cloud.${id}`)); return c?.S || null; } catch { return null; }
    },
    backend: B,
  };
})();
