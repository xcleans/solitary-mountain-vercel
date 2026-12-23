import * as THREE from 'three';
import { disposeObject } from '../dispose.js';
import { applyMountainHarmonizedShader } from '../mountainTrail.js';
import { CloudVeilSystem } from './CloudVeilSystem.js';
import { FloatingOrigin } from './FloatingOrigin.js';

const HEX_RADIUS = 2.55;
const HEX_SQRT3 = Math.sqrt(3);
const HEX_DIRS = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1]
];
const LOCAL_ARCHETYPES = [
  { id: 'ridge_spire', assetRef: 'range.hex.ridge_spire_v1', hintZh: '孤脊奇峰 · 云雾深处', hintEn: 'Knife-Edge Spire' },
  { id: 'canyon_falls', assetRef: 'range.hex.canyon_falls_v1', hintZh: '一线飞瀑 · 幽谷回声', hintEn: 'Canyon Falls' },
  { id: 'saddle_cloud', assetRef: 'range.hex.saddle_cloud_v1', hintZh: '双峰云鞍 · 悬桥古亭', hintEn: 'Cloud Saddle' }
];

function hexKey(q, r) {
  return `${Math.trunc(q)},${Math.trunc(r)}`;
}
function hexToWorld(q, r) {
  return { x: HEX_RADIUS * 1.5 * q, z: HEX_RADIUS * HEX_SQRT3 * (r + q * 0.5) };
}
function hexDist(q1, r1, q2, r2) {
  const dq = q1 - q2;
  const dr = r1 - r2;
  return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
}

// 仅在本地离线预览无后端 R2 时兜底的程序化山峰轮廓（零 .glb 泄漏；线上自动从私有 R2 流式解密真 Blender 4.5 KTX2+Draco 3A 资产）
function buildOfflineFallbackHexMesh(archetypeId, sharedUniforms) {
  const g = new THREE.Group();
  const geo = new THREE.ConeGeometry(2.35, archetypeId === 'ridge_spire' ? 1.95 : 1.55, 6, 8);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i) + 0.78;
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const n = Math.sin(x * 2.3 + z * 1.7) * 0.14 + Math.cos(r * 3.1) * 0.08;
    pos.setY(i, Math.max(0, y + n * Math.max(0, 1 - r / 2.4)));
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0x4b5c58, roughness: 0.84, metalness: 0.04 });
  if (sharedUniforms) applyMountainHarmonizedShader(mat, sharedUniforms, { rockMix: 0.5, snowMix: 0.75 });
  const peak = new THREE.Mesh(geo, mat);
  const under = new THREE.Mesh(
    new THREE.ConeGeometry(2.3, 1.65, 6),
    new THREE.MeshStandardMaterial({ color: 0x3b444d, roughness: 0.9 })
  );
  under.rotation.x = Math.PI;
  under.position.y = -0.82;
  g.add(peak, under);
  return g;
}

// 《千里浮山》Milestone 1：六边形流式无限山脉区块管理器（3 级 LOD + 严格 dispose + 陡坡岩块 InstancedMesh + POI + 双峰云桥）
export class HexChunkManager {
  constructor({
    rootGroup,
    api,
    assetVault,
    cloudTex,
    particleTex,
    getSharedUniforms,
    isMobile = false,
    onStateChange,
    onChunkUnlocked
  }) {
    this.rootGroup = rootGroup;
    this.api = api;
    this.assetVault = assetVault;
    this.getSharedUniforms = getSharedUniforms;
    this.isMobile = Boolean(isMobile);
    this.onStateChange = onStateChange;
    this.onChunkUnlocked = onChunkUnlocked;

    this.floatingOrigin = new FloatingOrigin({ threshold: 48 });
    this.rangeGroup = new THREE.Group();
    this.rangeGroup.name = 'InfiniteHexMountainRange';
    this.rootGroup.add(this.rangeGroup);

    this.chunksGroup = new THREE.Group();
    this.chunksGroup.name = 'HexChunks';
    this.rangeGroup.add(this.chunksGroup);

    this.bridgesGroup = new THREE.Group();
    this.bridgesGroup.name = 'HexCloudBridges';
    this.rangeGroup.add(this.bridgesGroup);

    this.cloudVeil = new CloudVeilSystem({
      rootGroup: this.rangeGroup,
      cloudTex,
      particleTex,
      isMobile
    });

    this.planetId = '';
    this.seed = 0;
    this.focusHex = { q: 0, r: 0 };
    this.mountedChunks = new Map(); // key -> { group, data, riseProgress, lodRing }
    this.mountedBridges = new Map(); // "k1|k2" -> { group, swayMeshes }
    this.frontier = [];
    this._localUnlocked = new Map(); // 离线/无后端回退表
    this._offlineMode = false;
    this._unlockingKeys = new Set();
    this._initEpoch = 0;
    this._disposed = false;
  }

  setVisible(visible) {
    if (this.rangeGroup) this.rangeGroup.visible = Boolean(visible);
  }

  reset() {
    this._initEpoch++;
    for (const e of this.mountedChunks.values()) {
      disposeObject(e.group);
      this.chunksGroup.remove(e.group);
    }
    this.mountedChunks.clear();
    for (const b of this.mountedBridges.values()) {
      disposeObject(b.group);
      this.bridgesGroup.remove(b.group);
    }
    this.mountedBridges.clear();
    this._localUnlocked.clear();
    this._unlockingKeys.clear();
    this.frontier = [];
    this.cloudVeil?.syncFrontier([], this.floatingOrigin);
    this._emitState();
  }

  get interactTargets() {
    return this.cloudVeil?.interactTargets || [];
  }

  getStats() {
    return {
      mountedCount: this.mountedChunks.size,
      unlockedCount: this.mountedChunks.size + 1, // +1 原典孤山 (0,0)
      frontierCount: this.frontier.length,
      bridgeCount: this.mountedBridges.size,
      offlineMode: this._offlineMode
    };
  }

  _emitState() {
    this.onStateChange?.(this.getStats());
  }

  async init({ planetId, seed }) {
    const nextPlanetId = planetId || `FS-26-${seed || 0}`;
    const nextSeed = Number(seed || 0);
    if (this.planetId && (this.planetId !== nextPlanetId || this.seed !== nextSeed)) {
      this.reset();
    }
    this.planetId = nextPlanetId;
    this.seed = nextSeed;
    const epoch = ++this._initEpoch;
    await this.refreshViewport(0, 0, 2, epoch);
  }

  async refreshViewport(q = 0, r = 0, ring = 2, epoch = this._initEpoch) {
    this.focusHex = { q, r };
    const res = await this.api?.getWorldChunks?.({
      planetId: this.planetId,
      seed: this.seed,
      q,
      r,
      ring
    });
    if (this._disposed || epoch !== this._initEpoch) return;

    if (res?.ok && Array.isArray(res.unlocked)) {
      this._offlineMode = false;
      await this._syncFromViewportPayload(res, epoch);
    } else {
      this._offlineMode = true;
      const localPayload = this._buildLocalViewportPayload(q, r, ring);
      await this._syncFromViewportPayload(localPayload, epoch);
    }
  }

  _buildLocalViewportPayload(cq, cr, ring) {
    const unlocked = [{ q: 0, r: 0, key: '0,0', lodRing: hexDist(cq, cr, 0, 0), archetypeId: 'origin_mountain', bridgeMask: 0, worldPos: { x: 0, z: 0 } }];
    for (const c of this._localUnlocked.values()) {
      const d = hexDist(cq, cr, c.q, c.r);
      if (d <= ring) unlocked.push({ ...c, lodRing: d });
    }
    const unlockedKeys = new Set(unlocked.map((u) => u.key));
    const frontierMap = new Map();
    for (const u of unlocked) {
      for (const [dq, dr] of HEX_DIRS) {
        const nq = u.q + dq;
        const nr = u.r + dr;
        const nk = hexKey(nq, nr);
        if (unlockedKeys.has(nk) || frontierMap.has(nk)) continue;
        if (hexDist(cq, cr, nq, nr) > ring + 1) continue;
        const h = Math.abs((this.seed * 31 + nq * 73856093) ^ (nr * 19349663)) >>> 0;
        const arch = LOCAL_ARCHETYPES[h % LOCAL_ARCHETYPES.length];
        frontierMap.set(nk, { q: nq, r: nr, key: nk, hintZh: arch.hintZh, hintEn: arch.hintEn, worldPos: hexToWorld(nq, nr) });
      }
    }
    return { unlocked, frontier: Array.from(frontierMap.values()), requiredAssetRefs: [] };
  }

  async unlockChunk(q, r) {
    const key = hexKey(q, r);
    if (this._unlockingKeys.has(key) || key === '0,0' || this.mountedChunks.has(key)) return false;
    this._unlockingKeys.add(key);

    try {
      const wp = hexToWorld(q, r);
      // 立刻触发「云海退散」视觉仪式
      this.cloudVeil.triggerPartingAt(wp.x - this.floatingOrigin.offset.x, wp.z - this.floatingOrigin.offset.z);

      const res = await this.api?.unlockWorldChunk?.({
        planetId: this.planetId,
        seed: this.seed,
        q,
        r
      });

      if (res?.ok && Array.isArray(res.unlocked)) {
        this._offlineMode = false;
        await this._syncFromViewportPayload(res);
      } else {
        this._offlineMode = true;
        const h = Math.abs((this.seed * 31 + q * 73856093) ^ (r * 19349663)) >>> 0;
        const arch = LOCAL_ARCHETYPES[h % LOCAL_ARCHETYPES.length];
        let bridgeMask = 0;
        HEX_DIRS.forEach(([dq, dr], idx) => {
          const nk = hexKey(q + dq, r + dr);
          if (nk === '0,0' || this._localUnlocked.has(nk)) bridgeMask |= (1 << idx);
        });
        this._localUnlocked.set(key, {
          q,
          r,
          key,
          archetypeId: arch.id,
          assetRef: arch.assetRef,
          rotStep: (h >>> 3) % 6,
          poiId: 'cliff_pavilion',
          poiAssetRef: 'range.poi.cliff_pavilion_v1',
          bridgeMask,
          macroScaleY: 0.95 + ((h % 25) / 100),
          worldPos: wp
        });
        const localPayload = this._buildLocalViewportPayload(this.focusHex.q, this.focusHex.r, 2);
        await this._syncFromViewportPayload(localPayload);
      }

      this.onChunkUnlocked?.({ q, r, key, stats: this.getStats() });
      return true;
    } finally {
      this._unlockingKeys.delete(key);
    }
  }

  async unlockNextFrontier() {
    if (!this.frontier.length) return false;
    // 优先解锁距离原点最近的 Ring 1 雾口
    const sorted = this.frontier.slice().sort((a, b) => hexDist(0, 0, a.q, a.r) - hexDist(0, 0, b.q, b.r));
    return await this.unlockChunk(sorted[0].q, sorted[0].r);
  }

  async _syncFromViewportPayload(payload, epoch = this._initEpoch) {
    if (this._disposed || !payload || epoch !== this._initEpoch) return;
    const unlockedList = Array.isArray(payload.unlocked) ? payload.unlocked : [];
    const frontierList = Array.isArray(payload.frontier) ? payload.frontier : [];
    this.frontier = frontierList;

    // 1) 在线模式下优先预取本视野所需的 R2 私有 3A KTX2+Draco .glb 资产
    const refs = Array.isArray(payload.requiredAssetRefs) ? payload.requiredAssetRefs.filter(Boolean) : [];
    if (!this._offlineMode && refs.length && this.assetVault) {
      try {
        await this.assetVault.prefetch(refs, { planetId: this.planetId, parse: true });
      } catch {}
    }
    if (this._disposed || epoch !== this._initEpoch) return;

    // 2) 严格卸载视野外区块并释放显存（防内存泄漏）
    const activeKeys = new Set(unlockedList.map((u) => u.key));
    for (const [k, entry] of this.mountedChunks.entries()) {
      if (!activeKeys.has(k)) {
        disposeObject(entry.group);
        this.chunksGroup.remove(entry.group);
        this.mountedChunks.delete(k);
      }
    }

    // 3) 挂载新解锁区块（原点 0,0 保留现有原典孤山，跳过重复挂载）
    const sharedUniforms = this.getSharedUniforms?.() || null;
    for (const chunk of unlockedList) {
      if (chunk.q === 0 && chunk.r === 0) continue;
      if (this.mountedChunks.has(chunk.key)) {
        const existing = this.mountedChunks.get(chunk.key);
        existing.data = chunk;
        existing.lodRing = chunk.lodRing ?? 1;
        continue;
      }
      const chunkGroup = this._buildChunkGroup(chunk, sharedUniforms);
      const px = chunk.worldPos.x - this.floatingOrigin.offset.x;
      const pz = chunk.worldPos.z - this.floatingOrigin.offset.z;
      chunkGroup.position.set(px, -1.2, pz);
      this.chunksGroup.add(chunkGroup);
      this.mountedChunks.set(chunk.key, {
        group: chunkGroup,
        data: chunk,
        lodRing: chunk.lodRing ?? 1,
        riseProgress: 0.0
      });
    }

    // 4) 自动在相邻已解锁山峰间架起「3A 悬空云桥」
    this._syncCloudBridges(unlockedList, sharedUniforms);

    // 5) 同步前沿云海雾口
    this.cloudVeil.syncFrontier(frontierList, this.floatingOrigin);
    this._emitState();
  }

  _harmonizeObject(obj, sharedUniforms, opts = {}) {
    obj.traverse((child) => {
      if (!child.isMesh) return;
      if (!this.isMobile) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
      if (sharedUniforms && child.material && !child.material.userData?.fushanHarmonized) {
        child.material = child.material.clone();
        child.material.userData = { ...(child.material.userData || {}), fushanHarmonized: true };
        applyMountainHarmonizedShader(child.material, sharedUniforms, opts);
      }
    });
  }

  _buildChunkGroup(chunk, sharedUniforms) {
    const holder = new THREE.Group();
    holder.name = `HexChunk_${chunk.q}_${chunk.r}`;
    const rotY = ((chunk.rotStep || 0) * Math.PI) / 3;
    const scaleY = chunk.macroScaleY || 1.0;

    // 1) 主 3A 侵蚀六边形山脉母版（优先使用 R2 解密后的 Blender KTX2+Draco .glb）
    const hexGltf = chunk.assetRef ? this.assetVault?.getCached(chunk.assetRef) : null;
    if (hexGltf?.scene) {
      const clone = hexGltf.scene.clone(true);
      clone.rotation.y = rotY;
      clone.scale.set(1.0, scaleY, 1.0);
      this._harmonizeObject(clone, sharedUniforms, { rockMix: 0.34, snowMix: 0.78, rimBoost: 0.16 });
      holder.add(clone);
    } else {
      const fallback = buildOfflineFallbackHexMesh(chunk.archetypeId, sharedUniforms);
      fallback.rotation.y = rotY;
      fallback.scale.set(1.0, scaleY, 1.0);
      holder.add(fallback);
    }

    // 2) Ring 1 陡坡自动穿插东方斧劈皴峭壁岩块套件（InstancedMesh 零额外 DrawCall）
    const rockKitGltf = this.assetVault?.getCached('range.kit.cliff_rock_v1');
    if (rockKitGltf?.scene && (chunk.lodRing ?? 1) <= 1) {
      let sampleRockMesh = null;
      rockKitGltf.scene.traverse((o) => {
        if (!sampleRockMesh && o.isMesh && o.geometry) sampleRockMesh = o;
      });
      if (sampleRockMesh) {
        const count = this.isMobile ? 4 : 7;
        const rMat = sampleRockMesh.material.clone();
        if (sharedUniforms) applyMountainHarmonizedShader(rMat, sharedUniforms, { rockMix: 0.42, snowMix: 0.65 });
        const inst = new THREE.InstancedMesh(sampleRockMesh.geometry, rMat, count);
        const dummy = new THREE.Object3D();
        for (let i = 0; i < count; i++) {
          const ang = rotY + (i / count) * Math.PI * 2 + 0.35;
          const rad = 1.05 + (i % 3) * 0.28;
          dummy.position.set(Math.cos(ang) * rad, (0.35 + (i % 2) * 0.32) * scaleY, Math.sin(ang) * rad);
          dummy.rotation.set((i % 2 ? 0.14 : -0.1), ang + 1.1, 0.08);
          dummy.scale.setScalar(0.68 + (i % 3) * 0.22);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);
        }
        inst.instanceMatrix.needsUpdate = true;
        holder.add(inst);
      }
    }

    // 3) 锚定 3A 飞檐悬崖古亭 POI
    if (chunk.poiAssetRef && (chunk.lodRing ?? 1) <= 1) {
      const poiGltf = this.assetVault?.getCached(chunk.poiAssetRef);
      if (poiGltf?.scene) {
        const pav = poiGltf.scene.clone(true);
        const pavH = (chunk.archetypeId === 'ridge_spire' ? 1.55 : (chunk.archetypeId === 'saddle_cloud' ? 1.12 : 1.25)) * scaleY;
        pav.position.set(Math.cos(rotY) * 0.28, pavH, Math.sin(rotY) * 0.28);
        pav.rotation.y = rotY + Math.PI * 0.25;
        pav.scale.setScalar(0.88);
        this._harmonizeObject(pav, sharedUniforms, { rockMix: 0.28, snowMix: 0.72, rimBoost: 0.26 });
        holder.add(pav);
      }
    }

    return holder;
  }

  _syncCloudBridges(unlockedList, sharedUniforms) {
    const byKey = new Map(unlockedList.map((u) => [u.key, u]));
    const wantedPairs = new Set();

    for (const c of unlockedList) {
      const mask = Number(c.bridgeMask || 0);
      for (let dirIdx = 0; dirIdx < 6; dirIdx++) {
        const [dq, dr] = HEX_DIRS[dirIdx];
        const nbKey = hexKey(c.q + dq, c.r + dr);
        if (!byKey.has(nbKey)) continue;
        // 只要任一端带有该方向连接位或已相邻即建桥（按字典序去重）
        if (mask > 0 || c.key !== '0,0') {
          const pairKey = c.key < nbKey ? `${c.key}|${nbKey}` : `${nbKey}|${c.key}`;
          wantedPairs.add(pairKey);
        }
      }
    }

    for (const [pk, entry] of this.mountedBridges.entries()) {
      if (!wantedPairs.has(pk)) {
        disposeObject(entry.group);
        this.bridgesGroup.remove(entry.group);
        this.mountedBridges.delete(pk);
      }
    }

    const bridgeGltf = this.assetVault?.getCached('range.poi.cloud_bridge_v1');
    for (const pk of wantedPairs) {
      if (this.mountedBridges.has(pk)) continue;
      const [k1, k2] = pk.split('|');
      const a = byKey.get(k1);
      const b = byKey.get(k2);
      if (!a || !b) continue;

      const ax = a.worldPos.x - this.floatingOrigin.offset.x;
      const az = a.worldPos.z - this.floatingOrigin.offset.z;
      const bx = b.worldPos.x - this.floatingOrigin.offset.x;
      const bz = b.worldPos.z - this.floatingOrigin.offset.z;
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const dist = Math.hypot(bx - ax, bz - az);
      const yaw = Math.atan2(-(bz - az), bx - ax);

      const bg = new THREE.Group();
      bg.position.set(mx, 0.72, mz);
      bg.rotation.y = yaw;

      if (bridgeGltf?.scene) {
        const clone = bridgeGltf.scene.clone(true);
        // Blender 桥母版跨度 2.6 -> 按两峰实际鞍部间距缩放
        const sx = Math.max(0.85, (dist * 0.62) / 2.6);
        clone.scale.set(sx, 1.0, 1.0);
        this._harmonizeObject(clone, sharedUniforms, { rockMix: 0.3, snowMix: 0.65, rimBoost: 0.24 });
        bg.add(clone);
      } else {
        // 离线回退木质吊桥廓形
        const deck = new THREE.Mesh(
          new THREE.BoxGeometry(dist * 0.62, 0.04, 0.26),
          new THREE.MeshStandardMaterial({ color: 0x7b5233, roughness: 0.8 })
        );
        bg.add(deck);
      }
      this.bridgesGroup.add(bg);
      this.mountedBridges.set(pk, { group: bg, phase: mx * 0.7 + mz * 0.5 });
    }
  }

  handleHover(raycaster) {
    if (!this.rangeGroup?.visible || !this.interactTargets.length) return false;
    const hits = raycaster.intersectObjects(this.interactTargets, false);
    const key = hits.length > 0 ? hits[0].object.userData?.chunkKey : null;
    this.cloudVeil.setHoveredKey(key);
    return Boolean(key);
  }

  handleTap(raycaster) {
    if (!this.rangeGroup?.visible || !this.interactTargets.length) return false;
    const hits = raycaster.intersectObjects(this.interactTargets, false);
    if (!hits.length) return false;
    const ud = hits[0].object.userData;
    if (ud?.mistGate && Number.isFinite(ud.q) && Number.isFinite(ud.r)) {
      this.unlockChunk(ud.q, ud.r);
      return true;
    }
    return false;
  }

  update(time, dt, mountainVis) {
    this.rangeGroup.visible = mountainVis > 0.03;
    if (!this.rangeGroup.visible) return;

    // 新解锁山峰从云海中缓缓浮升就位
    for (const entry of this.mountedChunks.values()) {
      if (entry.riseProgress < 1.0) {
        entry.riseProgress = Math.min(1.0, entry.riseProgress + dt * 0.95);
        const ease = 1 - Math.pow(1 - entry.riseProgress, 3);
        entry.group.position.y = -1.2 * (1 - ease);
      }
    }

    // 双峰悬索云桥随山风轻柔微摆
    for (const b of this.mountedBridges.values()) {
      b.group.rotation.x = Math.sin(time * 1.45 + b.phase) * 0.018;
    }

    this.cloudVeil.update(time, dt, mountainVis);
  }

  dispose() {
    this._disposed = true;
    for (const e of this.mountedChunks.values()) disposeObject(e.group);
    this.mountedChunks.clear();
    for (const b of this.mountedBridges.values()) disposeObject(b.group);
    this.mountedBridges.clear();
    this.cloudVeil?.dispose();
    this.rootGroup?.remove(this.rangeGroup);
  }
}
