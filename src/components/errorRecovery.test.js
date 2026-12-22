import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isChunkLoadError } from './errorRecovery.js';

test('chunk failures are separated from ordinary render errors without displaying details', () => {
  assert.equal(isChunkLoadError(new Error('Failed to fetch dynamically imported module: PRIVATE_URL')), true);
  assert.equal(isChunkLoadError({ name: 'ChunkLoadError' }), true);
  assert.equal(isChunkLoadError(new Error('Loading chunk abc-123 failed')), true);
  assert.equal(isChunkLoadError(new Error('PRIVATE_RENDER_ERROR')), false);
  assert.equal(isChunkLoadError(null), false);
});
