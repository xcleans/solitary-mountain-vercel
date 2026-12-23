import * as THREE from 'three';

export const SPLAT_CHANNELS = Object.freeze(['rock', 'moss', 'snow', 'sand', 'water']);
export const SPLAT_INDEX = Object.freeze({ rock: 0, moss: 1, snow: 2, sand: 3, water: 4 });

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  if (!b64) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// 统一可实时雕刻地形场：管理 64x64 高度增量、5 通道生态 Splatmap GPU DataTexture、边缘凿穿瀑布检测与紧凑持久化编解码
export class TerrainField {
  constructor({ grid = 64, worldRadius = 2.9, baseHeightFn = () => 0, waterLevel = 0.08, defaultChannel = 'moss' } = {}) {
    this.grid = grid;
    this.worldRadius = worldRadius;
    this.worldSpan = worldRadius * 2;
    this.baseHeightFn = baseHeightFn;
    this.waterLevel = waterLevel;

    const total = grid * grid;
    this.heightDelta = new Float32Array(total);
    // RGBA DataTexture 存储 [moss, snow, sand, water] 权重（rock = 1 - sum，零额外通道开销）
    this.splatRgba = new Uint8Array(total * 4);
    this._initDefaultSplat(defaultChannel);

    this.splatTexture = new THREE.DataTexture(this.splatRgba, grid, grid, THREE.RGBAFormat);
    this.splatTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.splatTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.splatTexture.magFilter = THREE.LinearFilter;
    this.splatTexture.minFilter = THREE.LinearFilter;
    this.splatTexture.needsUpdate = true;

    this.voidBreaches = [];
    this.protectedZones = [];
    this.lastDirtyBounds = null;
    this.dirtyVersion = 0;
    this.dirty = false;
  }

  setProtectedZones(zones = []) {
    this.protectedZones = Array.isArray(zones)
      ? zones.filter((z) => z && Number.isFinite(z.x) && Number.isFinite(z.z) && z.radius > 0)
      : [];
  }

  // 保护区衰减因子：核心区域（古亭台基、山泉源头）返回 0，防止雕刻破坏关键地标
  _protectionFactor(wx, wz) {
    let factor = 1.0;
    for (const z of this.protectedZones) {
      const d = Math.hypot(wx - z.x, wz - z.z);
      if (d < z.radius) {
        const inner = z.radius * 0.55;
        if (d <= inner) return 0;
        const t = (d - inner) / Math.max(0.01, z.radius - inner);
        factor = Math.min(factor, t * t * (3 - 2 * t));
      }
    }
    return factor;
  }

  _recordDirtyBounds(wx, wz, radius) {
    const b = { minX: wx - radius, maxX: wx + radius, minZ: wz - radius, maxZ: wz + radius };
    if (!this.lastDirtyBounds) {
      this.lastDirtyBounds = b;
    } else {
      this.lastDirtyBounds = {
        minX: Math.min(this.lastDirtyBounds.minX, b.minX),
        maxX: Math.max(this.lastDirtyBounds.maxX, b.maxX),
        minZ: Math.min(this.lastDirtyBounds.minZ, b.minZ),
        maxZ: Math.max(this.lastDirtyBounds.maxZ, b.maxZ)
      };
    }
    this.dirtyVersion++;
    this.dirty = true;
  }

  consumeDirtyBounds() {
    const b = this.lastDirtyBounds;
    this.lastDirtyBounds = null;
    return b;
  }

  _initDefaultSplat(channel) {
    this.splatRgba.fill(0);
    const total = this.grid * this.grid;
    const chMap = { moss: 0, snow: 1, sand: 2, water: 3 };
    const idx = chMap[channel];
    if (idx !== undefined) {
      for (let i = 0; i < total; i++) {
        this.splatRgba[i * 4 + idx] = 215;
      }
    }
  }

  worldToGrid(wx, wz) {
    const u = (wx + this.worldRadius) / this.worldSpan;
    const v = (wz + this.worldRadius) / this.worldSpan;
    return {
      u: clamp(u, 0, 1),
      v: clamp(v, 0, 1),
      gx: clamp(u * (this.grid - 1), 0, this.grid - 1),
      gz: clamp(v * (this.grid - 1), 0, this.grid - 1)
    };
  }

  gridToWorld(gx, gz) {
    const u = gx / (this.grid - 1);
    const v = gz / (this.grid - 1);
    return {
      x: u * this.worldSpan - this.worldRadius,
      z: v * this.worldSpan - this.worldRadius
    };
  }

  sampleDelta(wx, wz) {
    const { gx, gz } = this.worldToGrid(wx, wz);
    const x0 = Math.floor(gx);
    const z0 = Math.floor(gz);
    const x1 = Math.min(this.grid - 1, x0 + 1);
    const z1 = Math.min(this.grid - 1, z0 + 1);
    const fx = gx - x0;
    const fz = gz - z0;
    const g = this.grid;
    const h00 = this.heightDelta[z0 * g + x0];
    const h10 = this.heightDelta[z0 * g + x1];
    const h01 = this.heightDelta[z1 * g + x0];
    const h11 = this.heightDelta[z1 * g + x1];
    const a = h00 + (h10 - h00) * fx;
    const b = h01 + (h11 - h01) * fx;
    return a + (b - a) * fz;
  }

  sampleHeight(wx, wz) {
    return this.baseHeightFn(wx, wz) + this.sampleDelta(wx, wz);
  }

  sampleSplatAt(wx, wz) {
    const { gx, gz } = this.worldToGrid(wx, wz);
    const ix = Math.round(gx);
    const iz = Math.round(gz);
    const base = (iz * this.grid + ix) * 4;
    const moss = this.splatRgba[base] / 255;
    const snow = this.splatRgba[base + 1] / 255;
    const sand = this.splatRgba[base + 2] / 255;
    const water = this.splatRgba[base + 3] / 255;
    const rock = Math.max(0, 1 - (moss + snow + sand + water));
    return { rock, moss, snow, sand, water };
  }

  // 实时雕刻：抬峰（strength > 0）或凿湖/凿谷（strength < 0）
  sculptHeight(wx, wz, { radius = 0.62, strength = 0.14, autoWaterOnCarve = true } = {}) {
    const g = this.grid;
    const rSq = radius * radius;
    let changed = false;

    for (let iz = 0; iz < g; iz++) {
      const wzCell = (iz / (g - 1)) * this.worldSpan - this.worldRadius;
      const dz = wzCell - wz;
      if (Math.abs(dz) > radius) continue;
      for (let ix = 0; ix < g; ix++) {
        const wxCell = (ix / (g - 1)) * this.worldSpan - this.worldRadius;
        const dx = wxCell - wx;
        const dSq = dx * dx + dz * dz;
        if (dSq >= rSq) continue;

        const rIsland = Math.hypot(wxCell, wzCell);
        if (rIsland > this.worldRadius * 0.96) continue;

        const t = 1 - Math.sqrt(dSq) / radius;
        const protect = this._protectionFactor(wxCell, wzCell);
        if (protect <= 0.001) continue;
        const falloff = t * t * (3 - 2 * t) * protect;
        const idx = iz * g + ix;
        const prev = this.heightDelta[idx];
        const next = clamp(prev + strength * falloff, -1.65, 1.85);
        if (Math.abs(next - prev) > 1e-4) {
          this.heightDelta[idx] = next;
          changed = true;
        }

        // 凿谷低于水面线时自动渗出湖水权重
        if (autoWaterOnCarve && strength < 0) {
          const totalH = this.baseHeightFn(wxCell, wzCell) + next;
          if (totalH < this.waterLevel + 0.14) {
            this._blendSplatCell(idx, 'water', falloff * 0.52);
            changed = true;
          }
        }
      }
    }

    if (changed) {
      this.splatTexture.needsUpdate = true;
      this.detectVoidBreaches();
      this._recordDirtyBounds(wx, wz, radius);
    }
    return changed;
  }

  // 3A 平滑笔刷（高斯 3x3 柔化陡刺，参考 ergin3d/heightmap-generator）
  smoothHeight(wx, wz, { radius = 0.65, strength = 0.45 } = {}) {
    const g = this.grid;
    const rSq = radius * radius;
    const src = new Float32Array(this.heightDelta);
    let changed = false;

    for (let iz = 1; iz < g - 1; iz++) {
      const wzCell = (iz / (g - 1)) * this.worldSpan - this.worldRadius;
      const dz = wzCell - wz;
      if (Math.abs(dz) > radius) continue;
      for (let ix = 1; ix < g - 1; ix++) {
        const wxCell = (ix / (g - 1)) * this.worldSpan - this.worldRadius;
        const dx = wxCell - wx;
        const dSq = dx * dx + dz * dz;
        if (dSq >= rSq) continue;
        const protect = this._protectionFactor(wxCell, wzCell);
        if (protect <= 0.001) continue;
        const t = 1 - Math.sqrt(dSq) / radius;
        const alpha = clamp(t * t * (3 - 2 * t) * strength * protect, 0, 0.85);
        const idx = iz * g + ix;
        const avg = (
          src[idx] * 4 +
          (src[idx - 1] + src[idx + 1] + src[idx - g] + src[idx + g]) * 2 +
          (src[idx - g - 1] + src[idx - g + 1] + src[idx + g - 1] + src[idx + g + 1])
        ) / 16;
        const next = src[idx] + (avg - src[idx]) * alpha;
        if (Math.abs(next - src[idx]) > 1e-4) {
          this.heightDelta[idx] = next;
          changed = true;
        }
      }
    }
    if (changed) {
      this.detectVoidBreaches();
      this._recordDirtyBounds(wx, wz, radius);
    }
    return changed;
  }

  // 3A 压平笔刷（整平观景台/建屋台基）
  flattenHeight(wx, wz, { radius = 0.65, strength = 0.35, targetHeight = null } = {}) {
    const g = this.grid;
    const rSq = radius * radius;
    const goalY = Number.isFinite(targetHeight) ? targetHeight : this.sampleHeight(wx, wz);
    let changed = false;

    for (let iz = 0; iz < g; iz++) {
      const wzCell = (iz / (g - 1)) * this.worldSpan - this.worldRadius;
      const dz = wzCell - wz;
      if (Math.abs(dz) > radius) continue;
      for (let ix = 0; ix < g; ix++) {
        const wxCell = (ix / (g - 1)) * this.worldSpan - this.worldRadius;
        const dx = wxCell - wx;
        const dSq = dx * dx + dz * dz;
        if (dSq >= rSq) continue;
        if (Math.hypot(wxCell, wzCell) > this.worldRadius * 0.94) continue;
        const protect = this._protectionFactor(wxCell, wzCell);
        if (protect <= 0.001) continue;
        const t = 1 - Math.sqrt(dSq) / radius;
        const alpha = clamp(t * t * (3 - 2 * t) * strength * protect, 0, 0.9);
        const idx = iz * g + ix;
        const baseY = this.baseHeightFn(wxCell, wzCell);
        const curY = baseY + this.heightDelta[idx];
        const nextY = curY + (goalY - curY) * alpha;
        const nextDelta = clamp(nextY - baseY, -1.65, 1.85);
        if (Math.abs(nextDelta - this.heightDelta[idx]) > 1e-4) {
          this.heightDelta[idx] = nextDelta;
          changed = true;
        }
      }
    }
    if (changed) {
      this.detectVoidBreaches();
      this._recordDirtyBounds(wx, wz, radius);
    }
    return changed;
  }

  // 3A 梯田/叠岩阶地笔刷
  terraceHeight(wx, wz, { radius = 0.68, strength = 0.32, stepHeight = 0.22 } = {}) {
    const g = this.grid;
    const rSq = radius * radius;
    let changed = false;

    for (let iz = 0; iz < g; iz++) {
      const wzCell = (iz / (g - 1)) * this.worldSpan - this.worldRadius;
      const dz = wzCell - wz;
      if (Math.abs(dz) > radius) continue;
      for (let ix = 0; ix < g; ix++) {
        const wxCell = (ix / (g - 1)) * this.worldSpan - this.worldRadius;
        const dx = wxCell - wx;
        const dSq = dx * dx + dz * dz;
        if (dSq >= rSq) continue;
        if (Math.hypot(wxCell, wzCell) > this.worldRadius * 0.94) continue;
        const protect = this._protectionFactor(wxCell, wzCell);
        if (protect <= 0.001) continue;
        const t = 1 - Math.sqrt(dSq) / radius;
        const alpha = clamp(t * t * (3 - 2 * t) * strength * protect, 0, 0.85);
        const idx = iz * g + ix;
        const baseY = this.baseHeightFn(wxCell, wzCell);
        const curY = baseY + this.heightDelta[idx];
        const steppedY = Math.round(curY / stepHeight) * stepHeight;
        const nextY = curY + (steppedY - curY) * alpha;
        const nextDelta = clamp(nextY - baseY, -1.65, 1.85);
        if (Math.abs(nextDelta - this.heightDelta[idx]) > 1e-4) {
          this.heightDelta[idx] = nextDelta;
          changed = true;
        }
      }
    }
    if (changed) {
      this.detectVoidBreaches();
      this._recordDirtyBounds(wx, wz, radius);
    }
    return changed;
  }

  // 3A 局部水力 + 热力侵蚀笔刷（模拟雨水沿坡面冲刷出自然沟壑并沉积于低谷，再做岩屑休止角松弛）
  erodeLocal(wx, wz, { radius = 0.85, droplets = 70, thermalSteps = 2 } = {}) {
    const g = this.grid;
    let changed = false;

    // 1) 水力侵蚀液滴模拟（Hydraulic Droplet Erosion）
    const maxSteps = 22;
    const inertia = 0.28;
    const sedimentCapFactor = 3.2;
    const erodeRate = 0.24;
    const depositRate = 0.22;
    const evapRate = 0.05;

    let seed = ((Math.round(wx * 1000) * 73856093) ^ (Math.round(wz * 1000) * 19349663) ^ (this.dirtyVersion * 83492791)) >>> 0;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let d = 0; d < droplets; d++) {
      const ang = nextRand() * Math.PI * 2;
      const dist = Math.sqrt(nextRand()) * radius * 0.85;
      let px = wx + Math.cos(ang) * dist;
      let pz = wz + Math.sin(ang) * dist;
      let dirX = 0;
      let dirZ = 0;
      let speed = 1.0;
      let water = 1.0;
      let sediment = 0.0;

      for (let step = 0; step < maxSteps; step++) {
        const { gx, gz } = this.worldToGrid(px, pz);
        const ix = Math.floor(gx);
        const iz = Math.floor(gz);
        if (ix < 1 || iz < 1 || ix >= g - 2 || iz >= g - 2) break;
        const protect = this._protectionFactor(px, pz);
        if (protect <= 0.01) break;

        const hC = this.sampleHeight(px, pz);
        const eps = this.worldSpan / (g - 1);
        const gradX = (this.sampleHeight(px + eps, pz) - this.sampleHeight(px - eps, pz)) / (2 * eps);
        const gradZ = (this.sampleHeight(px, pz + eps) - this.sampleHeight(px, pz - eps)) / (2 * eps);

        dirX = dirX * inertia - gradX * (1 - inertia);
        dirZ = dirZ * inertia - gradZ * (1 - inertia);
        const dLen = Math.hypot(dirX, dirZ);
        if (dLen < 1e-4) break;
        dirX /= dLen;
        dirZ /= dLen;

        const nx = px + dirX * eps * 0.85;
        const nz = pz + dirZ * eps * 0.85;
        if (Math.hypot(nx - wx, nz - wz) > radius * 1.15) break;

        const newH = this.sampleHeight(nx, nz);
        const dh = newH - hC;
        const capacity = Math.max(-dh * speed * water * sedimentCapFactor, 0.008);
        const idx = iz * g + ix;

        if (sediment > capacity || dh > 0) {
          const toDeposit = (dh > 0 ? Math.min(dh, sediment) : (sediment - capacity) * depositRate) * protect;
          sediment -= toDeposit;
          this.heightDelta[idx] = clamp(this.heightDelta[idx] + toDeposit * 0.55, -1.65, 1.85);
          changed = true;
        } else {
          const toErode = Math.min((capacity - sediment) * erodeRate, -dh * 0.85, 0.045) * protect;
          sediment += toErode;
          this.heightDelta[idx] = clamp(this.heightDelta[idx] - toErode * 0.55, -1.65, 1.85);
          // 冲刷出的沟槽轻微露岩
          this._blendSplatCell(idx, 'rock', toErode * 2.4);
          changed = true;
        }

        speed = Math.sqrt(Math.max(0.04, speed * speed + Math.max(0, -dh) * 4.0));
        water *= (1 - evapRate);
        px = nx;
        pz = nz;
      }
    }

    // 2) 热力侵蚀（Thermal Talus Relaxation：自然坍塌过陡尖峰）
    const cellStep = this.worldSpan / (g - 1);
    const talus = cellStep * 0.95;
    for (let iter = 0; iter < thermalSteps; iter++) {
      const snap = new Float32Array(this.heightDelta);
      for (let iz = 1; iz < g - 1; iz++) {
        const wzCell = (iz / (g - 1)) * this.worldSpan - this.worldRadius;
        if (Math.abs(wzCell - wz) > radius) continue;
        for (let ix = 1; ix < g - 1; ix++) {
          const wxCell = (ix / (g - 1)) * this.worldSpan - this.worldRadius;
          if (Math.hypot(wxCell - wx, wzCell - wz) > radius) continue;
          const protect = this._protectionFactor(wxCell, wzCell);
          if (protect <= 0.01) continue;
          const idx = iz * g + ix;
          const hHere = this.baseHeightFn(wxCell, wzCell) + snap[idx];
          const nbrs = [idx - 1, idx + 1, idx - g, idx + g];
          let maxDiff = 0;
          let lowestIdx = -1;
          for (const ni of nbrs) {
            const nix = ni % g;
            const niz = Math.floor(ni / g);
            const nw = this.gridToWorld(nix, niz);
            const nh = this.baseHeightFn(nw.x, nw.z) + snap[ni];
            const diff = hHere - nh;
            if (diff > maxDiff) {
              maxDiff = diff;
              lowestIdx = ni;
            }
          }
          if (lowestIdx >= 0 && maxDiff > talus) {
            const move = (maxDiff - talus) * 0.25 * protect;
            this.heightDelta[idx] = clamp(this.heightDelta[idx] - move, -1.65, 1.85);
            this.heightDelta[lowestIdx] = clamp(this.heightDelta[lowestIdx] + move * 0.85, -1.65, 1.85);
            changed = true;
          }
        }
      }
    }

    if (changed) {
      this.splatTexture.needsUpdate = true;
      this.detectVoidBreaches();
      this._recordDirtyBounds(wx, wz, radius);
    }
    return changed;
  }

  // 实时生态地貌笔刷（rock / moss / snow / sand / water）
  paintSplat(wx, wz, { radius = 0.68, channel = 'snow', strength = 0.48 } = {}) {
    const g = this.grid;
    const rSq = radius * radius;
    let changed = false;

    for (let iz = 0; iz < g; iz++) {
      const wzCell = (iz / (g - 1)) * this.worldSpan - this.worldRadius;
      const dz = wzCell - wz;
      if (Math.abs(dz) > radius) continue;
      for (let ix = 0; ix < g; ix++) {
        const wxCell = (ix / (g - 1)) * this.worldSpan - this.worldRadius;
        const dx = wxCell - wx;
        const dSq = dx * dx + dz * dz;
        if (dSq >= rSq) continue;
        const t = 1 - Math.sqrt(dSq) / radius;
        const falloff = t * t * (3 - 2 * t);
        this._blendSplatCell(iz * g + ix, channel, strength * falloff);
        changed = true;
      }
    }

    if (changed) {
      this.splatTexture.needsUpdate = true;
      if (channel === 'water') this.detectVoidBreaches();
      this.dirty = true;
    }
    return changed;
  }

  _blendSplatCell(cellIdx, channel, amount) {
    const base = cellIdx * 4;
    const alpha = clamp(amount, 0, 1);
    const chMap = { moss: 0, snow: 1, sand: 2, water: 3 };
    const targetCh = chMap[channel];

    // 先按比例衰减其他通道，保持总权重柔和归一
    const decay = 1 - alpha * 0.85;
    for (let c = 0; c < 4; c++) {
      this.splatRgba[base + c] = Math.round(this.splatRgba[base + c] * decay);
    }
    if (targetCh !== undefined) {
      this.splatRgba[base + targetCh] = Math.min(255, Math.round(this.splatRgba[base + targetCh] + 255 * alpha));
    }
  }

  // 自动检测边缘凿穿处或临崖水域 → 触发「虚空瀑布」落点（最多 4 处，按角度防重叠）
  detectVoidBreaches(rimInner = 1.48, rimOuter = 2.42) {
    const g = this.grid;
    const candidates = [];
    for (let iz = 1; iz < g - 1; iz += 2) {
      for (let ix = 1; ix < g - 1; ix += 2) {
        const { x, z } = this.gridToWorld(ix, iz);
        const r = Math.hypot(x, z);
        if (r < rimInner || r > rimOuter) continue;
        const idx = iz * g + ix;
        const delta = this.heightDelta[idx];
        const waterW = this.splatRgba[idx * 4 + 3] / 255;
        const h = this.baseHeightFn(x, z) + delta;
        // 边缘凿深或有明显水域靠近悬崖边沿即触发虚空瀑布
        if ((delta < -0.22 && h < this.waterLevel + 0.35) || (waterW > 0.45 && r > rimInner + 0.15)) {
          const score = Math.abs(Math.min(0, delta)) * 1.4 + waterW * 1.2;
          candidates.push({ x, y: Math.max(-0.2, h), z, angle: Math.atan2(z, x), r, score });
        }
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const picked = [];
    for (const c of candidates) {
      if (picked.length >= 4) break;
      const tooClose = picked.some((p) => {
        let da = Math.abs(p.angle - c.angle);
        if (da > Math.PI) da = Math.PI * 2 - da;
        return da < 0.72;
      });
      if (!tooClose) picked.push(c);
    }
    this.voidBreaches = picked;
    return picked;
  }

  // 将当前高度增量应用到浮屿顶部可变形网格（保留原底部锥体顶点不动）
  applyToFloatingGeometry(geo, basePositions, topMask) {
    if (!geo?.attributes?.position || !basePositions) return;
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const mask = topMask ? topMask[i] : 1;
      if (mask <= 0.001) continue;
      const bx = basePositions[i * 3];
      const by = basePositions[i * 3 + 1];
      const bz = basePositions[i * 3 + 2];
      const d = this.sampleDelta(bx, bz);
      pos.setY(i, by + d * mask);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  }

  // 紧凑稀疏编码 heightDelta（sparse-i16-b64：每条非零增量仅 4 字节）
  encodeHeightDeltaBase64() {
    const pairs = [];
    for (let i = 0; i < this.heightDelta.length; i++) {
      const q = Math.round(clamp(this.heightDelta[i], -2, 2) * 4096);
      if (q !== 0) pairs.push(i, q);
    }
    if (!pairs.length) return '';
    const buf = new ArrayBuffer(pairs.length * 2);
    const view = new DataView(buf);
    for (let k = 0; k < pairs.length; k += 2) {
      view.setUint16(k * 2, pairs[k], true);
      view.setInt16(k * 2 + 2, pairs[k + 1], true);
    }
    return bytesToBase64(new Uint8Array(buf));
  }

  decodeHeightDeltaBase64(b64) {
    this.heightDelta.fill(0);
    const bytes = base64ToBytes(b64);
    if (bytes.byteLength < 4) {
      this.detectVoidBreaches();
      return;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = Math.floor(bytes.byteLength / 4);
    for (let i = 0; i < count; i++) {
      const idx = view.getUint16(i * 4, true);
      const q = view.getInt16(i * 4 + 2, true);
      if (idx < this.heightDelta.length) {
        this.heightDelta[idx] = clamp(q / 4096, -1.65, 1.85);
      }
    }
    this.detectVoidBreaches();
  }

  // 紧凑 RLE 编码 5 通道 Splatmap（rle-u8-b64：量化每格主通道 + 强度，通常 < 1 KB）
  encodeSplatmapBase64() {
    const total = this.grid * this.grid;
    const packed = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      const base = i * 4;
      let bestCh = 0; // 0=rock, 1=moss, 2=snow, 3=sand, 4=water
      let bestVal = 40;
      for (let c = 0; c < 4; c++) {
        if (this.splatRgba[base + c] > bestVal) {
          bestVal = this.splatRgba[base + c];
          bestCh = c + 1;
        }
      }
      const qStrength = Math.min(31, Math.round(bestVal / 8.23));
      packed[i] = ((bestCh & 7) << 5) | (qStrength & 31);
    }
    // Run-length encoding [count(1..255), symbol]
    const rle = [];
    let i = 0;
    while (i < total) {
      const sym = packed[i];
      let run = 1;
      while (i + run < total && packed[i + run] === sym && run < 255) run++;
      rle.push(run, sym);
      i += run;
    }
    return bytesToBase64(new Uint8Array(rle));
  }

  decodeSplatmapBase64(b64) {
    const bytes = base64ToBytes(b64);
    if (bytes.byteLength < 2) return;
    this.splatRgba.fill(0);
    const total = this.grid * this.grid;
    let cursor = 0;
    for (let k = 0; k + 1 < bytes.byteLength && cursor < total; k += 2) {
      const run = bytes[k];
      const sym = bytes[k + 1];
      const ch = (sym >>> 5) & 7;
      const strength = Math.min(255, Math.round((sym & 31) * 8.23));
      for (let r = 0; r < run && cursor < total; r++, cursor++) {
        if (ch >= 1 && ch <= 4) {
          this.splatRgba[cursor * 4 + (ch - 1)] = strength;
        }
      }
    }
    this.splatTexture.needsUpdate = true;
    this.detectVoidBreaches();
  }

  snapshot() {
    return {
      heightB64: this.encodeHeightDeltaBase64(),
      splatB64: this.encodeSplatmapBase64()
    };
  }

  restoreSnapshot(snap) {
    if (!snap) return;
    if (typeof snap.heightB64 === 'string') this.decodeHeightDeltaBase64(snap.heightB64);
    if (typeof snap.splatB64 === 'string') this.decodeSplatmapBase64(snap.splatB64);
  }

  dispose() {
    this.splatTexture?.dispose();
  }
}
