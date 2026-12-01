'use strict';
/* Backend adapters. The app talks only to this small interface, so the sync code is the same
   for the real Supabase backend and for the in-browser test backend (open the app with ?backend=mock). */

class PermissionError extends Error {}

function supabaseBackend(url, key) {
  const sb = window.supabase.createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  const fail = (error) => {
    if (!error) return;
    if (error.code === '42501' || /row-level security|permission|only the owner/i.test(error.message)) throw new PermissionError(error.message);
    throw new Error(error.message);
  };
  const toUser = s => s && { id: s.user.id, email: (s.user.email || '').toLowerCase(), name: s.user.user_metadata?.name || '' };
  async function all(q) { // page past the 1,000-row limit
    const out = []; for (let from = 0; ; from += 1000) {
      const { data, error } = await q().range(from, from + 999); fail(error); out.push(...data); if (data.length < 1000) return out;
    }
  }
  return {
    kind: 'supabase',
    async user() { const { data } = await sb.auth.getSession(); return toUser(data.session); },
    onAuthChange(cb) { sb.auth.onAuthStateChange((_e, s) => cb(toUser(s))); },
    async sendCode(email) { const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } }); fail(error); },
    async verifyCode(email, token) { const { data, error } = await sb.auth.verifyOtp({ email, token, type: 'email' }); fail(error); return toUser(data.session); },
    async signOut() { await sb.auth.signOut(); },
    async setName(name) { await sb.auth.updateUser({ data: { name } }); const { error } = await sb.rpc('claim_invites', { display_name: name }); fail(error); },
    async claim(name) { const { error } = await sb.rpc('claim_invites', { display_name: name || null }); fail(error); },
    async invitations() { const { data, error } = await sb.rpc('pending_invites'); fail(error); return data; },
    async acceptInvite(pid, id, name) { const { error } = await sb.rpc('accept_invite', { pid, member_id: id, display_name: name || null }); fail(error); },
    async savePush(subscription) { const { error } = await sb.from('push_subscriptions').upsert({ endpoint: subscription.endpoint, subscription }); fail(error); },
    async removePush(endpoint) { const { error } = await sb.from('push_subscriptions').delete().eq('endpoint', endpoint); fail(error); },
    async hasPush(endpoint) { const { data, error } = await sb.from('push_subscriptions').select('endpoint').eq('endpoint', endpoint).maybeSingle(); fail(error); return !!data; },
    async pull() {
      const projects = await all(() => sb.from('projects').select('*').eq('deleted', false).order('id'));
      const ids = projects.map(p => p.id);
      if (!ids.length) return { projects, members: [], entities: [] };
      const [members, entities, finances, costs] = await Promise.all([
        all(() => sb.from('members').select('*').in('project_id', ids).order('project_id').order('id')),
        all(() => sb.from('entities').select('*').in('project_id', ids).eq('deleted', false).order('project_id').order('id')),
        all(() => sb.from('project_finances').select('project_id,budget').in('project_id', ids).order('project_id')),
        all(() => sb.from('item_finances').select('project_id,id,data').in('project_id', ids).order('project_id').order('id')),
      ]);
      const budgets = new Map(finances.map(f => [f.project_id, f.budget]));
      const itemCosts = new Map(costs.map(c => [JSON.stringify([c.project_id, c.id]), c.data]));
      for (const p of projects) if (budgets.has(p.id)) p.data = { ...p.data, budget: budgets.get(p.id) };
      for (const e of entities) {
        const cost = e.kind === 'item' && itemCosts.get(JSON.stringify([e.project_id, e.id]));
        if (cost) e.data = { ...e.data, ...cost };
      }
      return { projects, members, entities };
    },
    async upsert(table, rows) {
      if (!rows.length) return;
      const onConflict = table === 'projects' ? 'id' : 'project_id,id';
      const { error } = await sb.from(table).upsert(rows, { onConflict }); fail(error);
    },
    async deleteProject(id) { const { error } = await sb.from('projects').update({ deleted: true }).eq('id', id); fail(error); },
    async deleteMember(pid, id) { const { error } = await sb.from('members').delete().eq('project_id', pid).eq('id', id); fail(error); },
    subscribe(onRow, onReconnect) {
      let first = true;
      const ch = sb.channel('planner-sync');
      for (const table of ['projects', 'members', 'entities'])
        ch.on('postgres_changes', { event: '*', schema: 'public', table }, p => onRow(table, p.eventType, p.new, p.old));
      ch.subscribe(status => { if (status === 'SUBSCRIBED') { if (!first) onReconnect(); first = false; } });
      return () => sb.removeChannel(ch);
    },
    async uploadReceipt(path, blob) { const { error } = await sb.storage.from('receipts').upload(path, blob, { upsert: true, contentType: blob.type }); fail(error); },
    async receiptUrl(path) { const { data, error } = await sb.storage.from('receipts').createSignedUrl(path, 3600); fail(error); return data.signedUrl; },
  };
}

/* Test backend: a fake shared database in this browser's storage. Each tab can sign in as a different
   person (any email, code 000000) and changes appear live in the other tabs. Mirrors schema.sql's rules. */
function mockBackend() {
  const DB = 'planner.mockdb', bc = new BroadcastChannel('planner.mockdb');
  const load = () => JSON.parse(localStorage.getItem(DB) || '{"projects":{},"members":{},"entities":{},"files":{}}');
  const store = (db) => localStorage.setItem(DB, JSON.stringify(db));
  let me = JSON.parse(sessionStorage.getItem('mockuser') || 'null'), authCb = () => {};
  const uidFor = email => 'u_' + btoa(email).replace(/[^a-z0-9]/gi, '').slice(0, 12);
  const role = (db, pid) => {
    const p = db.projects[pid]; if (!p || !me) return null;
    if (p.owner === me.id) return 'owner';
    const m = Object.values(db.members).find(m => m.project_id === pid && m.user_id === me.id);
    return m?.role || null;
  };
  const seesBudget = (db, pid) => !!me && (role(db, pid) === 'owner' || Object.values(db.members).some(m => m.project_id === pid && m.sees_budget && m.user_id === me.id));
  const canSee = (db, t, r) => t === 'projects' ? !!role(db, r.id) : t === 'members' ? !!role(db, r.project_id) || !!me && !r.user_id && r.email.toLowerCase() === me.email : !!role(db, r.project_id) && (r.kind !== 'expense' || seesBudget(db, r.project_id)) && (r.kind !== 'activity' || r.data.budgetPrivate === false || seesBudget(db, r.project_id));
  function visibleRow(db, table, row) {
    const copy = JSON.parse(JSON.stringify(row));
    if (table === 'projects' && !seesBudget(db, row.id)) delete copy.data.budget;
    if (table === 'entities' && row.kind === 'item' && !seesBudget(db, row.project_id)) {
      delete copy.data.price; delete copy.data.rate; delete copy.data.expenseId;
    }
    return copy;
  }
  const emit = (table, type, row) => bc.postMessage({ table, type, row });
  const delay = () => new Promise(r => setTimeout(r, 60));
  return {
    kind: 'mock',
    async user() { return me; },
    onAuthChange(cb) { authCb = cb; },
    async sendCode() { await delay(); },
    async verifyCode(email, code) {
      await delay(); if (code !== '000000') throw new Error('Wrong code. In test mode the code is 000000.');
      me = { id: uidFor(email), email: email.toLowerCase(), name: '' }; sessionStorage.setItem('mockuser', JSON.stringify(me)); authCb(me); return me;
    },
    async signOut() { me = null; sessionStorage.removeItem('mockuser'); authCb(null); },
    async setName(name) { me.name = name; sessionStorage.setItem('mockuser', JSON.stringify(me)); await this.claim(name); },
    async claim(name) {
      const db = load();
      for (const m of Object.values(db.members)) if (m.user_id === me.id) { if (name) m.name = name; emit('members', 'UPDATE', m); }
      store(db);
    },
    async invitations() {
      const db = load();
      return Object.values(db.members).filter(m => me && !m.user_id && m.email.toLowerCase() === me.email && db.projects[m.project_id] && !db.projects[m.project_id].deleted)
        .map(m => ({ project_id: m.project_id, member_id: m.id, project_name: db.projects[m.project_id].data.name || 'Untitled project', role: m.role, sees_budget: m.sees_budget }));
    },
    async acceptInvite(pid, id, name) {
      const db = load(), m = db.members[pid + '/' + id], p = db.projects[pid];
      if (!me || !m || m.user_id || m.email.toLowerCase() !== me.email || !p || p.deleted) throw new Error('Invitation is no longer available');
      m.user_id = me.id; if (name) m.name = name;
      store(db); emit('members', 'UPDATE', m);
    },
    async pull() {
      await delay(); const db = load();
      return {
        projects: Object.values(db.projects).filter(p => !p.deleted && canSee(db, 'projects', p)).map(p => visibleRow(db, 'projects', p)),
        members: Object.values(db.members).filter(m => canSee(db, 'members', m)),
        entities: Object.values(db.entities).filter(e => !e.deleted && canSee(db, 'entities', e)).map(e => visibleRow(db, 'entities', e)),
      };
    },
    async upsert(table, rows) {
      await delay(); const db = load();
      for (const r of rows) {
        const key = table === 'projects' ? r.id : r.project_id + '/' + r.id, old = db[table][key];
        if (table === 'projects') { if (old ? !['owner', 'editor'].includes(role(db, r.id)) : false) throw new PermissionError('row-level security'); }
        else if (table === 'members') { if (role(db, r.project_id) !== 'owner') throw new PermissionError('row-level security'); }
        else if (!['owner', 'editor'].includes(role(db, r.project_id)) ||
          (!seesBudget(db, r.project_id) && ([r, old].filter(Boolean).some(x => x.kind === 'expense' || (x.kind === 'activity' && x.data.budgetPrivate !== false))))) throw new PermissionError('row-level security');
        const row = { ...(old || (table === 'projects' ? { owner: me.id, deleted: false } : {})), ...r, updated_at: new Date().toISOString(), updated_by: me.id };
        if (table === 'projects') {
          row.data = { ...r.data };
          if ('budget' in row.data) {
            if (old && !seesBudget(db, r.id)) throw new PermissionError('Permission denied for project budget');
            if (row.data._budgetVersion !== 1) throw new Error('Update Plot before changing budget information');
          } else if (old && 'budget' in old.data) row.data.budget = old.data.budget;
          delete row.data._budgetVersion;
        }
        if (table === 'entities' && r.kind === 'item') {
          row.data = { ...r.data };
          const fields = ['price', 'rate', 'expenseId'];
          if (fields.some(k => k in row.data)) {
            if (!seesBudget(db, r.project_id)) throw new PermissionError('Permission denied for shopping prices');
            if (row.data._budgetVersion !== 1) throw new Error('Update Plot before changing shopping prices');
          } else if (old) for (const k of fields) if (k in old.data) row.data[k] = old.data[k];
          delete row.data._budgetVersion;
          if (old && row.data.expenseId) {
            const expense = db.entities[r.project_id + '/' + row.data.expenseId];
            if (expense && expense.kind === 'expense' && expense.data.itemId === r.id) {
              if (row.deleted && !seesBudget(db, r.project_id)) { delete expense.data.itemId; for (const k of fields) delete row.data[k]; emit('entities', 'UPDATE', expense); }
              else if (!row.deleted && (old.data.name !== row.data.name || old.data.store !== row.data.store || old.data.bought !== row.data.bought)) {
                Object.assign(expense.data, { name: row.data.name, status: row.data.bought ? 'paid' : 'unpaid', vendor: row.data.store || expense.data.vendor || '' });
                emit('entities', 'UPDATE', expense);
              }
            }
          }
        }
        if (table === 'members' && old?.user_id && !row.user_id && old.email.toLowerCase() === row.email.toLowerCase()) row.user_id = old.user_id;
        db[table][key] = row; store(db); emit(table, old ? 'UPDATE' : 'INSERT', row);
      }
    },
    async deleteProject(id) { const db = load(); if (role(db, id) !== 'owner') throw new PermissionError('Only the owner can delete this project'); db.projects[id].deleted = true; store(db); emit('projects', 'UPDATE', db.projects[id]); },
    async deleteMember(pid, id) { const db = load(); if (role(db, pid) !== 'owner') throw new PermissionError('row-level security'); const row = db.members[pid + '/' + id]; delete db.members[pid + '/' + id]; store(db); emit('members', 'DELETE', null, row); },
    subscribe(onRow) {
      const h = e => { const { table, type, row } = e.data; const db = load(); if (type === 'DELETE' || (row && canSee(db, table, row))) onRow(table, type, row ? visibleRow(db, table, row) : {}, {}); };
      bc.addEventListener('message', h); return () => bc.removeEventListener('message', h);
    },
    async uploadReceipt(path, blob) { const db = load(); db.files[path] = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); }); store(db); },
    async receiptUrl(path) { return load().files[path]; },
  };
}

window.Backend = (() => {
  if (new URLSearchParams(location.search).get('backend') === 'mock') return mockBackend();
  const c = window.PLANNER_CONFIG || {};
  if (c.supabaseUrl && c.supabaseAnonKey && window.supabase) return supabaseBackend(c.supabaseUrl, c.supabaseAnonKey);
  return null;
})();
window.PermissionError = PermissionError;
