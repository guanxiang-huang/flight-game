// Cinder Coast Courier — entry point: input (keyboard + mouse), game loop, screens,
// deterministic screenshot staging (?shot=cover|play|dusk|finish) and a small test hook.
import { createWorld, resetWorld, stepWorld, headingDegrees } from './world.js';
import { drawScene } from './render.js';
import { FlightAudio } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const status = document.getElementById('status');
const audio = new FlightAudio();
const view = { camera: 'chase', muted: false };

let world = createWorld(0);
let frozen = false;
const keys = new Set();
const mouse = { x: 0, y: 0, active: false, lastMove: -10 };

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
}
window.addEventListener('resize', resize);
resize();

function announce() {
  const p = world.plane;
  status.textContent =
    `${world.course.name}. ${world.phase}. Score ${world.score}. ` +
    `Rings ${world.ringsHit} of ${world.rings.length}. ` +
    `Altitude ${Math.round(p.y * 3.28)} feet, speed ${Math.round(p.speed * 1.94)} knots, ` +
    `heading ${Math.round(headingDegrees(p))} degrees.`;
}

function startCourse(index) {
  world = resetWorld(world, index);
  audio.ensure(); audio.click();
  announce();
}

function togglePause() {
  if (world.phase === 'flying') world.phase = 'paused';
  else if (world.phase === 'paused') world.phase = 'flying';
  announce();
}

function primaryAction() {
  audio.ensure();
  if (world.phase === 'title') startCourse(world.courseIndex);
  else if (world.phase === 'finished' && world.courseIndex === 0) startCourse(1);
  else if (world.phase === 'finished' || world.phase === 'crashed' || world.phase === 'timeout') {
    startCourse(world.courseIndex);
  } else if (world.phase === 'paused') togglePause();
}

window.addEventListener('keydown', (event) => {
  const code = event.code;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) event.preventDefault();
  if (event.repeat) return;
  keys.add(code);
  audio.ensure();
  if (code === 'Enter') primaryAction();
  else if (code === 'KeyP' || code === 'Escape') togglePause();
  else if (code === 'KeyR' && world.phase !== 'title') startCourse(world.courseIndex);
  else if (code === 'KeyC') { view.camera = view.camera === 'chase' ? 'cockpit' : 'chase'; announce(); }
  else if (code === 'KeyM') { view.muted = audio.toggleMute(); announce(); }
  else if (code === 'Digit1' && world.phase === 'title') { world = createWorld(0); stageTitle(); }
  else if (code === 'Digit2' && world.phase === 'title') { world = createWorld(1); stageTitle(); }
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear());

canvas.addEventListener('mousemove', (event) => {
  mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
  mouse.y = (event.clientY / window.innerHeight) * 2 - 1;
  mouse.active = true;
  mouse.lastMove = performance.now() / 1000;
});
canvas.addEventListener('mousedown', () => {
  audio.ensure();
  if (world.phase !== 'flying') primaryAction();
});
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  world.plane.throttle = Math.max(0, Math.min(1, world.plane.throttle - Math.sign(event.deltaY) * 0.06));
}, { passive: false });

function readInput(now) {
  let pitch = 0, roll = 0, throttleDelta = 0;
  if (keys.has('ArrowUp')) pitch += 1;
  if (keys.has('ArrowDown')) pitch -= 1;
  if (keys.has('ArrowLeft') || keys.has('KeyA')) roll -= 1;
  if (keys.has('ArrowRight') || keys.has('KeyD')) roll += 1;
  if (keys.has('KeyW') || keys.has('ShiftLeft') || keys.has('ShiftRight')) throttleDelta += 1;
  if (keys.has('KeyS') || keys.has('ControlLeft') || keys.has('ControlRight')) throttleDelta -= 1;
  // Mouse steering takes over when the pointer moved recently and no steer key is held.
  if (pitch === 0 && roll === 0 && mouse.active && now - mouse.lastMove < 4) {
    roll = Math.max(-1, Math.min(1, mouse.x * 1.5));
    pitch = Math.max(-1, Math.min(1, -mouse.y * 1.35));
    if (Math.abs(roll) < 0.07) roll = 0;
    if (Math.abs(pitch) < 0.07) pitch = 0;
  }
  return { pitch, roll, throttleDelta, brake: keys.has('Space') };
}

function handleEvents(events) {
  for (const event of events) {
    if (event === 'ring') audio.ring(world.combo);
    else if (event === 'miss') audio.miss();
    else if (event === 'stall') audio.stall();
    else if (event === 'crash') audio.crash();
    else if (event === 'finish' || event === 'landed') audio.finish();
  }
  if (events.length) announce();
}

// --- Screenshot staging: real world states, positioned so each frame shows the game at work.
function placeBeforeRing(index, distance, side = 0, above = 0) {
  const ring = world.rings[index];
  const p = world.plane;
  p.x = ring.x - Math.sin(ring.heading) * distance + Math.cos(ring.heading) * side;
  p.z = ring.z - Math.cos(ring.heading) * distance - Math.sin(ring.heading) * side;
  p.y = ring.y + above;
  p.heading = ring.heading;
}

function stageTitle() {
  world.phase = 'title';
  world.time = 14.2;
  placeBeforeRing(0, 330, -78, 12);
  Object.assign(world.plane, { pitch: 0.05, roll: -0.16, speed: 64, throttle: 0.68, vertical: 3 });
  world.timeLeft = world.course.time;
}

function stageShot(name) {
  frozen = true;
  if (name === 'play') {
    world = createWorld(0);
    world.phase = 'flying';
    world.time = 47.6; world.timeLeft = 104; world.score = 1285;
    world.combo = 3; world.bestCombo = 3; world.ringsHit = 3; world.ringIndex = 3;
    world.rings.forEach((ring, i) => { ring.state = i < 3 ? 'hit' : i === 3 ? 'next' : 'waiting'; });
    placeBeforeRing(3, 390, 42, 10);
    Object.assign(world.plane, { pitch: 0.07, roll: 0.30, speed: 72, throttle: 0.78, vertical: 5 });
    world.message = 'Ring 3/12  +175  (+6s)'; world.messageT = 2.4; world.flash = 0.3;
  } else if (name === 'dusk') {
    world = createWorld(1);
    world.phase = 'flying';
    view.camera = 'cockpit';
    world.time = 83.4; world.timeLeft = 88; world.score = 2410;
    world.combo = 5; world.bestCombo = 5; world.ringsHit = 6; world.ringIndex = 6;
    world.rings.forEach((ring, i) => { ring.state = i < 6 ? 'hit' : i === 6 ? 'next' : 'waiting'; });
    placeBeforeRing(6, 310, -26, 6);
    Object.assign(world.plane, { pitch: 0.03, roll: -0.22, speed: 79, throttle: 0.84, vertical: 2 });
    world.message = 'Ember Dusk — crosswind from the west'; world.messageT = 2.4;
  } else if (name === 'finish') {
    world = createWorld(0);
    world.phase = 'finished';
    world.time = 121.8; world.timeLeft = 41; world.score = 3480;
    world.combo = 8; world.bestCombo = 8; world.ringsHit = 12; world.ringIndex = 12;
    world.rings.forEach((ring) => { ring.state = 'hit'; });
    Object.assign(world.plane, {
      x: 150, y: 122, z: -560, heading: -0.13, pitch: -0.02, roll: 0.10,
      speed: 61, throttle: 0.55, vertical: -1,
    });
  } else {
    world = createWorld(0);
    stageTitle();
  }
  announce();
}

const shot = new URLSearchParams(location.search).get('shot');
if (shot) stageShot(shot);
else stageTitle();

let last = performance.now();
let announceTimer = 0;
function frame(nowMs) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.033, (nowMs - last) / 1000);
  last = nowMs;
  if (!frozen && world.phase === 'flying') {
    const input = readInput(nowMs / 1000);
    const steps = 2;
    for (let i = 0; i < steps; i++) handleEvents(stepWorld(world, dt / steps, input));
    announceTimer += dt;
    if (announceTimer > 2) { announceTimer = 0; announce(); }
  } else if (!frozen && world.phase === 'title') {
    world.time += dt;   // prop, strobe and lighthouse keep living behind the title panel
  }
  audio.update(world.plane, world.phase === 'flying');
  drawScene(ctx, world, canvas.width, canvas.height, view);
}
requestAnimationFrame(frame);
announce();

// Test hook: lets local headless checks read state and drive the same public actions.
window.__flight = {
  get world() { return world; },
  view,
  start: startCourse,
  snapshot() {
    const p = world.plane;
    return {
      phase: world.phase, course: world.course.name, score: world.score,
      ringsHit: world.ringsHit, ringIndex: world.ringIndex, timeLeft: world.timeLeft,
      x: p.x, y: p.y, z: p.z, heading: headingDegrees(p), pitch: p.pitch, roll: p.roll,
      speed: p.speed, throttle: p.throttle, stalled: p.stalled, camera: view.camera, muted: view.muted,
    };
  },
};
