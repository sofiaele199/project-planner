'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function app() {
  const project = {
    id: 'p', owner: 'owner', name: 'Test project', date: null, budget: 123456, currency: 'USD',
    people: [
      { id: 'owner', userId: 'owner', name: 'Owner', role: 'owner', seesBudget: true },
      { id: 'viewer', userId: 'viewer', name: 'Viewer', role: 'viewer', seesBudget: false },
    ],
    expenses: [{ id: 'e', name: 'Private venue', category: 'Venue', amount: 987.65, currency: 'USD', rate: 1, status: 'unpaid' }],
    items: [{ id: 'i', name: 'Chairs', qty: '5', price: 987.65, currency: 'USD', rate: 1, expenseId: 'e' }],
    tasks: [{ id: 't', title: 'Arrange chairs', status: 'todo' }],
    guests: [{ id: 'g', status: 'confirmed' }], activity: [
      { id: 'private', who: 'Owner', text: 'Private expense activity', budgetPrivate: true, at: 1 },
      { id: 'legacy', who: 'Owner', text: 'Legacy expense activity', at: 2 },
      { id: 'public', who: 'Owner', text: 'Shared task activity', budgetPrivate: false, at: 3 },
    ],
  };
  const shared = JSON.parse(JSON.stringify(project));
  shared.id = 'shared';
  shared.budget = 222222;
  shared.people[1].seesBudget = true;
  const state = { me: { name: 'Viewer' }, projects: [project, shared], rates: {} };
  const sync = { user: { id: 'viewer', email: 'viewer@example.test' }, cachedSession: () => state };
  const reports = [], downloads = [], messages = [];
  const context = vm.createContext({
    Sync: sync, document: { addEventListener() {} }, addEventListener() {},
    location: { hash: '#/p/p/tasks' }, navigator: {},
    window: { open: () => ({ document: { write: html => reports.push(html), close() {} } }) },
    FormData: class { constructor(values) { this.values = values; } get(key) { return this.values[key] ?? null; } },
    reports, downloads, messages, setTimeout: () => 0, clearTimeout() {},
  });
  const source = fs.readFileSync('app.js', 'utf8');
  const boot = source.lastIndexOf('\nrender();\nSync.init();');
  assert.notEqual(boot, -1);
  vm.runInContext(source.slice(0, boot) + `
    download = (name, text) => downloads.push({ name, text });
    toast = message => messages.push(message);
    save = () => {};
    render = () => {};
    afterSave = () => {};
    globalThis.actions = A;
    globalThis.forms = F;
    globalThis.summary = printSummary;
    globalThis.report = printReport;
    globalThis.buy = tabBuy;
    globalThis.people = tabPeople;
    globalThis.itemSheet = sheetItem;
    globalThis.remindersForTest = reminders;
    globalThis.stats = weekStats;
    globalThis.editItem = id => { ui.sheet = { type: 'item', id }; };
  `, context);
  return { project, sync, actions: context.actions, forms: context.forms, summary: context.summary, report: context.report,
    buy: context.buy, people: context.people, itemSheet: context.itemSheet, reminders: context.remindersForTest,
    stats: context.stats, editItem: context.editItem, reports, downloads, messages };
}

test('PDF reports omit budget details for members without budget access', () => {
  const { project, summary, report, reports } = app();
  summary(project);
  report(project);
  for (const html of reports) {
    assert.doesNotMatch(html, /123,456|987\.65|Private venue|Expense ledger|<h2>Budget/);
    assert.match(html, /Arrange chairs/);
  }
  assert.match(reports[1], /Chairs/);
});

test('project and backup exports redact restricted financial data without changing the project', () => {
  const { project, actions, downloads, messages } = app();
  actions.exportProject();
  actions.exportBackup();
  const exported = JSON.parse(downloads[0].text);
  const backup = JSON.parse(downloads[1].text);
  for (const result of [exported.project, backup.projects[0]]) {
    assert.equal('budget' in result, false);
    assert.deepEqual(result.expenses, []);
    assert.equal(result.items[0].name, 'Chairs');
    for (const field of ['price', 'rate', 'expenseId']) assert.equal(field in result.items[0], false);
    assert.deepEqual(result.activity.map(a => a.id), ['public']);
  }
  assert.equal('totals' in exported, false);
  assert.equal(backup.projects[1].budget, 222222);
  assert.equal(backup.projects[1].items[0].price, 987.65);
  assert.equal(project.budget, 123456);
  assert.equal(project.items[0].price, 987.65);
  assert.equal(project.expenses.length, 1);
  assert.equal(project.activity.length, 3);
  actions.exportBudget();
  assert.equal(downloads.length, 2);
  assert.equal(messages[0], 'Budget is private');
});

test('owners retain full budget information in reports and exports', () => {
  const { project, sync, actions, summary, report, reports, downloads } = app();
  sync.user = { id: 'owner', email: 'owner@example.test' };
  summary(project);
  report(project);
  for (const html of reports) {
    assert.match(html, /123,456/);
    assert.match(html, /Private venue/);
  }
  actions.exportProject();
  actions.exportBackup();
  actions.exportBudget();
  const exported = JSON.parse(downloads[0].text);
  const backup = JSON.parse(downloads[1].text);
  assert.equal(exported.totals.budget, 123456);
  assert.equal(exported.project.items[0].price, 987.65);
  assert.equal(backup.projects[0].expenses[0].name, 'Private venue');
  assert.match(downloads[2].text, /Private venue/);
});

test('budget-restricted editors can edit shared details without seeing or changing costs', async () => {
  const { project, forms, buy, people, itemSheet, reminders, stats, editItem } = app();
  project.people[1].role = 'editor';
  project.expenses[0].due = '2020-01-01';
  project.budget = 10;
  for (const html of [buy(project), people(project), itemSheet(project, 'i')[1]]) {
    assert.doesNotMatch(html, /987\.65|name="price"|name="budget"|Base currency|Budget category/);
  }
  assert.doesNotMatch(people(project), /Private expense activity|Legacy expense activity/);
  assert.match(people(project), /Shared task activity/);
  assert.equal(reminders().some(r => r.p.id === 'p' && (r.kind === 'Budget' || r.kind === 'Payment')), false);
  assert.equal(stats().pays, 0);
  editItem('i');
  await forms.item({ name: 'Chairs', qty: '5', store: 'New shop', link: '', who: '', bought: 'on' }, project);
  assert.equal(project.items[0].price, 987.65);
  assert.equal(project.expenses[0].status, 'unpaid');
  await forms.project({ name: 'Renamed', date: '' }, project);
  assert.equal(project.name, 'Renamed');
  assert.equal(project.budget, 10);
  assert.equal(project.currency, 'USD');
});

test('new project invitations do not grant budget access automatically', () => {
  const { project, sync, forms } = app();
  sync.user = { id: 'owner', email: 'owner@example.test' };
  forms.person({ name: 'New editor', email: 'editor@example.test', role: 'editor' }, project);
  assert.equal(project.people.at(-1).seesBudget, false);
});
