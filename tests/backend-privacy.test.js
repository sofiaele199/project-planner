'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function backend(tables, errors = {}) {
  const client = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        in() { return this; },
        order() { return this; },
        async range() { return { data: tables[table] || [], error: errors[table] || null }; },
      };
    },
  };
  const context = {
    window: { PLANNER_CONFIG: { supabaseUrl: 'https://example.test', supabaseAnonKey: 'key' },
      supabase: { createClient: () => client } },
    location: { search: '' }, URLSearchParams,
  };
  vm.runInNewContext(fs.readFileSync('backend.js', 'utf8'), context);
  return context.window.Backend;
}

test('pull joins only the private budget and item data returned by the database', async () => {
  const b = backend({
    projects: [
      { id: 'a', data: { name: 'Allowed' } },
      { id: 'b', data: { name: 'Restricted' } },
    ],
    members: [],
    entities: [
      { project_id: 'a', id: 'i', kind: 'item', data: { id: 'i', name: 'Chairs' } },
      { project_id: 'b', id: 'i', kind: 'item', data: { id: 'i', name: 'Chairs' } },
    ],
    project_finances: [{ project_id: 'a', budget: 12000 }],
    item_finances: [{ project_id: 'a', id: 'i', data: { price: 500, rate: 1, expenseId: 'e' } }],
  });
  const data = await b.pull();
  assert.equal(data.projects[0].data.budget, 12000);
  assert.equal('budget' in data.projects[1].data, false);
  assert.equal(data.entities[0].data.price, 500);
  assert.equal(data.entities[0].data.expenseId, 'e');
  assert.equal('price' in data.entities[1].data, false);
});

test('pull reports a private-data query failure instead of presenting incomplete finances', async () => {
  const b = backend({ projects: [{ id: 'p', data: { name: 'Project' } }] },
    { project_finances: { message: 'Database unavailable' } });
  await assert.rejects(b.pull(), /Database unavailable/);
});
