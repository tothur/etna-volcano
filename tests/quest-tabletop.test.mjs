import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') return { shortCircuit: true, url: 'three:mock' };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'three:mock') {
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          export class BufferAttribute {
            constructor(array, itemSize) {
              this.array = array;
              this.itemSize = itemSize;
              this.count = array.length / itemSize;
            }
          }
          export class Float32BufferAttribute extends BufferAttribute {}
          export class BufferGeometry {
            constructor() { this.attributes = {}; this.index = null; }
            setAttribute(name, attr) { this.attributes[name] = attr; return this; }
            setIndex(idx) { this.index = idx; return this; }
          }
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const {
  DOCK_W,
  DOCK_H,
  DRAWER_W,
  DRAWER_H,
  DOCK_LAYOUT,
  DRAWER_STAGES_LAYOUT,
  DRAWER_VIEW_LAYOUT,
  STAGE_PILLS,
  hitTestSurface,
  hitTestPanel,
  isDeskSurface,
  applyDeskGesture,
  buildTabletopTerrainGeometry,
  HAND_JOINTS,
  HAND_BONES,
  createPalmOccluderGeometry,
} = await import('../quest-tabletop.mjs');

test('buildTabletopTerrainGeometry concentrates resolution at Etna summit while spanning 34 km', () => {
  const cx = 1200, cz = -1300, span = 34000, N = 192;
  const geom = buildTabletopTerrainGeometry(cx, cz, span, N);
  const pos = geom.attributes.position.array;
  const step = geom.attributes.aStep.array;
  const idx = geom.index.array;
  const G = N + 1;
  assert.equal(pos.length, G * G * 3);
  assert.equal(idx.length, N * N * 6);
  const midIdx = (N >> 1) * G + (N >> 1);
  assert.ok(step[midIdx] < 55, `expected summit step < 55 m, got ${step[midIdx]}`);
  assert.ok(step[0] > 140, `expected outer step > 140 m, got ${step[0]}`);
  assert.ok(step[midIdx] < step[0]);
});

test('capsule dock and floating drawer layouts are in-bounds and non-overlapping', () => {
  const surfaces = [
    ['dock', DOCK_LAYOUT, DOCK_W, DOCK_H],
    ['stages', DRAWER_STAGES_LAYOUT, DRAWER_W, DRAWER_H],
    ['view', DRAWER_VIEW_LAYOUT, DRAWER_W, DRAWER_H],
  ];
  for (const [name, layout, w, h] of surfaces) {
    for (let i = 0; i < layout.length; i++) {
      const a = layout[i];
      assert.ok(a.x0 >= 0 && a.x1 <= w && a.x0 < a.x1, `${name}: invalid X bounds on ${a.id}`);
      assert.ok(a.y0 >= 0 && a.y1 <= h && a.y0 < a.y1, `${name}: invalid Y bounds on ${a.id}`);
      for (let j = i + 1; j < layout.length; j++) {
        const b = layout[j];
        assert.ok(!(a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0), `${name}: overlap ${a.id} & ${b.id}`);
      }
    }
  }
});

test('hitTestSurface and hitTestPanel resolve every Etna dock and drawer control cleanly', () => {
  assert.equal(STAGE_PILLS.length, 8);
  assert.ok(STAGE_PILLS.some(s => s.id === 'fountain'));
  assert.ok(STAGE_PILLS.some(s => s.id === 'overflow'));

  const checks = [
    [DOCK_LAYOUT, DOCK_W, DOCK_H, ['playPause', 'prevStage', 'nextStage', 'timeline', 'drawerStages', 'drawerView', 'placeAgain', 'exitVR']],
    [DRAWER_STAGES_LAYOUT, DRAWER_W, DRAWER_H, ['speed05', 'speed1', 'speed2', 'speed4', 'watchEruption', ...STAGE_PILLS.map(s => `stage:${s.id}`)]],
    [DRAWER_VIEW_LAYOUT, DRAWER_W, DRAWER_H, [
      'scaleSlider', 'scale05', 'scale10', 'scale20',
      'rotSlider', 'rotNorth', 'exagSlider', 'exag1', 'exag15', 'exag2', 'exag3',
      'lightDay', 'lightDusk', 'lightNight', 'toggleGhost', 'resetView',
    ]],
  ];
  for (const [layout, w, h, ids] of checks) {
    for (const id of ids) {
      const r = layout.find(item => item.id === id);
      assert.ok(r, `missing layout entry ${id}`);
      const hit = hitTestSurface(layout, w, h, (r.x0 + r.x1) * 0.5 / w, 1 - (r.y0 + r.y1) * 0.5 / h);
      assert.equal(hit?.id, id);
    }
  }
  assert.equal(hitTestPanel(-0.1, 0.5), null);
});

test('desk placement and two-hand gesture preserve desk height and pivot', () => {
  const up = new Float32Array(16); up[5] = 1;
  const wall = new Float32Array(16); wall[5] = 0;
  assert.equal(isDeskSurface(up), true);
  assert.equal(isDeskSurface(wall), false);
  const holder = {
    position: { set(x, y, z) { Object.assign(this, { x, y, z }); } },
    scale: { setScalar(s) { this.x = this.y = this.z = s; } }, rotation: { y: 0 },
  };
  applyDeskGesture(holder, { scale: 1, distance: 0.2, mid: { x: 0.1, z: 0.1 }, position: { x: 0.2, y: 0.72, z: 0.1 }, angle: 0, yaw: 0 }, { x: 0.3, y: 1.0, z: -0.2 }, 0.4, Math.PI / 2);
  assert.equal(holder.position.y, 0.72);
  assert.equal(holder.scale.x, 2);
});

test('hand occlusion topology covers all 25 WebXR joints and builds a valid palm hull', () => {
  assert.equal(HAND_JOINTS.length, 25);
  assert.equal(new Set(HAND_JOINTS).size, 25);
  for (const [a, b] of HAND_BONES) assert.ok(a >= 0 && a < 25 && b >= 0 && b < 25 && a !== b);
  const palm = createPalmOccluderGeometry();
  assert.equal(palm.attributes.position.count, 18);
  assert.equal(palm.index.length, 96);
});
