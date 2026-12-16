import * as THREE from 'three';
import { createMountainTrail } from './mountainTrail.js';
import { mulberry32 } from './seasons.js';

export function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function hash3(x, y, z, seed) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + (seed % 9973) * 19.19) * 43758.5453123;
  return n - Math.floor(n);
}

export function noise3(x, y, z, seed) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const c000 = hash3(ix, iy, iz, seed);
  const c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;
  return ((x00 + (x10 - x00) * uy) * (1 - uz) + (x01 + (x11 - x01) * uy) * uz) * 2 - 1;
}

export function fbm3(x, y, z, seed, octaves = 5) {
  let val = 0, amp = 0.5, freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    val += amp * noise3(x * freq, y * freq, z * freq, seed + i * 17.3);
    freq *= 2.05;
    amp *= 0.5;
  }
  return val;
}

export function ridgedFbm(x, y, z, seed, octaves = 5) {
  let sum = 0, amp = 0.54, freq = 1.0, weight = 1.0;
  for (let i = 0; i < octaves; i++) {
    let n = 1.0 - Math.abs(noise3(x * freq, y * freq, z * freq, seed + i * 31.7));
    n = n * n * weight;
    weight = Math.max(0.12, Math.min(1.0, n * 1.9));
    sum += n * amp;
    freq *= 2.15;
    amp *= 0.48;
  }
  return sum;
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

// 6 大山体地貌原型（双峰夹谷 / 独尊剑峰 / 山顶天池 / 断崖裂谷 / 层台叠嶂 / 群峰簇立）+ 水系溪谷统一数学场
export function createMountainField(seed, traits = null) {
  const safeSeed = Math.abs(Number(seed) || 202612) >>> 0;
  const rand = mulberry32(safeSeed);
  const peakFactor = traits && Number.isFinite(Number(traits.peak))
    ? 0.8 + Math.max(0, Math.min(1, Number(traits.peak))) * 0.46
    : 1.0;
  const ridgeProfile = Array.isArray(traits?.ridgeProfile) && traits.ridgeProfile.length >= 4
    ? traits.ridgeProfile.map((v) => Math.max(0.02, Math.min(1, Number(v) || 0)))
    : null;

  const archetype = safeSeed % 6;
  const swirlSign = rand() > 0.5 ? 1 : -1;
  const rotAngle = (rand() - 0.5) * 0.85;
  const cosR = Math.cos(rotAngle), sinR = Math.sin(rotAngle);
  const maxRadius = 2.08;
  const springZ = archetype === 2 ? -0.25 : -0.80;
  const cliffZ = 1.52;

  function toLocal(x, z) {
    return { lx: x * cosR - z * sinR, lz: x * sinR + z * cosR };
  }
  function toWorld(lx, lz) {
    return { x: lx * cosR + lz * sinR, z: -lx * sinR + lz * cosR };
  }

  function streamCenterLX(lz) {
    const u = Math.max(0, Math.min(1, (lz - springZ) / (cliffZ - springZ)));
    return (-0.22 + u * 0.78 + Math.sin(u * Math.PI * 2.2) * 0.25) * swirlSign;
  }

  function streamHalfWidth(lz) {
    const u = Math.max(0, Math.min(1, (lz - springZ) / (cliffZ - springZ)));
    const pool1 = Math.exp(-Math.pow((u - 0.52) / 0.11, 2)) * 0.10;
    const pool2 = Math.exp(-Math.pow((u - 0.89) / 0.09, 2)) * 0.12;
    const craterLake = archetype === 2 ? Math.exp(-Math.pow(u / 0.22, 2)) * 0.26 : 0;
    return 0.066 + u * 0.062 + pool1 + pool2 + craterLake;
  }

  function distanceToStream(x, z) {
    const { lx, lz } = toLocal(x, z);
    if (lz < springZ - 0.15 || lz > cliffZ + 0.15) return 99;
    return Math.abs(lx - streamCenterLX(lz));
  }

  const pavLocal = { lx: -0.86 * swirlSign, lz: 0.72 };
  const pavilionSpot = toWorld(pavLocal.lx, pavLocal.lz);

  let peaks = [];
  if (archetype === 1) {
    // 独尊剑峰
    peaks = [
      { x: -0.12 * swirlSign, z: -0.45, h: 2.15 + rand() * 0.3, r: 0.58, sharp: 1.55 },
      { x: 0.78 * swirlSign, z: -0.18, h: 0.92 + rand() * 0.2, r: 0.55, sharp: 1.2 },
      { x: -0.82 * swirlSign, z: 0.22, h: 0.86 + rand() * 0.2, r: 0.58, sharp: 1.15 },
      { x: 0.08 * swirlSign, z: 0.36, h: 0.38, r: 1.15, sharp: 0.9 }
    ];
  } else if (archetype === 2) {
    // 碧玉天池环峰
    peaks = [
      { x: -0.58, z: -0.56, h: 1.62 + rand() * 0.22, r: 0.62, sharp: 1.3 },
      { x: 0.58, z: -0.52, h: 1.56 + rand() * 0.24, r: 0.60, sharp: 1.3 },
      { x: 0.0, z: -0.86, h: 1.75 + rand() * 0.22, r: 0.64, sharp: 1.35 },
      { x: -0.88 * swirlSign, z: 0.18, h: 1.05, r: 0.56, sharp: 1.15 },
      { x: 0.1, z: 0.3, h: 0.44, r: 1.16, sharp: 0.9 }
    ];
  } else if (archetype === 3) {
    // 断崖一线峡
    peaks = [
      { x: -0.68, z: -0.42, h: 1.82 + rand() * 0.25, r: 0.66, sharp: 1.4 },
      { x: 0.72, z: -0.36, h: 1.74 + rand() * 0.25, r: 0.64, sharp: 1.4 },
      { x: -0.85, z: 0.35, h: 1.08, r: 0.56, sharp: 1.2 },
      { x: 0.85, z: 0.32, h: 1.02, r: 0.54, sharp: 1.2 }
    ];
  } else if (archetype === 4) {
    // 层台叠嶂
    peaks = [
      { x: -0.28 * swirlSign, z: -0.68, h: 1.58 + rand() * 0.22, r: 0.86, sharp: 1.05 },
      { x: 0.68 * swirlSign, z: -0.35, h: 1.22 + rand() * 0.2, r: 0.76, sharp: 1.0 },
      { x: -0.75 * swirlSign, z: 0.22, h: 0.96, r: 0.78, sharp: 0.95 },
      { x: 0.12 * swirlSign, z: 0.42, h: 0.52, r: 1.22, sharp: 0.85 }
    ];
  } else if (archetype === 5) {
    // 群峰浮簇
    peaks = Array.from({ length: 6 }, (_, k) => {
      const a = (k / 5) * Math.PI * 1.4 - Math.PI * 1.15;
      const d = k === 0 ? 0.22 : 0.68 + (k % 2) * 0.24;
      return {
        x: Math.cos(a) * d,
        z: Math.sin(a) * d - 0.18,
        h: (k === 0 ? 1.88 : 1.05 + rand() * 0.42),
        r: k === 0 ? 0.62 : 0.48,
        sharp: 1.38
      };
    });
  } else {
    // 双峰夹谷（经典）
    peaks = [
      { x: -0.34 * swirlSign, z: -0.72, h: 1.82 + rand() * 0.26, r: 0.72, sharp: 1.35 },
      { x: 0.44 * swirlSign, z: -0.78, h: 1.36 + rand() * 0.22, r: 0.54, sharp: 1.4 },
      { x: 0.92 * swirlSign, z: -0.22, h: 1.14 + rand() * 0.2, r: 0.58, sharp: 1.25 },
      { x: -0.96 * swirlSign, z: 0.10, h: 0.98 + rand() * 0.2, r: 0.58, sharp: 1.2 },
      { x: 0.08 * swirlSign, z: 0.34, h: 0.42, r: 1.16, sharp: 0.9 }
    ];
  }

  function sampleRidge(x) {
    if (!ridgeProfile) return null;
    const u = Math.max(0, Math.min(1, (x / 1.9 + 1) * 0.5));
    const f = u * (ridgeProfile.length - 1);
    const i0 = Math.floor(f);
    const i1 = Math.min(ridgeProfile.length - 1, i0 + 1);
    return ridgeProfile[i0] * (1 - (f - i0)) + ridgeProfile[i1] * (f - i0);
  }

  function sampleElevation(x, z, octaves = 5) {
    const { lx, lz } = toLocal(x, z);
    const wx = lx + fbm3(lx * 0.92, 0.2, lz * 0.92, safeSeed, Math.min(3, octaves)) * 0.31;
    const wz = lz + fbm3(lx * 0.92 + 5.2, 0.7, lz * 0.92 + 1.3, safeSeed, Math.min(3, octaves)) * 0.31;

    let h = 0.2;
    for (const p of peaks) {
      const dx = wx - p.x;
      const dz = wz - p.z;
      const distNorm = Math.pow((dx * dx + dz * dz) / (p.r * p.r), p.sharp * 0.5);
      h += p.h * peakFactor * Math.exp(-distNorm);
    }

    const ridge = ridgedFbm(wx * 1.32, 0.4, wz * 1.32, safeSeed + 101, octaves);
    const crag = octaves > 3 ? ridgedFbm(wx * 2.65, 1.1, wz * 2.65, safeSeed + 211, 3) : 0;
    h += (ridge * 0.68 + crag * 0.15 * smoothstep(0.45, 1.5, h)) * (0.85 + peakFactor * 0.15);

    const step = archetype === 4 ? 0.22 : 0.27;
    const terraceMix = archetype === 4 ? 0.44 : 0.24;
    const terraced = Math.floor(h / step) * step + Math.pow((h % step) / step, 1.75) * step;
    h = h * (1 - terraceMix) + terraced * terraceMix;

    const drawn = sampleRidge(x);
    if (drawn !== null) {
      const targetH = (0.28 + drawn * 1.95) * peakFactor + ridge * 0.45;
      const spineMask = Math.exp(-(z * z) / 0.84);
      h = h * (1 - spineMask * 0.82) + targetH * (spineMask * 0.82);
    }

    const pd2 = (lx - pavLocal.lx) ** 2 + (lz - pavLocal.lz) ** 2;
    if (pd2 < 0.18) {
      const pMask = Math.exp(-pd2 / 0.045);
      h = h * (1 - pMask * 0.72) + 0.65 * (pMask * 0.72);
    }

    const u = (lz - springZ) / (cliffZ - springZ);
    if (u >= -0.08 && u <= 1.06) {
      const uc = Math.max(0, Math.min(1, u));
      const d = Math.abs(lx - streamCenterLX(lz));
      const hw = streamHalfWidth(lz);
      const channelMask = Math.exp(-(d * d) / (hw * hw * 2.35));
      const bankMask = Math.exp(-(d * d) / (archetype === 3 ? 0.34 : 0.22));
      const targetStreamBed = 0.90 * (1 - smoothstep(0, 1, uc) * 0.7) + 0.14;
      h = h * (1 - bankMask * 0.58) + (targetStreamBed + 0.085) * (bankMask * 0.58);
      h = h * (1 - channelMask * 0.92) + (targetStreamBed - 0.03) * (channelMask * 0.92);
    }

    return h;
  }

  function sampleSurfaceY(x, z, octaves = 5) {
    const rad = Math.hypot(x, z);
    const t = Math.min(1, rad / maxRadius);
    const falloff = 1.0 - Math.pow(t, 1.8) * 0.5;
    const edgeDrop = Math.pow(t, 4.5) * 0.46;
    return sampleElevation(x, z, octaves) * falloff - edgeDrop;
  }

  const worldPeaks = peaks.map((p) => {
    const wp = toWorld(p.x, p.z);
    return {
      lx: p.x,
      lz: p.z,
      x: wp.x,
      z: wp.z,
      y: sampleSurfaceY(wp.x, wp.z, 4),
      h: p.h
    };
  });

  function sampleSlopeUp(x, z) {
    const eps = 0.055;
    const hL = sampleSurfaceY(x - eps, z, 3);
    const hR = sampleSurfaceY(x + eps, z, 3);
    const hD = sampleSurfaceY(x, z - eps, 3);
    const hU = sampleSurfaceY(x, z + eps, 3);
    const nx = hL - hR;
    const ny = 2 * eps;
    const nz = hD - hU;
    return ny / Math.hypot(nx, ny, nz);
  }

  return {
    seed: safeSeed,
    archetype,
    maxRadius,
    springZ,
    cliffZ,
    swirlSign,
    cosR,
    sinR,
    toLocal,
    toWorld,
    pavilionSpot,
    worldPeaks,
    streamCenterLX,
    streamHalfWidth,
    distanceToStream,
    sampleElevation,
    sampleSurfaceY,
    sampleSlopeUp
  };
}

export function buildFloatingMountainGeometry(seed, detail = 'high', traits = null) {
  const safeSeed = Math.abs(Number(seed) || 202612) >>> 0;
  const rand = mulberry32(safeSeed);
  const field = createMountainField(safeSeed, traits);
  const isHigh = detail === 'high';
  const isMobile = detail === 'mobile';
  // 主山体建山时先生成 360° 环山多路线图谱，直接物理开挖山道阶台进山体网格顶点
  let trail = null;
  if (isHigh || isMobile) {
    const pavYaw = Math.atan2(-field.pavilionSpot.x, -field.pavilionSpot.z) + 0.4;
    trail = createMountainTrail(safeSeed, field, pavYaw);
    field.trail = trail;
    field.pavilionYaw = pavYaw;
  }
  const octaves = isHigh ? 5 : (isMobile ? 4 : 3);
  const topRings = isHigh ? 44 : (isMobile ? 24 : 8);
  const cliffRings = isHigh ? 26 : (isMobile ? 14 : 5);
  const totalRings = topRings + cliffRings;
  const segs = isHigh ? 116 : (isMobile ? 64 : 26);
  const maxRadius = field.maxRadius;

  const positions = [];
  const uvs = [];
  const heightAttr = [];
  const streamWeights = [];
  const trailWeights = [];
  const indices = [];
  const surfaceSpots = [];

  const cY = field.sampleElevation(0, 0, octaves);
  let maxPeakY = cY;
  let peakPos = { x: 0, y: cY, z: 0 };

  positions.push(0, cY, 0);
  uvs.push(0.5, 0.5);
  heightAttr.push(cY);
  streamWeights.push(field.distanceToStream(0, 0) < 0.18 ? 1 : 0);
  trailWeights.push(0);

  for (let r = 1; r <= topRings; r++) {
    const t = r / topRings;
    const edgeDrop = Math.pow(t, 4.5) * 0.46;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const rimWarp = 1.0 + fbm3(ca * 1.6, t * 1.2, sa * 1.6, safeSeed + 7, Math.min(4, octaves)) * 0.22 * Math.pow(t, 0.72);
      const rad = t * maxRadius * rimWarp;
      const x = ca * rad;
      const z = sa * rad;
      const falloff = 1.0 - Math.pow(t, 1.8) * 0.5;
      let y = field.sampleElevation(x, z, octaves) * falloff - edgeDrop;
      if (t > 0.9) y -= (t - 0.9) * 3.7 * (0.52 + Math.abs(noise3(x * 2.1, 1.0, z * 2.1, safeSeed)));

      // 物理开挖山道阶台：沿路中心横向削平并下沉，形成自然开凿的山腰石道与切坡边沿
      let tw = 0;
      if (trail && t <= 0.88) {
        const hit = trail.sampleNearestGround(x, z);
        if (hit) {
          const halfBed = hit.isBranch ? 0.082 : 0.108;
          const cutOuter = hit.isBranch ? 0.19 : 0.24;
          if (hit.dist < cutOuter) {
            const roadFlat = smoothstep(cutOuter, halfBed, hit.dist);
            const carveRecess = roadFlat * 0.028;
            const targetY = hit.pathY - carveRecess;
            y = y * (1 - roadFlat * 0.90) + targetY * (roadFlat * 0.90);
            tw = smoothstep(cutOuter * 0.90, halfBed * 0.65, hit.dist);
          }
        }
      }

      if (y > maxPeakY) {
        maxPeakY = y;
        peakPos = { x, y, z };
      }
      positions.push(x, y, z);
      uvs.push(0.5 + x * 0.22, 0.5 + z * 0.22);
      heightAttr.push(y);
      const { lz } = field.toLocal(x, z);
      const sd = field.distanceToStream(x, z);
      const hw = field.streamHalfWidth(lz);
      streamWeights.push(Math.max(0, 1 - sd / (hw * 2.3)));
      trailWeights.push(tw);

      if ((isHigh || isMobile) && r >= Math.floor(topRings * 0.14) && r <= Math.floor(topRings * 0.82) && i % 3 === 0 && y > 0.08 && sd > hw + 0.16) {
        surfaceSpots.push({ x, y, z });
      }
    }
  }

  for (let r = 1; r <= cliffRings; r++) {
    const t = r / cliffRings;
    const taper = Math.pow(1.0 - t, 0.72);
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2 + t * 0.18;
      const ca = Math.cos(a), sa = Math.sin(a);
      const flute = ridgedFbm(ca * 2.5, t * 2.1, sa * 2.5, safeSeed + 55, Math.min(4, octaves));
      const ledge = Math.sin(t * 15.0 + flute * 3.0) * 0.038 * (1 - t);
      const rad = Math.max(0.07, maxRadius * taper * (0.72 + flute * 0.58) + ledge);
      const x = ca * rad + fbm3(0.5, t * 3.0, a, safeSeed, 2) * 0.12 * t;
      const z = sa * rad + fbm3(1.5, t * 3.0, a, safeSeed + 9, 2) * 0.12 * t;
      const spireDip = Math.pow(Math.max(0, Math.sin(a * 3.0 + safeSeed) * 0.5 + 0.5), 2.1) * 0.44 * t;
      const y = -0.32 - t * 2.82 - spireDip + flute * 0.2;
      positions.push(x, y, z);
      uvs.push(0.5 + x * 0.22, 0.5 + z * 0.22);
      heightAttr.push(y);
      streamWeights.push(0);
      trailWeights.push(0);
    }
  }

  const bottomIdx = positions.length / 3;
  const botTipY = -3.42 - rand() * 0.18;
  positions.push((rand() - 0.5) * 0.14, botTipY, (rand() - 0.5) * 0.14);
  uvs.push(0.5, 0.5);
  heightAttr.push(botTipY);
  streamWeights.push(0);
  trailWeights.push(0);

  for (let i = 0; i < segs; i++) indices.push(0, 1 + ((i + 1) % segs), 1 + i);
  for (let r = 0; r < totalRings - 1; r++) {
    const base = 1 + r * segs;
    const next = 1 + (r + 1) * segs;
    for (let i = 0; i < segs; i++) {
      const i2 = (i + 1) % segs;
      indices.push(base + i, base + i2, next + i2, base + i, next + i2, next + i);
    }
  }
  const lastBase = 1 + (totalRings - 1) * segs;
  for (let i = 0; i < segs; i++) indices.push(lastBase + i, lastBase + ((i + 1) % segs), bottomIdx);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aHeight', new THREE.Float32BufferAttribute(heightAttr, 1));
  geo.setAttribute('aStream', new THREE.Float32BufferAttribute(streamWeights, 1));
  geo.setAttribute('aTrail', new THREE.Float32BufferAttribute(trailWeights, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geo, surfaceSpots, peakY: maxPeakY, peakPos, field };
}

// 星海远景低模三段海拔分层顶点色（岩底 → 山腰 → 峰顶 + AO）
export function applyMountainSeasonColors(geo, season) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const rock = new THREE.Color(season.rockHex);
  const mid = new THREE.Color(season.midHex);
  const top = new THREE.Color(season.topHex);
  const c = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i);
    c.copy(rock).lerp(mid, smoothstep(-0.6, 0.35, h));
    c.lerp(top, smoothstep(0.4, 1.55, h));
    const ao = smoothstep(-3.2, 0.4, h) * 0.45 + 0.55;
    c.multiplyScalar(ao);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}
