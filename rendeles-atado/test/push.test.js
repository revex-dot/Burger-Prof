'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createPush, buildPayload } = require('../src/push');

const SUB = { endpoint: 'https://push.example/abc', keys: { p256dh: 'p', auth: 'a' } };
const quiet = { error() {}, log() {} };
const row = { id: 7, seq: 12, address: '8230 Balatonfüred, Széchenyi u. 12, 2. emelet' };

function make(sender) {
  const db = openDb(':memory:');
  const sent = [];
  const push = createPush({
    db, retryDelayMs: 0, log: quiet,
    sender: async (sub, body, opts) => {
      sent.push({ sub, body: JSON.parse(body), opts });
      return sender ? sender(sub) : { statusCode: 201 };
    },
  });
  return { db, push, sent };
}
const gone = (code) => () => { throw Object.assign(new Error('x'), { statusCode: code }); };

test('szövegek: új / módosult / visszavonva', () => {
  assert.deepEqual(
    { t: buildPayload('new', row).title, b: buildPayload('new', row).body },
    { t: 'Új rendelés', b: '#12 · Széchenyi u. 12' },
  );
  assert.equal(buildPayload('modified', row).title, 'Módosult: #12');
  assert.equal(buildPayload('cancelled', row).title, 'Visszavonva: #12');
  assert.equal(buildPayload('new', row).url, '/futar');
});

test('feliratkozás nélkül: figyelmeztetés a pultosnak', () => {
  const { push } = make();
  assert.deepEqual(push.health(), { ok: false, reason: 'no_subscription' });
});

test('érvénytelen feliratkozást elutasít', () => {
  const { push } = make();
  assert.equal(push.subscribe({ endpoint: 'http://x', keys: { p256dh: 'p', auth: 'a' } }), false);
  assert.equal(push.subscribe({ endpoint: 'https://x' }), false);
  assert.equal(push.subscribe(null), false);
});

test('sikeres küldés: minden rendben, magas prioritás, rövid TTL', async () => {
  const { push, sent } = make();
  push.subscribe(SUB);
  assert.equal(push.health().ok, true);
  const r = await push.notify('new', row);
  assert.equal(r.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].opts.urgency, 'high');
  assert.equal(sent[0].opts.TTL, 120);
  assert.equal(push.health().ok, true);
});

test('lejárt feliratkozás (410): törlődik, a pultos figyelmeztetést kap', async () => {
  const { push, db } = make(gone(410));
  push.subscribe(SUB);
  const r = await push.notify('new', row);
  assert.equal(r.ok, false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n, 0);
  assert.deepEqual(push.health(), { ok: false, reason: 'no_subscription' });
});

test('szerverhiba (500): egyszer újrapróbál, tartós hibánál figyelmeztet', async () => {
  const { push, sent } = make(gone(500));
  push.subscribe(SUB);
  const r = await push.notify('new', row);
  assert.equal(r.ok, false);
  assert.equal(sent.length, 2);
  assert.deepEqual(push.health(), { ok: false, reason: 'last_failed' });
});

test('átmeneti hiba után sikeres újrapróbálás nem riaszt', async () => {
  let n = 0;
  const { push } = make(() => { if (n++ === 0) throw Object.assign(new Error('x'), { statusCode: 503 }); });
  push.subscribe(SUB);
  assert.equal((await push.notify('new', row)).ok, true);
  assert.equal(push.health().ok, true);
});

test('a figyelmeztetés a következő sikeres küldéssel (pl. teszt) eltűnik', async () => {
  let fail = true;
  const { push } = make(() => { if (fail) throw Object.assign(new Error('x'), { statusCode: 400 }); });
  push.subscribe(SUB);
  await push.notify('new', row);
  assert.equal(push.health().ok, false);
  fail = false;
  assert.equal((await push.sendTest()).ok, true);
  assert.equal(push.health().ok, true);
});

test('újra feliratkozás tiszta lapot ad', async () => {
  const { push } = make(gone(400));
  push.subscribe(SUB);
  await push.notify('new', row);
  assert.equal(push.health().ok, false);
  push.subscribe({ ...SUB, endpoint: 'https://push.example/new' });
  assert.equal(push.health().ok, true);
});
