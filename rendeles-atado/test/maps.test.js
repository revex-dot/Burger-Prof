'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mapsQuery, mapsUrl, hasSettlement, shortAddress } = require('../src/maps');

test('település nélküli címhez hozzáfűzi: Balatonfüred', () => {
  assert.equal(mapsQuery('Széchenyi u. 12.'), 'Széchenyi u. 12., Balatonfüred');
  assert.equal(mapsQuery('Kossuth u. 5, 2. emelet'), 'Kossuth u. 5, 2. emelet, Balatonfüred');
});

test('ha van benne település vagy irányítószám, nem fűzi hozzá', () => {
  assert.equal(mapsQuery('Balatonfüred, Jókai u. 3'), 'Balatonfüred, Jókai u. 3');
  assert.equal(mapsQuery('balatonfured jokai u 3'), 'balatonfured jokai u 3'); // ékezet/nagybetű nélkül is
  assert.equal(mapsQuery('8230 Jókai u. 3'), '8230 Jókai u. 3');
  assert.equal(mapsQuery('Csopak, Fő u. 3'), 'Csopak, Fő u. 3');
  assert.equal(mapsQuery('Tihany, Kossuth u. 1'), 'Tihany, Kossuth u. 1');
});

test('utcanév nem számít településnek', () => {
  assert.equal(mapsQuery('Lovas u. 5'), 'Lovas u. 5, Balatonfüred');
  assert.equal(mapsQuery('Lovas, Fő u. 5'), 'Lovas, Fő u. 5');
  assert.equal(hasSettlement('Tihanyi út 5'), false);
});

test('ház- és emeletszám nem tévesztendő irányítószámnak', () => {
  assert.equal(hasSettlement('Kossuth u. 12, 3. emelet 8. ajtó'), false);
});

test('URL kódolt, a pontos Google Maps formátumban', () => {
  const url = mapsUrl('Széchenyi u. 12/A');
  assert.equal(
    url,
    'https://www.google.com/maps/search/?api=1&query=' +
      encodeURIComponent('Széchenyi u. 12/A, Balatonfüred'),
  );
  assert.ok(url.includes('Sz%C3%A9chenyi%20u.%2012%2FA%2C%20Balatonf%C3%BCred'));
});

test('veszélyes karakterek nem törik meg az URL-t', () => {
  const url = mapsUrl('Fő u. 1 & "x" <b>');
  assert.ok(!/[<>"& ]/.test(url.split('query=')[1]));
});

test('push-hoz rövidített cím', () => {
  assert.equal(shortAddress('Széchenyi u. 12, 2. emelet'), 'Széchenyi u. 12');
  assert.equal(shortAddress('8230 Balatonfüred, Jókai u. 3'), 'Jókai u. 3');
  assert.equal(shortAddress('Balatonfüred, Jókai u. 3'), 'Jókai u. 3');
  const long = shortAddress('A'.repeat(100));
  assert.equal(long.length, 40);
  assert.ok(long.endsWith('…'));
});
