import test from 'node:test';
import assert from 'node:assert/strict';
import { clipmapCenter } from '../terrain-lod.mjs';

const SIZE = 43341, HALF = SIZE / 2;

test('clipmap levels snap cleanly and cover the 43.3 km Mount Etna domain', () => {
  for (const [M, NL, S0] of [[96, 11, 0.5], [64, 10, 1.0]]) {
    const coarseCell = S0 * 2 ** (NL - 1);
    assert.ok(M * coarseCell >= HALF, `coarsest half-span ${M * coarseCell} < ${HALF}`);
    assert.deepEqual(clipmapCenter(12345, -18900, coarseCell, true), { x: 0, z: 0 });
    const c = clipmapCenter(4123, -1877, 16, false);
    assert.equal(Math.abs(c.x % 32), 0);
    assert.equal(Math.abs(c.z % 32), 0);
  }
});
