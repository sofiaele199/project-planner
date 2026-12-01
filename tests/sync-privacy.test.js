'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('revoking budget access discards queued private and legacy activity while keeping shared edits', async () => {
  const user = { id: 'editor', email: 'editor@example.test' };
  const entity = (id, kind, data) => ({ op: 'upsert', table: 'entities', row: { project_id: 'p', id, kind, data: { id, ...data } } });
  const queue = {
    'e:p:private': entity('private', 'activity', { text: 'Private expense', budgetPrivate: true }),
    'e:p:legacy': entity('legacy', 'activity', { text: 'Old expense' }),
    'e:p:shared': entity('shared', 'activity', { text: 'Shared task', budgetPrivate: false }),
    'e:p:expense': entity('expense', 'expense', { amount: 100 }),
  };
  const values = new Map([['planner.cloud.editor', JSON.stringify({ S: { me: {}, projects: [], rates: {} }, snap: {}, queue })]]);
  const messages = [];
  const backend = {
    user: async () => user, onAuthChange() {}, claim: async () => {}, subscribe: () => () => {},
    invitations: async () => [], pull: async () => ({
      projects: [{ id: 'p', owner: 'owner', data: { name: 'Project' } }],
      members: [{ project_id: 'p', id: 'editor', user_id: 'editor', email: user.email, role: 'editor', sees_budget: false }],
      entities: [],
    }),
  };
  const context = vm.createContext({
    window: { Backend: backend, toast: message => messages.push(message) },
    localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) },
    navigator: { onLine: false }, document: { addEventListener() {}, getElementById() { return null; } },
    addEventListener() {}, setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
    S: { projects: [], rates: {} }, render() {}, seesBudget: p => p.people.some(m => m.userId === user.id && m.seesBudget),
  });
  vm.runInContext(fs.readFileSync('sync.js', 'utf8') + '\nglobalThis.sync = Sync;', context);
  await context.sync.init();
  const saved = JSON.parse(values.get('planner.cloud.editor'));
  assert.deepEqual(Object.keys(saved.queue), ['e:p:shared']);
  assert.deepEqual(saved.S.projects[0].activity.map(a => a.id), ['shared']);
  assert.match(messages[0], /Unsynced budget edits were not uploaded/);
});
