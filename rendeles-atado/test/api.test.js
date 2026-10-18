'use strict';
// Végponttól végpontig: valódi HTTP, memória-adatbázis, hamis push szolgáltató.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createPush } = require('../src/push');
const { createApp } = require('../src/app');

const config = {
  pultPin: 'pult1234', futarPin: 'futar5678', vapidPublicKey: 'PUBKEY', trustProxyHops: 1,
};
const quiet = { log() {}, error() {} };
const SUB = { endpoint: 'https://push.example/abc', keys: { p256dh: 'p', auth: 'a' } };
const order = {
  phone: '06 30 123 4567', address: 'Széchenyi u. 12.', payMethod: 'cash', amount: '8500',
  items: '2 menü + 1 kóla', source: 'phone', note: '2. emelet',
};

async function start() {
  const db = openDb(':memory:');
  const pushed = [];
  let pushError = null;
  const push = createPush({
    db, retryDelayMs: 0, log: quiet,
    sender: async (sub, body) => {
      if (pushError) throw Object.assign(new Error('x'), { statusCode: pushError });
      pushed.push(JSON.parse(body));
    },
  });
  let clock = Date.UTC(2026, 5, 10, 10, 0, 0);
  const { app } = createApp({ config, db, push, now: () => clock, log: quiet });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = async (cookie, method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try { json = await res.json(); } catch { /* nem JSON */ }
    return { status: res.status, json, headers: res.headers };
  };
  const login = async (role, pin) => {
    const r = await call(null, 'POST', '/api/login', { role, pin });
    return { ...r, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  return {
    call, login, pushed, db,
    setPushError: (c) => { pushError = c; },
    tick: (ms) => { clock += ms; },
    close: () => new Promise((r) => server.close(r)),
  };
}
const flush = () => new Promise((r) => setImmediate(r));

test('API védett: PIN nélkül 401, rossz PIN 401, jó PIN süti', async () => {
  const s = await start();
  try {
    assert.equal((await s.call(null, 'GET', '/api/pult/orders')).status, 401);
    assert.equal((await s.call(null, 'GET', '/api/futar/orders')).status, 401);
    assert.equal((await s.login('pult', 'rossz')).status, 401);
    const p = await s.login('pult', 'pult1234');
    assert.equal(p.status, 200);
    const setCookie = p.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    assert.match(setCookie, /Max-Age=31536000/);
    assert.equal((await s.call(p.cookie, 'GET', '/api/pult/orders')).status, 200);
    // a pultos süti nem nyitja a futár API-t, és fordítva
    assert.equal((await s.call(p.cookie, 'GET', '/api/futar/orders')).status, 401);
    const f = await s.login('futar', 'futar5678');
    assert.equal((await s.call(f.cookie, 'GET', '/api/pult/orders')).status, 401);
    assert.equal((await s.login('futar', 'pult1234')).status, 401); // másik szerep PIN-je nem jó
  } finally { await s.close(); }
});

test('hibás PIN-eknél 429 a próbálkozások után', async () => {
  const s = await start();
  try {
    for (let i = 0; i < 5; i++) assert.equal((await s.login('pult', 'rossz')).status, 401);
    const r = await s.login('pult', 'pult1234'); // még a jó PIN is zárolt
    assert.equal(r.status, 429);
    assert.ok(r.json.retryAfterSec > 0);
  } finally { await s.close(); }
});

test('elfogadási forgatókönyv: beküld, push, Látta, szerkeszt, Módosult push, kiszállít', async () => {
  const s = await start();
  try {
    const p = (await s.login('pult', 'pult1234')).cookie;
    const f = (await s.login('futar', 'futar5678')).cookie;
    assert.equal((await s.call(f, 'POST', '/api/futar/push/subscribe', SUB)).status, 200);
    assert.equal((await s.call(f, 'GET', '/api/futar/push/key')).json.publicKey, 'PUBKEY');

    // 1. beküldés: sorszám + push
    const created = await s.call(p, 'POST', '/api/pult/orders', order);
    assert.equal(created.status, 201);
    assert.equal(created.json.order.seq, 1);
    await flush();
    assert.deepEqual(s.pushed.map((x) => [x.title, x.body]), [['Új rendelés', '#1 · Széchenyi u. 12.']]);
    const id = created.json.order.id;

    // pultos lista: Új
    let list = (await s.call(p, 'GET', '/api/pult/orders')).json;
    assert.equal(list.orders[0].status, 'new');
    assert.equal(list.push.ok, true);

    // 3-4. futár kártya: helyes tel és Maps link, készpénz összeggel
    const card = (await s.call(f, 'GET', '/api/futar/orders')).json.orders[0];
    assert.equal(card.phoneTel, '+36301234567');
    assert.equal(card.phoneDisplay, '+36 30 123 4567');
    assert.equal(card.mapsUrl, 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('Széchenyi u. 12., Balatonfüred'));
    assert.equal(card.payMethod, 'cash');
    assert.equal(card.amount, 8500);
    assert.equal(card.needsAck, true);

    // 2. a futár megnyitja -> Látta
    assert.equal((await s.call(f, 'POST', `/api/futar/orders/${id}/seen`)).status, 200);
    list = (await s.call(p, 'GET', '/api/pult/orders')).json;
    assert.equal(list.orders[0].status, 'seen');

    // 6. szerkesztés -> Módosult push + jelzés
    s.pushed.length = 0;
    const edit = await s.call(p, 'PUT', `/api/pult/orders/${id}`, { ...order, address: 'Jókai u. 3' });
    assert.equal(edit.json.changed, true);
    await flush();
    assert.equal(s.pushed[0].title, 'Módosult: #1');
    assert.equal((await s.call(f, 'GET', '/api/futar/orders')).json.orders[0].modified, true);
    // változatlan mentés nem küld újabb pusht
    await s.call(p, 'PUT', `/api/pult/orders/${id}`, { ...order, address: 'Jókai u. 3' });
    await flush();
    assert.equal(s.pushed.length, 1);

    // nyugtázatlan módosítás 3 perc után pirosra vált a pultnál
    s.tick(3 * 60 * 1000);
    list = (await s.call(p, 'GET', '/api/pult/orders')).json;
    assert.equal(list.orders[0].alert, true);
    await s.call(f, 'POST', `/api/futar/orders/${id}/seen`);
    list = (await s.call(p, 'GET', '/api/pult/orders')).json;
    assert.equal(list.orders[0].alert, false);

    // futár: Átvettem, Kiszállítva -> eltűnik
    await s.call(f, 'POST', `/api/futar/orders/${id}/picked-up`);
    assert.equal((await s.call(p, 'GET', '/api/pult/orders')).json.orders[0].status, 'picked_up');
    await s.call(f, 'POST', `/api/futar/orders/${id}/delivered`);
    assert.equal((await s.call(f, 'GET', '/api/futar/orders')).json.orders.length, 0);
    assert.equal((await s.call(p, 'GET', '/api/pult/orders')).json.orders.length, 0);
    assert.equal((await s.call(p, 'PUT', `/api/pult/orders/${id}`, order)).status, 409);
  } finally { await s.close(); }
});

test('új rendelés 3 perc után nem látva: riasztás a pultnál', async () => {
  const s = await start();
  try {
    const p = (await s.login('pult', 'pult1234')).cookie;
    await s.call(p, 'POST', '/api/pult/orders', order);
    s.tick(2 * 60 * 1000 + 59_000);
    assert.equal((await s.call(p, 'GET', '/api/pult/orders')).json.orders[0].alert, false);
    s.tick(1000);
    assert.equal((await s.call(p, 'GET', '/api/pult/orders')).json.orders[0].alert, true);
  } finally { await s.close(); }
});

test('visszavonás: push a futárnak, eltűnik, Átvettem már 409', async () => {
  const s = await start();
  try {
    const p = (await s.login('pult', 'pult1234')).cookie;
    const f = (await s.login('futar', 'futar5678')).cookie;
    await s.call(f, 'POST', '/api/futar/push/subscribe', SUB);
    const id = (await s.call(p, 'POST', '/api/pult/orders', order)).json.order.id;
    s.pushed.length = 0;
    assert.equal((await s.call(p, 'POST', `/api/pult/orders/${id}/cancel`)).status, 200);
    await flush();
    assert.equal(s.pushed[0].title, 'Visszavonva: #1');
    assert.equal((await s.call(f, 'GET', '/api/futar/orders')).json.orders.length, 0);
    assert.equal((await s.call(f, 'POST', `/api/futar/orders/${id}/picked-up`)).status, 409);
    await s.call(p, 'POST', `/api/pult/orders/${id}/cancel`); // másodszor: nincs újabb push
    await flush();
    assert.equal(s.pushed.length, 1);
  } finally { await s.close(); }
});

test('7. kritérium: push hiba esetén a pultos figyelmeztetést kap', async () => {
  const s = await start();
  try {
    const p = (await s.login('pult', 'pult1234')).cookie;
    const f = (await s.login('futar', 'futar5678')).cookie;
    // még nincs feliratkozás: figyelmeztetés
    assert.deepEqual((await s.call(p, 'GET', '/api/pult/orders')).json.push, { ok: false, reason: 'no_subscription' });
    await s.call(f, 'POST', '/api/futar/push/subscribe', SUB);
    assert.equal((await s.call(p, 'GET', '/api/pult/orders')).json.push.ok, true);
    // lejárt feliratkozás
    s.setPushError(410);
    const id = (await s.call(p, 'POST', '/api/pult/orders', order)).json.order.id;
    await flush();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await s.call(p, 'GET', '/api/pult/orders')).json.push.ok, false);
    // a rendelés ettől még él, a Látta-jelzés a biztosíték
    assert.equal((await s.call(f, 'GET', '/api/futar/orders')).json.orders[0].id, id);
  } finally { await s.close(); }
});

test('teszt értesítés a futár oldalról', async () => {
  const s = await start();
  try {
    const f = (await s.login('futar', 'futar5678')).cookie;
    assert.equal((await s.call(f, 'POST', '/api/futar/push/test')).json.ok, false); // még nincs feliratkozás
    await s.call(f, 'POST', '/api/futar/push/subscribe', SUB);
    const r = await s.call(f, 'POST', '/api/futar/push/test');
    assert.equal(r.json.ok, true);
    assert.equal(s.pushed.at(-1).title, 'Teszt értesítés');
    assert.equal((await s.call(f, 'POST', '/api/futar/push/subscribe', { endpoint: 'x' })).status, 400);
  } finally { await s.close(); }
});

test('validációs hibák mezőnként, hibás bemenet nem dönti el a szervert', async () => {
  const s = await start();
  try {
    const p = (await s.login('pult', 'pult1234')).cookie;
    const bad = await s.call(p, 'POST', '/api/pult/orders', { ...order, payMethod: 'cash', amount: '' });
    assert.equal(bad.status, 400);
    assert.ok(bad.json.fields.amount);
    assert.equal((await s.call(p, 'PUT', '/api/pult/orders/abc', order)).status, 400);
    assert.equal((await s.call(p, 'PUT', '/api/pult/orders/999', order)).status, 404);
    assert.equal((await s.call(p, 'POST', '/api/pult/orders/1/cancel')).status, 404);
  } finally { await s.close(); }
});

test('biztonsági fejlécek, no-store az API-n', async () => {
  const s = await start();
  try {
    const r = await s.call(null, 'GET', '/api/pult/orders');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  } finally { await s.close(); }
});
