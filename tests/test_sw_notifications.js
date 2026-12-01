import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

/**
 * Service Worker (public/sw.js) : notifications Push et clic.
 * Régressions : le `senderId` envoyé à la racine du Push (messages, Wizz) était écrasé par la
 * valeur par défaut (0) → le clic n'ouvrait pas la conversation ; le clic pouvait viser une
 * fenêtre détachée (client de bureau) d'une autre conversation.
 */

const SW_SOURCE = fs.readFileSync(path.join(process.cwd(), 'public/sw.js'), 'utf8');

const loadSw = ({ clients = [] } = {}) => {
  const listeners = {};
  const shown = [];
  const opened = [];
  const self = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    registration: {
      showNotification: async (title, options) => { shown.push({ title, options }); },
      getNotifications: async () => []
    },
    clients: {
      matchAll: async () => clients,
      openWindow: async (url) => { opened.push(url); },
      claim: async () => {}
    },
    navigator: { language: 'fr-FR' },
    skipWaiting: () => {}
  };
  const caches = { open: async () => ({ match: async () => undefined }) };
  vm.runInNewContext(SW_SOURCE, { self, caches, URL, console, setTimeout, Response, fetch: async () => ({}) });
  const run = async (type, event) => {
    let pending = Promise.resolve();
    listeners[type]({ ...event, waitUntil: (p) => { pending = p; } });
    await pending;
  };
  return { run, shown, opened };
};

const pushEvent = (payload) => ({ data: { json: () => payload, text: () => JSON.stringify(payload) } });

test('Push de message : le senderId et l\'url de la racine arrivent dans data', async () => {
  const sw = loadSw();
  await sw.run('push', pushEvent({ title: 'Alice - OpenWLM', body: 'x', l10n: 'message', senderId: 7, url: '/?chat=7', tag: 'openwlm-chat-7' }));
  assert.equal(sw.shown.length, 1);
  assert.equal(sw.shown[0].options.data.senderId, 7);
  assert.equal(sw.shown[0].options.data.url, '/?chat=7');
  assert.equal(sw.shown[0].options.tag, 'openwlm-chat-7');
});

test('Push d\'appel : les données imbriquées (callerId, type) sont gardées', async () => {
  const sw = loadSw();
  await sw.run('push', pushEvent({ type: 'call', title: 'Bob — OpenWLM', tag: 'openwlm-call-9', senderId: 9, data: { url: '/?chat=9', senderId: 9, type: 'call', callerId: 9, expiresAt: Date.now() - 1 } }));
  const data = sw.shown[0].options.data;
  assert.equal(data.type, 'call');
  assert.equal(data.callerId, 9);
  assert.equal(data.senderId, 9);
});

const clickEvent = (data) => ({ notification: { data, close: () => {} }, action: '' });
const fakeClient = (url, focused = false) => {
  const c = { url, focused, messages: [], focusedCalls: 0 };
  c.postMessage = (m) => c.messages.push(m);
  c.focus = async () => { c.focusedCalls++; return c; };
  return c;
};

test('Clic : la fenêtre principale ouvre la conversation (pas une fenêtre détachée d\'un autre contact)', async () => {
  const detachedOther = fakeClient('https://wlm.example/?detached=3');
  const main = fakeClient('https://wlm.example/');
  const sw = loadSw({ clients: [detachedOther, main] });
  await sw.run('notificationclick', clickEvent({ senderId: 7, url: '/?chat=7' }));
  assert.equal(JSON.stringify(main.messages), JSON.stringify([{ type: 'OPEN_CHAT', senderId: 7 }]));
  assert.equal(main.focusedCalls, 1);
  assert.equal(detachedOther.messages.length, 0);
});

test('Clic : la fenêtre détachée de CETTE conversation est préférée', async () => {
  const main = fakeClient('https://wlm.example/');
  const detached = fakeClient('https://wlm.example/?detached=7');
  const sw = loadSw({ clients: [main, detached] });
  await sw.run('notificationclick', clickEvent({ senderId: 7 }));
  assert.equal(detached.messages.length, 1);
  assert.equal(main.messages.length, 0);
});

test('Clic sans fenêtre ouverte : ouverture directe sur la conversation', async () => {
  const sw = loadSw();
  await sw.run('notificationclick', clickEvent({ senderId: 7, url: '/?chat=7' }));
  assert.deepEqual(sw.opened, ['/?chat=7']);
});
