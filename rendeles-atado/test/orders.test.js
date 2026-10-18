'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createOrders, validateInput, businessDay, ALERT_AFTER_MS } = require('../src/orders');

const good = {
  phone: '06 30 123 4567', address: 'Széchenyi u. 12.', payMethod: 'cash', amount: '8 500',
  items: '2 menü + 1 kóla', source: 'phone', note: 'kapucsengő: Kovács',
};
const value = (over = {}) => {
  const v = validateInput({ ...good, ...over });
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  return v.value;
};
const T0 = Date.UTC(2026, 5, 10, 10, 0, 0); // 2026-06-10 12:00 budapesti idő
const setup = () => {
  const db = openDb(':memory:');
  return { db, o: createOrders(db) };
};

test('validáció: készpénznél kötelező az összeg, kártyánál nem', () => {
  assert.equal(validateInput({ ...good, amount: '' }).ok, false);
  assert.ok(validateInput({ ...good, amount: '' }).errors.amount);
  const card = validateInput({ ...good, payMethod: 'card', amount: '' });
  assert.equal(card.ok, true);
  assert.equal(card.value.amount, null);
});

test('validáció: összeg formátumok, hibás adatok', () => {
  assert.equal(value({ amount: '8 500 Ft' }).amount, 8500);
  assert.equal(value({ amount: '12.900' }).amount, 12900);
  assert.equal(validateInput({ ...good, amount: '-5' }).ok, false);
  assert.equal(validateInput({ ...good, amount: '0' }).ok, false);
  assert.equal(validateInput({ ...good, phone: '123' }).errors.phone !== undefined, true);
  assert.equal(validateInput({ ...good, source: 'x' }).errors.source !== undefined, true);
  assert.equal(validateInput({ ...good, items: ' ' }).errors.items !== undefined, true);
  assert.equal(validateInput(null).ok, false);
  assert.equal(value().phone, '+36301234567');
});

test('sorszám: 1-től megy, naponta újraindul', () => {
  const { o } = setup();
  assert.equal(o.create(value(), T0).seq, 1);
  assert.equal(o.create(value(), T0 + 1000).seq, 2);
  assert.equal(o.create(value(), T0 + 2000).seq, 3);
  assert.equal(o.create(value(), T0 + 24 * 3600 * 1000).seq, 1); // másnap
});

test('üzleti nap: 04:00-kor vált, éjfél után még az előző nap', () => {
  assert.equal(businessDay(Date.UTC(2026, 5, 10, 21, 59)), '2026-06-10'); // 23:59 helyi
  assert.equal(businessDay(Date.UTC(2026, 5, 10, 22, 30)), '2026-06-10'); // 00:30 helyi -> még 10.
  assert.equal(businessDay(Date.UTC(2026, 5, 11, 1, 59)), '2026-06-10'); // 03:59 helyi
  assert.equal(businessDay(Date.UTC(2026, 5, 11, 2, 0)), '2026-06-11'); // 04:00 helyi
  assert.equal(businessDay(Date.UTC(2026, 0, 15, 2, 59)), '2026-01-14'); // téli idő: 03:59 helyi
  assert.equal(businessDay(Date.UTC(2026, 0, 15, 3, 0)), '2026-01-15'); // 04:00 helyi
});

test('futár folyamat: Új -> Látta -> Átvéve -> Kiszállítva', () => {
  const { o } = setup();
  const { id } = o.create(value(), T0);
  assert.equal(o.markSeen(id, T0 + 5000).row.status, 'seen');
  assert.equal(o.markSeen(id, T0 + 6000).changed, false); // dupla jelzés nem hiba
  assert.equal(o.markPickedUp(id, T0 + 7000).row.status, 'picked_up');
  assert.equal(o.markDelivered(id, T0 + 8000).row.status, 'delivered');
  assert.equal(o.listActive().length, 0); // eltűnik az aktív listából
  assert.equal(o.markSeen(id, T0 + 9000).changed, false); // lezárton nincs hatása
});

test('futár kihagyhat lépést: Új -> Kiszállítva, időbélyegek kitöltve', () => {
  const { o } = setup();
  const { id } = o.create(value(), T0);
  const r = o.markDelivered(id, T0 + 1000).row;
  assert.equal(r.status, 'delivered');
  assert.equal(r.seen_at, T0 + 1000);
  assert.equal(r.picked_up_at, T0 + 1000);
});

test('visszavont rendelésen a futár nem léphet tovább', () => {
  const { o } = setup();
  const { id } = o.create(value(), T0);
  assert.equal(o.cancel(id, T0 + 1000).changed, true);
  assert.equal(o.markPickedUp(id, T0 + 2000).error, 'cancelled');
  assert.equal(o.markDelivered(id, T0 + 2000).error, 'cancelled');
  assert.equal(o.cancel(id, T0 + 3000).changed, false); // másodszor nem hiba, nem is küld újra pusht
  assert.equal(o.listActive().length, 0);
});

test('kiszállított rendelés nem vonható vissza és nem szerkeszthető', () => {
  const { o } = setup();
  const { id } = o.create(value(), T0);
  o.markDelivered(id, T0 + 1000);
  assert.equal(o.cancel(id, T0 + 2000).error, 'closed');
  assert.equal(o.update(id, value({ address: 'Más u. 1' }), T0 + 2000).error, 'closed');
});

test('szerkesztés: módosult jelzés; változatlan mentés nem módosít', () => {
  const { o } = setup();
  const { id } = o.create(value(), T0);
  const same = o.update(id, value(), T0 + 1000);
  assert.equal(same.changed, false);
  assert.equal(same.row.modified_at, null);
  const r = o.update(id, value({ address: 'Jókai u. 3' }), T0 + 2000);
  assert.equal(r.changed, true);
  assert.equal(r.row.address, 'Jókai u. 3');
  assert.equal(r.row.modified_at, T0 + 2000);
  assert.equal(o.courierView(r.row).modified, true);
});

test('látta-jelzés: új rendelés 3 perc után riaszt', () => {
  const { o } = setup();
  const row = o.create(value(), T0);
  assert.equal(o.pultView(row, T0 + ALERT_AFTER_MS - 1).alert, false);
  assert.equal(o.pultView(row, T0 + ALERT_AFTER_MS).alert, true);
  const seen = o.markSeen(row.id, T0 + 60_000).row;
  assert.equal(o.pultView(seen, T0 + 10 * 60_000).alert, false);
  assert.equal(o.pultView(seen, T0 + 10 * 60_000).unseen, false);
});

test('látta-jelzés: nyugtázatlan módosítás is riaszt, megnyitásra nyugtázódik', () => {
  const { o } = setup();
  const { id } = o.create(value(), T0);
  o.markSeen(id, T0 + 1000);
  const mod = o.update(id, value({ items: '3 menü' }), T0 + 60_000).row;
  assert.equal(o.pultView(mod, T0 + 60_000 + ALERT_AFTER_MS - 1).alert, false);
  const v = o.pultView(mod, T0 + 60_000 + ALERT_AFTER_MS);
  assert.equal(v.alert, true);
  assert.equal(v.status, 'seen'); // az állapot nem esik vissza
  assert.equal(o.courierView(mod).needsAck, true);
  const acked = o.markSeen(id, T0 + 70_000).row;
  assert.equal(o.pultView(acked, T0 + 99 * 60_000).alert, false);
  assert.equal(o.courierView(acked).needsAck, false);
  assert.equal(o.courierView(acked).modified, true); // a jelvény megmarad
});

test('futár nézetben kártyás rendelésnél nincs összeg, van Maps-link és tel', () => {
  const { o } = setup();
  const row = o.create(value({ payMethod: 'card', amount: '5000' }), T0);
  const v = o.courierView(row);
  assert.equal(v.amount, null);
  assert.equal(v.phoneTel, '+36301234567');
  assert.equal(v.phoneDisplay, '+36 30 123 4567');
  assert.ok(v.mapsUrl.startsWith('https://www.google.com/maps/search/?api=1&query='));
});

test('takarítás: lezárás után 24 órával törli a telefont, címet, megjegyzést', () => {
  const { db, o } = setup();
  const a = o.create(value(), T0);
  o.markDelivered(a.id, T0 + 1000);
  const b = o.create(value(), T0 + 2000);
  o.cancel(b.id, T0 + 3000);
  const H = 3600 * 1000;

  assert.deepEqual(o.cleanup(T0 + 20 * H), { closedStale: 0, scrubbed: 0 }); // még nincs 24 óra
  assert.equal(db.prepare('SELECT phone FROM orders WHERE id=?').get(a.id).phone, '+36301234567');

  assert.deepEqual(o.cleanup(T0 + 25 * H), { closedStale: 0, scrubbed: 2 });
  const row = db.prepare('SELECT * FROM orders WHERE id=?').get(a.id);
  assert.equal(row.phone, null);
  assert.equal(row.address, null);
  assert.equal(row.note, null);
  assert.equal(row.items, '2 menü + 1 kóla'); // a többi marad
  assert.equal(row.seq, 1);
  assert.deepEqual(o.cleanup(T0 + 26 * H), { closedStale: 0, scrubbed: 0 }); // nem fut kétszer
});

test('takarítás: az elfelejtett, 24 órája nyitott rendelés is lezárul és törlődik', () => {
  const { db, o } = setup();
  const a = o.create(value(), T0);
  const H = 3600 * 1000;
  assert.equal(o.cleanup(T0 + 23 * H).closedStale, 0);
  assert.equal(o.cleanup(T0 + 25 * H).closedStale, 1);
  assert.equal(o.listActive().length, 0);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id=?').get(a.id).status, 'cancelled');
  assert.equal(o.cleanup(T0 + 50 * H).scrubbed, 1);
  assert.equal(db.prepare('SELECT phone FROM orders WHERE id=?').get(a.id).phone, null);
});
