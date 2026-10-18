'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAuth } = require('../src/auth');

const pins = { pultPin: 'pult1234', futarPin: 'futar5678' };

test('süti: a kiadott érvényes, szerepet megőrzi', () => {
  const a = createAuth(pins);
  assert.equal(a.roleFromCookie(a.issue('pult')), 'pult');
  assert.equal(a.roleFromCookie(a.issue('futar')), 'futar');
});

test('süti: hamisított, módosított vagy lejárt nem jó', () => {
  let t = 1_000_000;
  const a = createAuth(pins, () => t);
  const c = a.issue('futar');
  const [, exp, sig] = c.split('.');
  assert.equal(a.roleFromCookie(`pult.${exp}.${sig}`), null); // szerepcsere
  assert.equal(a.roleFromCookie(`futar.${Number(exp) + 1}.${sig}`), null); // lejárat átírva
  assert.equal(a.roleFromCookie('constructor.1.x'), null);
  assert.equal(a.roleFromCookie('__proto__.99999999999999.x'), null);
  assert.equal(a.roleFromCookie(undefined), null);
  assert.equal(a.roleFromCookie('szemét'), null);
  t += 366 * 24 * 3600 * 1000;
  assert.equal(a.roleFromCookie(c), null); // lejárt
});

test('PIN cseréje érvényteleníti a régi sütit', () => {
  const old = createAuth(pins).issue('pult');
  const changed = createAuth({ ...pins, pultPin: 'masikpin99' });
  assert.equal(changed.roleFromCookie(old), null);
});

test('PIN ellenőrzés', () => {
  const a = createAuth(pins);
  assert.equal(a.pinMatches('pult', 'pult1234'), true);
  assert.equal(a.pinMatches('pult', 'futar5678'), false);
  assert.equal(a.pinMatches('pult', ''), false);
  assert.equal(a.pinMatches('pult', 123456), false);
  assert.equal(a.pinMatches('admin', 'pult1234'), false);
});

test('rate limit: 5 hibás próba után zár, idővel feloldódik, siker törli', () => {
  let t = 0;
  const a = createAuth(pins, () => t);
  for (let i = 0; i < 4; i++) a.recordFail('1.1.1.1');
  assert.equal(a.lockedFor('1.1.1.1'), 0);
  a.recordFail('1.1.1.1');
  assert.ok(a.lockedFor('1.1.1.1') > 0);
  assert.equal(a.lockedFor('2.2.2.2'), 0); // másik IP szabad
  t += 15 * 60 * 1000 + 1;
  assert.equal(a.lockedFor('1.1.1.1'), 0);

  for (let i = 0; i < 3; i++) a.recordFail('3.3.3.3');
  a.recordSuccess('3.3.3.3');
  for (let i = 0; i < 4; i++) a.recordFail('3.3.3.3');
  assert.equal(a.lockedFor('3.3.3.3'), 0);
});

test('rate limit: sok különböző IP-ről érkező találgatás globálisan is zár', () => {
  const a = createAuth(pins, () => 0);
  for (let i = 0; i < 40; i++) a.recordFail(`10.0.0.${i}`);
  assert.ok(a.lockedFor('9.9.9.9') > 0);
});
