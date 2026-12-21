// Cinder Coast Courier — world model: terrain, courses, flight physics, ring rules.
// Pure simulation with no DOM access, so the same step() drives play and screenshot staging.

export const COURSES = [
  { name: 'Dawn Coast Run', rings: 12, time: 150, wind: 0, dusk: 0 },
  { name: 'Ember Dusk Circuit', rings: 16, time: 170, wind: 3.2, dusk: 1 },
];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

// Deterministic hash noise so the island is identical on every load.
function hash2(x, z) {
  let n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return n - Math.floor(n);
}
function smoothNoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  return lerp(
    lerp(hash2(xi, zi), hash2(xi + 1, zi), u),
    lerp(hash2(xi, zi + 1), hash2(xi + 1, zi + 1), u), v);
}

/** Terrain height in metres at world (x, z). A volcanic island: sea, beaches, hills, a cone. */
export function terrainHeight(x, z) {
  const coast = Math.sin(z * 0.0016) * 420;               // shoreline wanders east-west
  const inland = clamp((x - coast + 500) / 900, 0, 1);    // 0 at sea, 1 deep inland
  let h = -14 + inland * 26;
  h += smoothNoise(x * 0.004, z * 0.004) * 55 * inland;
  h += smoothNoise(x * 0.016 + 9, z * 0.016) * 13 * inland;
  const coneD = Math.hypot(x - 950, z - 2600);            // the cinder cone
  h += Math.max(0, 300 - coneD * 0.42) * inland;
  const cone2D = Math.hypot(x + 500, z - 5200);
  h += Math.max(0, 190 - cone2D * 0.36) * inland;
  // Flatten a shelf for the home runway near the origin.
  const shelf = clamp(1 - Math.hypot(x, z + 60) / 420, 0, 1);
  return lerp(h, 6, shelf * shelf);
}

export const RUNWAY = { x: 0, z: 0, length: 520, width: 34, heading: 0 };

function buildRings(courseIndex) {
  const course = COURSES[courseIndex];
  const rings = [];
  let x = 0, y = 95, z = 620, heading = 0;
  for (let i = 0; i < course.rings; i++) {
    rings.push({ x, y, z, r: 30 - Math.min(8, i * 0.5), heading, state: 'waiting' });
    const turn = Math.sin(i * 1.7 + courseIndex * 2.1) * 0.42;
    heading += turn;
    const gap = 560 + (i % 3) * 90;
    x += Math.sin(heading) * gap;
    z += Math.cos(heading) * gap;
    y = clamp(y + Math.sin(i * 2.3 + 1) * 55, 62, 215);
    y = Math.max(y, terrainHeight(x, z) + 55);
  }
  rings[0].state = 'next';
  return rings;
}

export function createWorld(courseIndex = 0) {
  const course = COURSES[courseIndex];
  return {
    courseIndex, course,
    phase: 'title',            // title | flying | paused | crashed | finished | timeout
    time: 0, timeLeft: course.time, score: 0, combo: 0, bestCombo: 0,
    rings: buildRings(courseIndex), ringIndex: 0, ringsHit: 0, ringsMissed: 0,
    plane: {
      x: 0, y: 88, z: -260, heading: 0, pitch: 0.04, roll: 0,
      speed: 58, throttle: 0.62, vertical: 0, stalled: false, hull: 100,
    },
    message: '', messageT: 0, flash: 0, shake: 0, events: [],
    windPhase: 0,
  };
}

export function resetWorld(world, courseIndex = world.courseIndex) {
  Object.assign(world, createWorld(courseIndex));
  world.phase = 'flying';
  return world;
}

function say(world, text) { world.message = text; world.messageT = 2.6; }

/**
 * Advance the simulation. input: { pitch, roll, throttleDelta, brake } each in -1..1.
 * Returns event names raised this step ('ring', 'miss', 'crash', 'finish', 'stall', 'timeout').
 */
export function stepWorld(world, dt, input) {
  const events = [];
  if (world.phase !== 'flying') return events;
  const p = world.plane;
  world.time += dt;
  world.timeLeft -= dt;
  world.messageT = Math.max(0, world.messageT - dt);
  world.flash = Math.max(0, world.flash - dt * 2.2);
  world.shake = Math.max(0, world.shake - dt * 1.6);
  world.windPhase += dt;

  // --- controls: throttle, banked turns, pitch with stall behaviour
  p.throttle = clamp(p.throttle + input.throttleDelta * dt * 0.55, 0, 1);
  const targetRoll = input.roll * 1.05;
  p.roll += (targetRoll - p.roll) * Math.min(1, dt * 3.4);
  const targetPitch = input.pitch * 0.52;
  p.pitch += (targetPitch - p.pitch) * Math.min(1, dt * 2.6);

  const thrust = p.throttle * 46;
  const drag = 0.0062 * p.speed * p.speed + (input.brake ? 14 : 0);
  const gravityAlongPath = -Math.sin(p.pitch) * 21;
  p.speed = clamp(p.speed + (thrust - drag + gravityAlongPath) * dt, 12, 118);

  p.stalled = p.speed < 34;
  if (p.stalled) {
    p.pitch += (-0.34 - p.pitch) * Math.min(1, dt * 1.8);   // nose drops in a stall
    if (!world._stallWarned) { events.push('stall'); world._stallWarned = true; say(world, 'STALL — nose down, add throttle!'); }
  } else world._stallWarned = false;

  const turnRate = Math.sin(p.roll) * clamp(p.speed / 62, 0.35, 1.25) * 0.62;
  p.heading += turnRate * dt;

  const wind = world.course.wind * Math.sin(world.windPhase * 0.7);
  const prev = { x: p.x, y: p.y, z: p.z };
  const horiz = Math.cos(p.pitch) * p.speed;
  p.x += (Math.sin(p.heading) * horiz + wind) * dt;
  p.z += Math.cos(p.heading) * horiz * dt;
  p.vertical = Math.sin(p.pitch) * p.speed - (p.stalled ? 13 : 0);
  p.y += p.vertical * dt;
  p.y = Math.min(p.y, 640);

  // --- ring gate: crossing the ring plane within its radius scores
  const ring = world.rings[world.ringIndex];
  if (ring) {
    const nx = Math.sin(ring.heading), nz = Math.cos(ring.heading);
    const before = (prev.x - ring.x) * nx + (prev.z - ring.z) * nz;
    const after = (p.x - ring.x) * nx + (p.z - ring.z) * nz;
    const dist = Math.hypot(p.x - ring.x, p.y - ring.y, p.z - ring.z);
    if (before < 0 && after >= 0) {
      const t = before / (before - after || 1);
      const cx = lerp(prev.x, p.x, t), cy = lerp(prev.y, p.y, t), cz = lerp(prev.z, p.z, t);
      const off = Math.hypot(cx - ring.x, cy - ring.y, cz - ring.z);
      if (off <= ring.r) {
        ring.state = 'hit';
        world.ringsHit += 1;
        world.combo += 1;
        world.bestCombo = Math.max(world.bestCombo, world.combo);
        const centreBonus = Math.round((1 - off / ring.r) * 60);
        const gained = 100 + centreBonus + world.combo * 15;
        world.score += gained;
        world.timeLeft += 6;
        world.flash = 1;
        say(world, `Ring ${world.ringsHit}/${world.rings.length}  +${gained}  (+6s)`);
        events.push('ring');
      } else {
        ring.state = 'missed';
        world.ringsMissed += 1;
        world.combo = 0;
        say(world, 'Ring missed — follow the gold arrow');
        events.push('miss');
      }
      world.ringIndex += 1;
      const next = world.rings[world.ringIndex];
      if (next) next.state = 'next';
      else {
        world.phase = 'finished';
        world.score += Math.round(world.timeLeft) * 5 + world.ringsHit * 25;
        events.push('finish');
      }
    } else if (dist > 2600) {
      say(world, 'Turn back — the next ring is behind you');
    }
  }

  // --- terrain and sea collision
  const ground = Math.max(terrainHeight(p.x, p.z), 0);
  if (p.y <= ground + 3) {
    const onRunway = Math.abs(p.x - RUNWAY.x) < RUNWAY.width && Math.abs(p.z - RUNWAY.z) < RUNWAY.length / 2;
    if (onRunway && p.speed < 46 && Math.abs(p.pitch) < 0.16 && world.ringIndex > 0) {
      p.y = ground + 3; p.pitch = 0; p.roll *= 0.8;
      p.speed = Math.max(0, p.speed - 26 * dt);
      if (p.speed < 4) { world.phase = 'finished'; world.score += 300; events.push('landed'); }
    } else {
      world.phase = 'crashed';
      world.shake = 1;
      p.hull = 0;
      events.push('crash');
    }
  }

  if (world.phase === 'flying' && world.timeLeft <= 0) {
    world.phase = 'timeout';
    events.push('timeout');
  }
  world.events = events;
  return events;
}

/** Compass heading in degrees, 0 = north (+z), clockwise. */
export function headingDegrees(plane) {
  return ((plane.heading * 180 / Math.PI) % 360 + 360) % 360;
}

export function gradeFor(world) {
  const frac = world.ringsHit / world.rings.length;
  if (world.phase === 'finished' && frac >= 0.92) return 'S — Postmaster of the Cinder Coast';
  if (frac >= 0.75) return 'A — Swift courier';
  if (frac >= 0.5) return 'B — Reliable courier';
  if (frac >= 0.25) return 'C — Fair-weather flyer';
  return 'D — The mail got wet';
}
