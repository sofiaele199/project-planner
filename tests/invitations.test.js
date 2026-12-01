'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function storage() {
  const data = new Map();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
  };
}

function backend() {
  class Channel {
    postMessage() {}
    addEventListener() {}
    removeEventListener() {}
  }
  const context = {
    window: {}, location: { search: '?backend=mock' }, URLSearchParams, BroadcastChannel: Channel,
    localStorage: storage(), sessionStorage: storage(), setTimeout, btoa,
  };
  vm.runInNewContext(fs.readFileSync('backend.js', 'utf8'), context);
  return context.window.Backend;
}

test('invitations require acceptance and preserve access and budget permissions', async () => {
  const b = backend();
  await b.verifyCode('alice@example.test', '000000');
  await b.upsert('projects', [{ id: 'p', data: { name: 'Private project' } }]);
  await b.upsert('members', [{ project_id: 'p', id: 'm', email: 'zoe@example.test', name: 'Zoe', role: 'viewer', sees_budget: false }]);
  await b.upsert('entities', [{ project_id: 'p', id: 'e', kind: 'expense', data: { name: 'Private expense' } }]);

  await b.signOut();
  await b.verifyCode('bob@example.test', '000000');
  assert.equal((await b.invitations()).length, 0);
  await assert.rejects(b.acceptInvite('p', 'm', ''), /no longer available/);

  await b.signOut();
  await b.verifyCode('zoe@example.test', '000000');
  await b.claim('Zoe');
  assert.equal((await b.pull()).projects.length, 0);
  assert.equal((await b.invitations())[0].project_name, 'Private project');
  await b.acceptInvite('p', 'm', 'Zoe');
  assert.equal((await b.invitations()).length, 0);
  assert.equal((await b.pull()).projects.length, 1);
  assert.equal((await b.pull()).entities.length, 0);
  await assert.rejects(b.acceptInvite('p', 'm', ''), /no longer available/);

  await b.signOut();
  await b.verifyCode('alice@example.test', '000000');
  await b.upsert('members', [{ project_id: 'p', id: 'm', email: 'zoe@example.test', name: 'Zoe', role: 'viewer', sees_budget: false, user_id: null }]);
  await b.signOut();
  await b.verifyCode('zoe@example.test', '000000');
  assert.equal((await b.pull()).projects.length, 1);
  assert.equal((await b.invitations()).length, 0);
});

test('budget access is granted and revoked without exposing or overwriting private data', async () => {
  const b = backend();
  await b.verifyCode('alice@example.test', '000000');
  await b.upsert('projects', [{ id: 'p', data: { name: 'Private project', budget: 12000, _budgetVersion: 1 } }]);
  await b.upsert('members', [{ project_id: 'p', id: 'm', email: 'zoe@example.test', name: 'Zoe', role: 'editor', sees_budget: false }]);
  await b.upsert('entities', [
    { project_id: 'p', id: 'e', kind: 'expense', data: { id: 'e', itemId: 'i', name: 'Chairs', amount: 500, status: 'unpaid' } },
    { project_id: 'p', id: 'i', kind: 'item', data: { id: 'i', name: 'Chairs', bought: false, price: 500, rate: 1, expenseId: 'e', _budgetVersion: 1 } },
  ]);
  await b.signOut();
  await b.verifyCode('zoe@example.test', '000000');
  await b.acceptInvite('p', 'm', 'Zoe');
  let data = await b.pull();
  assert.equal('budget' in data.projects[0].data, false);
  assert.equal(data.entities.some(e => e.kind === 'expense'), false);
  for (const field of ['price', 'rate', 'expenseId']) assert.equal(field in data.entities[0].data, false);
  await assert.rejects(b.upsert('projects', [{ id: 'p', data: { name: 'x', budget: 1, _budgetVersion: 1 } }]), /Permission denied/);
  await assert.rejects(b.upsert('entities', [{ project_id: 'p', id: 'i', kind: 'item', data: { price: 1, _budgetVersion: 1 } }]), /Permission denied/);
  await assert.rejects(b.upsert('entities', [{ project_id: 'p', id: 'private', kind: 'activity', data: { budgetPrivate: true } }]), /row-level security/);
  await assert.rejects(b.upsert('entities', [{ project_id: 'p', id: 'legacy', kind: 'activity', data: {} }]), /row-level security/);
  await b.upsert('projects', [{ id: 'p', data: { name: 'Renamed' } }]);
  await b.upsert('entities', [{ project_id: 'p', id: 'i', kind: 'item', data: { id: 'i', name: 'Chairs', bought: true } }]);

  await b.signOut();
  await b.verifyCode('alice@example.test', '000000');
  data = await b.pull();
  assert.equal(data.projects[0].data.budget, 12000);
  assert.equal(data.entities.find(e => e.id === 'i').data.price, 500);
  assert.equal(data.entities.find(e => e.id === 'e').data.status, 'paid');
  await b.upsert('members', [{ project_id: 'p', id: 'm', email: 'zoe@example.test', name: 'Zoe', role: 'editor', sees_budget: true }]);
  await b.signOut();
  await b.verifyCode('zoe@example.test', '000000');
  data = await b.pull();
  assert.equal(data.projects[0].data.budget, 12000);
  assert.equal(data.entities.find(e => e.id === 'i').data.price, 500);
  assert.equal(data.entities.find(e => e.id === 'e').data.amount, 500);
  await b.upsert('entities', [{ project_id: 'p', id: 'i', kind: 'item', data: { id: 'i', name: 'Chairs', bought: false } }]);
  data = await b.pull();
  assert.equal(data.entities.find(e => e.id === 'i').data.price, 500);
  assert.equal(data.entities.find(e => e.id === 'e').data.status, 'unpaid');

  await b.signOut();
  await b.verifyCode('alice@example.test', '000000');
  await b.upsert('members', [{ project_id: 'p', id: 'm', email: 'zoe@example.test', name: 'Zoe', role: 'editor', sees_budget: false }]);
  await b.signOut();
  await b.verifyCode('zoe@example.test', '000000');
  data = await b.pull();
  assert.equal('budget' in data.projects[0].data, false);
  assert.equal(data.entities.some(e => e.kind === 'expense'), false);
  assert.equal('price' in data.entities[0].data, false);
});
