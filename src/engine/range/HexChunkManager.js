import * as THREE from 'three';
import { computeKernel } from '../core/ComputeKernel.js';
import { disposeObject } from '../dispose.js';
import { applyMountainHarmonizedShader, buildNaturalVineBridge } from '../mountainTrail.js';
import { CloudVeilSystem } from './CloudVeilSystem.js';
import { FloatingOrigin } from './FloatingOrigin.js';
import {
  buildOriginFoothillSkirtGeometry,
  buildWeldedHexChunkGeometry,
  createRangeWorldField,
  HEX_DIRS,
  hexDist,
  hexKey,
  hexToWorld
} from './RangeHeightField.js';
import { buildRangePineForest } from './RangePineForest.js';
import { createRangeTerrainMaterial, extractKtx2DetailFromGltf } from './RangeTerrainMaterial.js';

const LOCAL_ARCHETYPES = [
  { id: 'ridge_spire', assetRef: 'range.hex.ridge_spire_v1', hintZh: '孤脊奇峰 · 云雾深处', hintEn: 'Knife-Edge Spire' },
  { id: 'canyon_falls', assetRef: 'range.hex.canyon_falls_v1', hintZh: '一线飞瀑 · 幽谷回声', hintEn: 'Canyon Falls' },
  { id: 'saddle_cloud', assetRef: 'range.hex.saddle_cloud_v1', hintZh: '双峰云鞍 · 悬桥古亭', hintEn: 'Cloud Saddle' }
];

// 方案 B（Tripo 3D 雕塑级奇岩与飞檐古亭）热替换插槽：一旦新资产入库签名，自动无缝优先加载，否则平滑回退 Blender 4.5 3A 私有资产
export const RANGE_ASSET_SLOTS = {
  cliffRock: ['range.kit.tripo_hero_rock_v1', 'range.kit.cliff_rock_v1'],
  pavilion: ['range.poi.tripo_pavilion_v1', 'range.poi.cliff_pavilion_v1'],
  cloudBridge: ['range.poi.living_vine_bridge_v1', 'range.poi.cloud_bridge_v1'],
  ktxDetailSources: ['range.hex.ridge_spire_v1', 'range.hex.canyon_falls_v1', 'range.hex.saddle_cloud_v1']
};

// 《千里浮山》方案 A：一脉相连 · 无缝自然山系拼接引擎
// 1) 全局连续世界高度场 + 动态内外双态边界重缝合（0 接缝、0 笔直六角边）
// 2) 原点 (0,0) 主山余脉融合裙边
// 3) 跨山 3A 苍松林带 + 35%~45% 深嵌陡崖峭壁岩块 + 诗意崖亭
// 4) 克制架桥（仅在 ~25% 深渊裂谷处点睛架设 3A 悬空云桥，其余 75% 以连绵山梁/林间垭口自然相连）
export class HexChunkManager {
  constructor({
    rootGroup,
    api,
    assetVault,
    cloudTex,
    particleTex,
    getSharedUniforms,
    getOriginBiome,
    qualityTier = 'high',
    isMobile = false,
    onStateChange,
    onChunkUnlocked
  }) {
    this.rootGroup = rootGroup;
    this.api = api;
    this.assetVault = assetVault;
    this.getSharedUniforms = getSharedUniforms;
    this.getOriginBiome = getOriginBiome;
    this.isMobile = Boolean(isMobile);
    this.onStateChange = onStateChange;
    this.onChunkUnlocked = onChunkUnlocked;

    this.floatingOrigin = new FloatingOrigin({ threshold: 48 });
    this.rangeGroup = new THREE.Group();
    this.rangeGroup.name = 'InfiniteHexMountainRange';
    this.rootGroup.add(this.rangeGroup);

    this.chunksGroup = new THREE.Group();
    this.chunksGroup.name = 'WeldedMountainChunks';
    this.rangeGroup.add(this.chunksGroup);

    this.originSkirtGroup = new THREE.Group();
    this.originSkirtGroup.name = 'OriginFoothillSkirt';
    this.rangeGroup.add(this.originSkirtGroup);

    this.propsGroup = new THREE.Group();
    this.propsGroup.name = 'RangeCliffsAndPOIs';
    this.rangeGroup.add(this.propsGroup);

    this.forestGroup = new THREE.Group();
    this.forestGroup.name = 'RangeForestLayer';
    this.rangeGroup.add(this.forestGroup);

    this.bridgesGroup = new THREE.Group();
    this.bridgesGroup.name = 'ChasmCloudBridges';
    this.rangeGroup.add(this.bridgesGroup);

    this.cloudVeil = new CloudVeilSystem({
      rootGroup: this.rangeGroup,
      cloudTex,
      particleTex,
      sharedUniforms: getSharedUniforms?.() || null,
      qualityTier,
      isMobile
    });

    this.planetId = '';
    this.seed = 0;
    this.focusHex = { q: 0, r: 0 };
    this.mountedChunks = new Map(); // key -> { group, mesh, data, riseProgress, lodRing }
    this.mountedBridges = new Map(); // edgeKey -> { group, phase }
    this.frontier = [];
    this.worldField = null;
    this._terrainMaterial = null;
    this._ktxInjected = false;
    this._pineCanopyUniforms = null;
    this._localUnlocked = new Map();
    this._offlineMode = false;
    this._unlockingKeys = new Set();
    this._initEpoch = 0;
    this._disposed = false;
  }

  get interactTargets() {
    return this.cloudVeil?.interactTargets || [];
  }

  getStats() {
    return {
      mountedCount: this.mountedChunks.size,
      unlockedCount: this.mountedChunks.size + 1,
      frontierCount: this.frontier.length,
      bridgeCount: this.mountedBridges.size,
      offlineMode: this._offlineMode
    };
  }

  _emitState() {
    this.onStateChange?.(this.getStats());
  }

  setVisible(visible) {
    if (this.rangeGroup) this.rangeGroup.visible = Boolean(visible);
  }

  _clearGroup(group) {
    while (group.children.length > 0) {
      const child = group.children[group.children.length - 1];
      disposeObject(child);
      group.remove(child);
    }
  }

  reset() {
    this._initEpoch++;
    for (const e of this.mountedChunks.values()) {
      disposeObject(e.group);
      this.chunksGroup.remove(e.group);
    }
    this.mountedChunks.clear();
    this._clearGroup(this.originSkirtGroup);
    this._clearGroup(this.propsGroup);
    this._clearGroup(this.forestGroup);
    this._clearGroup(this.bridgesGroup);
    this.mountedBridges.clear();
    this._pineCanopyUniforms = null;
    this.worldField = null;
    this._localUnlocked.clear();
    this._unlockingKeys.clear();
    this.frontier = [];
    this.cloudVeil?.syncFrontier([], this.floatingOrigin);
    this._emitState();
  }

  _ensureTerrainMaterial() {
    if (!this._terrainMaterial) {
      const originBiome = this.getOriginBiome?.();
      this._terrainMaterial = createRangeTerrainMaterial({
        biome: originBiome?._activeBiome || null,
        sharedUniforms: this.getSharedUniforms?.() || null,
        isMobile: this.isMobile
      });
    }
    if (!this._ktxInjected && this.assetVault) {
      for (const ref of RANGE_ASSET_SLOTS.ktxDetailSources) {
        const gltf = this.assetVault.getCached(ref);
        if (!gltf) continue;
        const { normalMap, ormMap } = extractKtx2DetailFromGltf(gltf);
        const u = this._terrainMaterial.userData?.rangeUniforms;
        if (u && (normalMap || ormMap)) {
          if (normalMap) u.uKtxRockNor.value = normalMap;
          if (ormMap) u.uKtxRockOrm.value = ormMap;
          u.uHasKtxDetail.value = 1.0;
          this._ktxInjected = true;
          break;
        }
      }
    }
    return this._terrainMaterial;
  }

  _resolveCachedSlot(slotKey) {
    const candidates = RANGE_ASSET_SLOTS[slotKey] || [];
    for (const ref of candidates) {
      const gltf = this.assetVault?.getCached(ref);
      if (gltf?.scene) return gltf;
    }
    return null;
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
      this.cloudVeil.triggerPartingAt(wp.x - this.floatingOrigin.offset.x, wp.z - this.floatingOrigin.offset.z);

      const res = await this.api?.unlockWorldChunk?.({
        planetId: this.planetId,
        seed: this.seed,
        q,
        r
      });

      if (res?.ok && Array.isArray(res.unlocked)) {
        this._offlineMode = false;
        await this._syncFromViewportPayload(res, this._initEpoch, key);
      } else {
        this._offlineMode = true;
        const h = Math.abs((this.seed * 31 + q * 73856093) ^ (r * 19349663)) >>> 0;
        const arch = LOCAL_ARCHETYPES[h % LOCAL_ARCHETYPES.length];
        this._localUnlocked.set(key, {
          q,
          r,
          key,
          archetypeId: arch.id,
          assetRef: arch.assetRef,
          rotStep: (h >>> 3) % 6,
          poiId: 'cliff_pavilion',
          poiAssetRef: 'range.poi.cliff_pavilion_v1',
          bridgeMask: 0,
          macroScaleY: 0.94 + ((h % 26) / 100),
          worldPos: wp
        });
        const localPayload = this._buildLocalViewportPayload(this.focusHex.q, this.focusHex.r, 2);
        await this._syncFromViewportPayload(localPayload, this._initEpoch, key);
      }

      this.onChunkUnlocked?.({ q, r, key, stats: this.getStats() });
      return true;
    } finally {
      this._unlockingKeys.delete(key);
    }
  }

  async unlockNextFrontier() {
    if (!this.frontier.length) return false;
    const sorted = this.frontier.slice().sort((a, b) => hexDist(0, 0, a.q, a.r) - hexDist(0, 0, b.q, b.r));
    return await this.unlockChunk(sorted[0].q, sorted[0].r);
  }

  async _syncFromViewportPayload(payload, epoch = this._initEpoch, newlyUnlockedKey = null) {
    if (this._disposed || !payload || epoch !== this._initEpoch) return;
    const unlockedList = Array.isArray(payload.unlocked) ? payload.unlocked : [];
    const frontierList = Array.isArray(payload.frontier) ? payload.frontier : [];
    this.frontier = frontierList;

    // 1) 在线模式下预取本视野所需的 R2 私有 3A KTX2+Draco 资产（确保活体盘根古藤桥稳定优先命中，不再与云桥产生竞态）
    const refSet = new Set(Array.isArray(payload.requiredAssetRefs) ? payload.requiredAssetRefs.filter(Boolean) : []);
    if (unlockedList.length > 1) {
      refSet.add('range.poi.living_vine_bridge_v1');
    }
    const refs = Array.from(refSet);
    if (!this._offlineMode && refs.length && this.assetVault) {
      try {
        await this.assetVault.prefetch(refs, { planetId: this.planetId, parse: true });
      } catch {}
    }
    if (this._disposed || epoch !== this._initEpoch) return;

    const sharedUniforms = this.getSharedUniforms?.() || null;
    const originBiome = this.getOriginBiome?.() || null;
    const terrainMat = this._ensureTerrainMaterial();

    // 2) 重建跨区块全局连续高度场（包含所有已解锁区块与稀疏深渊裂谷边），并同步烘焙至群峰 3D 体积云真实地形遮挡贴图
    this.worldField = createRangeWorldField({
      seed: this.seed,
      unlockedChunks: unlockedList,
      originField: originBiome?._activeField || null
    });
    this.cloudVeil.syncTerrainEnvelope(this.worldField, this.floatingOrigin);

    // 3) 卸载视野外区块并释放显存
    const activeKeys = new Set(unlockedList.map((u) => u.key));
    for (const [k, entry] of this.mountedChunks.entries()) {
      if (!activeKeys.has(k)) {
        disposeObject(entry.group);
        this.chunksGroup.remove(entry.group);
        this.mountedChunks.delete(k);
      }
    }

    // 4) 动态内外双态边界重缝合：优先由 Rust WASM Web Worker 批量离屏计算并 Transferable 零拷贝直出几何体（主线程 0 掉帧），自动降级 JS
    const subdiv = this.isMobile ? 12 : 16;
    const targetChunks = unlockedList.filter((c) => !(c.q === 0 && c.r === 0));
    const wasmChunkList = await computeKernel.buildRangeChunksAsync({
      worldField: this.worldField,
      chunkCoords: targetChunks,
      subdiv
    });
    if (this._disposed || epoch !== this._initEpoch) return;

    const wasmGeoByKey = new Map();
    if (Array.isArray(wasmChunkList)) {
      for (const wc of wasmChunkList) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(wc.positions, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(wc.normals, 3));
        g.setAttribute('aHeight', new THREE.BufferAttribute(wc.heights, 1));
        g.setAttribute('uv', new THREE.BufferAttribute(wc.uvs, 2));
        g.setIndex(new THREE.BufferAttribute(wc.indices, 1));
        g.computeBoundingSphere();
        wasmGeoByKey.set(wc.key, g);
      }
    }

    for (const chunk of targetChunks) {
      const geo = wasmGeoByKey.get(chunk.key) || buildWeldedHexChunkGeometry(chunk.q, chunk.r, this.worldField, { subdiv });
      const wp = hexToWorld(chunk.q, chunk.r);
      const px = wp.x - this.floatingOrigin.offset.x;
      const pz = wp.z - this.floatingOrigin.offset.z;

      const existing = this.mountedChunks.get(chunk.key);
      if (existing) {
        existing.mesh.geometry?.dispose?.();
        existing.mesh.geometry = geo;
        existing.data = chunk;
        existing.lodRing = chunk.lodRing ?? 1;
        existing.group.position.x = px;
        existing.group.position.z = pz;
      } else {
        const holder = new THREE.Group();
        holder.name = `WeldedHex_${chunk.q}_${chunk.r}`;
        const mesh = new THREE.Mesh(geo, terrainMat);
        if (!this.isMobile) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
        holder.add(mesh);
        const startRise = newlyUnlockedKey === chunk.key ? 0.0 : 1.0;
        holder.position.set(px, startRise < 1.0 ? -1.1 : 0, pz);
        this.chunksGroup.add(holder);
        this.mountedChunks.set(chunk.key, {
          group: holder,
          mesh,
          data: chunk,
          lodRing: chunk.lodRing ?? 1,
          riseProgress: startRise
        });
      }
    }

    // 5) 更新原点 (0,0) 主山余脉融合裙边（与主山山腰平滑融合、与 Ring-1 共享边 0 接缝）
    this._rebuildOriginFoothillSkirt(terrainMat, subdiv);

    // 6) 更新 35%~45% 深嵌峭壁岩块 + 诗意崖亭 POI + 跨山苍松林带
    const pavilionSpots = this._rebuildEmbeddedCliffsAndPOIs(unlockedList, sharedUniforms);
    this._rebuildPineForest(unlockedList, pavilionSpots);

    // 7) 克制架桥：仅在 ~25% 深渊裂谷边架设点睛 3A 悬空云桥，并将桥头精准锚定两侧悬崖真实海拔
    this._syncChasmBridges(sharedUniforms);

    // 8) 同步前沿云海星标雾口
    this.cloudVeil.syncFrontier(frontierList, this.floatingOrigin);
    this._emitState();
  }

  _rebuildOriginFoothillSkirt(terrainMat, subdiv) {
    this._clearGroup(this.originSkirtGroup);
    if (!this.worldField || this.mountedChunks.size === 0) return;
    const skirtGeo = buildOriginFoothillSkirtGeometry(this.worldField, { subdiv });
    if (!skirtGeo) return;
    const skirtMesh = new THREE.Mesh(skirtGeo, terrainMat);
    if (!this.isMobile) {
      skirtMesh.castShadow = true;
      skirtMesh.receiveShadow = true;
    }
    skirtMesh.position.set(-this.floatingOrigin.offset.x, 0, -this.floatingOrigin.offset.z);
    this.originSkirtGroup.add(skirtMesh);
  }

  _harmonizeProp(obj, sharedUniforms, opts = {}) {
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

  _rebuildEmbeddedCliffsAndPOIs(unlockedList, sharedUniforms) {
    this._clearGroup(this.propsGroup);
    const pavilionSpots = [];
    if (!this.worldField || unlockedList.length <= 1) return pavilionSpots;

    const rockKitGltf = this._resolveCachedSlot('cliffRock');
    const pavGltf = this._resolveCachedSlot('pavilion');

    // A) 峭壁巨岩 35%~45% 深嵌陡坡与山脊鞍部（InstancedMesh 零额外 DrawCall）
    let sampleRockMesh = null;
    if (rockKitGltf?.scene) {
      rockKitGltf.scene.traverse((o) => {
        if (!sampleRockMesh && o.isMesh && o.geometry) sampleRockMesh = o;
      });
    }

    const rockTransforms = [];
    for (const chunk of unlockedList) {
      if (chunk.q === 0 && chunk.r === 0) continue;
      if ((chunk.lodRing ?? 1) > 2) continue;
      const center = hexToWorld(chunk.q, chunk.r);
      const hBase = Math.abs((this.seed * 17 + chunk.q * 31337) ^ (chunk.r * 9973)) >>> 0;

      // 在陡峭崖壁 (ny < 0.72) 与山脊线搜索 5~8 处岩块嵌入点
      const probes = this.isMobile ? 16 : 28;
      let placedForChunk = 0;
      const cap = this.isMobile ? 4 : 7;
      for (let i = 0; i < probes && placedForChunk < cap; i++) {
        const ang = ((hBase + i * 137) % 360) * (Math.PI / 180);
        const rad = 0.65 + ((hBase + i * 53) % 150) / 100;
        const wx = center.x + Math.cos(ang) * rad;
        const wz = center.z + Math.sin(ang) * rad;
        if (this.worldField.sampleOrganicSdf(wx, wz) > -0.15) continue;
        if (this.worldField.isInChasm(wx, wz)) continue;
        const wy = this.worldField.sampleHeight(wx, wz);
        const n = this.worldField.sampleNormal(wx, wz);
        if (wy < 0.25 || n.y > 0.76) continue; // 专挑陡崖与脊肩嵌石

        const sc = 0.56 + ((hBase + i * 29) % 42) / 100;
        // 深度 38%~45% 嵌入崖壁内部，彻底杜绝贴面悬空感！
        const embedDepth = sc * 0.42;
        rockTransforms.push({
          x: wx - n.x * embedDepth - this.floatingOrigin.offset.x,
          y: wy - embedDepth * 0.68,
          z: wz - n.z * embedDepth - this.floatingOrigin.offset.z,
          rx: Math.atan2(n.z, n.y) * 0.45,
          ry: ang + 1.2,
          rz: -Math.atan2(n.x, n.y) * 0.45,
          sx: sc * 1.15,
          sy: sc * 0.88,
          sz: sc * 1.05
        });
        placedForChunk++;
      }

      // B) 诗意飞檐崖亭 POI：精选约 45% 具备观云高台的区块落座，并配石台基牢牢扎根山脊
      const wantsPav = ((hBase % 100) < 48 || chunk.archetypeId === 'saddle_cloud') && (chunk.lodRing ?? 1) <= 1;
      if (wantsPav && pavGltf?.scene) {
        // 在区块中寻找一处高耸且相对平缓的观云肩台
        let bestSpot = null;
        for (let k = 0; k < 18; k++) {
          const ang = ((hBase + k * 79) % 360) * (Math.PI / 180);
          const rad = 0.35 + (k % 5) * 0.28;
          const wx = center.x + Math.cos(ang) * rad;
          const wz = center.z + Math.sin(ang) * rad;
          if (this.worldField.sampleOrganicSdf(wx, wz) > -0.45 || this.worldField.isInChasm(wx, wz)) continue;
          const wy = this.worldField.sampleHeight(wx, wz);
          const n = this.worldField.sampleNormal(wx, wz);
          if (wy < 0.78 || n.y < 0.74) continue;
          const score = wy * 1.4 + n.y * 0.9;
          if (!bestSpot || score > bestSpot.score) {
            bestSpot = { x: wx, y: wy, z: wz, score, yaw: Math.atan2(-wx, -wz) };
          }
        }

        if (bestSpot) {
          pavilionSpots.push(bestSpot);
          const holder = new THREE.Group();
          holder.position.set(
            bestSpot.x - this.floatingOrigin.offset.x,
            bestSpot.y - 0.06,
            bestSpot.z - this.floatingOrigin.offset.z
          );
          holder.rotation.y = bestSpot.yaw;

          // 石砌嵌入基台（向下延伸 0.42 深入山脊，绝不悬空）
          const plinthMat = new THREE.MeshStandardMaterial({ color: 0x566064, roughness: 0.9, metalness: 0.04 });
          if (sharedUniforms) applyMountainHarmonizedShader(plinthMat, sharedUniforms, { rockMix: 0.55, snowMix: 0.72 });
          const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.40, 0.46, 8), plinthMat);
          plinth.position.y = -0.22;
          holder.add(plinth);

          const pavClone = pavGltf.scene.clone(true);
          // Tripo HD 飞檐古亭已归一化为 0.88m 底部居中原点，按 0.86 缩放与主山观云亭比例严丝合缝
          pavClone.scale.setScalar(0.86);
          pavClone.traverse((o) => {
            if (o.isMesh && o.material) {
              o.material = o.material.clone();
              if (typeof o.material.roughness === 'number') o.material.roughness = Math.max(o.material.roughness, 0.68);
              if (typeof o.material.metalness === 'number') o.material.metalness = Math.min(o.material.metalness, 0.14);
            }
          });
          this._harmonizeProp(pavClone, sharedUniforms, { rockMix: 0.12, snowMix: 0.84, rimBoost: 0.22 });
          holder.add(pavClone);
          this.propsGroup.add(holder);
        }
      }
    }

    if (sampleRockMesh && rockTransforms.length > 0) {
      const rMat = sampleRockMesh.material.clone();
      // 压住 Tripo 奇岩金属/高光，保持真实风化哑光花岗岩质感并与山体融为一体
      if (typeof rMat.roughness === 'number') rMat.roughness = Math.max(rMat.roughness, 0.84);
      if (typeof rMat.metalness === 'number') rMat.metalness = Math.min(rMat.metalness, 0.05);
      if (sharedUniforms) {
        applyMountainHarmonizedShader(rMat, sharedUniforms, { rockMix: 0.46, snowMix: 0.76, rimBoost: 0.14 });
      }
      const inst = new THREE.InstancedMesh(sampleRockMesh.geometry, rMat, rockTransforms.length);
      if (!this.isMobile) {
        inst.castShadow = true;
        inst.receiveShadow = true;
      }
      const dummy = new THREE.Object3D();
      for (let i = 0; i < rockTransforms.length; i++) {
        const rt = rockTransforms[i];
        dummy.position.set(rt.x, rt.y, rt.z);
        dummy.rotation.set(rt.rx, rt.ry, rt.rz);
        dummy.scale.set(rt.sx, rt.sy, rt.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.propsGroup.add(inst);
    }

    return pavilionSpots;
  }

  _rebuildPineForest(unlockedList, pavilionSpots) {
    this._clearGroup(this.forestGroup);
    this._pineCanopyUniforms = null;
    const built = buildRangePineForest({
      worldField: this.worldField,
      unlockedChunks: unlockedList,
      floatingOffset: this.floatingOrigin.offset,
      pavilionSpots,
      isMobile: this.isMobile
    });
    if (built) {
      this.forestGroup.add(built.group);
      this._pineCanopyUniforms = built.canopyUniforms;
    }
  }

  // 克制架桥：仅在 worldField.chasmEdges（约 25% 险峻深渊裂谷）挂载 Blender 4.5 3A 活体盘根古藤桥，根爪深扎两侧崖壁
  _syncChasmBridges(sharedUniforms) {
    this._clearGroup(this.bridgesGroup);
    this.mountedBridges.clear();
    if (!this.worldField || !this.worldField.chasmEdges.length) return;

    const livingBridgeGltf = this._resolveCachedSlot('cloudBridge');
    const originField = this.worldField.originField;

    for (const edge of this.worldField.chasmEdges) {
      const halfSpan = 1.18;
      const ax = edge.mx - edge.dirX * halfSpan;
      const az = edge.mz - edge.dirZ * halfSpan;
      const bx = edge.mx + edge.dirX * halfSpan;
      const bz = edge.mz + edge.dirZ * halfSpan;

      const sampleAnchorY = (x, z, isOriginSide) => {
        if (isOriginSide && originField?.sampleSurfaceY && Math.hypot(x, z) < 2.2) {
          return Math.max(0.32, originField.sampleSurfaceY(x, z, 3));
        }
        return Math.max(0.32, this.worldField.sampleHeight(x, z));
      };

      const yA = sampleAnchorY(ax, az, edge.a.q === 0 && edge.a.r === 0);
      const yB = sampleAnchorY(bx, bz, edge.b.q === 0 && edge.b.r === 0);

      if (livingBridgeGltf?.scene) {
        const midX = (ax + bx) * 0.5 - this.floatingOrigin.offset.x;
        const midZ = (az + bz) * 0.5 - this.floatingOrigin.offset.z;
        const midY = (yA + yB) * 0.5 + 0.05;
        const spanDist = Math.hypot(bx - ax, bz - az);
        const yaw = Math.atan2(-(bz - az), bx - ax);
        const pitch = Math.atan2(yB - yA, spanDist);

        const bg = new THREE.Group();
        bg.position.set(midX, midY, midZ);
        bg.rotation.order = 'YXZ';
        bg.rotation.y = yaw;
        bg.rotation.z = pitch;

        const clone = livingBridgeGltf.scene.clone(true);
        const sx = (spanDist * 1.14) / 2.60;
        clone.scale.set(sx, 0.88, 0.94);
        clone.traverse((o) => {
          if (o.isMesh && o.material) {
            o.material = o.material.clone();
            if (typeof o.material.roughness === 'number') o.material.roughness = Math.max(o.material.roughness, 0.72);
          }
        });
        this._harmonizeProp(clone, sharedUniforms, { rockMix: 0.22, snowMix: 0.70, rimBoost: 0.16 });
        bg.add(clone);
        this.bridgesGroup.add(bg);
        this.mountedBridges.set(edge.key, { group: bg, swayTendrils: null, phase: midX * 0.7 + midZ * 0.5 });
      } else {
        const swayTendrils = [];
        const bg = buildNaturalVineBridge({
          a: {
            x: ax - this.floatingOrigin.offset.x,
            y: yA + 0.02,
            z: az - this.floatingOrigin.offset.z
          },
          b: {
            x: bx - this.floatingOrigin.offset.x,
            y: yB + 0.02,
            z: bz - this.floatingOrigin.offset.z
          },
          archRise: 0,
          sag: 0.22,
          width: 0.24,
          seed: Math.abs(Math.round((edge.mx * 73 + edge.mz * 139) * 100)) + 99,
          mobile: this.isMobile,
          sharedUniforms,
          swayTendrils,
          addGlowBuds: true
        });
        this.bridgesGroup.add(bg);
        this.mountedBridges.set(edge.key, { group: bg, swayTendrils, phase: edge.mx * 0.7 + edge.mz * 0.5 });
      }
    }
  }

  // 每帧实时同步原点主山的四季苔藓/积雪/画风意境/山体材质参数，确保所有预设视图与画风切换下整片连绵山脉 100% 一体化
  _syncSeasonAndFormUniforms() {
    const originBiome = this.getOriginBiome?.();
    const src = originBiome?.aaaMountainMaterial?.userData?.terrainUniforms;
    const shared = originBiome?.shaderUniforms || this.getSharedUniforms?.();
    const dst = this._terrainMaterial?.userData?.rangeUniforms;
    const isNatural = Boolean(originBiome?.mountainMesh && originBiome.mountainMesh.material === originBiome.aaaMountainMaterial);

    if (dst) {
      if (src) {
        if (src.uMossTint?.value) dst.uMossTint.value.copy(src.uMossTint.value);
        if (src.uLawnTint?.value) dst.uLawnTint.value.copy(src.uLawnTint.value);
        if (src.uSnowColor?.value) dst.uSnowColor.value.copy(src.uSnowColor.value);
        if (src.uSnowAmount) dst.uSnowAmount.value = src.uSnowAmount.value;
        if (src.uSnowLine) dst.uSnowLine.value = src.uSnowLine.value + 0.14;
        if (src.uLithoTint?.value) dst.uLithoTint.value.copy(src.uLithoTint.value);
      }
      if (shared) {
        if (shared.uMountainForm) dst.uMountainForm.value = shared.uMountainForm.value;
        if (shared.uTopColorA?.value) dst.uStyleTopCol.value.copy(shared.uTopColorA.value);
        if (shared.uMidColorA?.value) dst.uStyleMidCol.value.copy(shared.uMidColorA.value);
        if (shared.uRockColorA?.value) dst.uStyleRockCol.value.copy(shared.uRockColorA.value);
        if (shared.uMistColB?.value) dst.uMistColor.value.copy(shared.uMistColB.value);
        dst.uStyleBlend.value += ((isNatural ? 0.0 : 0.86) - dst.uStyleBlend.value) * 0.12;
      }
    }
    if (this._pineCanopyUniforms) {
      if (isNatural && src?.uMossTint?.value) {
        this._pineCanopyUniforms.uLeafTint.value.copy(src.uMossTint.value);
      } else if (!isNatural && shared?.uTreeColB?.value) {
        this._pineCanopyUniforms.uLeafTint.value.copy(shared.uTreeColB.value);
      }
      if (src?.uSnowColor?.value) this._pineCanopyUniforms.uSnowColor.value.copy(src.uSnowColor.value);
      if (src?.uSnowAmount) this._pineCanopyUniforms.uSnowAmount.value = src.uSnowAmount.value;
      if (src?.uSnowLine) this._pineCanopyUniforms.uSnowLine.value = src.uSnowLine.value + 0.10;
    }
    if (shared && this.cloudVeil?.syncPalette) {
      this.cloudVeil.syncPalette({
        mistLight: shared.uMistColA?.value,
        mistShadow: shared.uMistColB?.value,
        horizonCol: shared.uSkyHorizon?.value,
        sunDir: shared.uSunDir?.value
      });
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
    // 群峰模式开启时关闭原点主山独立 3D 体积云，避免双全屏 Raymarching 叠加造成 GPU 过载
    const originClouds = this.getOriginBiome?.()?.ecologySystem?.volumetricClouds?.group;
    if (originClouds) {
      originClouds.visible = !this.rangeGroup.visible && mountainVis > 0.03;
    }
    if (!this.rangeGroup.visible) return;

    this._syncSeasonAndFormUniforms();

    for (const entry of this.mountedChunks.values()) {
      if (entry.riseProgress < 1.0) {
        entry.riseProgress = Math.min(1.0, entry.riseProgress + dt * 0.95);
        const ease = 1 - Math.pow(1 - entry.riseProgress, 3);
        entry.group.position.y = -1.1 * (1 - ease);
      }
    }

    for (const b of this.mountedBridges.values()) {
      if (b.swayTendrils?.length) {
        for (let i = 0; i < b.swayTendrils.length; i++) {
          const td = b.swayTendrils[i];
          td.pivot.rotation.z = Math.sin(time * td.speed + td.phase) * td.amp;
          td.pivot.rotation.x = Math.cos(time * td.speed * 0.8 + td.phase) * td.amp * 0.65;
        }
      }
    }

    this.cloudVeil.update(time, dt, mountainVis);
  }

  dispose() {
    this._disposed = true;
    this.reset();
    if (this._terrainMaterial) {
      const defaults = this._terrainMaterial.userData?._defaultTextures || [];
      defaults.forEach((t) => t?.dispose?.());
      this._terrainMaterial.dispose();
      this._terrainMaterial = null;
    }
    this.cloudVeil?.dispose();
    this.rootGroup?.remove(this.rangeGroup);
  }
}
