import * as THREE from 'three';
import { mulberry32 } from './seasons.js';

export function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// 锐利柔光星点贴图
export function createSoftParticleTexture() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.26, 'rgba(255,255,255,0.78)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// 蓬松多层星云气团贴图
export function createNebulaCloudTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.82)');
  g.addColorStop(0.24, 'rgba(255,255,255,0.44)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.14)');
  g.addColorStop(0.82, 'rgba(255,255,255,0.03)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// 与网格分辨率无关的连续谐波地形生成，支持创世手绘山脊曲线 ridgeProfile 真实塑形
export function buildFloatingMountainGeometry(seed, detail = 'high', traits = null) {
  const rand = mulberry32(seed);
  const peakFactor = traits && Number.isFinite(Number(traits.peak))
    ? 0.78 + Math.max(0, Math.min(1, Number(traits.peak))) * 0.48
    : 1.0;
  const ridgeProfile = Array.isArray(traits?.ridgeProfile) && traits.ridgeProfile.length >= 4
    ? traits.ridgeProfile.map((v) => Math.max(0.02, Math.min(1, Number(v) || 0)))
    : null;
  const rings = detail === 'high' ? 9 : 6;
  const segs = detail === 'high' ? 28 : 16;
  const positions = [];
  const uvs = [];
  const heightAttr = [];
  const indices = [];
  const surfaceSpots = [];

  const peaks = Array.from({ length: 4 }, (_, i) => ({
    angle: rand() * Math.PI * 2,
    dist: i === 0 ? 0.12 : 0.42 + rand() * 0.48,
    height: (i === 0 ? 1.55 + rand() * 0.4 : 0.65 + rand() * 0.55) * peakFactor,
    width: 0.45 + rand() * 0.35
  }));

  const ph1 = rand() * Math.PI * 2;
  const ph2 = rand() * Math.PI * 2;
  const ph3 = rand() * Math.PI * 2;
  const botTipX = (rand() - 0.5) * 0.14;
  const botTipY = -2.55 - rand() * 0.25;
  const botTipZ = (rand() - 0.5) * 0.14;

  function sampleRadialNoise(a, t) {
    return (
      Math.sin(a * 3 + ph1 + t * 1.4) * 0.065 +
      Math.cos(a * 5 + ph2 - t * 1.1) * 0.045 +
      Math.sin(a * 2 + ph3) * 0.03
    );
  }

  function sampleRidgeProfile(x) {
    if (!ridgeProfile) return 0;
    const u = Math.max(0, Math.min(1, (x / 1.55 + 1) * 0.5));
    const f = u * (ridgeProfile.length - 1);
    const i0 = Math.floor(f);
    const i1 = Math.min(ridgeProfile.length - 1, i0 + 1);
    const frac = f - i0;
    return ridgeProfile[i0] * (1 - frac) + ridgeProfile[i1] * frac;
  }

  function sampleTopHeight(x, z) {
    let h = 0.25;
    for (const p of peaks) {
      const px = Math.cos(p.angle) * p.dist;
      const pz = Math.sin(p.angle) * p.dist;
      const d2 = (x - px) ** 2 + (z - pz) ** 2;
      h += p.height * Math.exp(-d2 / (p.width * p.width));
    }
    const ridge = Math.sin(x * 3.8 + seed * 0.01) * Math.cos(z * 3.5) * 0.14;
    if (ridgeProfile) {
      const drawn = 0.24 + sampleRidgeProfile(x) * 2.15 * peakFactor;
      const spineWeight = Math.exp(-(z * z) / 0.92);
      const blend = 0.84 * spineWeight;
      h = h * (1 - blend) + drawn * blend + ridge * 0.55;
      return h;
    }
    return h + ridge;
  }

  const topCenterY = sampleTopHeight(0, 0);
  let maxPeakY = topCenterY;
  positions.push(0, topCenterY, 0);
  uvs.push(0.5, 0.5);
  heightAttr.push(topCenterY);

  const topRings = detail === 'high' ? 5 : 3;
  for (let r = 1; r <= topRings; r++) {
    const t = r / topRings;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const jitter = 1.0 + sampleRadialNoise(a, t);
      const rad = t * 1.65 * jitter;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const edgeDrop = t === 1 ? -0.05 : 0;
      const y = sampleTopHeight(x, z) * (1 - t * 0.42) + edgeDrop + Math.sin(a * 4 + ph2) * 0.04;
      if (y > maxPeakY) maxPeakY = y;
      positions.push(x, y, z);
      uvs.push(0.5 + x * 0.25, 0.5 + z * 0.25);
      heightAttr.push(y);
      if (detail === 'high' && r >= 2 && r <= 4 && y > 0.2) {
        surfaceSpots.push({ x, y, z });
      }
    }
  }

  const botRings = rings - topRings;
  for (let r = 1; r <= botRings; r++) {
    const t = r / botRings;
    const taper = Math.pow(1 - t, 0.78);
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2 + t * 0.18;
      const jitter = 1.0 + sampleRadialNoise(a, t + 1.2) * 1.25;
      const rad = Math.max(0.14, 1.58 * taper * jitter);
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const y = -0.18 - t * 2.15 + Math.cos(a * 3 + ph1) * 0.06;
      positions.push(x, y, z);
      uvs.push(0.5 + x * 0.25, 0.5 + z * 0.25);
      heightAttr.push(y);
    }
  }

  const bottomIdx = positions.length / 3;
  positions.push(botTipX, botTipY, botTipZ);
  uvs.push(0.5, 0.5);
  heightAttr.push(-2.6);

  for (let i = 0; i < segs; i++) indices.push(0, 1 + ((i + 1) % segs), 1 + i);
  for (let r = 0; r < rings - 1; r++) {
    const base = 1 + r * segs;
    const next = 1 + (r + 1) * segs;
    for (let i = 0; i < segs; i++) {
      const i2 = (i + 1) % segs;
      indices.push(base + i, base + i2, next + i2);
      indices.push(base + i, next + i2, next + i);
    }
  }
  const lastBase = 1 + (rings - 1) * segs;
  for (let i = 0; i < segs; i++) indices.push(lastBase + i, lastBase + ((i + 1) % segs), bottomIdx);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aHeight', new THREE.Float32BufferAttribute(heightAttr, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geo, surfaceSpots, peakY: maxPeakY };
}

// 与登岛着色器同源的三段海拔分层顶点色（岩底 → 山腰 → 峰顶 + AO）
export function applyMountainSeasonColors(geo, season) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cRock = new THREE.Color(season.rockHex);
  const cMid = new THREE.Color(season.midHex);
  const cTop = new THREE.Color(season.topHex);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i);
    tmp.copy(cRock).lerp(cMid, smoothstep(-0.6, 0.25, h));
    tmp.lerp(cTop, smoothstep(0.2, 1.15, h));
    const ao = smoothstep(-2.7, 0.4, h) * 0.45 + 0.55;
    colors[i * 3] = tmp.r * ao;
    colors[i * 3 + 1] = tmp.g * ao;
    colors[i * 3 + 2] = tmp.b * ao;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}
