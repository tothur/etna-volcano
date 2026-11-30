// Deterministic, illustrative Mount Etna basaltic paroxysm model.
// SI units; grounded in INGV 2021 SE Crater / 2024 Voragine paroxysm scales
// (500–850 m lava fountains, 8–11 km a.s.l. buoyant tephra column, and
// basaltic lava flows cascading down the western headwall into Valle del Bove).
// No wall-clock state — pausing, reverse scrubbing and seeking are exact.
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const mix = (a, b, t) => a + (b - a) * t;
export function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// Continuous modern paroxysm clock u in [0, 1]:
//   0.00..0.10 -> -7200..-2700 s  (-2 h to -45 min: passive summit degassing)
//   0.10..0.22 -> -2700..-600 s   (-45 to -10 min: Strombolian unrest)
//   0.22..0.34 -> -600..300 s     (-10 to +5 min: vent intensification & fire-spatter onset)
//   0.34..0.80 -> 300..3900 s     (+5 to +65 min: lava fountain climax, VdB overflow & advance)
//   0.80..0.90 -> 3900..10800 s   (+65 min to +3 h: paroxysm waning)
//   0.90..1.00 -> 10800..43200 s  (+3 to +12 h: cooling lava channels & SE basaltic ashfall)
export function eruptionClock(u) {
  const x = clamp(u, 0, 1);
  if (x < 0.10) return mix(-7200, -2700, x / 0.10);
  if (x < 0.22) return mix(-2700, -600, (x - 0.10) / 0.12);
  if (x < 0.34) return mix(-600, 300, (x - 0.22) / 0.12);
  if (x < 0.80) return mix(300, 3900, (x - 0.34) / 0.46);
  if (x < 0.90) return mix(3900, 10800, (x - 0.80) / 0.10);
  return mix(10800, 43200, (x - 0.90) / 0.10);
}

// Paroxysm intensity envelope + fresh scoria rampart accumulation on the SE Crater cone
export function paroxysmEvolution(time) {
  const unrest = smooth(-4200, 0, time);
  const fountain = smooth(-120, 360, time) * (1 - smooth(3100, 4300, time));
  const rampart = smooth(0, 3900, time);
  const overflow = smooth(300, 1200, time) * (1 - smooth(3600, 4600, time));
  return { unrest, fountain, rampart, overflow };
}

// Subtle realistic scoria-cone growth around the Southeast Crater rim during a paroxysm (~26 m)
export function summitHeight(raw, x, z, time, g) {
  const vx = g.cx + g.vx, vz = g.cz + g.vz;
  const dx = x - vx, dz = z - vz;
  const r2 = dx * dx + dz * dz;
  if (r2 > 950 * 950) return raw;
  const ev = paroxysmEvolution(time);
  if (ev.rampart <= 1e-4) return raw;
  const r = Math.sqrt(r2);
  const ring = Math.exp(-Math.pow((r - 175) / 145, 2));
  const apron = Math.exp(-Math.pow(r / 420, 2)) * smooth(65, 160, r);
  return raw + (24 * ring + 8 * apron) * ev.rampart;
}

export const SUMMIT_GLSL = /* glsl */`
uniform vec3 uParoxState; // x = unrest, y = fountain, z = rampart
uniform vec2 uVentPos;
float summitH(float raw, vec2 xz) {
  vec2 d = xz - uVentPos;
  float r2 = dot(d, d);
  if (r2 > 902500.0 || uParoxState.z < 0.001) return raw;
  float r = sqrt(r2);
  float ring = exp(-pow((r - 175.0) / 145.0, 2.0));
  float apron = exp(-pow(r / 420.0, 2.0)) * smoothstep(65.0, 160.0, r);
  return raw + (24.0 * ring + 8.0 * apron) * uParoxState.z;
}
`;

function random(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

export function pathAt(path, age, lateral = 0) {
  const t = clamp(age, 0, path.duration);
  let lo = 0, hi = path.points.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (path.points[m].t <= t) lo = m;
    else hi = m;
  }
  const a = path.points[lo], b = path.points[hi];
  const f = (t - a.t) / Math.max(1e-9, b.t - a.t);
  const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz) || 1;
  return {
    x: mix(a.x, b.x, f) - (dz / d) * lateral,
    z: mix(a.z, b.z, f) + (dx / d) * lateral,
    s: mix(a.s, b.s, f),
    vx: dx / Math.max(0.001, b.t - a.t),
    vz: dz / Math.max(0.001, b.t - a.t),
  };
}

// Trace 4 channelized basaltic lava routes spilling from the SE Crater rim
// eastward over the steep western wall and spreading across the Valle del Bove floor.
export function traceFlowPaths(terrain, g) {
  const vx0 = g.cx + g.vx;
  const vz0 = g.cz + g.vz;
  // Launch bearings fan east-southeast into the Valle del Bove headwall
  const bearings = [-0.28, -0.05, 0.18, 0.42];
  return bearings.map((ang, laneIdx) => {
    const dx0 = Math.cos(ang), dz0 = Math.sin(ang);
    const raw = [];
    // Initial 360 m spill out of SE Crater rim onto the upper Valle del Bove headwall
    for (let s = 30; s <= 360; s += 30) {
      raw.push({ x: vx0 + dx0 * s, z: vz0 + dz0 * s });
    }
    let { x, z } = raw.at(-1);
    let dx = dx0, dz = dz0;
    for (let k = 0; k < 280; k++) {
      const e = 25;
      const gx = (terrain(x + e, z) - terrain(x - e, z)) / (2 * e);
      const gz = (terrain(x, z + e) - terrain(x, z - e)) / (2 * e);
      const n = Math.hypot(gx, gz);
      if (n > 1e-5) {
        dx = 0.58 * dx - 0.42 * (gx / n);
        dz = 0.58 * dz - 0.42 * (gz / n);
      }
      const m = Math.hypot(dx, dz) || 1;
      dx /= m; dz /= m;
      x += dx * 28; z += dz * 28;
      if (Math.abs(x) > g.half - 200 || Math.abs(z) > g.half - 200) break;
      if (terrain(x, z) < 950 && k > 80) break; // pool on lower Valle del Bove floor
      raw.push({ x, z });
    }

    // Basaltic ʻaʻā lava channel advance speed: fast (~3–5 m/s) down the 30° headwall,
    // slowing (~0.5–1.2 m/s) as it cools and spreads across the flatter Valle del Bove floor.
    const first = raw[0];
    const points = [{ ...first, y: terrain(first.x, first.z), s: 0, t: 0, v: 3.4 }];
    for (let i = 1; i < raw.length; i++) {
      const a = points.at(-1), p = raw[i];
      const ds = Math.hypot(p.x - a.x, p.z - a.z);
      const y = terrain(p.x, p.z);
      const slope = Math.max(0.01, (a.y - y) / Math.max(1, ds));
      const cooling = Math.exp(-a.s / (4800 + laneIdx * 450));
      const v = clamp(0.45 + 9.5 * slope * cooling, 0.35, 5.2);
      const dt = ds / Math.max(0.25, 0.5 * (a.v + v));
      const tNext = a.t + dt;
      if (tNext > 3900) break;
      points.push({ ...p, y, s: a.s + ds, t: tNext, v });
    }
    return { points, duration: points.at(-1).t, length: points.at(-1).s };
  });
}

// Basaltic Etna ash is noticeably darker charcoal-brown than Börzsöny's pale andesite
const colors = {
  darkAsh: [0.22, 0.20, 0.19],
  ash: [0.34, 0.32, 0.30],
  warmAsh: [0.46, 0.34, 0.26],
  steam: [0.90, 0.92, 0.94],
  fall: [0.38, 0.36, 0.34],
};

// Entraining buoyant-parcel plume rise model (stably stratified Mediterranean troposphere)
export function plumeRiseProfile(speed, buoyancy, stability = 0.0115, entrainment = 0.014) {
  const heights = new Float32Array(721);
  let y = 0, v = speed, b = buoyancy, stopped = false;
  for (let t = 1; t < heights.length; t++) {
    for (let k = 0; k < 4 && !stopped; k++) {
      b -= 0.25 * (stability * stability * v + entrainment * b);
      v += 0.25 * (b - 0.00022 * v * Math.abs(v));
      if (v <= 0) stopped = true;
      else y += v * 0.25;
    }
    heights[t] = y;
  }
  return heights;
}

function profileNeutralTime(profile) {
  const peak = profile[profile.length - 1] * 0.94;
  for (let t = 8; t < profile.length; t++) if (profile[t] >= peak) return t;
  return profile.length - 1;
}

export function createEruption(g, terrain) {
  const R = random(91807);
  const paths = traceFlowPaths(terrain, g);
  const ventX = g.cx + g.vx, ventZ = g.cz + g.vz;
  const ventY = terrain(ventX, ventZ) + 18;
  const vorX = g.cx + (g.vorX ?? g.vx - 700), vorZ = g.cz + (g.vorZ ?? g.vz - 450);
  const vorY = terrain(vorX, vorZ) + 15;
  const craters = g.craters || [
    { x: ventX, z: ventZ, h: ventY },
    { x: vorX, z: vorZ, h: vorY },
  ];

  const plume = [], fountainClots = [], flows = [], fallout = [], deposits = [];

  const mkBank = (count, vMin, vSpan, bMin, bSpan, stab = 0.0115, ent = 0.014) =>
    Array.from({ length: count }, () => {
      const profile = plumeRiseProfile(vMin + R() * vSpan, bMin + R() * bSpan, stab, ent);
      return { profile, neutralT: profileNeutralTime(profile) };
    });

  // Sustained Etna paroxysmal tephra column (buoyancy-driven convective column reaching ~8-11 km a.s.l.)
  const colBank = mkBank(18, 72, 46, 1.05, 0.72, 0.0110, 0.0130);
  const waneBank = mkBank(12, 42, 36, 0.42, 0.42, 0.012, 0.016);

  const plumeAt = (d, a) => {
    const maxT = d.profile.length - 1.001;
    const t = clamp(a, 0, maxT);
    const j = Math.floor(t);
    const rise = mix(d.profile[j], d.profile[j + 1], t - j);
    const colExpand = (1 - Math.exp(-a / 55)) * a * 2.15;
    const umbrella = smooth(d.neutralT * 0.68, d.neutralT + 140, a) * a * d.umbrella;
    const fan = colExpand + umbrella;
    const windShear = 1 + rise / 4600;
    return {
      x: d.x + g.wind.x * a * windShear + Math.cos(d.angle) * fan,
      y: d.y + rise,
      z: d.z + g.wind.z * a * windShear + Math.sin(d.angle) * fan,
      rise,
    };
  };

  // 1. Dense continuous dark-basaltic tephra column during the paroxysm (0..3950 s)
  for (let i = 0; i < 3200; i++) {
    const tFrac = i / 3200;
    const birth = tFrac * 3900 + (R() - 0.5) * 6;
    const climax = smooth(0, 320, birth) * (1 - smooth(3000, 3950, birth));
    const pulse = 0.76 + 0.24 * Math.sin(birth * 0.065);
    const a = R() * Math.PI * 2;
    const rad = Math.pow(R(), 0.7) * (85 + 75 * climax);
    const useMain = climax > 0.28;
    const bank = useMain ? colBank : waneBank;
    const bk = bank[(i + ((R() * 4) | 0)) % bank.length];
    plume.push({
      birth,
      x: ventX + Math.cos(a) * rad,
      z: ventZ + Math.sin(a) * rad,
      y: ventY + 45,
      profile: bk.profile,
      neutralT: bk.neutralT,
      angle: a,
      umbrella: (1.7 + R() * 2.4) * (0.55 + 0.45 * climax),
      size: (165 + R() * 120) * (0.68 + 0.42 * climax),
      life: 440 + R() * 200,
      heatBias: (0.85 + 0.60 * climax) * pulse,
      tint: i % 3 === 0 ? colors.warmAsh : i % 2 === 0 ? colors.darkAsh : colors.ash,
    });
  }

  // 2. Multi-layer incandescent basaltic lava fountain (inner fire-jet core + spatter curtain + ballistic bombs)
  for (let i = 0; i < 760; i++) {
    const a = R() * Math.PI * 2;
    const layer = i < 300 ? 0 : i < 590 ? 1 : 2; // 0 = searing fire-jet core, 1 = fountain curtain, 2 = ballistic bombs
    const el = layer === 0 ? (1.39 + R() * 0.17) : layer === 1 ? (1.06 + R() * 0.33) : (0.62 + R() * 0.52);
    const v = layer === 0 ? (96 + R() * 54) : layer === 1 ? (74 + R() * 52) : (58 + R() * 62);
    const spread = layer === 0 ? 28 : layer === 1 ? 46 : 58;
    const period = layer === 0 ? (8.5 + R() * 5.5) : layer === 1 ? (12 + R() * 7) : (16 + R() * 11);
    const phase = R() * period;
    fountainClots.push({
      x: ventX + (R() - 0.5) * spread,
      y: ventY + (layer === 0 ? 16 : 10),
      z: ventZ + (R() - 0.5) * spread,
      vx: Math.cos(a) * Math.cos(el) * v,
      vy: Math.sin(el) * v,
      vz: Math.sin(a) * Math.cos(el) * v,
      period,
      phase,
      size: layer === 0 ? (11.5 + R() * 8.5) : layer === 1 ? (6.8 + R() * 6.0) : (3.0 + R() * 3.8),
      layer,
    });
  }

  // Sympathetic smaller incandescent spatter fountain at Voragine crater during peak climax
  const vorClots = [];
  for (let i = 0; i < 85; i++) {
    const a = R() * Math.PI * 2;
    const el = 1.15 + R() * 0.36;
    const v = 46 + R() * 42;
    const period = 10 + R() * 7;
    vorClots.push({
      x: vorX + (R() - 0.5) * 32,
      y: vorY + 8,
      z: vorZ + (R() - 0.5) * 32,
      vx: Math.cos(a) * Math.cos(el) * v,
      vy: Math.sin(el) * v,
      vz: Math.sin(a) * Math.cos(el) * v,
      period,
      phase: R() * period,
      size: 5.5 + R() * 5.0,
    });
  }

  // 3. Channelized glowing basaltic lava flows cascading into the Valle del Bove
  //    Continuous overlapping deposits: narrow incandescent central channel + wider dark ʻaʻā levees
  const WAVES = 14;
  for (let k = 0; k < WAVES; k++) {
    const lane = k % paths.length;
    const path = paths[lane];
    const birth = 140 + (k / (WAVES - 1)) * 3100 + (R() - 0.5) * 35;
    const count = 34;
    for (let i = 0; i < count; i++) {
      flows.push({
        birth: birth + (i / count) * 145,
        path: lane,
        lateral: (R() - 0.5) * 52,
        rate: 0.90 + R() * 0.22,
        size: 36 + R() * 32,
        seed: R() * Math.PI * 2,
      });
    }
    for (let j = 0; j < path.points.length; j += 2) {
      const p = path.points[j];
      const distFrac = p.s / Math.max(1, path.length);
      // Hot central molten river: white-orange cascade near SE Crater cooling to fiery orange-red in Valle del Bove
      deposits.push({
        x: p.x,
        z: p.z,
        birth: birth + p.t,
        amount: 16,
        radius: 44 + 0.014 * p.s,
        heatMul: clamp(1.04 - 0.46 * distFrac, 0.48, 1.0),
      });
      // Wider dark crusted ʻaʻā levee apron
      if ((j & 3) === 0) {
        deposits.push({
          x: p.x + (R() - 0.5) * 32,
          z: p.z + (R() - 0.5) * 32,
          birth: birth + p.t + 15,
          amount: 12,
          radius: 84 + 0.028 * p.s,
          heatMul: clamp(0.46 - 0.24 * distFrac, 0.18, 0.46),
        });
      }
    }
  }

  // Glowing incandescent spatter apron raining down onto the upper Southeast Crater flanks
  for (let i = 0; i < 64; i++) {
    const a = R() * Math.PI * 2;
    const rad = 55 + Math.pow(R(), 0.8) * 290;
    deposits.push({
      x: ventX + Math.cos(a) * rad,
      z: ventZ + Math.sin(a) * rad,
      birth: 120 + (i / 64) * 2400,
      amount: 12,
      radius: 44 + R() * 34,
      heatMul: 0.92,
    });
  }
  deposits.sort((a, b) => a.birth - b.birth);

  // 4. Downwind SE basaltic tephra fallout
  for (let i = 0; i < 1100; i++) {
    const parent = plume[(R() * plume.length) | 0];
    const release = 45 + R() * 140;
    const pos = plumeAt(parent, release);
    const a = {
      birth: parent.birth + release,
      x: pos.x + (R() - 0.5) * 420,
      y: pos.y,
      z: pos.z + (R() - 0.5) * 420,
      vx: g.wind.x,
      vz: g.wind.z,
      fall: i % 4 === 0 ? 0.45 + R() * 0.7 : 2.2 + R() * 5.5,
      size: 14 + R() * 18,
      amount: 8 + R() * 14,
    };
    let lo = 0, hi = 24000;
    for (let j = 0; j < 24; j++) {
      const t = (lo + hi) / 2;
      if (a.y - a.fall * t > terrain(a.x + a.vx * t, a.z + a.vz * t)) lo = t;
      else hi = t;
    }
    a.hit = hi;
    a.hitX = a.x + a.vx * hi;
    a.hitZ = a.z + a.vz * hi;
    fallout.push(a);
  }

  function sample(time, surface = terrain) {
    const smoke = [], glow = [], flowDeposits = [], ashDeposits = [];
    const puff = (kind, x, y, z, size, alpha, color, age, life, heat = 0, seed = 0, gy = undefined) =>
      smoke.push(gy === undefined
        ? { kind, x, y, z, size, alpha, color, age, life, heat, seed }
        : { kind, x, y, z, size, alpha, color, age, life, heat, seed, gy });

    const ev = paroxysmEvolution(time);

    // Persistent white volcanic degassing plumes from all 4 summit craters (graceful tall steam in quiet/cooling phases)
    const quietMode = time < 0 || time > 3900;
    const degasCount = time < 0 ? 78 : time > 3900 ? 68 : 28;
    for (let i = 0; i < degasCount; i++) {
      const cr = craters[i % craters.length];
      const period = quietMode ? 110 : 85;
      const age = (((time * 0.35 + i * 2.87) % period) + period) % period;
      const frac = age / period;
      const a = i * 2.39996;
      const rr = 14 + (i % 4) * 18;
      const x = cr.x + Math.cos(a) * rr + g.wind.x * age * (quietMode ? 0.55 : 0.36);
      const z = cr.z + Math.sin(a) * rr + g.wind.z * age * (quietMode ? 0.55 : 0.36);
      const gY = cr.h ?? surface(x, z);
      const lift = age * (quietMode ? (5.4 + 2.2 * ev.unrest) : (3.8 + 2.4 * ev.unrest));
      const fade = smooth(0, 0.08, frac) * (1 - smooth(0.45, 1.0, frac));
      const alpha = (quietMode ? (0.44 + 0.16 * ev.unrest) : (0.20 + 0.14 * ev.unrest)) * fade;
      const sz = quietMode ? (72 + age * 2.4) : (38 + age * 1.65);
      puff(4, x, gY + 26 + lift, z, sz, alpha, colors.steam, age, period, 0, i, gY);
    }

    // Pre-paroxysm escalating Strombolian bursts inside the SE Crater (-7200..0 s)
    if (time < 0) {
      const strom = smooth(-3600, 0, time);
      if (strom > 0.04) {
        const nBursts = Math.floor(36 + 180 * strom);
        for (let i = 0; i < nBursts; i++) {
          const fc = fountainClots[i];
          const age = (((time + fc.phase) % fc.period) + fc.period) % fc.period;
          const sc = 0.24 + 0.48 * strom;
          const tFlight = age * 0.65;
          const y = fc.y + fc.vy * sc * tFlight - 4.905 * tFlight * tFlight;
          if (y < ventY - 40) continue;
          glow.push({
            x: fc.x + fc.vx * sc * tFlight,
            y,
            z: fc.z + fc.vz * sc * tFlight,
            vx: fc.vx * sc,
            vy: fc.vy * sc - 9.81 * tFlight,
            vz: fc.vz * sc,
            size: fc.size * (0.55 + 0.45 * strom),
            temp: clamp((0.72 + 0.35 * strom) * Math.exp(-tFlight / 6.5), 0.2, 1.15),
          });
        }
      }
      return { smoke, glow, flowDeposits, ashDeposits };
    }

    // Dense active paroxysm tephra column with glowing fiery fountain under-illumination
    for (const d of plume) {
      const age = time - d.birth;
      if (age <= 0 || age >= d.life) continue;
      const p = plumeAt(d, age);
      const fade = 1 - smooth(d.life * 0.36, d.life, age);
      const heat = d.heatBias * Math.exp(-age / 28);
      puff(
        0, p.x, p.y, p.z,
        d.size + p.rise * 0.16 + Math.min(age, 280) * 1.9,
        0.64 * fade, d.tint, age, d.life, heat, d.angle,
      );
    }

    // Continuous billowing convective throat directly atop the lava fountain (eliminates base gap & beading)
    if (ev.fountain > 0.05) {
      const throatCount = 64;
      for (let i = 0; i < throatCount; i++) {
        const period = 26 + (i % 7) * 2.4;
        const age = (((time + i * 1.93) % period) + period) % period;
        const frac = age / period;
        const a = i * 2.39996 + time * 0.018;
        const spread = (35 + 165 * frac) * (0.6 + 0.5 * ev.fountain);
        const rise = 70 + frac * (1150 + 550 * ev.fountain);
        const x = ventX + Math.cos(a) * spread + g.wind.x * age * (0.9 + rise / 4200);
        const z = ventZ + Math.sin(a) * spread + g.wind.z * age * (0.9 + rise / 4200);
        const sz = (165 + 290 * frac) * (0.65 + 0.45 * ev.fountain);
        const fade = smooth(0, 0.08, frac) * (1 - smooth(0.68, 1.0, frac));
        const heat = (1.15 * ev.fountain) * Math.exp(-frac * 2.2);
        const tint = i % 3 === 0 ? colors.warmAsh : i % 2 === 0 ? colors.darkAsh : colors.ash;
        puff(0, x, ventY + rise, z, sz, 0.62 * ev.fountain * fade, tint, age, period, heat, a);
      }
    }

    // Sustained 3-layer incandescent lava fountain (600-850 m blazing core + spatter curtain + bombs)
    if (ev.fountain > 0.02) {
      const fScale = 0.40 + 0.68 * ev.fountain;
      const activeClots = Math.floor(fountainClots.length * clamp(0.30 + 0.78 * ev.fountain, 0, 1));
      for (let i = 0; i < activeClots; i++) {
        const fc = fountainClots[i];
        const age = (((time + fc.phase) % fc.period) + fc.period) % fc.period;
        const tF = age * (fc.layer === 0 ? 0.88 : fc.layer === 1 ? 0.98 : 1.08);
        const x = fc.x + fc.vx * fScale * tF;
        const z = fc.z + fc.vz * fScale * tF;
        const y = fc.y + fc.vy * fScale * tF - 4.905 * tF * tF;
        const ground = y < ventY + 110 ? surface(x, z) : ventY - 350;
        if (y < ground - 15) continue;
        const baseT = fc.layer === 0 ? 1.18 : fc.layer === 1 ? 0.98 : 0.84;
        glow.push({
          x,
          y: Math.max(y, ground + 4),
          z,
          vx: fc.vx * fScale,
          vy: fc.vy * fScale - 9.81 * tF,
          vz: fc.vz * fScale,
          size: fc.size * (0.76 + 0.38 * ev.fountain),
          temp: clamp(baseT * Math.exp(-tF / (fc.layer === 0 ? 15 : 11)), 0.18, 1.18),
        });
      }

      // Sympathetic Voragine glowing spatter jet during climax
      if (ev.fountain > 0.45) {
        const vScale = (ev.fountain - 0.40) * 1.45;
        for (let i = 0; i < vorClots.length; i++) {
          const fc = vorClots[i];
          const age = (((time + fc.phase) % fc.period) + fc.period) % fc.period;
          const tF = age * 0.85;
          const y = fc.y + fc.vy * vScale * tF - 4.905 * tF * tF;
          if (y < vorY - 30) continue;
          glow.push({
            x: fc.x + fc.vx * vScale * tF,
            y,
            z: fc.z + fc.vz * vScale * tF,
            vx: fc.vx * vScale,
            vy: fc.vy * vScale - 9.81 * tF,
            vz: fc.vz * vScale,
            size: fc.size * (0.7 + 0.3 * vScale),
            temp: clamp(1.02 * Math.exp(-tF / 9), 0.2, 1.05),
          });
        }
      }
    }

    // Channelized glowing lava flows descending the Valle del Bove headwall & floor + rising steam
    for (const d of flows) {
      const age = (time - d.birth) * d.rate;
      const path = paths[d.path];
      if (age < 0 || age > path.duration + 220) continue;
      const p = pathAt(path, Math.min(age, path.duration), d.lateral);
      const ground = surface(p.x, p.z);
      const f = p.s / Math.max(1, path.length);
      if (age < path.duration) {
        // Subtle molten embers/spatter mainly on the steep upper cascade so terrain lava crust stays crisp, not overblown white
        if (f < 0.42 || ((d.seed * 100) | 0) % 4 === 0) {
          glow.push({
            x: p.x,
            y: ground + 5,
            z: p.z,
            vx: p.vx * 2.2,
            vy: 0,
            vz: p.vz * 2.2,
            size: 5.5 + 4.0 * (1 - f),
            temp: clamp(0.56 * (1 - f * 0.58), 0.16, 0.64),
          });
        }
        puff(
          2, p.x, ground + 26, p.z,
          d.size * (1.15 + 0.75 * f),
          0.38 * (1 - f * 0.35), colors.warmAsh, 2, 14,
          Math.max(0.08, 0.44 * (1 - f * 0.62)), d.seed, ground,
        );
      } else {
        const ca = age - path.duration;
        puff(
          1, p.x + g.wind.x * ca * 0.24, ground + 22 + ca * 1.9, p.z + g.wind.z * ca * 0.24,
          44 + ca * 1.1, 0.22 * (1 - ca / 220), colors.steam, ca + 1, 222, 0.04 * (1 - ca / 220), d.seed, ground,
        );
      }
    }

    // Downwind basaltic tephra fallout
    for (const a of fallout) {
      const age = time - a.birth;
      if (age < 0) continue;
      if (age < a.hit) {
        puff(5, a.x + a.vx * age, a.y - a.fall * age, a.z + a.vz * age, a.size, 0.24, colors.fall, age + 1, a.hit + 2, 0, a.size);
      } else {
        ashDeposits.push({ x: a.hitX, z: a.hitZ, amount: a.amount, radius: 260 });
      }
    }

    // Glowing cooling lava-channel & spatter-apron deposits across SE Crater and Valle del Bove
    for (const d of deposits) {
      if (time >= d.birth) {
        const baseHeat = Math.exp(-(time - d.birth) / 14400);
        flowDeposits.push({ ...d, heat: baseHeat * (d.heatMul ?? 1.0) });
      }
    }

    return { smoke, glow, flowDeposits, ashDeposits };
  }

  return { paths, sample, fallout, plume, source: { x: ventX, y: ventY, z: ventZ } };
}
