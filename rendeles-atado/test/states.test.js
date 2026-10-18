'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { transition, isActive, canEdit } = require('../src/states');

test('előre lépés megengedett, kihagyással is', () => {
  assert.equal(transition('new', 'seen'), 'ok');
  assert.equal(transition('seen', 'picked_up'), 'ok');
  assert.equal(transition('picked_up', 'delivered'), 'ok');
  assert.equal(transition('new', 'picked_up'), 'ok');
  assert.equal(transition('new', 'delivered'), 'ok');
  assert.equal(transition('seen', 'delivered'), 'ok');
});

test('ugyanabba az állapotba: noop', () => {
  for (const s of ['new', 'seen', 'picked_up', 'delivered', 'cancelled']) assert.equal(transition(s, s), 'noop');
});

test('visszafelé nincs', () => {
  assert.equal(transition('seen', 'new'), 'invalid');
  assert.equal(transition('picked_up', 'seen'), 'invalid');
  assert.equal(transition('delivered', 'picked_up'), 'invalid');
});

test('visszavonni csak aktívat lehet', () => {
  for (const s of ['new', 'seen', 'picked_up']) assert.equal(transition(s, 'cancelled'), 'ok');
  assert.equal(transition('delivered', 'cancelled'), 'invalid');
});

test('visszavont rendelés nem éled újra', () => {
  for (const to of ['new', 'seen', 'picked_up', 'delivered']) assert.equal(transition('cancelled', to), 'invalid');
});

test('ismeretlen állapot érvénytelen', () => {
  assert.equal(transition('foo', 'seen'), 'invalid');
  assert.equal(transition('new', 'foo'), 'invalid');
});

test('szerkeszteni csak aktívat lehet', () => {
  assert.ok(canEdit('new') && canEdit('seen') && canEdit('picked_up'));
  assert.ok(!canEdit('delivered') && !canEdit('cancelled'));
  assert.ok(isActive('seen') && !isActive('delivered'));
});
