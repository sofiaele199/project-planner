'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function worker() {
  const handlers = {}, shown = [], opened = [], focused = [];
  const clients = {
    windows: [],
    async matchAll() { return this.windows; },
    async openWindow(url) { opened.push(url); },
  };
  const self = {
    location: { origin: 'https://plot.example' },
    registration: { async showNotification(title, options) { shown.push({ title, options }); } },
    addEventListener(type, fn) { handlers[type] = fn; },
  };
  vm.runInNewContext(fs.readFileSync('sw.js', 'utf8'), { self, clients, URL });
  return { handlers, shown, opened, focused, clients };
}

test('push notifications are generic and distinguish invitations from changes', async () => {
  const w = worker();
  for (const kind of ['invite', 'change']) {
    let task;
    w.handlers.push({ data: { json: () => ({ kind, project: 'Private' }) }, waitUntil: p => { task = p; } });
    await task;
  }
  assert.match(w.shown[0].options.body, /invitation/i);
  assert.match(w.shown[1].options.body, /changed/i);
  assert.ok(w.shown.every(n => !n.options.body.includes('Private')));
});

test('notification clicks focus Plot or open it if no window exists', async () => {
  const w = worker();
  let task, closed = false;
  const click = () => w.handlers.notificationclick({ notification: { close() { closed = true; } }, waitUntil: p => { task = p; } });
  w.clients.windows = [{ url: 'https://plot.example/#/', async focus() { w.focused.push(true); } }];
  click(); await task;
  assert.equal(closed, true);
  assert.equal(w.focused.length, 1);
  assert.equal(w.opened.length, 0);
  w.clients.windows = [];
  click(); await task;
  assert.equal(w.opened[0], './');
});
