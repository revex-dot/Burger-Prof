'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizePhone, formatPhone } = require('../src/phone');

const ok = (input) => {
  const r = normalizePhone(input);
  assert.equal(r.ok, true, `"${input}" elfogadandó`);
  return r.e164;
};
const bad = (input) => assert.equal(normalizePhone(input).ok, false, `"${input}" elutasítandó`);

test('hazai mobil, mindenféle írásmóddal ugyanaz lesz', () => {
  for (const s of [
    '06 30 123 4567', '06301234567', '06-30-123-4567', '+36 30 123 4567',
    '+36301234567', '0036 30 123 4567', '36301234567', '30 123 4567',
    '(06) 30/123-4567', '  06 30 123 4567  ',
  ]) assert.equal(ok(s), '+36301234567');
});

test('minden magyar mobil előhívó jó', () => {
  for (const p of ['20', '30', '31', '50', '70']) assert.equal(ok(`06 ${p} 123 4567`), `+36${p}1234567`);
});

test('vezetékes: Balatonfüred (87) és Budapest (1)', () => {
  assert.equal(ok('06 87 123 456'), '+3687123456');
  assert.equal(ok('06 1 234 5678'), '+3612345678');
  assert.equal(ok('1 234 5678'), '+3612345678');
  assert.equal(ok('36 123 456'), '+3636123456'); // Eger (36) körzet, nem országkód
});

test('külföldi szám változatlan marad', () => {
  assert.equal(ok('+49 151 1234 5678'), '+4915112345678');
  assert.equal(ok('0043 664 123 4567'), '+436641234567');
});

test('hibás számok elutasítva', () => {
  for (const s of [
    '', '   ', 'abc', '06 30 123 456',   // egy számjegy hiányzik
    '06 30 123 45678', '123', '+36 0 30 123 4567', '0 30 123 4567', '+4', '06 87 123 4567',
  ]) bad(s);
  assert.equal(normalizePhone(null).ok, false);
  assert.equal(normalizePhone(36301234567).ok, false);
});

test('olvasható megjelenítés', () => {
  assert.equal(formatPhone('+36301234567'), '+36 30 123 4567');
  assert.equal(formatPhone('+3687123456'), '+36 87 123 456');
  assert.equal(formatPhone('+3612345678'), '+36 1 234 5678');
  assert.equal(formatPhone('+4915112345678'), '+4915112345678');
  assert.equal(formatPhone(null), '');
});
