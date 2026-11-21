import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  eruptionClock,
  paroxysmEvolution,
  summitHeight,
  plumeRiseProfile,
  createEruption,
} from '../eruption-model.mjs';

const meta = JSON.parse(fs.readFileSync(new URL('../data/meta.json', import.meta.url), 'utf8'));
const [cx, cz] = meta.center;
const g = {
  cx, cz,
  vx: meta.summit.vent[0], vz: meta.summit.vent[1],
  vorX: meta.summit.voragine[0], vorZ: meta.summit.voragine[1],
  craters: meta.summit.craters,
  half: meta.size / 2,
  wind: { x: 11, z: 7 },
};

// Smooth analytic Etna slope proxy centered on summit + Valle del Bove drop to east
function etnaProxyTerrain(x, z) {
  const dx = x - cx, dz = z - cz;
  const r = Math.hypot(dx, dz);
  const cone = Math.max(0, 3300 * Math.exp(-r / 9500));
  const vdbDx = x - (cx + meta.summit.vdb[0]);
  const vdbDz = z - (cz + meta.summit.vdb[1]);
  const vdbCut = 850 * Math.exp(-((vdbDx / 3200) ** 2 + (vdbDz / 2200) ** 2));
  return Math.max(0, cone - vdbCut);
}

test('eruptionClock is continuous and monotonic from -2 h unrest through 12 h cooling', () => {
  let prev = -Infinity;
  for (let i = 0; i <= 200; i++) {
    const t = eruptionClock(i / 200);
    assert.ok(Number.isFinite(t));
    assert.ok(t >= prev, `non-monotonic at step ${i}: ${t} < ${prev}`);
    prev = t;
  }
  assert.equal(eruptionClock(0), -7200);
  assert.ok(Math.abs(eruptionClock(0.10) - (-2700)) < 1e-6);
  assert.ok(Math.abs(eruptionClock(0.34) - 300) < 1e-6);
  assert.ok(Math.abs(eruptionClock(0.80) - 3900) < 1e-6);
  assert.ok(Math.abs(eruptionClock(1.0) - 43200) < 1e-3);
});

test('paroxysmEvolution builds SE Crater scoria rampart monotonically and pulses fountain', () => {
  const pre = paroxysmEvolution(-3600);
  const peak = paroxysmEvolution(1500);
  const post = paroxysmEvolution(10800);
  assert.equal(pre.fountain, 0);
  assert.ok(peak.fountain > 0.9);
  assert.equal(post.fountain, 0);
  assert.ok(post.rampart >= peak.rampart && peak.rampart > pre.rampart);

  const vx = cx + g.vx + 175, vz = cz + g.vz;
  assert.ok(summitHeight(3100, vx, vz, 3400, g) > summitHeight(3100, vx, vz, -100, g) + 20);
});

test('lava flow paths descend continuously from SE Crater into the Valle del Bove', () => {
  const eruption = createEruption(g, etnaProxyTerrain);
  assert.equal(eruption.paths.length, 4);
  for (const path of eruption.paths) {
    assert.ok(path.points.length > 20);
    assert.ok(path.length > 1500, `expected flow length > 1500 m, got ${path.length}`);
    assert.ok(path.points[0].y > path.points.at(-1).y + 400);
    for (let i = 1; i < path.points.length; i++) {
      const ds = Math.hypot(path.points[i].x - path.points[i - 1].x, path.points[i].z - path.points[i - 1].z);
      assert.ok(ds < 60, `unexpected spatial jump ${ds}`);
    }
  }
});

test('deterministic sampling: reverse seek and replay produce identical snapshots', () => {
  const eruption = createEruption(g, etnaProxyTerrain);
  const a = eruption.sample(1600);
  eruption.sample(20000);
  eruption.sample(-2400);
  const b = eruption.sample(1600);
  assert.equal(a.smoke.length, b.smoke.length);
  assert.equal(a.glow.length, b.glow.length);
  assert.equal(a.flowDeposits.length, b.flowDeposits.length);
  assert.equal(a.ashDeposits.length, b.ashDeposits.length);
  assert.ok(a.glow.length > 150, 'expected dense incandescent lava fountain & flows at climax');
  assert.ok(a.smoke.length > 150, 'expected dense tephra plume at climax');
});

test('all paroxysm phases produce finite positions within renderer capacities', () => {
  const eruption = createEruption(g, etnaProxyTerrain);
  for (const t of [-5400, -600, 120, 900, 2100, 3500, 14400, 40000]) {
    const s = eruption.sample(t);
    assert.ok(s.smoke.length < 8000, `smoke overflow at t=${t}: ${s.smoke.length}`);
    assert.ok(s.glow.length < 3000, `glow overflow at t=${t}: ${s.glow.length}`);
    for (const p of s.smoke) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z) && p.size > 0);
    }
    for (const p of s.glow) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z) && p.size > 0);
    }
  }
});

test('plumeRiseProfile rises higher with stronger momentum and weaker stability', () => {
  const strong = plumeRiseProfile(180, 1.5, 0.011, 0.013);
  const weak = plumeRiseProfile(70, 0.5, 0.014, 0.018);
  assert.ok(strong[strong.length - 1] > weak[weak.length - 1] * 1.5);
  assert.ok(strong[strong.length - 1] > 4000, 'paroxysmal plume should rise > 4 km above summit');
});
