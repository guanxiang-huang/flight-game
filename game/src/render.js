// Cinder Coast Courier — canvas renderer: chase/cockpit camera over a projected 3D island,
// the courier plane, target rings, lit instruments and the full flight HUD.
import { terrainHeight, headingDegrees, RUNWAY, gradeFor } from './world.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

function mix(c1, c2, t) {
  return `rgb(${Math.round(lerp(c1[0], c2[0], t))},${Math.round(lerp(c1[1], c2[1], t))},${Math.round(lerp(c1[2], c2[2], t))})`;
}
function hash2(x, z) {
  const n = Math.sin(x * 157.3 + z * 269.5) * 28001.8384;
  return n - Math.floor(n);
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Camera basis from the plane's heading; the camera trails behind and above the aircraft.
function makeCamera(world, W, H, view) {
  const p = world.plane;
  const cp = p.pitch * 0.5;
  const fwd = [Math.sin(p.heading) * Math.cos(cp), Math.sin(cp), Math.cos(p.heading) * Math.cos(cp)];
  const right = [Math.cos(p.heading), 0, -Math.sin(p.heading)];
  const up = [
    fwd[1] * right[2] - fwd[2] * right[1],
    fwd[2] * right[0] - fwd[0] * right[2],
    fwd[0] * right[1] - fwd[1] * right[0],
  ];
  const back = view.camera === 'cockpit' ? 1.5 : 24;
  const lift = view.camera === 'cockpit' ? 2.2 : 7.5;
  const shake = world.shake * 6;
  const cam = [
    p.x - fwd[0] * back + (hash2(world.time * 40, 1) - 0.5) * shake,
    p.y - fwd[1] * back + lift + (hash2(2, world.time * 40) - 0.5) * shake,
    p.z - fwd[2] * back,
  ];
  const focal = H * 1.02;
  const rollTilt = -p.roll * 0.32;
  const cosR = Math.cos(rollTilt), sinR = Math.sin(rollTilt);
  return {
    cam, fwd,
    project(x, y, z) {
      const dx = x - cam[0], dy = y - cam[1], dz = z - cam[2];
      const cz = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
      if (cz < 3) return null;
      const cx = dx * right[0] + dy * right[1] + dz * right[2];
      const cy = dx * up[0] + dy * up[1] + dz * up[2];
      let sx = cx / cz * focal, sy = -cy / cz * focal;
      const rx = sx * cosR - sy * sinR, ry = sx * sinR + sy * cosR;
      return { x: W / 2 + rx, y: H * 0.5 + ry, depth: cz, scale: focal / cz };
    },
  };
}

function drawSky(ctx, world, W, H) {
  const dusk = world.course.dusk;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, mix([62, 132, 205], [38, 34, 86], dusk));
  g.addColorStop(0.45, mix([140, 196, 232], [150, 84, 110], dusk));
  g.addColorStop(0.72, mix([250, 214, 160], [250, 140, 84], dusk));
  g.addColorStop(1, mix([252, 226, 182], [214, 110, 80], dusk));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  // Sun, placed by bearing so it swings across the sky as you turn.
  const sunBearing = 2.25 - world.plane.heading;
  const sx = W / 2 + Math.sin(sunBearing) * W * 0.72;
  const sy = H * (0.34 + dusk * 0.16) - world.plane.pitch * H * 0.5;
  if (Math.cos(sunBearing) > -0.25) {
    const glow = ctx.createRadialGradient(sx, sy, 4, sx, sy, H * 0.42);
    glow.addColorStop(0, 'rgba(255,244,200,0.95)');
    glow.addColorStop(0.18, 'rgba(255,214,140,0.55)');
    glow.addColorStop(1, 'rgba(255,190,110,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff6d8';
    ctx.beginPath(); ctx.arc(sx, sy, H * 0.038, 0, Math.PI * 2); ctx.fill();
  }
  if (dusk) {
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = 0; i < 90; i++) {
      const x = hash2(i, 7) * W, y = hash2(i, 13) * H * 0.4;
      ctx.globalAlpha = 0.25 + hash2(i, 21) * 0.7;
      ctx.fillRect(x, y, 2, 2);
    }
    ctx.globalAlpha = 1;
  }
}

function terrainColour(h, slope, jitter, dusk) {
  let c;
  if (h < 1.5) c = [36, 112, 158];                    // sea shallows
  else if (h < 7) c = [232, 204, 150];               // beach
  else if (h < 34) c = [104, 168, 92];               // meadow
  else if (h < 78) c = [62, 128, 78];                // forest slopes
  else if (h < 150) c = [112, 104, 96];              // cinder rock
  else c = [226, 228, 232];                          // pale summit
  const shade = clamp(1 - slope * 0.55 + (jitter - 0.5) * 0.14, 0.55, 1.18);
  const warm = [c[0] * shade, c[1] * shade, c[2] * shade];
  const dusky = [warm[0] * 0.82 + 26, warm[1] * 0.62 + 8, warm[2] * 0.78 + 30];
  return mix(warm, dusky, dusk * 0.75);
}

function drawTerrain(ctx, world, camera, W, H) {
  const p = world.plane, dusk = world.course.dusk;
  // Sea to the horizon first, so gaps between far quads read as water.
  const sea = ctx.createLinearGradient(0, H * 0.42, 0, H);
  sea.addColorStop(0, mix([92, 160, 198], [70, 70, 128], dusk));
  sea.addColorStop(1, mix([30, 96, 148], [34, 44, 96], dusk));
  ctx.fillStyle = sea; ctx.fillRect(0, H * 0.42, W, H * 0.58);

  const step = 105, span = 19;
  const gx = Math.round(p.x / step), gz = Math.round(p.z / step);
  const heights = new Map();
  const heightAt = (ix, iz) => {
    const key = ix + ',' + iz;
    if (!heights.has(key)) heights.set(key, terrainHeight(ix * step, iz * step));
    return heights.get(key);
  };
  const quads = [];
  for (let ix = gx - span; ix < gx + span; ix++) {
    for (let iz = gz - span; iz < gz + span; iz++) {
      const x0 = ix * step, z0 = iz * step;
      const corners = [
        [x0, heightAt(ix, iz), z0], [x0 + step, heightAt(ix + 1, iz), z0],
        [x0 + step, heightAt(ix + 1, iz + 1), z0 + step], [x0, heightAt(ix, iz + 1), z0 + step],
      ];
      const pts = corners.map(c => camera.project(c[0], Math.max(c[1], 0), c[2]));
      if (pts.some(q => !q)) continue;
      const depth = Math.max(...pts.map(q => q.depth));
      if (depth > 3400) continue;
      const avgH = corners.reduce((s, c) => s + c[1], 0) / 4;
      const slope = (Math.max(...corners.map(c => c[1])) - Math.min(...corners.map(c => c[1]))) / step;
      quads.push({ pts, depth, avgH, slope, jitter: hash2(ix, iz) });
    }
  }
  quads.sort((a, b) => b.depth - a.depth);
  for (const q of quads) {
    ctx.beginPath();
    ctx.moveTo(q.pts[0].x, q.pts[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(q.pts[i].x, q.pts[i].y);
    ctx.closePath();
    ctx.fillStyle = terrainColour(q.avgH, q.slope, q.jitter, dusk);
    ctx.fill();
    // Sun glitter on low water quads.
    if (q.avgH < 1.5 && q.jitter > 0.72) {
      ctx.fillStyle = 'rgba(255,240,200,0.35)';
      const cx = q.pts.reduce((s, pt) => s + pt.x, 0) / 4;
      const cy = q.pts.reduce((s, pt) => s + pt.y, 0) / 4;
      ctx.fillRect(cx - 7, cy, 14, 1.6);
    }
  }
}

function drawRunway(ctx, world, camera) {
  const { x, z, length, width } = RUNWAY;
  const corners = [
    [x - width / 2, 6.4, z - length / 2], [x + width / 2, 6.4, z - length / 2],
    [x + width / 2, 6.4, z + length / 2], [x - width / 2, 6.4, z + length / 2],
  ].map(c => camera.project(c[0], c[1], c[2]));
  if (corners.some(c => !c)) return;
  ctx.beginPath();
  ctx.moveTo(corners[0].x, corners[0].y);
  corners.slice(1).forEach(c => ctx.lineTo(c.x, c.y));
  ctx.closePath();
  ctx.fillStyle = '#3c4148'; ctx.fill();
  ctx.strokeStyle = '#f4f6f8'; ctx.lineWidth = 2; ctx.stroke();
  // Centreline dashes and threshold bars.
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 12; i++) {
    const zz = z - length / 2 + 30 + i * (length - 60) / 12;
    const a = camera.project(x - 1.1, 6.6, zz), b = camera.project(x + 1.1, 6.6, zz + 16);
    if (a && b) ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(1.5, Math.abs(b.x - a.x)), Math.max(1.5, Math.abs(b.y - a.y)));
  }
  for (const endZ of [z - length / 2 + 14, z + length / 2 - 14]) {
    for (let i = -2; i <= 2; i++) {
      const a = camera.project(x + i * 6 - 1.6, 6.6, endZ - 9), b = camera.project(x + i * 6 + 1.6, 6.6, endZ + 9);
      if (a && b) ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(1.5, Math.abs(b.x - a.x)), Math.max(1.5, Math.abs(b.y - a.y)));
    }
  }
  // Edge lights, lit amber.
  for (let i = 0; i <= 10; i++) {
    const zz = z - length / 2 + i * length / 10;
    for (const side of [-1, 1]) {
      const pt = camera.project(x + side * (width / 2 + 3), 7.6, zz);
      if (!pt) continue;
      ctx.fillStyle = '#ffd97a';
      ctx.beginPath(); ctx.arc(pt.x, pt.y, clamp(pt.scale * 0.55, 1.2, 4), 0, Math.PI * 2); ctx.fill();
    }
  }
}

function drawTreesAndVillage(ctx, world, camera) {
  const p = world.plane, dusk = world.course.dusk;
  const items = [];
  const step = 74;
  const gx = Math.round(p.x / step), gz = Math.round(p.z / step);
  for (let ix = gx - 17; ix < gx + 17; ix++) {
    for (let iz = gz - 17; iz < gz + 17; iz++) {
      const r = hash2(ix * 3, iz * 5);
      if (r > 0.42) continue;
      const x = ix * step + r * 40, z = iz * step + hash2(iz, ix) * 40;
      const h = terrainHeight(x, z);
      if (h < 9 || h > 105) continue;
      const base = camera.project(x, h, z);
      if (!base || base.depth > 2100 || base.depth < 26) continue;
      items.push({ base, h, kind: 'tree', seed: r });
    }
  }
  // Harbour village: fixed cottages with lit windows near the runway shelf.
  for (let i = 0; i < 26; i++) {
    const x = -260 + hash2(i, 31) * 190, z = -180 + hash2(i, 47) * 620;
    const h = Math.max(terrainHeight(x, z), 6);
    const base = camera.project(x, h, z);
    if (base && base.depth < 2400 && base.depth > 30) items.push({ base, h, kind: 'house', seed: hash2(i, 59) });
  }
  // Lighthouse on the western point.
  const lx = -430, lz = 980, lh = Math.max(terrainHeight(lx, lz), 4);
  const lBase = camera.project(lx, lh, lz);
  if (lBase && lBase.depth < 3000) items.push({ base: lBase, h: lh, kind: 'lighthouse', seed: 0.5 });

  items.sort((a, b) => b.base.depth - a.base.depth);
  for (const item of items) {
    const s = item.base.scale;
    if (item.kind === 'tree') {
      const th = clamp(13 * s, 2, 90);
      ctx.fillStyle = mix([38, 96, 58], [26, 54, 52], dusk);
      ctx.beginPath();
      ctx.moveTo(item.base.x, item.base.y - th);
      ctx.lineTo(item.base.x - th * 0.34, item.base.y);
      ctx.lineTo(item.base.x + th * 0.34, item.base.y);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = mix([56, 128, 70], [34, 72, 62], dusk);
      ctx.beginPath();
      ctx.moveTo(item.base.x, item.base.y - th * 1.18);
      ctx.lineTo(item.base.x - th * 0.24, item.base.y - th * 0.42);
      ctx.lineTo(item.base.x + th * 0.24, item.base.y - th * 0.42);
      ctx.closePath(); ctx.fill();
    } else if (item.kind === 'house') {
      const w = clamp(15 * s, 2, 70), hgt = w * 0.62;
      ctx.fillStyle = mix([240, 232, 214], [196, 168, 150], dusk);
      ctx.fillRect(item.base.x - w / 2, item.base.y - hgt, w, hgt);
      ctx.fillStyle = mix([176, 74, 58], [128, 56, 66], dusk);
      ctx.beginPath();
      ctx.moveTo(item.base.x - w * 0.58, item.base.y - hgt);
      ctx.lineTo(item.base.x, item.base.y - hgt * 1.55);
      ctx.lineTo(item.base.x + w * 0.58, item.base.y - hgt);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffd97a';
      ctx.fillRect(item.base.x - w * 0.28, item.base.y - hgt * 0.62, Math.max(1.4, w * 0.16), Math.max(1.4, w * 0.18));
      ctx.fillRect(item.base.x + w * 0.12, item.base.y - hgt * 0.62, Math.max(1.4, w * 0.16), Math.max(1.4, w * 0.18));
    } else {
      const w = clamp(11 * s, 3, 54), hgt = w * 3.4;
      for (let band = 0; band < 4; band++) {
        ctx.fillStyle = band % 2 ? '#e8e4da' : '#c8433c';
        const bw = w * (1 - band * 0.09);
        ctx.fillRect(item.base.x - bw / 2, item.base.y - hgt * (band + 1) / 4, bw, hgt / 4);
      }
      const beam = 0.55 + 0.45 * Math.sin(world.time * 1.4);
      ctx.fillStyle = `rgba(255,236,170,${0.75 * beam})`;
      ctx.beginPath(); ctx.arc(item.base.x, item.base.y - hgt - w * 0.22, Math.max(2.4, w * 0.3), 0, Math.PI * 2); ctx.fill();
    }
  }
}

function drawClouds(ctx, world, camera) {
  const p = world.plane;
  const step = 620;
  const gx = Math.round(p.x / step), gz = Math.round(p.z / step);
  const clouds = [];
  for (let ix = gx - 4; ix <= gx + 4; ix++) {
    for (let iz = gz - 4; iz <= gz + 4; iz++) {
      const r = hash2(ix * 7, iz * 11);
      if (r > 0.55) continue;
      const x = ix * step + r * 380, z = iz * step + hash2(iz, ix * 3) * 380;
      const y = 300 + hash2(ix, iz * 9) * 170;
      const pt = camera.project(x, y, z);
      if (pt && pt.depth > 260 && pt.depth < 4200) clouds.push({ pt, seed: r });
    }
  }
  clouds.sort((a, b) => b.pt.depth - a.pt.depth);
  for (const cloud of clouds) {
    const w = clamp(210 * cloud.pt.scale, 24, 340);
    ctx.fillStyle = world.course.dusk ? 'rgba(238,190,196,0.82)' : 'rgba(255,252,248,0.9)';
    for (let i = 0; i < 5; i++) {
      const ox = (i - 2) * w * 0.21, oy = Math.sin(i * 2.1 + cloud.seed * 9) * w * 0.045;
      ctx.beginPath();
      ctx.ellipse(cloud.pt.x + ox, cloud.pt.y + oy, w * (0.24 - Math.abs(i - 2) * 0.035), w * 0.105, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawRings(ctx, world, camera) {
  const rings = world.rings
    .map(ring => ({ ring, centre: camera.project(ring.x, ring.y, ring.z) }))
    .filter(item => item.centre && item.centre.depth < 3600)
    .sort((a, b) => b.centre.depth - a.centre.depth);
  for (const { ring } of rings) {
    const right = [Math.cos(ring.heading), 0, -Math.sin(ring.heading)];
    const pts = [];
    for (let i = 0; i <= 40; i++) {
      const a = i / 40 * Math.PI * 2;
      const pt = camera.project(
        ring.x + right[0] * Math.cos(a) * ring.r,
        ring.y + Math.sin(a) * ring.r,
        ring.z + right[2] * Math.cos(a) * ring.r);
      if (!pt) { pts.length = 0; break; }
      pts.push(pt);
    }
    if (!pts.length) continue;
    const styles = {
      next: ['#ffc93c', 1], waiting: ['rgba(110,220,255,0.75)', 0.75],
      hit: ['rgba(96,230,150,0.55)', 0.6], missed: ['rgba(255,110,100,0.45)', 0.55],
    };
    const [colour, alpha] = styles[ring.state];
    const width = clamp(2.1 * pts[0].scale, 2.5, 15);
    ctx.save();
    ctx.globalAlpha = alpha;
    if (ring.state === 'next') { ctx.shadowColor = '#ffb52e'; ctx.shadowBlur = 22 + Math.sin(world.time * 5) * 7; }
    ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    pts.slice(1).forEach(pt => ctx.lineTo(pt.x, pt.y));
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = Math.max(1.2, width * 0.32);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    pts.slice(1).forEach(pt => ctx.lineTo(pt.x, pt.y));
    ctx.stroke();
    // Pennant flags on the next ring so it reads at a distance.
    if (ring.state === 'next') {
      ctx.fillStyle = '#ff5d47';
      for (const idx of [5, 15, 25, 35]) {
        const pt = pts[idx], s = clamp(5.5 * pt.scale, 4, 26);
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y); ctx.lineTo(pt.x + s, pt.y + s * 0.32); ctx.lineTo(pt.x, pt.y + s * 0.64);
        ctx.closePath(); ctx.fill();
      }
    }
    ctx.restore();
  }
}

// The courier plane from behind: cream fuselage, coral wings, lit canopy, spinning prop tips.
function drawPlane(ctx, world, W, H, view) {
  const p = world.plane;
  const s = Math.min(W, H) / 700;
  const cx = W / 2, cy = H * 0.665 + Math.sin(world.time * 2.2) * 3 * s;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(p.roll * 0.82);
  ctx.scale(s * 1.06, s * 0.8);

  if (view.camera === 'cockpit') {
    // Nose and cowling only; the dashboard carries the instruments.
    const nose = ctx.createLinearGradient(0, -70, 0, 90);
    nose.addColorStop(0, '#f7ead2'); nose.addColorStop(1, '#d96f4e');
    ctx.fillStyle = nose;
    ctx.fillStyle = '#f3e3c2';
    ctx.beginPath();
    ctx.moveTo(-330, 128); ctx.quadraticCurveTo(-160, 84, -52, 78);
    ctx.lineTo(52, 78); ctx.quadraticCurveTo(160, 84, 330, 128);
    ctx.quadraticCurveTo(160, 142, 52, 136); ctx.lineTo(-52, 136);
    ctx.quadraticCurveTo(-160, 142, -330, 128); ctx.closePath(); ctx.fill();
    ctx.fillStyle = nose;
    ctx.beginPath();
    ctx.moveTo(-74, 130); ctx.quadraticCurveTo(-46, -30, 0, -62);
    ctx.quadraticCurveTo(46, -30, 74, 130); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(38,34,36,0.85)';
    ctx.beginPath();
    ctx.moveTo(-17, 128); ctx.quadraticCurveTo(-10, -28, 0, -58);
    ctx.quadraticCurveTo(10, -28, 17, 128); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,217,122,0.8)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-52, 96); ctx.quadraticCurveTo(0, 78, 52, 96); ctx.stroke();
    ctx.restore();
    return;
  }

  // Propeller blur peeking past the fuselage.
  const propA = world.time * (14 + p.throttle * 46);
  ctx.strokeStyle = 'rgba(40,36,34,0.32)'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  for (const off of [0, Math.PI]) {
    ctx.beginPath();
    ctx.moveTo(Math.cos(propA + off) * 30, -64 + Math.sin(propA + off) * 30);
    ctx.lineTo(Math.cos(propA + off) * 86, -64 + Math.sin(propA + off) * 86);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.13)';
  ctx.beginPath(); ctx.ellipse(0, -64, 88, 88, 0, 0, Math.PI * 2); ctx.fill();

  // Main wing with coral tips and aileron lines.
  const wing = ctx.createLinearGradient(-265, 0, 265, 0);
  wing.addColorStop(0, '#e4573d'); wing.addColorStop(0.18, '#f3e3c2');
  wing.addColorStop(0.5, '#f8ecd4'); wing.addColorStop(0.82, '#f3e3c2');
  wing.addColorStop(1, '#e4573d');
  ctx.fillStyle = wing;
  ctx.beginPath();
  ctx.moveTo(-268, 26); ctx.quadraticCurveTo(-150, 2, -34, -6);
  ctx.lineTo(34, -6); ctx.quadraticCurveTo(150, 2, 268, 26);
  ctx.quadraticCurveTo(150, 34, 34, 30); ctx.lineTo(-34, 30);
  ctx.quadraticCurveTo(-150, 34, -268, 26); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(120,70,40,0.45)'; ctx.lineWidth = 2.4; ctx.stroke();
  ctx.strokeStyle = 'rgba(120,70,40,0.35)';
  for (const sx of [-196, -118, 118, 196]) {
    ctx.beginPath(); ctx.moveTo(sx, 8); ctx.lineTo(sx, 30); ctx.stroke();
  }
  // Navigation lights: red left, green right, strobe white.
  const strobe = (world.time % 1.1) < 0.09;
  ctx.fillStyle = '#ff3b30'; ctx.beginPath(); ctx.arc(-266, 25, 6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#2ee66b'; ctx.beginPath(); ctx.arc(266, 25, 6, 0, Math.PI * 2); ctx.fill();
  if (strobe) { ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.beginPath(); ctx.arc(0, 96, 7, 0, Math.PI * 2); ctx.fill(); }

  // Tailplane and fin.
  ctx.fillStyle = '#f3e3c2';
  ctx.beginPath();
  ctx.moveTo(-104, 88); ctx.quadraticCurveTo(0, 72, 104, 88);
  ctx.quadraticCurveTo(0, 102, -104, 88); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(120,70,40,0.4)'; ctx.stroke();
  ctx.fillStyle = '#e4573d';
  ctx.beginPath();
  ctx.moveTo(-9, 96); ctx.quadraticCurveTo(-8, 34, 3, 16);
  ctx.quadraticCurveTo(16, 38, 15, 96); ctx.closePath(); ctx.fill();

  // Fuselage.
  const body = ctx.createLinearGradient(-44, 0, 44, 0);
  body.addColorStop(0, '#d9c49c'); body.addColorStop(0.5, '#fbf0d8'); body.addColorStop(1, '#cdb088');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(0, -96);
  ctx.quadraticCurveTo(42, -70, 40, -6);
  ctx.quadraticCurveTo(36, 58, 14, 100);
  ctx.lineTo(-14, 100);
  ctx.quadraticCurveTo(-36, 58, -40, -6);
  ctx.quadraticCurveTo(-42, -70, 0, -96);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(120,70,40,0.5)'; ctx.lineWidth = 2.6; ctx.stroke();
  // Coral cheatline and registration.
  ctx.fillStyle = '#e4573d';
  ctx.fillRect(-39, 34, 78, 9);
  ctx.fillStyle = '#5a3a26';
  ctx.font = 'bold 17px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('CC-07', 0, 66);
  // Mail sacks strapped behind the canopy.
  ctx.fillStyle = '#b98a52';
  rr(ctx, -30, 44, 60, 26, 9); ctx.fill();
  ctx.strokeStyle = '#7c5a30'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(-30, 57); ctx.lineTo(30, 57); ctx.stroke();

  // Canopy with lit instrument glow inside.
  const canopy = ctx.createLinearGradient(0, -78, 0, -8);
  canopy.addColorStop(0, '#bfe8ff'); canopy.addColorStop(0.55, '#4d84a8'); canopy.addColorStop(1, '#274b63');
  ctx.fillStyle = canopy;
  ctx.beginPath();
  ctx.moveTo(0, -80);
  ctx.quadraticCurveTo(30, -62, 28, -24);
  ctx.quadraticCurveTo(14, -8, 0, -8);
  ctx.quadraticCurveTo(-14, -8, -28, -24);
  ctx.quadraticCurveTo(-30, -62, 0, -80);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#3c2a1c'; ctx.lineWidth = 3.4; ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.beginPath(); ctx.ellipse(-11, -56, 7, 17, -0.35, 0, Math.PI * 2); ctx.fill();
  // Pilot silhouette and glowing panel dots.
  ctx.fillStyle = '#2c2118';
  ctx.beginPath(); ctx.arc(0, -34, 11, 0, Math.PI * 2); ctx.fill();
  ctx.fillRect(-13, -26, 26, 16);
  ctx.fillStyle = '#ffd97a';
  for (const gx of [-16, -6, 5, 15]) { ctx.beginPath(); ctx.arc(gx, -13, 2.6, 0, Math.PI * 2); ctx.fill(); }

  // Fixed gear.
  ctx.strokeStyle = '#4a4238'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-26, 30); ctx.lineTo(-52, 74); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(26, 30); ctx.lineTo(52, 74); ctx.stroke();
  ctx.fillStyle = '#2c2c30';
  ctx.beginPath(); ctx.ellipse(-56, 82, 11, 17, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(56, 82, 11, 17, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e8e2d4';
  ctx.beginPath(); ctx.arc(-56, 82, 5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(56, 82, 5, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function gauge(ctx, x, y, r, label, value, frac, colour) {
  ctx.fillStyle = '#171c22';
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#8fa3b5'; ctx.lineWidth = 2; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.6;
  for (let i = 0; i <= 8; i++) {
    const a = Math.PI * 0.75 + i / 8 * Math.PI * 1.5;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r * 0.78, y + Math.sin(a) * r * 0.78);
    ctx.lineTo(x + Math.cos(a) * r * 0.92, y + Math.sin(a) * r * 0.92);
    ctx.stroke();
  }
  const na = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
  ctx.strokeStyle = colour; ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x, y);
  ctx.lineTo(x + Math.cos(na) * r * 0.8, y + Math.sin(na) * r * 0.8); ctx.stroke();
  ctx.fillStyle = '#ffd97a'; ctx.beginPath(); ctx.arc(x, y, 3.4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#cfe6f5'; ctx.font = `bold ${Math.max(10, r * 0.34)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(value, x, y + r * 0.52);
  ctx.fillStyle = '#8fa3b5'; ctx.font = `bold ${Math.max(8, r * 0.26)}px system-ui, sans-serif`;
  ctx.fillText(label, x, y - r * 0.42);
}

// Lit instrument panel across the bottom: altimeter, airspeed, compass, throttle, warnings.
function drawDashboard(ctx, world, W, H, view) {
  const p = world.plane;
  const panelH = view.camera === 'cockpit' ? H * 0.21 : H * 0.145;
  const y0 = H - panelH;
  const grad = ctx.createLinearGradient(0, y0, 0, H);
  grad.addColorStop(0, 'rgba(24,30,38,0.94)'); grad.addColorStop(1, 'rgba(10,13,18,0.97)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, H); ctx.lineTo(0, y0 + panelH * 0.34);
  ctx.quadraticCurveTo(W / 2, y0 - panelH * 0.22, W, y0 + panelH * 0.34);
  ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,217,122,0.5)'; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, y0 + panelH * 0.34);
  ctx.quadraticCurveTo(W / 2, y0 - panelH * 0.22, W, y0 + panelH * 0.34);
  ctx.stroke();

  const r = panelH * 0.34, cy = y0 + panelH * 0.56;
  const knots = Math.round(p.speed * 1.94);
  const feet = Math.round(p.y * 3.28 / 10) * 10;
  const hdg = Math.round(headingDegrees(p));
  gauge(ctx, W / 2 - r * 2.5, cy, r, 'ALT ft', String(feet), p.y / 640, '#7dd7ff');
  gauge(ctx, W / 2, cy, r * 1.12, 'SPEED kt', String(knots), p.speed / 118, '#ffd97a');
  gauge(ctx, W / 2 + r * 2.5, cy, r, 'HDG °', String(hdg).padStart(3, '0'), hdg / 360, '#9dffb0');

  // Throttle quadrant.
  const tx = W / 2 + r * 4.1, tw = Math.min(150, W * 0.13);
  ctx.fillStyle = '#8fa3b5'; ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('THROTTLE', tx, cy - r * 0.72);
  ctx.fillStyle = '#232b34'; rr(ctx, tx, cy - r * 0.5, tw, 14, 7); ctx.fill();
  ctx.fillStyle = '#ffb52e'; rr(ctx, tx, cy - r * 0.5, tw * p.throttle, 14, 7); ctx.fill();
  ctx.fillStyle = '#cfe6f5';
  ctx.fillText(`V/S ${p.vertical >= 0 ? '+' : ''}${Math.round(p.vertical * 197)} ft/min`, tx, cy + r * 0.34);
  ctx.fillText(view.muted ? 'SOUND OFF (M)' : 'SOUND ON (M)', tx, cy + r * 0.72);

  // Warning lamps.
  const lamps = [
    ['STALL', p.stalled, '#ff5147'],
    ['GEAR', true, '#39d97e'],
    ['MAIL', world.ringsHit < world.rings.length, '#ffd97a'],
  ];
  lamps.forEach(([label, on, colour], i) => {
    const lx = W / 2 - r * 4.1 - 118, ly = cy - r * 0.72 + i * (r * 0.62);
    ctx.fillStyle = on ? colour : '#2a333d';
    if (on) { ctx.shadowColor = colour; ctx.shadowBlur = 12; }
    rr(ctx, lx, ly - 11, 104, 22, 6); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = on ? '#14181d' : '#5c6b78';
    ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(label, lx + 52, ly + 4);
  });
}

function drawHud(ctx, world, camera, W, H, view) {
  const p = world.plane;
  const feet = Math.round(p.y * 3.28);
  const knots = Math.round(p.speed * 1.94);
  const hdg = headingDegrees(p);

  // Top bar: course, score, rings, clock.
  ctx.fillStyle = 'rgba(10,16,24,0.82)';
  rr(ctx, 14, 12, W - 28, 52, 14); ctx.fill();
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left';
  ctx.font = 'bold 21px system-ui, sans-serif';
  ctx.fillText(`✈ ${world.course.name}`, 30, 45);
  ctx.textAlign = 'center';
  ctx.fillText(`SCORE ${world.score}`, W * 0.42, 45);
  ctx.fillStyle = '#ffc93c';
  ctx.fillText(`◎ RINGS ${world.ringsHit}/${world.rings.length}`, W * 0.60, 45);
  const t = Math.max(0, world.timeLeft);
  ctx.fillStyle = t < 20 ? '#ff6b5e' : '#ffffff';
  ctx.fillText(`⏱ ${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`, W * 0.76, 45);
  ctx.fillStyle = '#cfe6f5'; ctx.font = 'bold 16px system-ui, sans-serif';
  ctx.fillText(world.combo > 1 ? `COMBO ×${world.combo}` : '', W * 0.90, 45);

  // Compass strip.
  const cw = Math.min(430, W * 0.4), cx0 = W / 2 - cw / 2;
  ctx.fillStyle = 'rgba(10,16,24,0.55)'; rr(ctx, cx0, 74, cw, 34, 10); ctx.fill();
  ctx.save(); rr(ctx, cx0, 74, cw, 34, 10); ctx.clip();
  ctx.font = 'bold 15px system-ui, sans-serif'; ctx.textAlign = 'center';
  for (let d = -60; d <= 60; d += 15) {
    const deg = ((Math.round(hdg / 15) * 15 + d) % 360 + 360) % 360;
    const x = W / 2 + (d - (hdg % 15)) * (cw / 130);
    const label = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' }[deg] ?? (deg % 30 === 0 ? String(deg / 10) : '');
    ctx.fillStyle = deg === 0 ? '#ffc93c' : '#e8f2fa';
    ctx.fillText(label, x, 97);
  }
  ctx.restore();
  ctx.fillStyle = '#ffc93c';
  ctx.beginPath(); ctx.moveTo(W / 2 - 7, 74); ctx.lineTo(W / 2 + 7, 74); ctx.lineTo(W / 2, 86); ctx.closePath(); ctx.fill();

  // Altitude and speed tapes.
  const tape = (x, label, value, unit, frac, colour) => {
    const th = H * 0.34, ty = H * 0.30;
    ctx.fillStyle = 'rgba(10,16,24,0.72)'; rr(ctx, x, ty, 86, th, 12); ctx.fill();
    ctx.fillStyle = colour; rr(ctx, x + 8, ty + th - 8 - (th - 56) * clamp(frac, 0, 1), 14, (th - 56) * clamp(frac, 0, 1), 6); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText(value, x + 52, ty + th / 2);
    ctx.fillStyle = '#a9c4d8'; ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillText(label, x + 52, ty + th / 2 - 24);
    ctx.fillText(unit, x + 52, ty + th / 2 + 20);
  };
  tape(16, 'ALTITUDE', String(feet), 'feet', p.y / 640, '#7dd7ff');
  tape(W - 102, 'AIRSPEED', String(knots), 'knots', p.speed / 118, '#ffd97a');

  // Artificial horizon reticle and pitch ladder.
  ctx.save();
  ctx.translate(W / 2, H * 0.46);
  ctx.rotate(-p.roll * 0.82);
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2;
  for (const rung of [-20, -10, 10, 20]) {
    const y = rung * 2.4 - p.pitch * 160;
    ctx.beginPath(); ctx.moveTo(-64, y); ctx.lineTo(-26, y); ctx.moveTo(26, y); ctx.lineTo(64, y); ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = '#ffc93c'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 34, H * 0.46); ctx.lineTo(W / 2 - 12, H * 0.46);
  ctx.lineTo(W / 2, H * 0.46 + 9); ctx.lineTo(W / 2 + 12, H * 0.46); ctx.lineTo(W / 2 + 34, H * 0.46);
  ctx.stroke();

  // Next-ring guide: marker on the ring, or an edge arrow when it is off-screen.
  const ring = world.rings[world.ringIndex];
  if (ring && world.phase === 'flying') {
    const dist = Math.round(Math.hypot(p.x - ring.x, p.y - ring.y, p.z - ring.z));
    const pt = camera.project(ring.x, ring.y, ring.z);
    const onScreen = pt && pt.x > 70 && pt.x < W - 70 && pt.y > 130 && pt.y < H * 0.8;
    if (onScreen) {
      ctx.fillStyle = '#ffffff'; ctx.font = 'bold 16px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`NEXT RING ${dist} m`, pt.x, pt.y - ring.r * pt.scale - 16);
    } else {
      const bearing = Math.atan2(ring.x - p.x, ring.z - p.z) - p.heading;
      const ax = W / 2 + Math.sin(bearing) * W * 0.36;
      const ay = H * 0.30 + (Math.cos(bearing) < 0 ? H * 0.16 : 0);
      ctx.save(); ctx.translate(ax, ay); ctx.rotate(bearing);
      ctx.fillStyle = '#ffc93c';
      ctx.beginPath(); ctx.moveTo(0, -26); ctx.lineTo(15, 12); ctx.lineTo(0, 4); ctx.lineTo(-15, 12);
      ctx.closePath(); ctx.fill(); ctx.restore();
      ctx.fillStyle = '#ffffff'; ctx.font = 'bold 16px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`${dist} m`, ax, ay + 40);
    }
  }

  // Course minimap.
  const mw = 148, mh = 148, mx = W - mw - 16, my = 74;
  ctx.fillStyle = 'rgba(10,20,30,0.58)'; rr(ctx, mx, my, mw, mh, 12); ctx.fill();
  const xs = world.rings.map(r => r.x).concat([0, p.x]);
  const zs = world.rings.map(r => r.z).concat([0, p.z]);
  const minX = Math.min(...xs) - 200, maxX = Math.max(...xs) + 200;
  const minZ = Math.min(...zs) - 200, maxZ = Math.max(...zs) + 200;
  const mapX = v => mx + 10 + (v - minX) / (maxX - minX) * (mw - 20);
  const mapY = v => my + mh - 10 - (v - minZ) / (maxZ - minZ) * (mh - 20);
  ctx.strokeStyle = 'rgba(140,210,255,0.8)'; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(mapX(0), mapY(0));
  world.rings.forEach(r => ctx.lineTo(mapX(r.x), mapY(r.z)));
  ctx.stroke();
  world.rings.forEach(r => {
    ctx.fillStyle = r.state === 'next' ? '#ffc93c' : r.state === 'hit' ? '#39d97e' : r.state === 'missed' ? '#ff6b5e' : '#9fdcff';
    ctx.beginPath(); ctx.arc(mapX(r.x), mapY(r.z), r.state === 'next' ? 5 : 3.4, 0, Math.PI * 2); ctx.fill();
  });
  ctx.save();
  ctx.translate(mapX(p.x), mapY(p.z)); ctx.rotate(p.heading);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5, 6); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#cfe6f5'; ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('COURSE MAP', mx + 10, my + 17);

  if (world.messageT > 0 && world.message) {
    ctx.globalAlpha = clamp(world.messageT, 0, 1);
    ctx.font = 'bold 27px system-ui, sans-serif'; ctx.textAlign = 'center';
    const w = ctx.measureText(world.message).width + 44;
    ctx.fillStyle = 'rgba(10,16,24,0.66)'; rr(ctx, W / 2 - w / 2, H * 0.155, w, 46, 14); ctx.fill();
    ctx.fillStyle = '#ffe9a8'; ctx.fillText(world.message, W / 2, H * 0.155 + 32);
    ctx.globalAlpha = 1;
  }
  if (p.stalled && world.phase === 'flying') {
    ctx.fillStyle = (world.time % 0.7) < 0.45 ? '#ff5147' : 'rgba(255,81,71,0.35)';
    ctx.font = 'bold 34px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('⚠ STALL', W / 2, H * 0.36);
  }
  if (world.flash > 0) {
    ctx.strokeStyle = `rgba(255,201,60,${world.flash * 0.8})`;
    ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(W / 2, H * 0.52, (1 - world.flash) * 130 + 46, 0, Math.PI * 2); ctx.stroke();
  }
}

function panel(ctx, x, y, w, h) {
  ctx.fillStyle = 'rgba(9,15,23,0.78)';
  rr(ctx, x, y, w, h, 20); ctx.fill();
  ctx.strokeStyle = 'rgba(255,201,60,0.65)'; ctx.lineWidth = 2;
  rr(ctx, x, y, w, h, 20); ctx.stroke();
}

function drawScreens(ctx, world, W, H, view) {
  const phase = world.phase;
  if (phase === 'flying') return;
  if (phase === 'paused') {
    panel(ctx, W / 2 - 230, H * 0.30, 460, 210);
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
    ctx.font = 'bold 44px system-ui, sans-serif'; ctx.fillText('PAUSED', W / 2, H * 0.30 + 74);
    ctx.font = '19px system-ui, sans-serif'; ctx.fillStyle = '#cfe6f5';
    ctx.fillText('P or Esc — resume      R — restart      M — sound', W / 2, H * 0.30 + 126);
    ctx.fillText('Mouse steers · Arrows / A D bank and pitch', W / 2, H * 0.30 + 162);
    return;
  }
  if (phase === 'title') {
    const w = Math.min(500, W * 0.42), x = 116, y = H * 0.115, h = H * 0.67;
    panel(ctx, x, y, w, h);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffc93c'; ctx.font = 'bold 17px system-ui, sans-serif';
    ctx.fillText('✈  ISLAND MAIL SERVICE', x + 30, y + 44);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 46px system-ui, sans-serif';
    ctx.fillText('Cinder Coast', x + 30, y + 96);
    ctx.fillText('Courier', x + 30, y + 146);
    ctx.fillStyle = '#cfe6f5'; ctx.font = '18px system-ui, sans-serif';
    const lines = [
      'Fly the mail plane through every gold ring',
      'over the volcanic coast before the clock runs out.',
      'Centre hits and combos score more; each ring adds 6s.',
      '',
      'Mouse — steer        W / S — throttle',
      'Arrows or A D — bank & pitch    Space — brake',
      'C — cockpit view   P — pause   M — sound',
      '',
      `Course 1 · Dawn Coast Run — 12 rings`,
      `Course 2 · Ember Dusk Circuit — 16 rings, crosswind`,
    ];
    lines.forEach((line, i) => ctx.fillText(line, x + 28, y + 180 + i * 23.5));
    ctx.fillStyle = '#ffb52e';
    rr(ctx, x + 30, y + h - 76, w - 60, 50, 14); ctx.fill();
    ctx.fillStyle = '#241505'; ctx.font = 'bold 22px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('▶  CLICK OR PRESS ENTER TO FLY', x + w / 2, y + h - 43);
    return;
  }
  // crashed / timeout / finished
  const won = phase === 'finished';
  const w = Math.min(500, W * 0.42), x = 116, y = H * 0.16, h = H * 0.54;
  panel(ctx, x, y, w, h);
  ctx.textAlign = 'center';
  ctx.fillStyle = won ? '#7dffb0' : '#ff8a7a';
  ctx.font = 'bold 42px system-ui, sans-serif';
  ctx.fillText(won ? 'MAIL DELIVERED!' : phase === 'crashed' ? 'CRASHED' : 'OUT OF TIME', x + w / 2, y + 66);
  ctx.fillStyle = '#ffffff'; ctx.font = '20px system-ui, sans-serif';
  const rows = [
    `${world.course.name}`,
    `Rings  ${world.ringsHit} / ${world.rings.length}      Best combo  ×${world.bestCombo}`,
    `Score  ${world.score}      Time left  ${Math.max(0, Math.ceil(world.timeLeft))}s`,
    gradeFor(world),
  ];
  rows.forEach((row, i) => ctx.fillText(row, x + w / 2, y + 122 + i * 38));
  ctx.fillStyle = '#ffb52e';
  rr(ctx, x + 40, y + h - 78, w - 80, 50, 14); ctx.fill();
  ctx.fillStyle = '#241505'; ctx.font = 'bold 21px system-ui, sans-serif';
  ctx.fillText(won && world.courseIndex === 0 ? '▶  ENTER — NEXT COURSE AT DUSK' : '▶  ENTER OR CLICK — FLY AGAIN', x + w / 2, y + h - 45);
}

export function drawScene(ctx, world, W, H, view) {
  const camera = makeCamera(world, W, H, view);
  drawSky(ctx, world, W, H);
  drawTerrain(ctx, world, camera, W, H);
  drawRunway(ctx, world, camera);
  drawTreesAndVillage(ctx, world, camera);
  drawRings(ctx, world, camera);
  drawClouds(ctx, world, camera);
  if (world.phase === 'crashed') {
    // Smoke column where the courier went down.
    const pt = camera.project(world.plane.x, world.plane.y + 14, world.plane.z);
    if (pt) {
      for (let i = 0; i < 9; i++) {
        ctx.fillStyle = `rgba(52,50,54,${0.5 - i * 0.045})`;
        ctx.beginPath();
        ctx.arc(pt.x + Math.sin(i * 2.4 + world.time) * 16, pt.y - i * 26, 20 + i * 7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  drawPlane(ctx, world, W, H, view);
  drawHud(ctx, world, camera, W, H, view);
  drawDashboard(ctx, world, W, H, view);
  drawScreens(ctx, world, W, H, view);
}
