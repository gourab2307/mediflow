import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quantity } from './inventoryFormat.js';

test('known stock labels use singular and plural without changing custom units', () => {
  for (const [input, singular, plural] of [
    ['Tablet', 'tablet', 'tablets'], ['Box', 'box', 'boxes'], ['Unit', 'unit', 'units'],
    ['Piece', 'piece', 'pieces'], ['boxes', 'box', 'boxes'],
  ]) {
    assert.equal(quantity(1, input), '1 ' + singular);
    assert.equal(quantity(250, input), '250 ' + plural);
    assert.equal(quantity(0, input), '0 ' + plural);
  }
  assert.equal(quantity(20, 'mL'), '20 mL');
  assert.equal(quantity(1, 'custom kit'), '1 custom kit');
  assert.equal(quantity(null, 'Box'), 'Unavailable');
});
