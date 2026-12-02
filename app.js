'use strict';
/* Project Planner — phone-first web app.
   All data lives on this device (localStorage). Exchange rates come from Frankfurter (free, no key). */

// ───────────────────────── helpers ─────────────────────────
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseD = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => iso(new Date());
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return iso(d); };
const daysFrom = (a, b) => Math.round((parseD(b) - parseD(a)) / 864e5); // b − a
const fmtShort = s => s ? parseD(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
const fmtDay = s => s ? parseD(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '';
const fmtLong = s => parseD(s).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
const num = v => { const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return isNaN(n) ? null : n; };
const plain = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const initials = n => (n || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const ago = ts => {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'Just now'; if (m < 60) return `${m} min ago`;
  const hr = Math.round(m / 60); if (hr < 24) return `${hr} hour${hr > 1 ? 's' : ''} ago`;
  const d = Math.round(hr / 24); return d === 1 ? 'Yesterday' : `${d} days ago`;
};
function money(n, cur = 'USD', cents) {
  if (n == null || isNaN(n)) return '—';
  const r = Math.round(n * 100) / 100;
  const f = cents ? 2 : (Number.isInteger(r) || Math.abs(r) >= 100 ? 0 : 2);
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, minimumFractionDigits: f, maximumFractionDigits: f }).format(r); }
  catch { return `${r.toFixed(f)} ${cur}`; }
}

const CURRENCIES = ['USD', 'EUR', 'GBP', 'MXN', 'CAD', 'AUD', 'JPY', 'CHF', 'SEK', 'NOK', 'DKK', 'BRL', 'CNY', 'HKD', 'SGD', 'NZD', 'KRW', 'INR', 'ZAR', 'PLN', 'CZK', 'HUF', 'TRY', 'ILS', 'THB', 'PHP', 'IDR', 'MYR', 'ISK', 'RON'];
const DEFAULT_CATS = ['Venue', 'Florals', 'Catering', 'Entertainment', 'Printing', 'Decor', 'Staffing', 'Photography', 'Supplies', 'Marketing', 'Travel', 'Other'];
const STATUS = { quoted: 'Quoted', unpaid: 'Unpaid', deposit: 'Deposit paid', paid: 'Paid in full' };
const GSTATUS = { notsent: 'Not sent', pending: 'Pending', confirmed: 'Confirmed', maybe: 'Maybe', declined: 'Declined' };
const GROUPS = ['Press', 'VIP', 'Friends', 'Family', 'Clients'];
const PRIORITY = { high: 'High priority', medium: 'Medium', low: 'Low' };
const TSTATUS = { todo: 'To do', doing: 'In progress', done: 'Done' };

const TEMPLATES = {
  blank: { label: 'Blank', desc: 'Start from scratch', cats: [], tasks: [], items: [] },
  popup: { label: 'Pop-up', desc: 'Retail pop-up shop', cats: ['Venue', 'Decor', 'Staffing', 'Marketing', 'Supplies'],
    tasks: [['Confirm venue and floor plan', -60, 'high'], ['Send press invitations', -30, 'high'], ['Book photographer', -30, 'medium'], ['Order branded shopping bags', -21, 'low'], ['Plan staff schedule', -10, 'medium']],
    items: [['Tote bags', '100', 'Amazon'], ['Tissue paper', '4 packs', 'Target'], ['Clothing racks', '2', 'IKEA'], ['Price tags', '200', 'Amazon'], ['Extension cords', '3', 'Hardware store']] },
  shoot: { label: 'Photo shoot', desc: 'Lookbook or campaign', cats: ['Location', 'Photography', 'Models', 'Styling', 'Catering'],
    tasks: [['Build moodboard', -30, 'medium'], ['Book photographer', -25, 'high'], ['Cast models', -20, 'high'], ['Write shot list', -7, 'medium'], ['Send call sheet', -2, 'high']],
    items: [['Garment steamer', '1', ''], ['Clips and pins', '1 box', ''], ['Snacks and water', '', '']] },
  launch: { label: 'Product launch', desc: 'New drop or collection', cats: ['Marketing', 'PR', 'Samples', 'Photography', 'Shipping'],
    tasks: [['Write press release', -30, 'high'], ['Build influencer list', -28, 'medium'], ['Send samples', -14, 'high'], ['Schedule launch email', -3, 'high'], ['Plan social posts', -7, 'medium']],
    items: [['Mailer boxes', '50', ''], ['Thank-you cards', '50', ''], ['Tissue paper', '2 packs', '']] },
  dinner: { label: 'Dinner', desc: 'Hosted dinner or event', cats: ['Venue', 'Catering', 'Wine', 'Florals', 'Decor'],
    tasks: [['Finalize guest list', -30, 'high'], ['Menu tasting', -21, 'medium'], ['Seating plan', -5, 'medium'], ['Print place cards', -3, 'low']],
    items: [['Candles', '20', ''], ['Place cards', '40', ''], ['Linen napkins', '40', '']] },
};

// ───────────────────────── state ─────────────────────────
const KEY = 'planner.v1';
const ui = { sheet: null, taskFilter: 'all', taskView: 'list', guestFilter: 'all', guestGroup: '', guestSearch: '', byStore: false, budgetView: 'list', checkin: false, signinEmail: '' };
let S = Sync.cachedSession() || loadLocal();

function loadLocal() {
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.projects) return s; } catch {}
  return seed();
}
let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (Sync.user) return Sync.changed(); // signed in: the sync engine stores and uploads
    if (localStorage.getItem('planner.session')) return; // still connecting to the account
    try { localStorage.setItem(KEY, JSON.stringify(S)); }
    catch { toast('Storage is full. Remove a few receipts or export a backup.'); }
  }, 80);
}
const me = () => S.me?.name || (Sync.user ? Sync.user.email.split('@')[0] : 'You');
const proj = id => S.projects.find(p => p.id === id);
function log(p, text, budgetPrivate = false) { p.activity.unshift({ id: uid(), who: S.me?.name || (Sync.user && person(p, meId(p))?.name) || me(), text, budgetPrivate, at: Date.now() }); p.activity = p.activity.slice(0, 60); }
function person(p, id) { return p.people.find(x => x.id === id); }
// Who "you" are in a project: 'me' on this device only, or your member entry once signed in.
function meId(p) {
  const u = Sync.user || (Sync.enabled() && localStorage.getItem('planner.session') ? { id: localStorage.getItem('planner.session') } : null);
  if (!u) return 'me';
  return p.people.find(x => x.userId === u.id || (x.email && x.email.toLowerCase() === u.email))?.id || null;
}
function myRole(p) {
  const id = Sync.user?.id || (Sync.enabled() && localStorage.getItem('planner.session'));
  if (!id || p.owner === id) return 'owner';
  return person(p, meId(p))?.role || 'viewer';
}
const canEdit = p => myRole(p) !== 'viewer';
const seesBudget = p => myRole(p) === 'owner' || !!person(p, meId(p))?.seesBudget;
function guard(p, ownerOnly) {
  if (ownerOnly ? myRole(p) === 'owner' : canEdit(p)) return true;
  toast(ownerOnly ? 'Only the project owner can do that' : 'You have view-only access to this project'); return false;
}
function personName(p, id) { if (id && id === meId(p)) return 'You'; return person(p, id)?.name || ''; }
function colorOf(p, id) { const i = p.people.findIndex(x => x.id === id); return 'c' + ((i < 0 ? 0 : i) % 5); }
function avatar(p, id, cls = '') { if (!id) return ''; const mine = id === meId(p), n = personName(p, id); return `<span class="av ${cls} ${colorOf(p, id)}" title="${h(n)}">${mine ? 'You' : h(initials(n))}</span>`; }

// ───────────────────────── money logic ─────────────────────────
function expTotal(e) { if (e.baseOverride != null) return e.baseOverride; if (e.rate == null) return null; return e.amount * e.rate; }
function expPaid(e) {
  const t = expTotal(e) ?? 0;
  if (e.status === 'paid') return t;
  if (e.status === 'deposit') return Math.min(t, (e.paidSoFar || 0) * (e.rate ?? 0));
  return 0;
}
function budgetOf(p) {
  let spent = 0, committed = 0, quoted = 0, pending = 0;
  for (const e of p.expenses) {
    const t = expTotal(e);
    if (t == null) { pending++; continue; }
    if (e.status === 'quoted') { quoted += t; continue; }
    const paid = expPaid(e); spent += paid; committed += Math.max(0, t - paid);
  }
  return { spent, committed, quoted, pending, remaining: p.budget - spent - committed };
}

async function getRate(from, to, date = today()) {
  if (from === to) return { rate: 1, date };
  const k = `${from}>${to}@${date}`;
  if (S.rates[k]) return S.rates[k];
  const path = date >= today() ? 'latest' : date;
  for (const host of ['https://api.frankfurter.dev/v1', 'https://api.frankfurter.app']) {
    try {
      const r = await fetch(`${host}/${path}?base=${from}&symbols=${to}`);
      if (!r.ok) continue;
      const j = await r.json();
      if (!j.rates?.[to]) continue;
      const v = { rate: j.rates[to], date };
      S.rates[k] = v; save(); return v;
    } catch {}
  }
  const ks = Object.keys(S.rates).filter(x => x.startsWith(`${from}>${to}@`)).sort();
  if (ks.length) return { ...S.rates[ks.at(-1)], stale: true };
  return null;
}
// Fill in any expense saved offline without a rate.
async function resolvePendingRates() {
  let changed = false;
  for (const p of S.projects) for (const e of p.expenses) {
    if (e.rate == null && e.baseOverride == null) {
      const r = await getRate(e.currency, p.currency, e.rateDate || today());
      if (r && !r.stale) { e.rate = r.rate; changed = true; }
    }
  }
  if (changed) { save(); render(); }
}

// Checklist → budget link
function syncItemToBudget(p, it) {
  let e = it.expenseId && p.expenses.find(x => x.id === it.expenseId);
  if (!(it.price > 0)) { if (e) { p.expenses = p.expenses.filter(x => x !== e); it.expenseId = null; } return; }
  if (!e) {
    e = { id: uid(), itemId: it.id, category: it.category || 'Supplies', vendor: it.store || '', notes: '', created: Date.now() };
    p.expenses.push(e); it.expenseId = e.id;
  }
  const curChanged = e.amount !== it.price || e.currency !== it.currency;
  Object.assign(e, { name: it.name, amount: it.price, currency: it.currency, status: it.bought ? 'paid' : 'unpaid', vendor: it.store || e.vendor });
  if (curChanged || e.rate == null) {
    if (it.currency === p.currency) { e.rate = 1; e.rateDate = today(); }
    else { e.rate = it.rate ?? null; e.rateDate = today(); }
  }
}

// ───────────────────────── sample data ─────────────────────────
function seed() {
  const t = today(), d = n => addDays(t, n);
  const mk = (o) => ({ id: uid(), created: Date.now(), notes: '', ...o });
  const pop = {
    id: uid(), name: 'Spring Pop-Up', date: d(81), budget: 8000, currency: 'USD', cats: [...DEFAULT_CATS], sample: true,
    people: [{ id: 'me', name: 'You', role: 'owner', seesBudget: true }, { id: 'p_ej', name: 'Elena Jiménez', email: '', role: 'editor', seesBudget: true, note: 'Sees everything' }, { id: 'p_al', name: 'Andrea Lugo', email: '', role: 'viewer', seesBudget: false, note: 'Florist' }],
    expenses: [
      mk({ name: 'Venue rental', category: 'Venue', vendor: 'The Loft', amount: 2400, currency: 'USD', rate: 1, rateDate: d(-20), status: 'paid' }),
      mk({ name: 'Florals for opening night', category: 'Florals', vendor: 'Andrea Lugo', amount: 1200, currency: 'EUR', rate: 1.08, rateDate: d(-6), status: 'deposit', paidSoFar: 400, due: d(66) }),
      mk({ name: 'DJ', category: 'Entertainment', vendor: '', amount: 736, currency: 'USD', rate: 1, rateDate: d(-3), status: 'unpaid', due: d(79) }),
      mk({ name: 'Invitation printing', category: 'Printing', vendor: 'Paper Co.', amount: 418, currency: 'USD', rate: 1, rateDate: d(-9), status: 'paid' }),
      mk({ name: 'Catering', category: 'Catering', vendor: '', amount: 1850, currency: 'USD', rate: 1, rateDate: d(-1), status: 'quoted' }),
    ],
    tasks: [
      mk({ title: 'Confirm venue floor plan', assignee: 'me', due: d(-1), priority: 'high', status: 'todo' }),
      mk({ title: 'Send press invitations', assignee: 'p_ej', due: d(2), priority: 'high', status: 'todo' }),
      mk({ title: 'Approve florals mockup', assignee: 'me', due: d(3), priority: 'medium', status: 'doing' }),
      mk({ title: 'Book photographer', assignee: 'p_ej', due: d(4), priority: 'medium', status: 'done' }),
      mk({ title: 'Order branded shopping bags', assignee: 'me', due: d(38), priority: 'low', status: 'todo' }),
    ],
    items: [], guests: [], activity: [],
  };
  [['Tote bags', '100', 'Amazon', 180, false], ['Tissue paper', '4 packs', 'Target', 24, true], ['Scented candles', '20', 'Local shop', 160, false], ['Champagne flutes', '60', 'Party store', 90, true], ['Price tags', '200', 'Amazon', 15, true], ['Clothing racks', '2', 'IKEA', 140, false], ['Extension cords', '3', 'Hardware store', 36, false]]
    .forEach(([name, qty, store, price, bought]) => { const it = { id: uid(), name, qty, store, link: '', price, currency: 'USD', rate: 1, who: '', bought, category: 'Supplies' }; pop.items.push(it); syncItemToBudget(pop, it); });
  [['Camila Ortiz', 'Press', true, 'confirmed'], ['Daniel Reyes', 'VIP', false, 'confirmed'], ['Sofía Marín', 'Friends', true, 'pending'], ['Andrea Lugo', 'Clients', false, 'maybe'], ['Javier Colón', 'Press', false, 'notsent'], ['Marco Ruiz', 'VIP', false, 'declined'], ['Lucía Torres', 'Press', false, 'confirmed'], ['Mateo Vega', 'Friends', true, 'confirmed'], ['Valentina Cruz', 'Clients', false, 'pending'], ['Diego Navarro', 'VIP', true, 'pending'], ['Isabel Romero', 'Family', false, 'confirmed'], ['Tomás Herrera', 'Press', false, 'notsent']]
    .forEach(([name, group, plusOne, status]) => pop.guests.push({ id: uid(), name, contact: '', group, plusOne, status, sentAt: status === 'notsent' ? null : d(-10), table: '', dietary: '', notes: '', arrived: false }));
  pop.activity = [{ id: uid(), who: 'Elena', text: 'marked the florals deposit as paid', at: Date.now() - 2 * 36e5 }, { id: uid(), who: 'You', text: 'added 12 guests', at: Date.now() - 26 * 36e5 }];

  const shoot = {
    id: uid(), name: 'Lookbook Shoot', date: d(44), budget: 5000, currency: 'USD', cats: [...DEFAULT_CATS], sample: true,
    people: [{ id: 'me', name: 'You', role: 'owner', seesBudget: true }],
    expenses: [mk({ name: 'Photographer', category: 'Photography', amount: 2200, currency: 'USD', rate: 1, rateDate: d(-5), status: 'deposit', paidSoFar: 1100, due: d(44) }), mk({ name: 'Studio day rate', category: 'Venue', amount: 1100, currency: 'USD', rate: 1, rateDate: d(-5), status: 'paid' }), mk({ name: 'Hair and makeup', category: 'Staffing', amount: 500, currency: 'USD', rate: 1, rateDate: d(-2), status: 'unpaid', due: d(44) })],
    tasks: [mk({ title: 'Send call sheet', assignee: 'me', due: d(5), priority: 'high', status: 'todo' })], items: [], guests: [], activity: [],
  };
  const dinner = {
    id: uid(), name: 'Holiday Dinner', date: d(18), budget: 2500, currency: 'USD', cats: [...DEFAULT_CATS], sample: true,
    people: [{ id: 'me', name: 'You', role: 'owner', seesBudget: true }, { id: 'p_ej', name: 'Elena Jiménez', role: 'editor', seesBudget: true }],
    expenses: [mk({ name: 'Private dining room', category: 'Venue', amount: 1800, currency: 'USD', rate: 1, rateDate: d(-12), status: 'paid' }), mk({ name: 'Wine pairing', category: 'Catering', amount: 650, currency: 'USD', rate: 1, rateDate: d(-4), status: 'unpaid', due: d(2) }), mk({ name: 'Table florals', category: 'Florals', amount: 200, currency: 'USD', rate: 1, rateDate: d(-4), status: 'paid' })],
    tasks: [], items: [], guests: [], activity: [],
  };
  ['Ana', 'Luis', 'Carla', 'Pablo', 'Rosa', 'Iván', 'Elisa', 'Hugo', 'Nora', 'Raúl', 'Inés', 'Bruno', 'Clara', 'Óscar', 'Lola', 'Simón'].forEach(n => dinner.guests.push({ id: uid(), name: n, contact: '', group: 'Friends', plusOne: false, status: 'confirmed', sentAt: d(-20), table: '', dietary: '', notes: '', arrived: false }));
  return { v: 1, me: { name: '' }, projects: [pop, shoot, dinner], rates: {} };
}

// ───────────────────────── icons ─────────────────────────
const I = {
  back: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 18l-6-6 6-6"/></svg>',
  addUser: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M19 8v6M16 11h6"/></svg>',
  bell: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/></svg>',
  plus: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  wallet: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18M16 15h2"/></svg>',
  tasks: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/></svg>',
  cart: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4h2l2 11h11l2-8H6"/><circle cx="9" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/></svg>',
  users: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M16 4a4 4 0 0 1 0 8M19 15c2 1 3 3 3 6"/></svg>',
  x: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  camera: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  swap: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8h14l-3-3M20 16H6l3 3"/></svg>',
  sync: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5"/></svg>',
  search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>',
  link: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/></svg>',
  list: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  board: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/></svg>',
  more: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
  edit: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  gear: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 7 19.4a1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 1.2 14H1a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 2.6 7a1.7 1.7 0 0 0-.3-1.8l-.1-.1A2 2 0 1 1 5 2.3l.1.1A1.7 1.7 0 0 0 7 2.6 1.7 1.7 0 0 0 8 1.1V1a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8"/></svg>',
};

// ───────────────────────── routing / render ─────────────────────────
function route() {
  const m = location.hash.match(/^#\/p\/([^/]+)(?:\/(\w+))?/);
  if (m && proj(m[1])) return { view: 'project', id: m[1], tab: m[2] || 'budget' };
  return { view: 'home' };
}
function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }

function render() {
  const a = document.activeElement, focusId = a?.id, sel = a && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null;
  const r = route(), gate = needsSignIn();
  $('#app').innerHTML = gate ? (Sync.ready ? viewWelcome() : '<div class="screen splash"></div>') : r.view === 'home' ? viewHome() : viewProject(proj(r.id), r.tab);
  document.body.classList.toggle('readonly', !gate && r.view === 'project' && !canEdit(proj(r.id)));
  if (gate) closeSheet();
  if (focusId && $('#' + focusId) && !ui.sheet) { const el = $('#' + focusId); el.focus(); if (sel) try { el.setSelectionRange(...sel); } catch {} }
  bindSwipes(); bindBoard(); Sync.setStatus();
}

// ───────────────────────── Welcome / sign in ─────────────────────────
// With accounts switched on, nothing is shown until someone signs in.
const needsSignIn = () => Sync.enabled() && !Sync.user && !localStorage.getItem('planner.session');
function viewWelcome() {
  const form = ui.signinEmail
    ? `<form class="card" data-f="verify"><h2>Check your email</h2>
        <p class="muted">We sent an 8-digit code to <b>${h(ui.signinEmail)}</b>. ${Sync.backend.kind === 'mock' ? '(Test mode: the code is 000000.)' : 'You can also tap the link in that email.'}</p>
        <label class="field"><input name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="12345678" required autofocus class="amount" style="letter-spacing:.3em" aria-label="8-digit code"></label>
        <button class="btn block">Sign in</button><button type="button" class="link" data-a="changeEmail">Use a different email</button></form>`
    : `<form class="card" data-f="signin"><h2>Sign in</h2>
        <p class="muted">Use your email. No password: we send you a code. New here? This creates your free account.</p>
        <label class="field"><input name="email" type="email" placeholder="name@email.com" required autocomplete="email" aria-label="Email"></label>
        <button class="btn block">Email me a code</button></form>`;
  return `<div class="screen welcome">
    <div class="welcome-top"><img src="favicon.png" alt="" width="76" height="76"><h1>PLOT</h1><p class="tagline">Projects, taking shape.</p>
      <p>Budgets, tasks, shopping lists and guests for every project, shared live with your team.</p></div>
    <main class="content">${form}</main>
    <p class="powered">Powered by <img src="asterlane.png" alt="Asterlane" width="72" height="19"></p>
  </div>`;
}

// ───────────────────────── Home ─────────────────────────
function weekStats() {
  const t = today(), wk = addDays(t, 7);
  let tasks = 0, pays = 0, rsvps = 0;
  for (const p of S.projects) {
    tasks += p.tasks.filter(x => x.status !== 'done' && x.due && x.due <= wk).length;
    if (seesBudget(p)) pays += p.expenses.filter(e => (e.status === 'unpaid' || e.status === 'deposit') && e.due && e.due <= wk).length;
    rsvps += p.guests.filter(g => g.status === 'pending' || g.status === 'maybe').length;
  }
  return { tasks, pays, rsvps };
}
function projectCard(p) {
  const b = budgetOf(p), used = b.spent + b.committed, over = b.remaining < 0;
  const pct = p.budget > 0 ? Math.min(100, used / p.budget * 100) : 0;
  const open = p.tasks.filter(t => t.status !== 'done').length;
  const conf = p.guests.filter(g => g.status === 'confirmed').length;
  const people = p.people.slice(0, 3).map(x => avatar(p, x.id)).join('');
  return `<a class="card pcard" href="#/p/${p.id}">
    <div class="row1"><h3>${h(p.name)}</h3>${p.date ? `<span class="chip">${fmtDay(p.date)}</span>` : ''}</div>
    ${!seesBudget(p) ? `<p class="money">Budget is private</p>` : `<p class="money ${over ? 'over' : ''}">${over ? `${money(-b.remaining, p.currency)} over budget of ${money(p.budget, p.currency)}` : `<b>${money(b.remaining, p.currency)}</b> left of ${money(p.budget, p.currency)}`}</p>
    <div class="progress ${over ? 'over' : ''}"><i style="width:${over ? 100 : pct}%"></i></div>`}
    <div class="foot"><div class="stats"><span>${open} task${open === 1 ? '' : 's'} open</span><span>${conf} confirmed</span></div><div class="avatars">${people}</div></div>
  </a>`;
}
function viewHome() {
  const w = weekStats(), t = today();
  const active = S.projects.filter(p => !p.date || p.date >= t).sort((a, b) => (a.date || '9') < (b.date || '9') ? -1 : 1);
  const past = S.projects.filter(p => p.date && p.date < t);
  const rem = reminders().length + Sync.invitations.length;
  return `<div class="screen home">
    <div class="home-head"><div><small>${fmtLong(t)}</small><h1>Your projects</h1><button id="syncStatus" class="sync" data-a="sheet" data-s="settings"></button></div>
      <div style="display:flex;gap:8px"><button class="icon-btn" data-a="sheet" data-s="settings" aria-label="Settings">${I.gear}</button><button class="icon-btn" data-a="sheet" data-s="reminders" aria-label="Notifications${rem ? ` (${rem})` : ''}">${I.bell}${rem || Sync.invitationError ? '<i class="dot"></i>' : ''}</button></div></div>
    <main class="content">
      <div class="hero"><small>This week</small>
        <div class="week"><div><b>${w.tasks}</b><span>tasks due</span></div><div><b>${w.pays}</b><span>payments due</span></div><div><b>${w.rsvps}</b><span>RSVPs pending</span></div></div></div>
      <div class="sec-head"><h2>Active</h2><span class="muted">${active.length} project${active.length === 1 ? '' : 's'}</span></div>
      ${active.length ? `<div class="stack plist">${active.map(projectCard).join('')}</div>` : `<div class="empty"><b>No active projects</b>Tap “New project” to start one from a template.</div>`}
      ${past.length ? `<div class="sec-head"><h2>Past</h2><span class="muted">${past.length}</span></div><div class="stack plist">${past.map(projectCard).join('')}</div>` : ''}
      ${S.projects.some(p => p.sample) ? `<p class="faint" style="font-size:13px;margin-top:22px;text-align:center">Showing sample projects. <button style="text-decoration:underline;color:var(--muted)" data-a="clearSamples">Remove samples</button></p>` : ''}
    </main>
    <button class="btn fab" data-a="sheet" data-s="newProject">${I.plus} New project</button>
  </div>`;
}

// ───────────────────────── Project shell ─────────────────────────
function viewProject(p, tab) {
  let tabs = [['budget', 'Budget', I.wallet], ['tasks', 'Tasks', I.tasks], ['buy', 'To buy', I.cart], ['guests', 'Guests', I.users]];
  if (!seesBudget(p)) { tabs = tabs.slice(1); if (tab === 'budget') tab = 'tasks'; }
  const body = { budget: tabBudget, tasks: tabTasks, buy: tabBuy, guests: tabGuests, people: tabPeople }[tab] || (seesBudget(p) ? tabBudget : tabTasks);
  return `<div class="screen project">
    <header class="top"><a class="icon-btn" href="#/" aria-label="All projects">${I.back}</a>
      ${canEdit(p) ? `<button class="title" data-a="sheet" data-s="details" aria-label="Edit name, date${seesBudget(p) ? ' and budget' : ''}"><small>${p.date ? fmtDay(p.date) : 'Add a date'} ${I.edit}</small><b>${h(p.name)}</b></button>` : `<div class="title">${p.date ? `<small>${fmtDay(p.date)}</small>` : ''}<b>${h(p.name)}</b></div>`}
      <div style="display:flex;gap:8px"><a class="icon-btn" href="#/p/${p.id}/people" aria-label="People and settings">${I.addUser}</a><button class="icon-btn" data-a="sheet" data-s="projectMenu" aria-label="Export or delete project">${I.more}</button></div></header>
    <main class="content">${body(p)}</main>
    <nav class="tabbar"><div class="inner">${tabs.map(([k, l, ic]) => `<a href="#/p/${p.id}/${k}" class="${tab === k ? 'on' : ''}">${ic}${l}</a>`).join('')}</div></nav>
  </div>`;
}

// ───────────────────────── Budget tab ─────────────────────────
function expenseRow(p, e) {
  const t = expTotal(e), foreign = e.currency !== p.currency;
  let meta = `<span class="chip ${e.status === 'paid' ? '' : e.status === 'deposit' ? 'amber' : e.status === 'unpaid' ? 'red' : 'grey'}">${STATUS[e.status]}</span>`;
  if (e.status === 'deposit') { const left = (t ?? 0) - expPaid(e); meta += `<span>${money(left, p.currency)} due${e.due ? ' ' + fmtShort(e.due) : ''}</span>`; }
  else if (e.status === 'unpaid' && e.due) meta += `<span class="${e.due < today() ? 'red' : ''}">Due ${fmtShort(e.due)}</span>`;
  else if (e.status === 'quoted') meta += '<span>Not counted yet</span>';
  if (e.itemId) meta += `<span title="From the To-buy list">${I.cart.replace('width="22" height="22"', 'width="14" height="14"')}</span>`;
  if (e.receipt) meta += `<span title="Receipt attached">${I.camera.replace('width="18" height="18"', 'width="14" height="14"')}</span>`;
  const sub = foreign ? `<small>${plain(e.amount)} ${e.currency}${e.rateDate ? ` · ${fmtShort(e.rateDate)} rate` : ''}</small>` : '';
  return `<button class="row ${e.status === 'quoted' ? 'dim' : ''}" data-a="sheet" data-s="expense" data-id="${e.id}">
    <div class="main"><div class="name">${h(e.name)}</div><div class="meta">${meta}</div></div>
    <div class="amt num">${t == null ? '<span class="chip amber">Rate needed</span>' : money(t, p.currency)}${sub}</div></button>`;
}
function tabBudget(p) {
  const b = budgetOf(p), over = b.remaining < 0;
  const sp = p.budget > 0 ? Math.min(100, b.spent / p.budget * 100) : 0;
  const cm = p.budget > 0 ? Math.min(100 - sp, b.committed / p.budget * 100) : 0;
  const low = !over && p.budget > 0 && b.remaining < p.budget * 0.1;
  const order = { unpaid: 0, deposit: 1, paid: 2, quoted: 3 };
  const list = [...p.expenses].sort((a, c) => order[a.status] - order[c.status] || (a.due || '9').localeCompare(c.due || '9'));
  let body;
  if (!p.expenses.length) body = `<div class="empty"><b>No expenses yet</b>Add what you’ve paid or agreed to, in any currency.</div>`;
  else if (ui.budgetView === 'cats') {
    const cats = {};
    for (const e of p.expenses) { if (e.status === 'quoted') continue; const c = cats[e.category || 'Other'] ||= { spent: 0, total: 0 }; c.total += expTotal(e) ?? 0; c.spent += expPaid(e); }
    const max = Math.max(...Object.values(cats).map(c => c.total), 1);
    body = `<div class="card">${Object.entries(cats).sort((a, c) => c[1].total - a[1].total).map(([k, c]) => `<div class="cat-row"><b style="font-weight:600">${h(k)}</b><span class="num">${money(c.total, p.currency)} <small class="muted">· ${money(c.spent, p.currency)} paid</small></span><div class="progress"><i style="width:${c.total / max * 100}%"></i></div></div>`).join('') || '<p class="muted">Only quotes so far.</p>'}</div>
      ${b.quoted ? `<p class="muted" style="font-size:13px;margin-top:10px">Plus ${money(b.quoted, p.currency)} in quotes not counted yet.</p>` : ''}`;
  } else {
    const linked = list.filter(e => e.itemId), own = list.filter(e => !e.itemId);
    const lt = linked.reduce((s, e) => s + (expTotal(e) ?? 0), 0), lp = linked.reduce((s, e) => s + expPaid(e), 0);
    const shop = linked.length ? `<a class="row" href="#/p/${p.id}/buy"><div class="main"><div class="name">To-buy list</div><div class="meta"><span class="chip ${lp >= lt ? '' : 'amber'}">${linked.filter(e => e.status === 'paid').length} of ${linked.length} bought</span><span>${money(lt - lp, p.currency)} still to buy</span></div></div><div class="amt num">${money(lt, p.currency)}</div></a>` : '';
    body = `<div class="stack wide-list">${own.map(e => expenseRow(p, e)).join('')}${shop}</div>`;
  }
  return `<div class="hero ${over ? 'over' : ''}"><small>${over ? 'Over budget' : 'Remaining'}</small>
      <div class="big num">${money(Math.abs(b.remaining), p.currency)}</div>
      <div class="sub">of ${money(p.budget, p.currency)} budget${canEdit(p) ? ` <button class="hero-edit" data-a="sheet" data-s="details">Edit</button>` : ''}</div>
      <div class="bar"><i style="width:${over ? 100 : sp}%"></i>${over ? '' : `<i style="width:${cm}%"></i>`}</div>
      <div class="legend"><span>Spent ${money(b.spent, p.currency)}</span><span>Committed ${money(b.committed, p.currency)}</span></div></div>
    ${low ? `<div class="note amber">Less than 10% of the budget is left.</div>` : ''}
    ${b.pending ? `<div class="note amber">${b.pending} item${b.pending > 1 ? 's are' : ' is'} waiting for an exchange rate (you’re offline). It fills in when you’re back online.</div>` : ''}
    <div class="sec-head"><h2>Expenses</h2><button class="btn edit-only" data-a="sheet" data-s="expense">${I.plus} Add expense</button></div>
    ${p.expenses.length ? `<div class="seg" style="margin-bottom:12px"><button class="${ui.budgetView === 'list' ? 'on' : ''}" data-a="budgetView" data-v="list">All items</button><button class="${ui.budgetView === 'cats' ? 'on' : ''}" data-a="budgetView" data-v="cats">By category</button></div>` : ''}
    ${body}`;
}

// ───────────────────────── Tasks tab ─────────────────────────
function taskRow(p, x, swipe = true) {
  const t = today(), done = x.status === 'done';
  const late = !done && x.due && x.due < t;
  const dchip = x.due ? `<span class="chip ${late ? 'red' : 'grey'}">${daysFrom(t, x.due) >= 0 && daysFrom(t, x.due) <= 7 ? fmtDay(x.due) : fmtShort(x.due)}</span>` : '';
  const row = `<div class="row ${done ? 'done' : ''}" data-task="${x.id}" ${swipe ? '' : 'draggable="true"'}>
    <button class="circle ${done ? 'on' : ''}" data-a="toggleTask" data-id="${x.id}" aria-label="${done ? 'Mark not done' : 'Mark done'}">${done ? I.check : ''}</button>
    <button class="main" style="text-align:left" data-a="sheet" data-s="task" data-id="${x.id}"><div class="name">${h(x.title)}</div>
      <div class="meta">${dchip}<span>${PRIORITY[x.priority] || ''}</span>${x.status === 'doing' ? '<span class="chip blue">In progress</span>' : ''}</div></button>
    ${avatar(p, x.assignee)}</div>`;
  return swipe ? `<div class="swipe-wrap"><div class="under">${I.check.replace('width="14" height="14"', 'width="18" height="18"')} ${done ? 'Undo' : 'Done'}</div>${row}</div>` : row;
}
function tabTasks(p) {
  const t = today(), wk = addDays(t, 7);
  let tasks = p.tasks;
  if (ui.taskFilter === 'me') tasks = tasks.filter(x => x.assignee === meId(p));
  const done = p.tasks.filter(x => x.status === 'done').length;
  const head = `<div class="page-head"><div><h1>Tasks</h1><small>${done} of ${p.tasks.length} done</small></div><button class="btn edit-only" data-a="sheet" data-s="task">${I.plus} Add task</button></div>
    <div style="display:flex;gap:8px;margin-bottom:6px"><div class="seg" style="flex:1"><button class="${ui.taskFilter === 'all' ? 'on' : ''}" data-a="taskFilter" data-v="all">All tasks</button><button class="${ui.taskFilter === 'me' ? 'on' : ''}" data-a="taskFilter" data-v="me">Assigned to me</button></div>
    <div class="seg"><button class="${ui.taskView === 'list' ? 'on' : ''}" data-a="taskView" data-v="list" aria-label="List view" style="padding:9px 10px">${I.list}</button><button class="${ui.taskView === 'board' ? 'on' : ''}" data-a="taskView" data-v="board" aria-label="Board view" style="padding:9px 10px">${I.board}</button></div></div>`;
  if (!tasks.length) return head + `<div class="empty" style="margin-top:14px"><b>${ui.taskFilter === 'me' ? 'Nothing assigned to you' : 'No tasks yet'}</b>Add one with the button above.</div>`;
  const byDue = (a, b) => (a.due || '9').localeCompare(b.due || '9');
  if (ui.taskView === 'board') {
    return head + `<p class="muted" style="font-size:13px;margin:10px 0">Drag cards between columns, or open a card to change its status.</p><div class="board">${Object.entries(TSTATUS).map(([k, l]) => { const xs = tasks.filter(x => x.status === k).sort(byDue); return `<div class="col" data-col="${k}"><h3>${l}<span class="muted">${xs.length}</span></h3>${xs.map(x => taskRow(p, x, false)).join('')}</div>`; }).join('')}</div>`;
  }
  const g = { overdue: [], week: [], later: [], nodate: [], done: [] };
  for (const x of tasks) {
    if (x.status === 'done') { if (x.due && x.due >= t) (x.due <= wk ? g.week : g.later).push(x); else g.done.push(x); continue; }
    if (!x.due) g.nodate.push(x); else if (x.due < t) g.overdue.push(x); else if (x.due <= wk) g.week.push(x); else g.later.push(x);
  }
  const sec = (k, label, cls = '') => g[k].length ? `<div class="group-label ${cls}">${label}</div><div class="stack">${g[k].sort(byDue).map(x => taskRow(p, x)).join('')}</div>` : '';
  return head + sec('overdue', 'Overdue', 'red') + sec('week', 'This week') + sec('later', 'Later') + sec('nodate', 'No date') + sec('done', 'Done') +
    `<p class="faint edit-only" style="font-size:12.5px;text-align:center;margin-top:18px">Tip: swipe a task right to mark it done.</p>`;
}

// ───────────────────────── To-buy tab ─────────────────────────
function itemRow(p, it) {
  const sub = [it.qty && `×${it.qty}`, it.store, it.who && personName(p, it.who)].filter(Boolean).map(h).join(' · ');
  return `<div class="row ${it.bought ? 'done' : ''}">
    <button class="box ${it.bought ? 'on' : ''}" data-a="toggleItem" data-id="${it.id}" aria-label="${it.bought ? 'Mark not bought' : 'Mark bought'}">${it.bought ? I.check : ''}</button>
    <button class="main" style="text-align:left" data-a="sheet" data-s="item" data-id="${it.id}"><div class="name">${h(it.name)}</div>${sub ? `<div class="meta">${sub}</div>` : ''}</button>
    ${it.link ? `<a href="${h(it.link)}" target="_blank" rel="noopener" class="faint" aria-label="Open link">${I.link}</a>` : ''}
    <div class="amt num">${seesBudget(p) && it.price ? money(it.price, it.currency) : ''}</div></div>`;
}
function tabBuy(p) {
  const n = p.items.length, bought = p.items.filter(i => i.bought);
  const conv = it => { const e = p.expenses.find(x => x.id === it.expenseId); return e ? expTotal(e) ?? 0 : 0; };
  const total = p.items.reduce((s, i) => s + conv(i), 0), spent = bought.reduce((s, i) => s + conv(i), 0);
  let body;
  if (!n) body = `<div class="empty"><b>Nothing to buy yet</b>Anything with a price is added to the budget automatically.</div>`;
  else if (ui.byStore) {
    const stores = {}; for (const it of p.items) (stores[it.store || 'No store'] ||= []).push(it);
    body = Object.entries(stores).map(([s, xs]) => `<div class="group-label">${h(s)} · ${xs.filter(x => !x.bought).length} left</div><div class="stack">${xs.sort((a, b) => a.bought - b.bought).map(i => itemRow(p, i)).join('')}</div>`).join('');
  } else body = `<div class="stack wide-list">${p.items.map(i => itemRow(p, i)).join('')}</div>`;
  return `<div class="page-head"><h1>To buy</h1><button class="btn edit-only" data-a="sheet" data-s="item">${I.plus} Add item</button></div>
    ${n ? `<div class="card"><div style="display:flex;justify-content:space-between;margin-bottom:10px"><b>${bought.length} of ${n} bought</b>${seesBudget(p) ? `<span class="muted num">${money(spent, p.currency)} of ${money(total, p.currency)}</span>` : ''}</div><div class="progress"><i style="width:${bought.length / n * 100}%"></i></div></div>` : ''}
    ${seesBudget(p) ? `<div class="note">${I.sync} Prices sync to your budget automatically</div>` : ''}
    ${n ? `<div class="toggle-row" style="margin:0 0 12px;background:#fff;border:1px solid var(--line)">Group by store<label class="switch"><input type="checkbox" data-c="byStore" ${ui.byStore ? 'checked' : ''}><span></span></label></div>` : ''}
    ${body}`;
}

// ───────────────────────── Guests tab ─────────────────────────
function tabGuests(p) {
  const G = p.guests, cnt = k => G.filter(g => g.status === k).length;
  const attending = G.filter(g => g.status === 'confirmed').reduce((s, g) => s + 1 + (g.plusOne ? 1 : 0), 0);
  if (ui.checkin) {
    const list = G.filter(g => g.status === 'confirmed' || g.arrived).sort((a, b) => a.arrived - b.arrived || a.name.localeCompare(b.name));
    const arrived = G.filter(g => g.arrived).reduce((s, g) => s + 1 + (g.plusOne ? 1 : 0), 0);
    return `<div class="page-head"><div><h1>Check-in</h1><small>${arrived} of ${attending} arrived (incl. +1s)</small></div><button class="btn ghost" data-a="checkinMode">Done</button></div>
      <div class="search"><span class="faint">${I.search}</span><input id="gsearch" placeholder="Find a guest" value="${h(ui.guestSearch)}" data-i="guestSearch" autocomplete="off"></div>
      <div class="stack checkin" style="margin-top:12px">${list.filter(g => g.name.toLowerCase().includes(ui.guestSearch.toLowerCase())).map(g => `<button class="row ${g.arrived ? 'arrived' : ''}" data-a="arrive" data-id="${g.id}"><span class="box ${g.arrived ? 'on' : ''}">${g.arrived ? I.check : ''}</span><div class="main"><div class="name">${h(g.name)}${g.plusOne ? ' <span class="muted" style="font-weight:500">+1</span>' : ''}</div><div class="meta">${h([g.group, g.table && 'Table ' + g.table].filter(Boolean).join(' · '))}</div></div>${g.arrived ? '<span class="chip">Arrived</span>' : ''}</button>`).join('') || '<div class="empty">No confirmed guests yet.</div>'}</div>`;
  }
  const groups = [...new Set([...GROUPS, ...G.map(g => g.group).filter(Boolean)])];
  const q = ui.guestSearch.toLowerCase();
  let list = G.filter(g => (ui.guestFilter === 'all' || g.status === ui.guestFilter || (ui.guestFilter === 'pending' && g.status === 'maybe')) && (!ui.guestGroup || g.group === ui.guestGroup) && (!q || (g.name + ' ' + g.contact).toLowerCase().includes(q)));
  list.sort((a, b) => a.name.localeCompare(b.name));
  const tile = (k, n, l, color) => `<button class="tile ${ui.guestFilter === k ? 'on' : ''}" data-a="guestFilter" data-v="${ui.guestFilter === k ? 'all' : k}"><b style="color:${color}">${n}</b><span>${l}</span></button>`;
  const chips = [['all', 'All'], ['confirmed', 'Confirmed'], ['pending', 'Pending'], ['maybe', 'Maybe'], ['declined', 'Declined'], ['notsent', 'Not sent']];
  return `<div class="page-head"><div><h1>Guests</h1><small>${attending} attending incl. +1s · ${G.length} invited</small></div><button class="btn edit-only" data-a="sheet" data-s="guest">${I.plus} Add</button></div>
    <div class="tiles">${tile('confirmed', cnt('confirmed'), 'Confirmed', 'var(--green-ink)')}${tile('pending', cnt('pending') + cnt('maybe'), 'Pending', 'var(--amber)')}${tile('declined', cnt('declined'), 'Declined', 'var(--red)')}${tile('notsent', cnt('notsent'), 'Not sent', 'var(--ink)')}</div>
    <div class="search"><span class="faint">${I.search}</span><input id="gsearch" placeholder="Search ${G.length} guests" value="${h(ui.guestSearch)}" data-i="guestSearch" autocomplete="off"></div>
    <div class="filters">${chips.map(([k, l]) => `<button class="${ui.guestFilter === k ? 'on' : ''}" data-a="guestFilter" data-v="${k}">${l}</button>`).join('')}
      <select class="pill-select outline" data-c="guestGroup" aria-label="Filter by group" style="flex:none"><option value="">All groups</option>${groups.map(g => `<option ${ui.guestGroup === g ? 'selected' : ''}>${h(g)}</option>`).join('')}</select></div>
    ${list.length ? `<div class="stack wide-list">${list.map(g => `<div class="row"><span class="av lg c${(g.name.charCodeAt(0) || 0) % 5}">${h(initials(g.name))}</span>
      <button class="main" style="text-align:left" data-a="sheet" data-s="guest" data-id="${g.id}"><div class="name">${h(g.name)}</div><div class="meta" style="margin-top:2px">${h([g.group, g.plusOne && '+1', g.table && 'Table ' + g.table].filter(Boolean).join(' · ')) || '&nbsp;'}</div></button>
      <select class="pill-select st-${g.status}" data-c="guestStatus" data-id="${g.id}" aria-label="RSVP status">${Object.entries(GSTATUS).map(([k, l]) => `<option value="${k}" ${g.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`).join('')}</div>`
      : `<div class="empty"><b>${G.length ? 'No guests match' : 'No guests yet'}</b>${G.length ? 'Try a different filter.' : 'Add them one by one or import a spreadsheet.'}</div>`}
    <div class="actions" style="margin-top:16px;flex-wrap:wrap"><button class="btn ghost sm edit-only" data-a="sheet" data-s="importGuests">Import CSV</button><button class="btn ghost sm" data-a="exportGuests">Export to Excel</button><button class="btn ghost sm edit-only" data-a="checkinMode">Check-in mode</button></div>`;
}

// ───────────────────────── People & settings ─────────────────────────
function tabPeople(p) {
  const roleSel = x => `<select class="pill-select outline" data-c="personRole" data-id="${x.id}"><option value="editor" ${x.role === 'editor' ? 'selected' : ''}>Can edit</option><option value="viewer" ${x.role === 'viewer' ? 'selected' : ''}>Can view</option><option value="remove">Remove</option></select>`;
  const owner = myRole(p) === 'owner', cloud = !!Sync.user, mine = meId(p);
  const activity = seesBudget(p) ? p.activity : p.activity.filter(a => a.budgetPrivate === false);
  const sub = x => x.role === 'owner' ? 'Owner · full access' : [x.note || (x.role === 'editor' ? 'Can add and edit' : 'Can see, not edit'), cloud && x.email && !x.userId ? 'invited, not joined yet' : ''].filter(Boolean).join(' · ');
  const inviteBtn = x => cloud && owner && x.email && !x.userId && x.role !== 'owner' ? `<a class="btn soft sm" href="${inviteMail(p, x)}">Email invite</a>` : '';
  const addForm = owner ? `<form class="card" data-f="person" style="margin-bottom:12px">
      <label class="field"><span>Invite someone</span><input name="email" type="email" placeholder="name@email.com" ${cloud ? 'required' : ''} autocomplete="off"></label>
      <label class="field"><input name="name" placeholder="Their name" required autocomplete="off"></label>
      <div style="display:flex;gap:10px"><select name="role" class="pill-select outline" style="padding:12px 34px 12px 16px"><option value="editor">Can edit</option><option value="viewer">Can view</option></select><button class="btn" style="flex:1">${cloud ? 'Add and invite' : 'Add person'}</button></div>
      ${cloud ? `<button type="button" class="btn soft block" style="margin-top:10px;border-radius:12px;padding:12px" data-a="copyLink">${I.link} Copy invite link</button>
        <p class="muted" style="font-size:12.5px;margin-top:10px">They sign in with the email you add here (it’s free) and accept the invitation in notifications. Only this project is shared.</p>`
      : `<p class="muted" style="font-size:12.5px;margin-top:10px">${Sync.enabled() ? `<button type="button" style="text-decoration:underline" data-a="sheet" data-s="settings">Sign in</button> to invite people and edit together live.` : 'People you add can be assigned tasks and checklist items.'}</p>`}
    </form>` : '';
  return `<div class="page-head"><div><h1>${owner ? 'Share project' : 'People'}</h1><small>${h(p.name)}${owner ? '' : ` · you ${myRole(p) === 'editor' ? 'can edit' : 'can view'}`}</small></div></div>
    ${addForm}
    <div class="card" style="margin-bottom:12px"><div class="group-label" style="margin-top:0">People · ${p.people.length}</div>
      ${p.people.map(x => `<div class="person">${avatar(p, x.id, 'lg')}<div class="main"><b>${x.id === mine ? 'You' : h(x.name)}</b><small>${h(sub(x))}</small></div>${inviteBtn(x)}${owner && x.role !== 'owner' ? roleSel(x) : ''}</div>
        ${owner && x.role !== 'owner' ? `<div class="toggle-row" style="margin:0 0 8px">Can see the budget<label class="switch"><input type="checkbox" data-c="personBudget" data-id="${x.id}" ${x.seesBudget ? 'checked' : ''}><span></span></label></div>` : ''}`).join('')}
    </div>
    ${canEdit(p) ? `<form class="card" data-f="project" style="margin-bottom:12px"><div class="group-label" style="margin-top:0">Project settings</div>${projectFields(p)}</form>` : ''}
    <div class="card" style="margin-bottom:12px"><div class="group-label" style="margin-top:0">Export</div><div class="actions" style="flex-wrap:wrap">${seesBudget(p) ? '<button class="btn soft sm" data-a="exportBudget">Budget to Excel</button>' : ''}<button class="btn soft sm" data-a="exportGuests">Guests to Excel</button><button class="btn soft sm" data-a="printSummary">One-page summary (PDF)</button><button class="btn soft sm" data-a="printReport">Full report (PDF)</button><button class="btn soft sm" data-a="exportProject">Project data (JSON)</button></div></div>
    <div class="group-label">Recent activity</div>
    ${activity.length ? `<ul class="activity">${activity.slice(0, 15).map(a => `<li><b>${h(a.who)}</b> ${h(a.text)}<small>${ago(a.at)}</small></li>`).join('')}</ul>` : '<p class="muted">Nothing yet.</p>'}
    ${owner ? '<button class="btn danger block" style="margin-top:20px" data-a="deleteProject">Delete project</button>' : ''}`;
}
function projectFields(p) {
  return `<label class="field"><span>Name</span><input name="name" value="${h(p.name)}" required></label>
      <div class="${seesBudget(p) ? 'two' : ''}"><label class="field"><span>Event date</span><input name="date" type="date" value="${p.date || ''}"></label>
      ${seesBudget(p) ? `<label class="field"><span>Base currency</span><select name="currency">${CURRENCIES.map(c => `<option ${p.currency === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>` : ''}</div>
      ${seesBudget(p) ? `<label class="field"><span>Total budget (${p.currency})</span><input name="budget" inputmode="decimal" value="${p.budget}"></label>` : ''}
      <button class="btn block">Save</button>`;
}
const appUrl = () => location.origin + location.pathname;
function inviteMail(p, x) {
  const body = `Hi ${x.name.split(' ')[0]},\n\nI've invited you to "${p.name}" in our project planner, so you can ${x.role === 'editor' ? 'see and edit' : 'see'} the plan.\n\nOpen ${appUrl()} and sign in with this email address (${x.email}). Accept the invitation in notifications to join the project.\n\n${me()}`;
  return `mailto:${encodeURIComponent(x.email)}?subject=${encodeURIComponent(`Join "${p.name}"`)}&body=${encodeURIComponent(body)}`;
}

// ───────────────────────── Reminders (in-app) ─────────────────────────
function reminders() {
  const t = today(), out = [];
  for (const p of S.projects) {
    if (p.muted) continue;
    for (const e of seesBudget(p) ? p.expenses : []) if ((e.status === 'unpaid' || e.status === 'deposit') && e.due) {
      const d = daysFrom(t, e.due);
      if (d <= 3) out.push({ p, kind: 'Payment', text: `${e.name}: ${money((expTotal(e) ?? 0) - expPaid(e), p.currency)} ${d < 0 ? 'was due ' + fmtShort(e.due) : d === 0 ? 'due today' : 'due ' + fmtDay(e.due)}`, late: d < 0, sort: d, href: `#/p/${p.id}/budget` });
    }
    for (const x of p.tasks) if (x.status !== 'done' && x.due && (x.assignee === meId(p) || !x.assignee)) {
      const d = daysFrom(t, x.due);
      if (d <= 1) out.push({ p, kind: 'Task', text: `${x.title} ${d < 0 ? '(overdue)' : d === 0 ? 'is due today' : 'is due tomorrow'}`, late: d < 0, sort: d, href: `#/p/${p.id}/tasks` });
    }
    const stale = p.guests.filter(g => g.status === 'pending' && g.sentAt && daysFrom(g.sentAt, t) >= 7).length;
    if (stale) out.push({ p, kind: 'Guests', text: `${stale} guest${stale > 1 ? 's haven’t' : ' hasn’t'} replied in a week`, sort: 2, href: `#/p/${p.id}/guests` });
    if (p.date) { const d = daysFrom(t, p.date); if (d >= 0 && d <= 7) out.push({ p, kind: 'Event', text: d === 0 ? 'Event is today' : `Event in ${d} day${d > 1 ? 's' : ''}`, sort: d, href: `#/p/${p.id}` }); }
    const b = budgetOf(p);
    if (seesBudget(p) && p.budget > 0 && b.remaining < p.budget * 0.1) out.push({ p, kind: 'Budget', text: b.remaining < 0 ? `Over budget by ${money(-b.remaining, p.currency)}` : `Only ${money(b.remaining, p.currency)} left`, late: b.remaining < 0, sort: 1, href: `#/p/${p.id}/budget` });
  }
  return out.sort((a, b) => a.sort - b.sort);
}

// ───────────────────────── sheets ─────────────────────────
function openSheet(type, id) { ui.sheet = { type, id }; renderSheet(); }
function closeSheet() { ui.sheet = null; $('#sheet').innerHTML = ''; draftReceipt = undefined; }
function renderSheet() {
  if (!ui.sheet) return closeSheet();
  const { type, id } = ui.sheet, r = route(), p = r.view === 'project' ? proj(r.id) : null;
  if (type === 'expense' && p && !seesBudget(p)) { closeSheet(); return toast('Budget is private'); }
  const fn = { expense: sheetExpense, task: sheetTask, item: sheetItem, guest: sheetGuest, newProject: sheetNewProject, reminders: sheetReminders, settings: sheetSettings, importGuests: sheetImport, projectMenu: sheetProjectMenu, details: sheetDetails, pushPrompt: sheetPushPrompt }[type];
  if (type === 'details' && (!p || !canEdit(p))) return closeSheet();
  const [title, body] = fn(p, id);
  $('#sheet').innerHTML = `<div class="overlay" data-a="overlay"><div class="panel" role="dialog" aria-modal="true" aria-label="${h(title)}"><div class="panel-head"><h2>${h(title)}</h2><button class="icon-btn" data-a="close" aria-label="Close">${I.x}</button></div>${body}</div></div>`;
  const first = $('#sheet [autofocus]'); if (first && matchMedia('(hover:hover)').matches) first.focus();
  if (type === 'expense') updateConv();
}
const catOptions = (p, sel) => [...new Set([...(p.cats || DEFAULT_CATS), sel].filter(Boolean))].map(c => `<option ${c === sel ? 'selected' : ''}>${h(c)}</option>`).join('') + '<option value="__new">+ New category…</option>';
const peopleOptions = (p, sel) => `<option value="">Nobody yet</option>` + p.people.map(x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${x.id === meId(p) ? 'You' : h(x.name)}</option>`).join('');
function curPicker(p, cur) {
  const quick = [...new Set([p.currency, 'USD', 'EUR', 'GBP', 'MXN'])].slice(0, 4);
  const inQuick = quick.includes(cur);
  return `<div class="cur-chips">${quick.map(c => `<label><input type="radio" name="currency" value="${c}" ${c === cur ? 'checked' : ''}><span>${c}</span></label>`).join('')}
    <select data-c="curOther" aria-label="Other currency"><option value="">More…</option>${CURRENCIES.filter(c => !quick.includes(c)).map(c => `<option ${c === cur && !inQuick ? 'selected' : ''}>${c}</option>`).join('')}</select>
    ${inQuick ? '' : `<input type="radio" name="currency" value="${cur}" checked hidden>`}</div>`;
}

let draftReceipt; // undefined = unchanged, null = removed, object = new
function sheetExpense(p, id) {
  const e = p.expenses.find(x => x.id === id) || { status: 'unpaid', currency: p.currency, category: '' };
  const linked = !!e.itemId;
  return [id ? 'Edit expense' : 'Add expense', `<form data-f="expense" class="${e.currency !== p.currency ? 'foreign' : ''}">
    ${linked ? `<div class="note">${I.cart} From the To-buy list. Edit it there to change price or mark it bought.</div>` : ''}
    <label class="field"><span>What is it?</span><input name="name" value="${h(e.name)}" placeholder="Florals for opening night" required autofocus autocomplete="off"></label>
    <label class="field"><span>Amount</span><input name="amount" class="amount num" inputmode="decimal" value="${e.amount != null ? plain(e.amount) : ''}" placeholder="0" required ${linked ? 'readonly' : ''} autocomplete="off"></label>
    ${linked ? '' : curPicker(p, e.currency)}
    <div class="conv" id="conv"></div>
    <span class="field" style="margin-bottom:6px"><span>Payment status</span></span>
    <div class="seg" style="margin-bottom:14px">${Object.entries({ quoted: 'Quoted', unpaid: 'Unpaid', deposit: 'Deposit', paid: 'Paid' }).map(([k, l]) => `<label><input type="radio" name="status" value="${k}" ${e.status === k ? 'checked' : ''} ${linked ? 'disabled' : ''}><span>${l}</span></label>`).join('')}</div>
    <label class="field only-deposit"><span>Paid so far (<span id="psfCur">${h(e.currency)}</span>)</span><input name="paidSoFar" inputmode="decimal" value="${e.paidSoFar != null ? plain(e.paidSoFar) : ''}" placeholder="400"></label>
    <label class="field only-paid-foreign"><span>Exact amount charged in ${p.currency} (optional, from your bank statement)</span><input name="baseOverride" inputmode="decimal" value="${e.baseOverride != null ? plain(e.baseOverride) : ''}" placeholder="Leave empty to use the payment-day rate"></label>
    <div class="two"><label class="field"><span>Category</span><select name="category" data-c="category">${catOptions(p, e.category)}</select></label>
      <label class="field"><span>Due date</span><input name="due" type="date" value="${e.due || ''}"></label></div>
    <label class="field"><span>Vendor</span><input name="vendor" value="${h(e.vendor)}" list="vendors" autocomplete="off" placeholder="Who you’re paying"><datalist id="vendors">${[...new Set(S.projects.flatMap(x => x.expenses.map(y => y.vendor)).filter(Boolean))].map(v => `<option value="${h(v)}">`).join('')}</datalist></label>
    <div id="receiptBox">${receiptBox(e.receipt)}</div>
    <label class="field"><span>Notes</span><textarea name="notes">${h(e.notes)}</textarea></label>
    <button class="btn block">Save expense</button>
    ${id ? `<button type="button" class="btn danger block" style="margin-top:10px" data-a="deleteExpense" data-id="${id}">Delete</button>` : ''}
  </form>`];
}
function receiptBox(r) {
  if (r) return `<div class="receipt-thumb">${r.type.startsWith('image/') && r.data ? `<img src="${r.data}" alt="Receipt">` : `<span class="chip grey">${r.type.startsWith('image/') ? 'Photo' : 'PDF'}</span>`}<div style="flex:1"><b style="font-size:14px">Receipt attached</b><br><button type="button" class="muted" style="font-size:13px;text-decoration:underline" data-a="viewReceipt">View</button> · <button type="button" class="muted" style="font-size:13px;text-decoration:underline" data-a="removeReceipt">Remove</button></div></div>`;
  return `<label class="dashed">${I.camera} Snap receipt<input type="file" accept="image/*,application/pdf" data-c="receipt"></label>`;
}
let convSeq = 0;
async function updateConv() {
  const f = $('form[data-f=expense]'), box = $('#conv'); if (!f || !box) return;
  const p = proj(route().id), id = ui.sheet.id, e = p.expenses.find(x => x.id === id);
  const amt = num(f.amount.value), cur = f.querySelector('input[name=currency]:checked')?.value || e?.currency || p.currency;
  f.classList.toggle('foreign', cur !== p.currency);
  if ($('#psfCur')) $('#psfCur').textContent = cur;
  if (cur === p.currency) { box.className = 'conv hidden'; return; }
  box.className = 'conv';
  // Editing an existing item with unchanged amount/currency keeps its locked rate.
  if (e && e.currency === cur && e.amount === amt && e.rate != null) {
    box.innerHTML = `${I.swap}<div><b class="num">${money(expTotal(e), p.currency, true)} ${p.currency}</b><small>Rate locked ${fmtShort(e.rateDate)} · ${e.status === 'paid' ? 'paid' : 'updates when paid'}</small></div>`;
    return;
  }
  const seq = ++convSeq;
  box.innerHTML = `${I.swap}<div><b>Getting today’s rate…</b></div>`;
  const r = await getRate(cur, p.currency);
  if (seq !== convSeq) return;
  if (!r) { box.className = 'conv warn'; box.innerHTML = `${I.swap}<div><b>No rate yet</b><small>You’re offline. It’s saved now and converted when you’re back online.</small></div>`; return; }
  box.innerHTML = `${I.swap}<div><b class="num">${amt != null ? money(amt * r.rate, p.currency, true) + ' ' + p.currency : `1 ${cur} = ${r.rate} ${p.currency}`}</b><small>${r.stale ? 'Last saved rate (offline)' : `Rate locked ${fmtShort(today())}`} · updates when paid</small></div>`;
}

function sheetTask(p, id) {
  const x = p.tasks.find(t => t.id === id) || { priority: 'medium', status: 'todo', assignee: ui.taskFilter === 'me' ? meId(p) : '' };
  return [id ? 'Edit task' : 'Add task', `<form data-f="task">
    <label class="field"><span>Task</span><input name="title" value="${h(x.title)}" placeholder="Send press invitations" required autofocus autocomplete="off"></label>
    <div class="two"><label class="field"><span>Due date</span><input name="due" type="date" value="${x.due || ''}"></label>
    <label class="field"><span>Assigned to</span><select name="assignee">${peopleOptions(p, x.assignee)}</select></label></div>
    <span class="field" style="margin-bottom:6px"><span>Priority</span></span>
    <div class="seg" style="margin-bottom:14px">${Object.entries({ low: 'Low', medium: 'Medium', high: 'High' }).map(([k, l]) => `<label><input type="radio" name="priority" value="${k}" ${x.priority === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
    <span class="field" style="margin-bottom:6px"><span>Status</span></span>
    <div class="seg" style="margin-bottom:14px">${Object.entries(TSTATUS).map(([k, l]) => `<label><input type="radio" name="status" value="${k}" ${x.status === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
    <label class="field"><span>Linked to (optional)</span><select name="link"><option value="">Nothing</option>
      ${seesBudget(p) ? `<optgroup label="Budget">${p.expenses.map(e => `<option value="e:${e.id}" ${x.link === 'e:' + e.id ? 'selected' : ''}>${h(e.name)}</option>`).join('')}</optgroup>` : ''}
      <optgroup label="Guests">${p.guests.map(g => `<option value="g:${g.id}" ${x.link === 'g:' + g.id ? 'selected' : ''}>${h(g.name)}</option>`).join('')}</optgroup></select></label>
    <label class="field"><span>Notes</span><textarea name="notes">${h(x.notes)}</textarea></label>
    <button class="btn block">${id ? 'Save task' : 'Add task'}</button>
    ${id ? `<button type="button" class="btn danger block" style="margin-top:10px" data-a="deleteTask" data-id="${id}">Delete</button>` : ''}</form>`];
}

function sheetItem(p, id) {
  const it = p.items.find(i => i.id === id) || { currency: p.currency, category: 'Supplies' }, budget = seesBudget(p);
  return [id ? 'Edit item' : 'Add item', `<form data-f="item">
    <label class="field"><span>Item</span><input name="name" value="${h(it.name)}" placeholder="Tote bags" required autofocus autocomplete="off"></label>
    <div class="${budget ? 'two' : ''}">${budget ? `<label class="field"><span>Price (total)</span><input name="price" inputmode="decimal" value="${it.price != null ? plain(it.price) : ''}" placeholder="0" autocomplete="off"></label>` : ''}
    <label class="field"><span>Quantity</span><input name="qty" value="${h(it.qty)}" placeholder="100" autocomplete="off"></label></div>
    ${budget ? curPicker(p, it.currency || p.currency) : ''}
    <div class="two"><label class="field"><span>Where to buy</span><input name="store" value="${h(it.store)}" list="stores" placeholder="Amazon" autocomplete="off"><datalist id="stores">${[...new Set(p.items.map(i => i.store).filter(Boolean))].map(s => `<option value="${h(s)}">`).join('')}</datalist></label>
    <label class="field"><span>Who’s getting it</span><select name="who">${peopleOptions(p, it.who)}</select></label></div>
    <label class="field"><span>Link</span><input name="link" type="url" value="${h(it.link)}" placeholder="https://" autocomplete="off"></label>
    ${budget ? `<label class="field"><span>Budget category</span><select name="category" data-c="category">${catOptions(p, it.category)}</select></label>` : ''}
    <label class="check"><input type="checkbox" name="bought" ${it.bought ? 'checked' : ''}> Bought</label>
    <button class="btn block">${id ? 'Save item' : 'Add item'}</button>
    ${id ? `<button type="button" class="btn danger block" style="margin-top:10px" data-a="deleteItem" data-id="${id}">Delete</button>` : ''}</form>`];
}

function sheetGuest(p, id) {
  const g = p.guests.find(x => x.id === id) || { status: 'notsent', group: '' };
  const groups = [...new Set([...GROUPS, ...p.guests.map(x => x.group).filter(Boolean)])];
  return [id ? 'Edit guest' : 'Add guest', `<form data-f="guest">
    <label class="field"><span>Name</span><input name="name" value="${h(g.name)}" required autofocus autocomplete="off"></label>
    <label class="field"><span>Email or phone</span><input name="contact" value="${h(g.contact)}" autocomplete="off"></label>
    <div class="two"><label class="field"><span>Group</span><input name="group" value="${h(g.group)}" list="groups" placeholder="Press" autocomplete="off"><datalist id="groups">${groups.map(x => `<option value="${h(x)}">`).join('')}</datalist></label>
    <label class="field"><span>Status</span><select name="status">${Object.entries(GSTATUS).map(([k, l]) => `<option value="${k}" ${g.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <label class="check"><input type="checkbox" name="plusOne" ${g.plusOne ? 'checked' : ''}> Bringing a plus-one</label>
    <div class="two"><label class="field"><span>Table or seat</span><input name="table" value="${h(g.table)}" autocomplete="off"></label>
    <label class="field"><span>Dietary notes</span><input name="dietary" value="${h(g.dietary)}" autocomplete="off"></label></div>
    <label class="field"><span>Notes</span><textarea name="notes">${h(g.notes)}</textarea></label>
    <button class="btn block">${id ? 'Save guest' : 'Add guest'}</button>
    ${id ? `<button type="button" class="btn danger block" style="margin-top:10px" data-a="deleteGuest" data-id="${id}">Delete</button>` : ''}</form>`];
}

function sheetNewProject() {
  return ['New project', `<form data-f="newProject">
    <label class="field"><span>Project name</span><input name="name" placeholder="Spring Pop-Up" required autofocus autocomplete="off"></label>
    <div class="two"><label class="field"><span>Event date</span><input name="date" type="date"></label>
    <label class="field"><span>Currency</span><select name="currency">${CURRENCIES.map(c => `<option>${c}</option>`).join('')}</select></label></div>
    <label class="field"><span>Total budget</span><input name="budget" inputmode="decimal" placeholder="8,000" autocomplete="off"></label>
    <span class="field" style="margin-bottom:6px"><span>Start from</span></span>
    <div class="tpl">${Object.entries(TEMPLATES).map(([k, t], i) => `<label><input type="radio" name="tpl" value="${k}" ${i === 0 ? 'checked' : ''}><span>${t.label}<small>${t.desc}</small></span></label>`).join('')}</div>
    <button class="btn block">Create project</button></form>`];
}

function sheetReminders() {
  const rs = reminders(), invites = Sync.invitations;
  const pending = invites.length ? `<div class="group-label" style="margin-top:0">Project invitations</div><div class="menu-list">${invites.map(x => `<div class="row"><div class="main"><div class="name">${h(x.project_name)}</div><div class="meta">Invited to ${x.role === 'editor' ? 'edit' : 'view'}${x.sees_budget ? ' · budget visible' : ' · budget private'}</div></div><button class="btn sm" data-a="acceptInvite" data-pid="${h(x.project_id)}" data-id="${h(x.member_id)}">Accept</button></div>`).join('')}</div>` : '';
  const due = rs.length ? `<div class="group-label">Reminders</div><div class="menu-list">${rs.map(r => `<a class="row" href="${r.href}" data-a="close"><div class="main"><div class="name">${h(r.text)}</div><div class="meta"><span class="chip ${r.late ? 'red' : 'grey'}">${r.kind}</span><span>${h(r.p.name)}</span></div></div></a>`).join('')}</div>` : '';
  const error = Sync.invitationError ? `<div class="note amber">${h(Sync.invitationError)} <button class="link" data-a="refreshInvites">Retry</button></div>` : '';
  return ['Notifications', `${error}${pending}${due}${!invites.length && !rs.length && !error ? '<div class="empty"><b>All clear</b>No invitations or reminders right now.</div>' : ''}`];
}

function accountSection() {
  if (!Sync.enabled()) return `<div class="note amber" style="margin-top:0">Accounts aren’t connected yet, so projects stay on this device. See SETUP.md to switch them on.</div>`;
  if (Sync.user) return `<div class="card" style="margin-bottom:16px"><div class="group-label" style="margin-top:0">Account</div>
      <p style="font-weight:600">${h(Sync.user.email)}</p><p class="muted" style="font-size:13.5px;margin:2px 0 12px">Your projects sync to every device you sign in on.${Sync.pending ? ` ${Sync.pending} change${Sync.pending > 1 ? 's' : ''} waiting to upload.` : ''}</p></div>`;
  if (ui.signinEmail) return `<form class="card" data-f="verify" style="margin-bottom:16px"><div class="group-label" style="margin-top:0">Sign in</div>
      <p class="muted" style="font-size:13.5px;margin-bottom:12px">We emailed an 8-digit code to <b>${h(ui.signinEmail)}</b>. ${Sync.backend.kind === 'mock' ? '(Test mode: the code is 000000.)' : 'You can also tap the link in that email.'}</p>
      <label class="field"><input name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="12345678" required autofocus class="amount" style="letter-spacing:.3em"></label>
      <button class="btn block">Sign in</button><button type="button" class="muted" style="margin-top:10px;font-size:13.5px;text-decoration:underline" data-a="changeEmail">Use a different email</button></form>`;
  return `<form class="card" data-f="signin" style="margin-bottom:16px"><div class="group-label" style="margin-top:0">Sign in to share and sync</div>
      <p class="muted" style="font-size:13.5px;margin-bottom:12px">Use your email. No password: we send you a code. New here? This creates your free account.</p>
      <label class="field"><input name="email" type="email" placeholder="name@email.com" required autocomplete="email"></label>
      <button class="btn block">Email me a code</button></form>`;
}
function pushSection() {
  if (!Sync.user) return '';
  const state = Sync.pushState;
  const text = state === 'enabled' ? 'Notifications are on for this device.' : state === 'blocked' ? 'Notifications are blocked in your browser settings.' : state === 'error' ? 'Couldn’t check notification settings. Try again.' : state === 'unavailable' ? 'Push notifications need a supported browser and server setup. On iPhone, install Plot on your Home Screen first.' : 'Get notifications about project invitations and changes, even when Plot is closed.';
  return `<div class="card" style="margin-bottom:16px"><div class="group-label" style="margin-top:0">Push notifications</div><p class="muted" style="font-size:13.5px;margin-bottom:12px">${h(text)}</p>${state === 'enabled' ? '<button class="btn ghost sm" data-a="disablePush">Turn off</button>' : state === 'disabled' || state === 'error' ? '<button class="btn soft sm" data-a="enablePush">Turn on notifications</button>' : ''}</div>`;
}
function sheetSettings() {
  const local = !Sync.user;
  return ['Settings', `${accountSection()}${pushSection()}<form data-f="settings"><label class="field"><span>Your name (shown to people you share with)</span><input name="name" value="${h(S.me?.name)}" placeholder="Elena" autocomplete="off"></label><button class="btn block">Save</button></form>
    <div class="group-label">Backup</div>
    <p class="muted" style="font-size:13.5px;margin-bottom:10px">${local ? 'Your projects are saved on this device only. Export a backup now and then, or to move to another device.' : 'Your projects are stored in your account. You can still download a copy.'}</p>
    <div class="menu-list"><button class="row" data-a="exportBackup">Export backup file</button>${local ? `<label class="row" style="cursor:pointer">Restore from backup…<input type="file" accept="application/json,.json" data-c="restore" hidden></label>` : ''}</div>
    <div class="group-label">Install on your phone</div>
    <p class="muted" style="font-size:13.5px">iPhone: open in Safari, tap Share, then “Add to Home Screen”. Android: open in Chrome, tap ⋮, then “Install app”.</p>
    ${Sync.user ? `<button class="btn ghost block signout" data-a="signOut">Sign out</button><p class="muted" style="font-size:12.5px;margin-top:8px;text-align:center">Signed in as ${h(Sync.user.email)}</p>` : ''}`];
}

function sheetDetails(p) {
  return [seesBudget(p) ? 'Date and budget' : 'Project details', `<form data-f="project">${projectFields(p)}</form>`];
}
function sheetPushPrompt() {
  return ['Turn on notifications?', `<p class="muted" style="margin-bottom:16px">Get a notification when you’re invited to a project or someone changes one you share, even when Plot is closed.</p>
    <button class="btn block" data-a="enablePush">Turn on notifications</button>
    <button class="btn ghost block" style="margin-top:10px" data-a="close">Not now</button>
    <p class="muted" style="font-size:12.5px;margin-top:10px">You can change this any time in Settings.</p>`];
}
// Asked once per account on each device, right after sign-in. iOS only shows its permission prompt after a tap.
function askPush() {
  if (!Sync.user || Sync.pushState !== 'disabled' || ui.sheet || !('Notification' in window) || Notification.permission !== 'default') return;
  const key = `planner.pushAsked.${Sync.user.id}`;
  if (localStorage.getItem(key)) return;
  localStorage.setItem(key, '1');
  openSheet('pushPrompt');
}

function sheetProjectMenu(p) {
  const owner = myRole(p) === 'owner';
  return [p.name, `<div class="group-label" style="margin-top:0">Export</div>
    <div class="menu-list"><button class="row" data-a="printReport"><div class="main"><div class="name">Full report (PDF)</div><div class="meta">${seesBudget(p) ? 'Every expense with vendor, currency, rate, paid and outstanding, plus tasks, shopping and guests' : 'Tasks, shopping and guests'}</div></div></button>
      <button class="row" data-a="printSummary"><div class="main"><div class="name">One-page summary (PDF)</div></div></button>
      ${seesBudget(p) ? '<button class="row" data-a="exportBudget"><div class="main"><div class="name">Budget spreadsheet (CSV)</div><div class="meta">Opens in Excel, Numbers or Google Sheets</div></div></button>' : ''}
      <button class="row" data-a="exportGuests"><div class="main"><div class="name">Guests spreadsheet (CSV)</div></div></button>
      <button class="row" data-a="exportProject"><div class="main"><div class="name">Project data (JSON)</div><div class="meta">Complete copy of this project for your records or another system</div></div></button></div>
    <p class="muted" style="font-size:12.5px;margin-top:10px">For PDFs, choose “Save as PDF” in the print dialog.</p>
    <div class="group-label">Danger zone</div>
    ${owner ? '<button class="btn danger block" data-a="deleteProject">Delete project</button><p class="muted" style="font-size:12.5px;margin-top:8px">Export a report first if you need the numbers later. Deleting removes it for everyone it’s shared with.</p>' : '<p class="muted" style="font-size:13.5px">Only the project owner can delete this project.</p>'}`];
}

function sheetImport() {
  return ['Import guests', `<form data-f="importGuests">
    <p class="muted" style="font-size:13.5px;margin-bottom:12px">Export your sheet from Excel or Google Sheets as CSV. Columns it understands: <b>name</b>, email, phone, group, plus one, status, table, dietary, notes. Without a header row, it reads name, contact, group.</p>
    <label class="dashed">Choose CSV file<input type="file" accept=".csv,text/csv,text/plain" data-c="csvFile"></label>
    <label class="field"><span>…or paste rows</span><textarea name="csv" rows="6" placeholder="name,email,group&#10;Camila Ortiz,camila@example.com,Press"></textarea></label>
    <button class="btn block">Import</button></form>`];
}

// ───────────────────────── actions ─────────────────────────
const A = {
  sheet: el => openSheet(el.dataset.s, el.dataset.id),
  close: () => closeSheet(),
  overlay: (el, ev) => { if (ev.target === el) closeSheet(); },
  budgetView: el => { ui.budgetView = el.dataset.v; render(); },
  taskFilter: el => { ui.taskFilter = el.dataset.v; render(); },
  taskView: el => { ui.taskView = el.dataset.v; render(); },
  guestFilter: el => { ui.guestFilter = el.dataset.v; render(); },
  checkinMode: () => { ui.checkin = !ui.checkin; ui.guestSearch = ''; render(); },
  signOut: async () => {
    if (!confirm('Sign out on this device?')) return;
    try { await Sync.disablePush().catch(() => {}); closeSheet(); await Sync.backend.signOut(); }
    catch (e) { toast('Couldn’t sign out: ' + e.message); }
  },
  changeEmail: () => { ui.signinEmail = ''; ui.sheet ? renderSheet() : render(); },
  refreshInvites: () => Sync.refreshInvitations(),
  enablePush: async el => {
    el.disabled = true;
    const prompt = ui.sheet?.type === 'pushPrompt', done = () => prompt ? closeSheet() : renderSheet();
    try { await Sync.enablePush(); done(); toast('Notifications enabled'); }
    catch (e) { await Sync.refreshPush(); done(); toast('Couldn’t enable notifications: ' + e.message); }
  },
  disablePush: async el => {
    el.disabled = true;
    try { await Sync.disablePush(); renderSheet(); toast('Notifications turned off'); }
    catch (e) { el.disabled = false; toast('Couldn’t turn off notifications: ' + e.message); }
  },
  acceptInvite: async el => {
    el.disabled = true;
    try { const pulled = await Sync.acceptInvite(el.dataset.pid, el.dataset.id); toast(pulled ? 'Invitation accepted' : 'Invitation accepted, but the project couldn’t load. Check your connection.'); }
    catch (e) { toast('Couldn’t accept invitation: ' + e.message); await Sync.refreshInvitations(); }
    finally { el.disabled = false; }
  },
  copyLink: async () => { try { await navigator.clipboard.writeText(appUrl()); toast('Link copied. They sign in with the email you added.'); } catch { prompt('Copy this link', appUrl()); } },
  toggleTask: el => toggleTask(el.dataset.id),
  toggleItem: el => {
    const p = proj(route().id), it = p.items.find(i => i.id === el.dataset.id);
    it.bought = !it.bought; if (seesBudget(p)) syncItemToBudget(p, it);
    log(p, `${it.bought ? 'bought' : 'unticked'} ${it.name}`); save(); render();
  },
  arrive: el => { const p = proj(route().id), g = p.guests.find(x => x.id === el.dataset.id); g.arrived = !g.arrived; save(); render(); },
  deleteExpense: el => {
    const p = proj(route().id), e = p.expenses.find(x => x.id === el.dataset.id);
    if (!confirm(`Delete “${e.name}”?`)) return;
    if (e.itemId) { const it = p.items.find(i => i.id === e.itemId); if (it) { it.expenseId = null; it.price = null; } }
    p.expenses = p.expenses.filter(x => x !== e); log(p, `deleted expense ${e.name}`, true); save(); closeSheet(); render();
  },
  deleteTask: el => { const p = proj(route().id); const x = p.tasks.find(t => t.id === el.dataset.id); if (!confirm(`Delete “${x.title}”?`)) return; p.tasks = p.tasks.filter(t => t !== x); save(); closeSheet(); render(); },
  deleteItem: el => {
    const p = proj(route().id), it = p.items.find(i => i.id === el.dataset.id);
    if (!confirm(`Delete “${it.name}” from the list?${seesBudget(p) ? '' : '\n\nAny linked budget entry will be kept.'}`)) return;
    if (seesBudget(p) && it.expenseId && confirm('Also remove it from the budget?\n\nOK = remove from budget too\nCancel = keep the budget line')) p.expenses = p.expenses.filter(e => e.id !== it.expenseId);
    else if (seesBudget(p) && it.expenseId) { const e = p.expenses.find(x => x.id === it.expenseId); if (e) e.itemId = null; }
    p.items = p.items.filter(i => i !== it); log(p, `removed ${it.name} from the list`); save(); closeSheet(); render();
  },
  deleteGuest: el => { const p = proj(route().id); const g = p.guests.find(x => x.id === el.dataset.id); if (!confirm(`Remove ${g.name}?`)) return; p.guests = p.guests.filter(x => x !== g); save(); closeSheet(); render(); },
  deleteProject: () => {
    const p = proj(route().id), shared = p.people.length > 1;
    if (!confirm(`Delete “${p.name}” and everything in it${shared ? ' for everyone it’s shared with' : ''}? This can’t be undone.\n\nTip: export a full report first if you need the numbers.`)) return;
    S.projects = S.projects.filter(x => x !== p); save(); closeSheet(); go('#/'); toast(`“${p.name}” deleted`);
  },
  clearSamples: () => { if (!confirm('Remove the sample projects?')) return; S.projects = S.projects.filter(p => !p.sample); save(); render(); },
  viewReceipt: async () => {
    const p = proj(route().id), e = p.expenses.find(x => x.id === ui.sheet.id), r0 = draftReceipt || e?.receipt; if (!r0) return;
    if (!seesBudget(p)) return toast('Budget is private');
    let r = r0;
    if (!r.data && r.path) { try { r = { ...r, data: await Sync.backend.receiptUrl(r.path) }; } catch { return toast('Couldn’t load the receipt. Are you online?'); } }
    if (!r.data) return toast('This receipt is still uploading from another device');
    const lb = document.createElement('div'); lb.className = 'lightbox'; lb.innerHTML = r.type.startsWith('image/') ? `<img src="${r.data}" alt="Receipt">` : `<iframe src="${r.data}" title="Receipt"></iframe>`;
    lb.onclick = () => lb.remove(); document.body.append(lb);
  },
  removeReceipt: () => { draftReceipt = null; $('#receiptBox').innerHTML = receiptBox(null); },
  exportBudget: () => {
    const p = proj(route().id);
    if (!seesBudget(p)) return toast('Budget is private');
    const rows = [['Item', 'Category', 'Vendor', 'Amount', 'Currency', 'Rate', 'Rate date', `Total (${p.currency})`, `Paid (${p.currency})`, 'Status', 'Due', 'Notes']];
    for (const e of p.expenses) rows.push([e.name, e.category, e.vendor, e.amount, e.currency, e.rate, e.rateDate, (expTotal(e) ?? 0).toFixed(2), expPaid(e).toFixed(2), STATUS[e.status], e.due, e.notes]);
    const b = budgetOf(p); rows.push([], ['Total budget', '', '', '', '', '', '', p.budget], ['Spent', '', '', '', '', '', '', b.spent.toFixed(2)], ['Committed', '', '', '', '', '', '', b.committed.toFixed(2)], ['Remaining', '', '', '', '', '', '', b.remaining.toFixed(2)]);
    download(`${p.name} budget.csv`, toCSV(rows));
  },
  exportGuests: () => {
    const p = proj(route().id);
    const rows = [['Name', 'Email or phone', 'Group', 'Plus one', 'Status', 'Table', 'Dietary', 'Notes', 'Arrived']];
    for (const g of p.guests) rows.push([g.name, g.contact, g.group, g.plusOne ? 'Yes' : 'No', GSTATUS[g.status], g.table, g.dietary, g.notes, g.arrived ? 'Yes' : '']);
    download(`${p.name} guests.csv`, toCSV(rows));
  },
  printSummary: () => printSummary(proj(route().id)),
  printReport: () => printReport(proj(route().id)),
  exportProject: () => {
    const p = proj(route().id), copy = projectForExport(p);
    const b = seesBudget(p) ? budgetOf(p) : null;
    const out = { format: 'plot-project', version: 1, exportedAt: new Date().toISOString(), ...(b ? { totals: { currency: p.currency, budget: p.budget, spent: +b.spent.toFixed(2), committed: +b.committed.toFixed(2), quoted: +b.quoted.toFixed(2), remaining: +b.remaining.toFixed(2) } } : {}), project: copy };
    download(`${p.name} ${today()}.json`, JSON.stringify(out, null, 2), 'application/json');
  },
  exportBackup: () => download(`planner-backup-${today()}.json`, JSON.stringify({ ...S, projects: S.projects.map(projectForExport) }), 'application/json'),
};

function toggleTask(id) {
  const p = proj(route().id), x = p.tasks.find(t => t.id === id);
  if (!guard(p)) return render();
  x.status = x.status === 'done' ? 'todo' : 'done';
  if (x.status === 'done') log(p, `completed “${x.title}”`);
  save(); render();
}

const C = { // change handlers
  guestStatus: el => { const p = proj(route().id), g = p.guests.find(x => x.id === el.dataset.id), old = g.status; g.status = el.value; if (old === 'notsent' && g.status !== 'notsent' && !g.sentAt) g.sentAt = today(); log(p, `set ${g.name} to ${GSTATUS[g.status]}`); save(); render(); },
  guestGroup: el => { ui.guestGroup = el.value; render(); },
  byStore: el => { ui.byStore = el.checked; render(); },
  personRole: el => {
    const p = proj(route().id), x = person(p, el.dataset.id);
    if (el.value === 'remove') { if (confirm(`Remove ${x.name} from this project?`)) { p.people = p.people.filter(y => y !== x); p.tasks.forEach(t => { if (t.assignee === x.id) t.assignee = ''; }); log(p, `removed ${x.name}`); } }
    else { x.role = el.value; log(p, `changed ${x.name} to ${el.value === 'editor' ? 'can edit' : 'can view'}`); }
    save(); render();
  },
  personBudget: el => { const p = proj(route().id), x = person(p, el.dataset.id); x.seesBudget = el.checked; save(); toast(el.checked ? `${x.name} can see the budget` : `Budget hidden from ${x.name}`); },
  curOther: el => {
    if (!el.value) return;
    const wrap = el.closest('.cur-chips');
    $$('input[name=currency]', wrap).forEach(r => { r.checked = false; if (r.hidden) r.remove(); });
    wrap.insertAdjacentHTML('beforeend', `<input type="radio" name="currency" value="${el.value}" checked hidden>`);
    updateConv();
  },
  category: el => {
    if (el.value !== '__new') return;
    const n = prompt('New category name')?.trim(); const p = proj(route().id);
    if (n) { p.cats = [...new Set([...(p.cats || DEFAULT_CATS), n])]; save(); el.insertAdjacentHTML('afterbegin', `<option selected>${h(n)}</option>`); el.value = n; }
    else el.selectedIndex = 0;
  },
  receipt: async el => {
    const f = el.files[0]; if (!f) return;
    try { draftReceipt = await compressFile(f); $('#receiptBox').innerHTML = receiptBox(draftReceipt); }
    catch (err) { toast(err.message || 'Could not read that file'); }
  },
  csvFile: async el => { const f = el.files[0]; if (f) $('form[data-f=importGuests] textarea').value = await f.text(); },
  restore: async el => {
    const f = el.files[0]; if (!f) return;
    try { const d = JSON.parse(await f.text()); if (!d.projects) throw 0; if (!confirm(`Replace everything on this device with the backup (${d.projects.length} projects)?`)) return; S = d; S.rates ||= {}; save(); closeSheet(); go('#/'); toast('Backup restored'); }
    catch { toast('That file isn’t a planner backup'); }
  },
};

// ───────────────────────── form submits ─────────────────────────
const F = {
  async expense(f, p) {
    if (!seesBudget(p)) return toast('Budget is private');
    const id = ui.sheet.id, old = p.expenses.find(x => x.id === id);
    const fd = new FormData(f);
    const amount = old?.itemId ? old.amount : num(fd.get('amount'));
    if (amount == null) return toast('Enter an amount');
    const currency = old?.itemId ? old.currency : (fd.get('currency') || p.currency);
    const status = old?.itemId ? old.status : fd.get('status');
    const e = old || { id: uid(), created: Date.now() };
    const amountChanged = !old || old.amount !== amount || old.currency !== currency;
    const nowPaid = status === 'paid' && old?.status !== 'paid';
    Object.assign(e, { name: fd.get('name').trim(), amount, currency, status, category: fd.get('category') === '__new' ? '' : fd.get('category'), due: fd.get('due') || null, vendor: fd.get('vendor').trim(), notes: fd.get('notes').trim(), paidSoFar: status === 'deposit' ? num(fd.get('paidSoFar')) : null });
    // Rate locking: lock on entry; refresh to the payment-day rate when marked paid.
    if (currency === p.currency) { e.rate = 1; e.rateDate = today(); e.baseOverride = null; }
    else if (amountChanged || nowPaid || e.rate == null) {
      const r = await getRate(currency, p.currency);
      e.rate = r ? r.rate : null; e.rateDate = today();
    }
    if (status === 'paid' && currency !== p.currency) e.baseOverride = num(fd.get('baseOverride')); else e.baseOverride = null;
    if (nowPaid) e.paidDate = today();
    if (draftReceipt !== undefined) e.receipt = draftReceipt;
    if (!old) { p.expenses.push(e); log(p, `added ${e.name}`, true); }
    else log(p, nowPaid ? `marked ${e.name} as paid` : `updated ${e.name}`, true);
    afterSave(p);
  },
  task(f, p) {
    const fd = new FormData(f), id = ui.sheet.id, old = p.tasks.find(t => t.id === id);
    const x = old || { id: uid(), created: Date.now() };
    Object.assign(x, { title: fd.get('title').trim(), due: fd.get('due') || null, assignee: fd.get('assignee'), priority: fd.get('priority'), status: fd.get('status'), link: fd.get('link'), notes: fd.get('notes').trim() });
    if (!old) { p.tasks.push(x); log(p, `added task “${x.title}”${x.assignee && x.assignee !== meId(p) ? ' for ' + personName(p, x.assignee) : ''}`); }
    afterSave(p);
  },
  async item(f, p) {
    const fd = new FormData(f), id = ui.sheet.id, old = p.items.find(i => i.id === id);
    const it = old || { id: uid() };
    const budget = seesBudget(p), price = budget ? num(fd.get('price')) : null, currency = budget ? (fd.get('currency') || p.currency) : null;
    const curChanged = budget && (!old || old.price !== price || old.currency !== currency);
    Object.assign(it, { name: fd.get('name').trim(), qty: fd.get('qty').trim(), store: fd.get('store').trim(), link: fd.get('link').trim(), who: fd.get('who'), bought: fd.get('bought') === 'on' });
    if (budget) {
      Object.assign(it, { category: fd.get('category') === '__new' ? 'Supplies' : fd.get('category'), price, currency });
      if (price > 0 && currency !== p.currency && (curChanged || it.rate == null)) { const r = await getRate(currency, p.currency); it.rate = r?.rate ?? null; }
      else if (currency === p.currency) it.rate = 1;
    }
    const e = budget && it.expenseId && p.expenses.find(x => x.id === it.expenseId);
    if (e && curChanged) e.rate = null; // force relock below
    if (!old) { p.items.push(it); log(p, `added ${it.name} to the list`); }
    if (budget) syncItemToBudget(p, it);
    if (e && e.rate == null) e.rate = it.rate;
    afterSave(p);
  },
  guest(f, p) {
    const fd = new FormData(f), id = ui.sheet.id, old = p.guests.find(g => g.id === id);
    const g = old || { id: uid(), arrived: false, sentAt: null };
    Object.assign(g, { name: fd.get('name').trim(), contact: fd.get('contact').trim(), group: fd.get('group').trim(), status: fd.get('status'), plusOne: fd.get('plusOne') === 'on', table: fd.get('table').trim(), dietary: fd.get('dietary').trim(), notes: fd.get('notes').trim() });
    if (g.status !== 'notsent' && !g.sentAt) g.sentAt = today();
    if (!old) { p.guests.push(g); log(p, `added guest ${g.name}`); }
    afterSave(p);
  },
  newProject(f) {
    const fd = new FormData(f), t = TEMPLATES[fd.get('tpl')], date = fd.get('date') || null, cur = fd.get('currency');
    const p = { id: uid(), name: fd.get('name').trim(), date, budget: num(fd.get('budget')) || 0, currency: cur, cats: [...new Set([...t.cats, ...DEFAULT_CATS])],
      owner: Sync.user?.id, people: [Sync.user ? { id: 'm_' + uid(), name: S.me?.name || Sync.user.email.split('@')[0], email: Sync.user.email, role: 'owner', seesBudget: true, userId: Sync.user.id } : { id: 'me', name: 'You', role: 'owner', seesBudget: true }], expenses: [], tasks: [], items: [], guests: [], activity: [] };
    const base = date || addDays(today(), 60);
    for (const [title, off, priority] of t.tasks) { let due = addDays(base, off); if (due < today()) due = today(); p.tasks.push({ id: uid(), title, due, priority, status: 'todo', assignee: p.people[0].id, notes: '', created: Date.now() }); }
    for (const [name, qty, store] of t.items) p.items.push({ id: uid(), name, qty, store, link: '', price: null, currency: cur, who: '', bought: false, category: t.cats.includes('Supplies') ? 'Supplies' : (t.cats[0] || 'Supplies') });
    log(p, `created the project${fd.get('tpl') !== 'blank' ? ' from the ' + t.label + ' template' : ''}`);
    S.projects.push(p); save(); closeSheet(); go(`#/p/${p.id}/budget`);
  },
  person(f, p) {
    const fd = new FormData(f), name = fd.get('name').trim(), email = fd.get('email').trim().toLowerCase(); if (!name) return;
    if (email && p.people.some(x => x.email?.toLowerCase() === email)) return toast(`${email} is already on this project`);
    const x = { id: 'm_' + uid(), name, email, role: fd.get('role'), seesBudget: false };
    p.people.push(x); log(p, `invited ${name}`); save(); render();
    if (Sync.user && email) { toast(`${name} added. Opening your email to send the invite…`); setTimeout(() => { location.href = inviteMail(p, x); }, 600); }
    else toast(`${name} added`);
  },
  async signin(f) {
    const email = new FormData(f).get('email').trim().toLowerCase();
    try { await Sync.backend.sendCode(email); ui.signinEmail = email; ui.sheet ? renderSheet() : render(); }
    catch (e) { toast(/rate|seconds/i.test(e.message) ? 'Please wait a minute before asking for another code' : 'Couldn’t send the code: ' + e.message); }
  },
  async verify(f) {
    const code = new FormData(f).get('code').replace(/\s/g, '');
    try { await Sync.backend.verifyCode(ui.signinEmail, code); ui.signinEmail = ''; closeSheet(); toast('Signed in'); }
    catch (e) { toast(/expired|invalid|wrong/i.test(e.message) ? 'That code didn’t work. Check it or ask for a new one.' : e.message); }
  },
  async project(f, p) {
    const fd = new FormData(f), budget = seesBudget(p), cur = budget ? fd.get('currency') : p.currency, oldCur = p.currency;
    Object.assign(p, { name: fd.get('name').trim(), date: fd.get('date') || null });
    if (budget) p.budget = num(fd.get('budget')) || 0;
    if (budget && cur !== oldCur) {
      p.currency = cur; toast('Converting to ' + cur + '…');
      for (const e of p.expenses) { const r = await getRate(e.currency, cur, e.rateDate || today()); e.rate = r?.rate ?? null; e.baseOverride = null; }
      for (const it of p.items) { const r = await getRate(it.currency, cur); it.rate = r?.rate ?? null; }
    }
    log(p, 'updated project settings'); save(); if (ui.sheet?.type === 'details') closeSheet(); render(); toast('Saved');
  },
  async settings(f) {
    const name = new FormData(f).get('name').trim(); S.me = { name };
    if (Sync.user) { for (const p of S.projects) { const x = person(p, meId(p)); if (x) x.name = name; } try { await Sync.backend.setName(name); } catch {} }
    save(); closeSheet(); render(); toast('Saved');
  },
  importGuests(f, p) {
    const rows = parseCSV(f.csv.value.trim()).filter(r => r.some(c => c.trim()));
    if (!rows.length) return toast('Nothing to import');
    const hdr = rows[0].map(c => c.toLowerCase().trim());
    const has = hdr.includes('name');
    const col = k => hdr.findIndex(c => c.includes(k));
    const idx = has ? { name: col('name'), email: col('mail'), phone: col('phone'), group: col('group'), plus: col('plus'), status: col('status'), table: col('table'), diet: col('diet'), notes: col('note') } : { name: 0, email: 1, group: 2 };
    const get = (r, k) => idx[k] != null && idx[k] >= 0 ? (r[idx[k]] || '').trim() : '';
    const stMap = s => { s = s.toLowerCase(); return s.startsWith('conf') || s === 'yes' ? 'confirmed' : s.startsWith('pend') || s.startsWith('sent') ? 'pending' : s.startsWith('may') ? 'maybe' : s.startsWith('dec') || s === 'no' ? 'declined' : 'notsent'; };
    let n = 0;
    for (const r of has ? rows.slice(1) : rows) {
      const name = get(r, 'name'); if (!name) continue;
      const status = stMap(get(r, 'status'));
      p.guests.push({ id: uid(), name, contact: [get(r, 'email'), get(r, 'phone')].filter(Boolean).join(' · '), group: get(r, 'group'), plusOne: /^(y|yes|1|true|\+1)$/i.test(get(r, 'plus')), status, sentAt: status === 'notsent' ? null : today(), table: get(r, 'table'), dietary: get(r, 'diet'), notes: get(r, 'notes'), arrived: false });
      n++;
    }
    log(p, `imported ${n} guests`); save(); closeSheet(); render(); toast(`Imported ${n} guest${n === 1 ? '' : 's'}`);
  },
};
function afterSave(p) {
  save(); closeSheet(); render();
  const b = budgetOf(p);
  if (seesBudget(p) && p.budget > 0 && b.remaining < 0) toast(`Heads up: ${money(-b.remaining, p.currency)} over budget`);
}

// ───────────────────────── files, csv, print ─────────────────────────
const readAs = (file, how) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r[how](file); });
async function compressFile(file) {
  if (!file.type.startsWith('image/')) {
    if (file.size > 800 * 1024) throw new Error('PDF is over 800 KB. Snap a photo instead.');
    return { type: file.type || 'application/pdf', name: file.name, data: await readAs(file, 'readAsDataURL') };
  }
  const url = await readAs(file, 'readAsDataURL');
  const img = new Image(); await new Promise((r, j) => { img.onload = r; img.onerror = () => j(new Error('Could not read that image')); img.src = url; });
  const s = Math.min(1, 1200 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return { type: 'image/jpeg', name: file.name, data: c.toDataURL('image/jpeg', 0.72) };
}
const toCSV = rows => '﻿' + rows.map(r => r.map(v => { v = String(v ?? ''); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(',')).join('\r\n');
function projectForExport(p) {
  if (seesBudget(p)) return p;
  const copy = { ...p, expenses: [], items: p.items.map(i => ({ ...i })), activity: p.activity.filter(a => a.budgetPrivate === false) };
  delete copy.budget;
  for (const item of copy.items) { delete item.price; delete item.rate; delete item.expenseId; }
  return copy;
}
function download(name, text, type = 'text/csv') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' })); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function parseCSV(t) {
  const sep = (t.split('\n')[0].match(/;/g) || []).length > (t.split('\n')[0].match(/,/g) || []).length ? ';' : t.includes('\t') && !t.includes(',') ? '\t' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  row.push(cur); rows.push(row); return rows;
}
function printSummary(p) {
  const budget = seesBudget(p), b = budget ? budgetOf(p) : null, t = today();
  const open = p.tasks.filter(x => x.status !== 'done').sort((a, c) => (a.due || '9').localeCompare(c.due || '9'));
  const c = k => p.guests.filter(g => g.status === k).length;
  const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print the summary');
  w.document.write(`<!doctype html><title>${h(p.name)} summary</title><style>body{font:13px/1.45 -apple-system,"Segoe UI",sans-serif;color:#16211c;max-width:720px;margin:32px auto;padding:0 20px}h1{font-size:24px;margin:0}h2{font-size:15px;margin:22px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:4px 6px;border-bottom:1px solid #eee}td.r,th.r{text-align:right}.k{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.k div{border:1px solid #ddd;border-radius:8px;padding:8px}.k b{display:block;font-size:18px}@media print{body{margin:0}}</style>
    <h1>${h(p.name)}</h1><p>${p.date ? fmtLong(p.date) : ''} · Summary as of ${fmtShort(t)}</p>
    ${budget ? `<h2>Budget (${p.currency})</h2><div class="k"><div>Total<b>${money(p.budget, p.currency)}</b></div><div>Spent<b>${money(b.spent, p.currency)}</b></div><div>Committed<b>${money(b.committed, p.currency)}</b></div><div>Remaining<b>${money(b.remaining, p.currency)}</b></div></div>
    <table style="margin-top:10px"><tr><th>Item</th><th>Category</th><th>Status</th><th class="r">Amount</th></tr>${p.expenses.map(e => `<tr><td>${h(e.name)}</td><td>${h(e.category)}</td><td>${STATUS[e.status]}</td><td class="r">${money(expTotal(e), p.currency)}</td></tr>`).join('')}</table>` : ''}
    <h2>Open tasks</h2><table>${open.map(x => `<tr><td>${h(x.title)}</td><td>${h(personName(p, x.assignee))}</td><td class="r">${x.due ? fmtShort(x.due) : ''}</td></tr>`).join('') || '<tr><td>None</td></tr>'}</table>
    <h2>Guests</h2><p>${c('confirmed')} confirmed · ${c('pending') + c('maybe')} pending · ${c('declined')} declined · ${c('notsent')} not sent</p>
    <script>onload=()=>print()<\/script>`);
  w.document.close();
}

// Detailed report for accounting and records; the browser's print dialog saves it as a PDF.
function printReport(p) {
  const t = today(), cur = p.currency, m = n => money(n, cur, true), budget = seesBudget(p), b = budget ? budgetOf(p) : null;
  const exps = [...p.expenses].sort((a, c) => (a.category || '').localeCompare(c.category || '') || a.name.localeCompare(c.name));
  const byCat = {};
  for (const e of exps) { const k = e.category || 'Other', x = byCat[k] ||= { total: 0, paid: 0, quoted: 0, n: 0 }; if (e.status === 'quoted') x.quoted += expTotal(e) ?? 0; else { x.total += expTotal(e) ?? 0; x.paid += expPaid(e); } x.n++; }
  const sum = (arr, f) => arr.reduce((s, e) => s + f(e), 0), counted = exps.filter(e => e.status !== 'quoted');
  const done = p.tasks.filter(x => x.status === 'done').length;
  const cnt = k => p.guests.filter(g => g.status === k).length;
  const people = p.people.map(x => `${h(x.name)} (${x.role})`).join(', ');
  const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to create the report');
  w.document.write(`<!doctype html><title>${h(p.name)} report ${t}</title><style>
    body{font:11.5px/1.45 -apple-system,"Segoe UI",sans-serif;color:#16211c;max-width:960px;margin:28px auto;padding:0 20px}
    h1{font-size:22px;margin:0}h2{font-size:14px;margin:22px 0 8px;border-bottom:1.5px solid #16211c;padding-bottom:3px;break-after:avoid}
    table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:4px 5px;border-bottom:1px solid #e4e4e4;vertical-align:top}th{font-size:10.5px;text-transform:uppercase;color:#555}
    .r{text-align:right;white-space:nowrap}tfoot td{font-weight:700;border-top:1.5px solid #16211c}.muted{color:#666}
    .k{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}.k div{border:1px solid #ddd;border-radius:6px;padding:7px}.k b{display:block;font-size:15px}
    tr{break-inside:avoid}@page{size:A4 landscape;margin:14mm}@media print{body{margin:0;max-width:none}}</style>
    <h1>${h(p.name)}</h1>
    <p class="muted">${p.date ? 'Event date ' + fmtLong(p.date) + ' · ' : ''}Report generated ${new Date().toLocaleString('en-US')} by ${h(me())}${budget ? ` · Base currency ${cur}` : ''}<br>People: ${people || '—'}</p>
    ${budget ? `<h2>Budget summary (${cur})</h2>
    <div class="k"><div>Budget<b>${m(p.budget)}</b></div><div>Spent (paid)<b>${m(b.spent)}</b></div><div>Committed (owed)<b>${m(b.committed)}</b></div><div>Quoted (not counted)<b>${m(b.quoted)}</b></div><div>Remaining<b>${m(b.remaining)}</b></div></div>
    ${b.pending ? `<p class="muted">${b.pending} expense${b.pending > 1 ? 's have' : ' has'} no exchange rate yet and ${b.pending > 1 ? 'are' : 'is'} not included in the totals.</p>` : ''}
    <h2>By category</h2><table><thead><tr><th>Category</th><th class="r">Items</th><th class="r">Quoted</th><th class="r">Total</th><th class="r">Paid</th><th class="r">Outstanding</th></tr></thead><tbody>
    ${Object.entries(byCat).map(([k, x]) => `<tr><td>${h(k)}</td><td class="r">${x.n}</td><td class="r">${x.quoted ? m(x.quoted) : ''}</td><td class="r">${m(x.total)}</td><td class="r">${m(x.paid)}</td><td class="r">${m(x.total - x.paid)}</td></tr>`).join('') || '<tr><td colspan="6">No expenses</td></tr>'}</tbody></table>
    <h2>Expense ledger</h2><table><thead><tr><th>Item</th><th>Category</th><th>Vendor</th><th>Status</th><th>Due</th><th class="r">Original</th><th class="r">Rate</th><th class="r">Total ${cur}</th><th class="r">Paid ${cur}</th><th class="r">Outstanding</th><th>Receipt</th><th>Notes</th></tr></thead><tbody>
    ${exps.map(e => { const tot = expTotal(e), paid = expPaid(e); return `<tr><td>${h(e.name)}</td><td>${h(e.category)}</td><td>${h(e.vendor)}</td><td>${STATUS[e.status] || ''}</td><td>${e.due ? fmtShort(e.due) : ''}</td>
      <td class="r">${money(e.amount, e.currency, true)}</td><td class="r">${e.currency === cur ? '' : e.baseOverride != null ? 'bank amount' : e.rate != null ? `${(+e.rate).toFixed(4)}${e.rateDate ? `<br><span class="muted">${e.rateDate}</span>` : ''}` : 'pending'}</td>
      <td class="r">${tot == null ? '—' : m(tot)}</td><td class="r">${m(paid)}</td><td class="r">${e.status === 'quoted' || tot == null ? '—' : m(tot - paid)}</td><td>${e.receipt ? 'Yes' : ''}</td><td>${h(e.notes)}</td></tr>`; }).join('') || '<tr><td colspan="12">No expenses</td></tr>'}</tbody>
    ${exps.length ? `<tfoot><tr><td colspan="7">Totals (excluding quotes)</td><td class="r">${m(sum(counted, e => expTotal(e) ?? 0))}</td><td class="r">${m(sum(counted, expPaid))}</td><td class="r">${m(sum(counted, e => (expTotal(e) ?? 0) - expPaid(e)))}</td><td colspan="2"></td></tr></tfoot>` : ''}</table>` : ''}
    <h2>Shopping list</h2><table><thead><tr><th>Item</th><th>Qty</th><th>Store</th><th>Who</th><th class="r">Price</th><th>Bought</th></tr></thead><tbody>
    ${p.items.map(i => `<tr><td>${h(i.name)}</td><td>${h(i.qty)}</td><td>${h(i.store)}</td><td>${h(personName(p, i.who))}</td><td class="r">${i.price != null && budget ? money(i.price, i.currency || cur, true) : ''}</td><td>${i.bought ? 'Yes' : ''}</td></tr>`).join('') || '<tr><td colspan="6">No items</td></tr>'}</tbody></table>
    <h2>Tasks (${done} of ${p.tasks.length} done)</h2><table><thead><tr><th>Task</th><th>Status</th><th>Priority</th><th>Assigned to</th><th>Due</th></tr></thead><tbody>
    ${[...p.tasks].sort((a, c) => (a.due || '9').localeCompare(c.due || '9')).map(x => `<tr><td>${h(x.title)}</td><td>${TSTATUS[x.status] || ''}</td><td>${PRIORITY[x.priority] || ''}</td><td>${h(personName(p, x.assignee))}</td><td>${x.due ? fmtShort(x.due) : ''}</td></tr>`).join('') || '<tr><td colspan="5">No tasks</td></tr>'}</tbody></table>
    <h2>Guests</h2><p>${p.guests.length} invited · ${cnt('confirmed')} confirmed · ${cnt('pending') + cnt('maybe')} pending · ${cnt('declined')} declined · ${cnt('notsent')} not sent · ${p.guests.filter(g => g.arrived).length} arrived</p>
    <script>onload=()=>print()<\/script>`);
  w.document.close();
}

// ───────────────────────── gestures ─────────────────────────
function bindSwipes() {
  $$('.swipe-wrap .row').forEach(row => {
    let x0, y0, dx = 0, active = false;
    row.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; active = false; }, { passive: true });
    row.addEventListener('touchmove', e => {
      const ddx = e.touches[0].clientX - x0, ddy = e.touches[0].clientY - y0;
      if (!active && Math.abs(ddx) > 10 && Math.abs(ddx) > Math.abs(ddy)) active = true;
      if (active) { dx = Math.max(0, Math.min(140, ddx)); row.classList.add('dragging'); row.style.transform = `translateX(${dx}px)`; }
    }, { passive: true });
    row.addEventListener('touchend', () => {
      row.classList.remove('dragging'); row.style.transform = '';
      if (active && dx > 80) toggleTask(row.dataset.task);
    });
  });
}
function bindBoard() {
  $$('.board .row[draggable]').forEach(c => c.addEventListener('dragstart', e => e.dataTransfer.setData('text/plain', c.dataset.task)));
  $$('.board .col').forEach(col => {
    col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('over'); });
    col.addEventListener('dragleave', () => col.classList.remove('over'));
    col.addEventListener('drop', e => {
      e.preventDefault(); const p = proj(route().id), x = p.tasks.find(t => t.id === e.dataTransfer.getData('text/plain'));
      if (!guard(p)) return render();
      if (x && x.status !== col.dataset.col) { x.status = col.dataset.col; log(p, `moved “${x.title}” to ${TSTATUS[x.status]}`); save(); }
      render();
    });
  });
}

let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }

// ───────────────────────── wiring ─────────────────────────
// What viewers can't do, and what only owners can do (the database enforces the same rules).
const EDIT_ACTIONS = new Set(['toggleTask', 'toggleItem', 'arrive', 'deleteExpense', 'deleteTask', 'deleteItem', 'deleteGuest', 'deleteProject', 'removeReceipt', 'checkinMode']);
const EDIT_CHANGES = new Set(['guestStatus', 'personRole', 'personBudget', 'receipt', 'csvFile']);
const PROJECT_FORMS = new Set(['expense', 'task', 'item', 'guest', 'importGuests', 'project', 'person']);
document.addEventListener('click', e => {
  const el = e.target.closest('[data-a]'); if (!el) return;
  const fn = A[el.dataset.a]; if (!fn) return;
  if (el.dataset.a === 'overlay' && e.target !== el) return; // clicks inside the sheet behave normally
  const r = route(), p = r.view === 'project' ? proj(r.id) : null;
  if (p && EDIT_ACTIONS.has(el.dataset.a) && !guard(p, el.dataset.a === 'deleteProject')) { e.preventDefault(); return; }
  if (el.tagName !== 'A') e.preventDefault();
  fn(el, e);
});
document.addEventListener('change', e => {
  const el = e.target.closest('[data-c]'), r = route(), p = r.view === 'project' ? proj(r.id) : null;
  if (el && p && EDIT_CHANGES.has(el.dataset.c) && !guard(p, el.dataset.c.startsWith('person'))) { render(); return; }
  if (el && C[el.dataset.c]) C[el.dataset.c](el, e); if (e.target.name === 'currency') updateConv(); });
document.addEventListener('input', e => {
  if (e.target.dataset.i === 'guestSearch') { ui.guestSearch = e.target.value; render(); }
  if (e.target.form?.dataset.f === 'expense' && e.target.name === 'amount') updateConv();
});
document.addEventListener('submit', async e => {
  const f = e.target.closest('form[data-f]'); if (!f) return;
  e.preventDefault();
  const r = route(), p = r.view === 'project' ? proj(r.id) : null;
  if (p && PROJECT_FORMS.has(f.dataset.f) && !guard(p, f.dataset.f === 'person')) return;
  const btn = f.querySelector('button:not([type=button])'); if (btn) btn.disabled = true;
  try { await F[f.dataset.f](f, proj(route().id)); } finally { if (btn) btn.disabled = false; }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.sheet) closeSheet(); });
addEventListener('hashchange', () => { closeSheet(); ui.checkin = false; ui.guestSearch = ''; render(); scrollTo(0, 0); });
addEventListener('online', resolvePendingRates);

render();
Sync.init();
resolvePendingRates();
// Lock today's real EUR rate into the sample florals line so the demo shows live data.
if (S.projects.some(p => p.sample && p.expenses.some(e => e.currency === 'EUR' && !e.liveChecked))) {
  getRate('EUR', 'USD').then(r => { if (!r || r.stale) return; for (const p of S.projects) for (const e of p.expenses) if (p.sample && e.currency === 'EUR' && !e.liveChecked) { e.rate = r.rate; e.liveChecked = true; } save(); render(); });
}
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) navigator.serviceWorker.register('sw.js').catch(() => {});
