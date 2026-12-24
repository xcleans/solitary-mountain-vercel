import crypto from 'crypto';

// 《千里浮山 · 六边形云海退散式无限扩展山地区》服务端权威六边形拓扑与视野裁剪协议
export const HEX_RADIUS = 2.55;
export const HEX_SQRT3 = Math.sqrt(3);
export const MAX_UNLOCK_RADIUS = 12;
export const MAX_VIEW_RING = 3;

// 平顶正六边形 6 邻接方向（索引 0..5 对应 bridgeMask 的 bit 0..5）
export const HEX_DIRS = Object.freeze([
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1]
]);

export const HEX_ARCHETYPES = Object.freeze([
  { id: 'ridge_spire', assetRef: 'range.hex.ridge_spire_v1', hintZh: '孤脊奇峰 · 云雾深处', hintEn: 'Knife-Edge Spire' },
  { id: 'canyon_falls', assetRef: 'range.hex.canyon_falls_v1', hintZh: '一线飞瀑 · 幽谷回声', hintEn: 'Canyon Falls' },
  { id: 'saddle_cloud', assetRef: 'range.hex.saddle_cloud_v1', hintZh: '双峰云鞍 · 悬桥古亭', hintEn: 'Cloud Saddle' }
]);

const BIOME_BANDS = ['mist_peak', 'pine_gorge', 'cloud_saddle', 'jade_cliff'];

export function hexKey(q, r) {
  return `${Math.trunc(Number(q) || 0)},${Math.trunc(Number(r) || 0)}`;
}

export function hexDistance(q1, r1, q2, r2) {
  const dq = q1 - q2;
  const dr = r1 - r2;
  return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
}

export function hexToWorld(q, r, radius = HEX_RADIUS) {
  const x = radius * 1.5 * q;
  const z = radius * HEX_SQRT3 * (r + q * 0.5);
  return { x: Number(x.toFixed(4)), z: Number(z.toFixed(4)) };
}

export function hexNeighbors(q, r) {
  return HEX_DIRS.map(([dq, dr], dirIdx) => ({
    q: q + dq,
    r: r + dr,
    dirIdx,
    oppositeDirIdx: (dirIdx + 3) % 6
  }));
}

function deterministicHashInt(input) {
  const hex = crypto.createHash('sha256').update(String(input)).digest('hex').slice(0, 8);
  return parseInt(hex, 16) >>> 0;
}

// 确定性派生任意 (q, r) 的宏观山势母版、旋转步进与奇观线索（未解锁区块占 0 存储）
export function deriveHexChunkSpec(planetId, seed, q, r) {
  const iq = Math.trunc(Number(q) || 0);
  const ir = Math.trunc(Number(r) || 0);
  const worldPos = hexToWorld(iq, ir);

  if (iq === 0 && ir === 0) {
    return {
      q: 0,
      r: 0,
      archetypeId: 'origin_mountain',
      assetRef: null,
      rotStep: 0,
      biomeBand: 'origin_peak',
      poiId: null,
      poiAssetRef: null,
      macroScaleY: 1.0,
      hintZh: '原典孤山',
      hintEn: 'Origin Solitary Peak',
      worldPos
    };
  }

  const h = deterministicHashInt(`${planetId || 'FS'}:${Number(seed) || 0}:${iq},${ir}`);
  const arch = HEX_ARCHETYPES[h % HEX_ARCHETYPES.length];
  const rotStep = (h >>> 3) % 6;
  const biomeBand = BIOME_BANDS[(h >>> 7) % BIOME_BANDS.length];
  const hasPavilion = ((h >>> 11) % 100) < 58 || arch.id === 'saddle_cloud';
  const macroScaleY = Number((0.90 + (((h >>> 17) % 100) / 100) * 0.28).toFixed(3));

  return {
    q: iq,
    r: ir,
    archetypeId: arch.id,
    assetRef: arch.assetRef,
    rotStep,
    biomeBand,
    poiId: hasPavilion ? 'cliff_pavilion' : null,
    poiAssetRef: hasPavilion ? 'range.poi.cliff_pavilion_v1' : null,
    macroScaleY,
    hintZh: arch.hintZh,
    hintEn: arch.hintEn,
    worldPos
  };
}

// 权威解锁校验：必须与至少 1 块已解锁区块相邻，且在最大半径内
export function validateChunkUnlock({ q, r, unlockedSet }) {
  const iq = Math.trunc(Number(q));
  const ir = Math.trunc(Number(r));
  if (!Number.isFinite(iq) || !Number.isFinite(ir)) {
    return { ok: false, status: 400, error: 'Invalid hex coordinates' };
  }
  if (iq === 0 && ir === 0) {
    return { ok: false, status: 400, error: 'Origin chunk (0,0) is already unlocked' };
  }
  if (hexDistance(0, 0, iq, ir) > MAX_UNLOCK_RADIUS) {
    return { ok: false, status: 400, error: `Chunk out of range (max radius ${MAX_UNLOCK_RADIUS})` };
  }

  const key = hexKey(iq, ir);
  if (unlockedSet.has(key)) {
    return { ok: true, alreadyUnlocked: true, q: iq, r: ir, connectedNeighbors: [] };
  }

  const connectedNeighbors = [];
  let bridgeMask = 0;
  for (const nb of hexNeighbors(iq, ir)) {
    const nbKey = hexKey(nb.q, nb.r);
    if (nbKey === '0,0' || unlockedSet.has(nbKey)) {
      bridgeMask |= (1 << nb.dirIdx);
      connectedNeighbors.push(nb);
    }
  }
  if (!connectedNeighbors.length) {
    return { ok: false, status: 403, error: 'Chunk must be adjacent to an already unlocked peak' };
  }

  return {
    ok: true,
    alreadyUnlocked: false,
    q: iq,
    r: ir,
    bridgeMask,
    connectedNeighbors
  };
}

// 按视野中心 (centerQ, centerR) 与 ring 裁剪下发区块元数据 + 迷雾边界前沿，绝不下发全图
export function buildViewportChunksResponse({
  planetId,
  seed,
  centerQ = 0,
  centerR = 0,
  ring = 2,
  unlockedRows = []
}) {
  const cq = Math.trunc(Number(centerQ) || 0);
  const cr = Math.trunc(Number(centerR) || 0);
  const clampedRing = Math.max(1, Math.min(MAX_VIEW_RING, Math.trunc(Number(ring) || 2)));

  const unlockedMap = new Map();
  // 原点 (0,0) 永远默认解锁
  unlockedMap.set('0,0', {
    q: 0,
    r: 0,
    bridgeMask: 0,
    unlockedAt: 0
  });

  for (const row of unlockedRows || []) {
    if (!row) continue;
    const rq = Math.trunc(Number(row.q));
    const rr = Math.trunc(Number(row.r));
    if (!Number.isFinite(rq) || !Number.isFinite(rr)) continue;
    unlockedMap.set(hexKey(rq, rr), {
      q: rq,
      r: rr,
      archetypeId: row.archetype_id || row.archetypeId || null,
      rotStep: Number.isFinite(Number(row.rot_step ?? row.rotStep)) ? Number(row.rot_step ?? row.rotStep) : null,
      biomeBand: row.biome_band || row.biomeBand || null,
      poiId: row.poi_id ?? row.poiId ?? null,
      bridgeMask: Number(row.bridge_mask ?? row.bridgeMask ?? 0) | 0,
      unlockedAt: Number(row.unlocked_at ?? row.unlockedAt ?? Date.now())
    });
  }

  const unlocked = [];
  const frontierMap = new Map();
  const assetRefs = new Set();

  for (let dq = -clampedRing; dq <= clampedRing; dq++) {
    const rMin = Math.max(-clampedRing, -dq - clampedRing);
    const rMax = Math.min(clampedRing, -dq + clampedRing);
    for (let dr = rMin; dr <= rMax; dr++) {
      const q = cq + dq;
      const r = cr + dr;
      const key = hexKey(q, r);
      const saved = unlockedMap.get(key);
      if (!saved) continue;

      const derived = deriveHexChunkSpec(planetId, seed, q, r);
      const archObj = HEX_ARCHETYPES.find((a) => a.id === (saved.archetypeId || derived.archetypeId));
      const assetRef = (q === 0 && r === 0) ? null : (archObj?.assetRef || derived.assetRef);
      const poiId = saved.poiId !== null && saved.poiId !== undefined ? saved.poiId : derived.poiId;
      const poiAssetRef = poiId === 'cliff_pavilion' ? 'range.poi.cliff_pavilion_v1' : null;

      if (assetRef) assetRefs.add(assetRef);
      if (poiAssetRef) assetRefs.add(poiAssetRef);
      if (saved.bridgeMask > 0) {
        assetRefs.add('range.poi.living_vine_bridge_v1');
        assetRefs.add('range.poi.cloud_bridge_v1');
      }

      unlocked.push({
        q,
        r,
        key,
        lodRing: hexDistance(cq, cr, q, r),
        archetypeId: saved.archetypeId || derived.archetypeId,
        assetRef,
        rotStep: saved.rotStep !== null ? saved.rotStep : derived.rotStep,
        biomeBand: saved.biomeBand || derived.biomeBand,
        poiId,
        poiAssetRef,
        bridgeMask: saved.bridgeMask,
        macroScaleY: derived.macroScaleY,
        worldPos: derived.worldPos,
        unlockedAt: saved.unlockedAt
      });

      // 收集相邻未解锁的云海迷雾边界（供前端渲染微光「星标雾口」）
      for (const nb of hexNeighbors(q, r)) {
        const nbKey = hexKey(nb.q, nb.r);
        if (unlockedMap.has(nbKey) || frontierMap.has(nbKey)) continue;
        if (hexDistance(0, 0, nb.q, nb.r) > MAX_UNLOCK_RADIUS) continue;
        if (hexDistance(cq, cr, nb.q, nb.r) > clampedRing + 1) continue;
        const nbSpec = deriveHexChunkSpec(planetId, seed, nb.q, nb.r);
        frontierMap.set(nbKey, {
          q: nb.q,
          r: nb.r,
          key: nbKey,
          hintZh: nbSpec.hintZh,
          hintEn: nbSpec.hintEn,
          biomeBand: nbSpec.biomeBand,
          worldPos: nbSpec.worldPos
        });
      }
    }
  }

  if (unlocked.length > 1) {
    assetRefs.add('range.kit.tripo_hero_rock_v1');
    assetRefs.add('range.poi.tripo_pavilion_v1');
    assetRefs.add('range.poi.living_vine_bridge_v1');
    assetRefs.add('range.kit.cliff_rock_v1');
    assetRefs.add('range.poi.cloud_bridge_v1');
  }

  return {
    center: { q: cq, r: cr },
    ring: clampedRing,
    unlockedCount: unlockedMap.size,
    unlocked,
    frontier: Array.from(frontierMap.values()),
    requiredAssetRefs: Array.from(assetRefs)
  };
}
