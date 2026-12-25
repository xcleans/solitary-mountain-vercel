import crypto from 'crypto';

export const BLUEPRINT_SCHEMA_VERSION = 1;
export const WORLD_FEATURE_FLAGS = Object.freeze({
  ENABLE_BIOME_UNIVERSE: false,
  ENABLE_INFINITE_RANGE: false
});
export const ALLOWED_BIOMES = new Set(['mountain', 'island', 'meadow', 'desert', 'forest']);
export const ALLOWED_FORMS = new Set(['stone', 'crystal', 'earth', 'bronze', 'gold', 'silver']);
export const ALLOWED_SPLAT_CHANNELS = ['rock', 'moss', 'snow', 'sand', 'water'];

export const MAX_STRUCTURES_PER_WORLD = 48;
export const MAX_PATHS_PER_WORLD = 12;
export const MAX_POINTS_PER_PATH = 32;
export const MAX_RELIC_SLOTS = 24;
export const MAX_OPS_PER_MUTATION = 20;
export const MAX_HEIGHT_DELTA_CHARS = 24576; // ~16KB base64
export const MAX_SPLATMAP_CHARS = 24576;
export const MAX_RECENT_TX_IDS = 32;

export const DEFAULT_STARTER_ASSETS = [
  'struct.pavilion.zen_v1',
  'struct.lantern_stone_v1',
  'struct.teahouse_wood_v1',
  'struct.lighthouse_star_v1',
  'struct.windmill_mini_v1',
  'struct.campfire_warm_v1',
  'struct.dock_boat_v1',
  'struct.windchime_arch_v1',
  'comp.traveler.cloak_v1',
  'companion.traveler_3a_v1',
  'companion.cat_3a_v1',
  'companion.dog_3a_v1',
  'companion.deer_3a_v1',
  'companion.panda_3a_v1',
  'range.hex.ridge_spire_v1',
  'range.hex.canyon_falls_v1',
  'range.hex.saddle_cloud_v1',
  'range.kit.cliff_rock_v1',
  'range.kit.tripo_hero_rock_v1',
  'range.poi.cliff_pavilion_v1',
  'range.poi.tripo_pavilion_v1',
  'range.poi.cloud_bridge_v1',
  'range.poi.living_vine_bridge_v1',
  'cosmos.hyg_naked_eye_v1',
  'cosmos.gaia_milkyway_v1'
];

// 服务端权威「心境生境」映射算法（创世或心境重塑时由服务端隐式凝结最契合的地貌与稀有奇观标记）
const MOOD_BIOME_RULES = [
  { biomeId: 'island', keywords: ['海', '潮', '浪', '岛', '蓝眼泪', '星屿', '水', '漂流', 'ocean', 'sea', 'island', 'tide', 'wave'] },
  { biomeId: 'meadow', keywords: ['风', '草', '花', '原', '晴', '暖', '松弛', '野餐', 'meadow', 'grass', 'breeze', 'flower', 'field'] },
  { biomeId: 'desert', keywords: ['沙', '漠', '日落', '星夜', '琥珀', '孤寂', '远方', '盐湖', 'desert', 'dune', 'sand', 'oasis', 'amber'] },
  { biomeId: 'forest', keywords: ['林', '森', '松', '萤火', '雨', '静谧', '躲藏', '绿', 'forest', 'pine', 'woods', 'moss', 'firefly'] },
  { biomeId: 'mountain', keywords: ['山', '雪', '峰', '云', '雾', '禅', '冰', '孤山', 'mountain', 'peak', 'snow', 'mist', 'zen'] }
];

export function resolveMoodBiome({ moodText = '', seed = 0, ridgeProfile = null } = {}) {
  const raw = String(moodText || '').toLowerCase();
  let matchedBiome = '';
  let bestScore = 0;
  for (const rule of MOOD_BIOME_RULES) {
    let score = 0;
    for (const kw of rule.keywords) {
      if (raw.includes(kw)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      matchedBiome = rule.biomeId;
    }
  }

  // 若无明显心境词，则结合笔迹起伏特征 + 确定性种子映射
  const h = Math.abs(Math.floor(Number(seed) || 0)) % 1000;
  if (!matchedBiome) {
    if (Array.isArray(ridgeProfile) && ridgeProfile.length >= 4) {
      const avg = ridgeProfile.reduce((a, b) => a + (Number(b) || 0), 0) / ridgeProfile.length;
      const spread = Math.max(...ridgeProfile) - Math.min(...ridgeProfile);
      if (spread < 0.22 && avg < 0.45) matchedBiome = 'island';
      else if (spread < 0.34 && avg >= 0.45) matchedBiome = 'meadow';
      else if (avg < 0.38) matchedBiome = 'desert';
      else matchedBiome = 'mountain';
    } else {
      const pool = ['mountain', 'island', 'meadow', 'forest', 'desert'];
      matchedBiome = pool[h % pool.length];
    }
  }

  // 3% 极低概率稀有奇观地貌标记（镜面盐湖 / 极地浮冰）
  let wonderVariant = null;
  if (h < 15) wonderVariant = 'mirror_salt_lake';
  else if (h >= 15 && h < 30) wonderVariant = 'polar_floe';

  return { biomeId: matchedBiome, wonderVariant };
}

function clamp(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function safeId(value, max = 48) {
  return String(value || '').replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, max);
}

export function normalizeTraits(raw = {}) {
  const ridge = Array.isArray(raw?.ridgeProfile) && raw.ridgeProfile.length >= 4
    ? raw.ridgeProfile.slice(0, 24).map((v) => Number(clamp(v, 0, 1).toFixed(4)))
    : null;
  return {
    peak: Number(clamp(raw?.peak ?? 0.5, 0, 1).toFixed(4)),
    forest: Number(clamp(raw?.forest ?? 0.5, 0, 1).toFixed(4)),
    islets: Number(clamp(raw?.islets ?? 0.5, 0, 1).toFixed(4)),
    ...(ridge ? { ridgeProfile: ridge } : {})
  };
}

export function computeRulesDigest(blueprint) {
  const canonical = JSON.stringify({
    schemaVersion: blueprint.schemaVersion,
    planetId: blueprint.planetId,
    seed: blueprint.seed,
    biomeId: blueprint.biomeId,
    version: blueprint.version,
    form: blueprint.terrain?.form,
    structureCount: blueprint.structures?.length || 0,
    pathCount: blueprint.paths?.length || 0,
    relicCount: blueprint.relicSlots?.length || 0
  });
  return `sha256:${crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 24)}`;
}

export function createDefaultBlueprint({
  planetId,
  seed = 0,
  biomeId = 'mountain',
  form = 'stone',
  traits = {},
  relics = []
} = {}) {
  const safeBiome = ALLOWED_BIOMES.has(biomeId) ? biomeId : 'mountain';
  const safeForm = ALLOWED_FORMS.has(form) ? form : 'stone';
  const now = Date.now();

  const unlockedSet = new Set(DEFAULT_STARTER_ASSETS);
  const relicSlots = [];
  if (Array.isArray(relics)) {
    for (let i = 0; i < Math.min(MAX_RELIC_SLOTS, relics.length); i++) {
      const r = relics[i];
      if (!r) continue;
      const assetRef = safeId(r.assetRef || `relic.${r.kind || 'stone_moon'}_v1`, 48);
      if (assetRef) unlockedSet.add(assetRef);
      relicSlots.push({
        relicId: safeId(r.id || `rel_${i}`, 40),
        assetRef,
        slot: i
      });
    }
  }

  const blueprint = {
    schemaVersion: BLUEPRINT_SCHEMA_VERSION,
    planetId: safeId(planetId, 48) || `FS-26-${Number(seed) || 0}`,
    seed: Math.max(0, Math.floor(Number(seed) || 0)),
    biomeId: safeBiome,
    version: 1,
    updatedAt: now,
    terrain: {
      form: safeForm,
      traits: normalizeTraits(traits),
      heightDelta: { encoding: 'sparse-i16-b64', grid: 64, data: '' },
      splatmap: { encoding: 'rle-u8-b64', channels: ALLOWED_SPLAT_CHANNELS.slice(), data: '' }
    },
    structures: [
      {
        uid: 'st_genesis_pavilion',
        assetRef: 'struct.pavilion.zen_v1',
        pos: [0.18, 1.32, -0.14],
        rotY: 0.45,
        scale: 1.0,
        meta: { unlockedBy: 'genesis' }
      }
    ],
    paths: [],
    relicSlots,
    unlockedAssetRefs: Array.from(unlockedSet),
    recentTxIds: []
  };

  blueprint.rulesDigest = computeRulesDigest(blueprint);
  return blueprint;
}

export function collectMountedAssetRefs(blueprint) {
  const set = new Set();
  if (!blueprint || typeof blueprint !== 'object') return [];
  for (const st of blueprint.structures || []) {
    if (st?.assetRef) set.add(String(st.assetRef));
  }
  for (const rs of blueprint.relicSlots || []) {
    if (rs?.assetRef) set.add(String(rs.assetRef));
  }
  // 当前浮屿微缩旅人始终随蓝图按需下发
  set.add('comp.traveler.cloak_v1');
  return Array.from(set);
}

export function sanitizeBlueprintForClient(blueprint, { isOwner = false } = {}) {
  if (!blueprint || typeof blueprint !== 'object') return null;
  const mounted = collectMountedAssetRefs(blueprint);
  const out = {
    schemaVersion: blueprint.schemaVersion || BLUEPRINT_SCHEMA_VERSION,
    planetId: blueprint.planetId,
    seed: blueprint.seed,
    biomeId: blueprint.biomeId || 'mountain',
    version: Number(blueprint.version || 1),
    updatedAt: Number(blueprint.updatedAt || Date.now()),
    terrain: blueprint.terrain,
    structures: Array.isArray(blueprint.structures) ? blueprint.structures : [],
    paths: Array.isArray(blueprint.paths) ? blueprint.paths : [],
    relicSlots: Array.isArray(blueprint.relicSlots) ? blueprint.relicSlots : [],
    mountedAssetRefs: mounted,
    rulesDigest: blueprint.rulesDigest || computeRulesDigest(blueprint)
  };
  if (isOwner) {
    const merged = new Set([
      ...DEFAULT_STARTER_ASSETS,
      ...(Array.isArray(blueprint.unlockedAssetRefs) ? blueprint.unlockedAssetRefs : [])
    ]);
    out.unlockedAssetRefs = Array.from(merged);
  }
  return out;
}

// 服务端权威路径桥梁识别：遇水/浅滩自动生成石拱桥（arch），跨深谷/陡崖自动生成悬索吊桥（suspension）
export function classifyPathBridges(points = [], waterFlags = []) {
  const bridges = [];
  const n = points.length;
  if (n < 2) return bridges;

  // 1) 遇水/低洼浅滩连续段 → 石拱桥
  let i = 0;
  while (i < n) {
    const isWater = (Number(waterFlags[i]) || 0) > 0.35 || points[i][1] < 0.04;
    if (!isWater) {
      i++;
      continue;
    }
    const start = Math.max(0, i - 1);
    let end = i;
    while (end < n && ((Number(waterFlags[end]) || 0) > 0.35 || points[end][1] < 0.04)) {
      end++;
    }
    const clampedEnd = Math.min(n - 1, end);
    if (clampedEnd > start) {
      bridges.push({ kind: 'arch', startIdx: start, endIdx: clampedEnd });
    }
    i = end;
  }

  // 2) 非水域深谷/陡落差跨段 → 悬索吊桥
  const covered = new Set();
  for (const b of bridges) {
    for (let k = b.startIdx; k <= b.endIdx; k++) covered.add(k);
  }
  for (let s = 0; s < n - 2; s++) {
    if (covered.has(s)) continue;
    for (let e = Math.min(n - 1, s + 6); e >= s + 2; e--) {
      if (covered.has(e)) continue;
      const startPt = points[s];
      const endPt = points[e];
      const chord = Math.hypot(endPt[0] - startPt[0], endPt[2] - startPt[2]);
      if (chord < 0.32) continue;
      const anchorY = Math.min(startPt[1], endPt[1]);
      let minMidY = Infinity;
      let hasCoveredMid = false;
      for (let m = s + 1; m < e; m++) {
        if (covered.has(m)) { hasCoveredMid = true; break; }
        if (points[m][1] < minMidY) minMidY = points[m][1];
      }
      if (!hasCoveredMid && anchorY - minMidY > 0.24) {
        bridges.push({ kind: 'suspension', startIdx: s, endIdx: e });
        for (let k = s; k <= e; k++) covered.add(k);
        s = e;
        break;
      }
    }
  }

  bridges.sort((a, b) => a.startIdx - b.startIdx);
  return bridges;
}

function validatePathPlacement(payload) {
  const uid = safeId(payload?.uid, 40);
  if (!uid) return { error: 'Invalid path uid' };
  const rawPts = Array.isArray(payload?.points) ? payload.points : null;
  if (!rawPts || rawPts.length < 2) return { error: 'Path requires at least 2 points' };
  if (rawPts.length > MAX_POINTS_PER_PATH) return { error: `Path exceeds max ${MAX_POINTS_PER_PATH} points` };

  const points = [];
  const waterFlags = [];
  for (const p of rawPts) {
    if (!Array.isArray(p) || p.length < 3) return { error: 'Invalid path point tuple' };
    const x = clamp(p[0], -4.5, 4.5);
    const y = clamp(p[1], -3.5, 4.5);
    const z = clamp(p[2], -4.5, 4.5);
    if (Math.hypot(x, z) > 4.6) return { error: 'Path point out of island radius' };
    points.push([Number(x.toFixed(4)), Number(y.toFixed(4)), Number(z.toFixed(4))]);
    waterFlags.push(clamp(p[3] ?? 0, 0, 1));
  }

  const bridges = classifyPathBridges(points, waterFlags);
  return {
    path: {
      uid,
      points,
      bridges,
      meta: { createdAt: Date.now() }
    }
  };
}

function validateStructurePlacement(payload, unlockedSet) {
  const uid = safeId(payload?.uid, 40);
  const assetRef = safeId(payload?.assetRef, 48);
  if (!uid || !assetRef) return { error: 'Invalid structure uid or assetRef' };
  if (!unlockedSet.has(assetRef)) return { error: `Asset not unlocked: ${assetRef}` };

  const pos = Array.isArray(payload?.pos) ? payload.pos : null;
  if (!pos || pos.length !== 3) return { error: 'Invalid structure position' };
  const x = clamp(pos[0], -4.5, 4.5);
  const y = clamp(pos[1], -3.5, 4.5);
  const z = clamp(pos[2], -4.5, 4.5);
  if (Math.hypot(x, z) > 4.8) return { error: 'Structure position out of island radius' };

  const rotY = Number(clamp(payload?.rotY ?? 0, -Math.PI * 2, Math.PI * 2).toFixed(4));
  const scale = Number(clamp(payload?.scale ?? 1, 0.5, 2.0).toFixed(3));
  const rawTilt = Array.isArray(payload?.tilt) && payload.tilt.length === 2
    ? [Number(clamp(payload.tilt[0], -0.55, 0.55).toFixed(4)), Number(clamp(payload.tilt[1], -0.55, 0.55).toFixed(4))]
    : [0, 0];
  return {
    structure: {
      uid,
      assetRef,
      pos: [Number(x.toFixed(4)), Number(y.toFixed(4)), Number(z.toFixed(4))],
      rotY,
      tilt: rawTilt,
      scale,
      meta: { placedAt: Date.now() }
    }
  };
}

export function applyWorldMutation(currentBlueprint, reqBody = {}) {
  if (!currentBlueprint || typeof currentBlueprint !== 'object') {
    return { status: 404, error: 'Blueprint not found' };
  }

  const baseVersion = Number(reqBody?.baseVersion);
  const clientTxId = safeId(reqBody?.clientTxId, 64);
  const rawOps = Array.isArray(reqBody?.ops) ? reqBody.ops : [];

  if (!rawOps.length) {
    return { status: 400, error: 'Missing ops array' };
  }
  if (rawOps.length > MAX_OPS_PER_MUTATION) {
    return { status: 400, error: `Too many ops (max ${MAX_OPS_PER_MUTATION})` };
  }

  const recentTxIds = Array.isArray(currentBlueprint.recentTxIds) ? currentBlueprint.recentTxIds : [];
  if (clientTxId && recentTxIds.includes(clientTxId)) {
    return {
      status: 200,
      idempotent: true,
      blueprint: currentBlueprint,
      appliedOps: []
    };
  }

  if (Number.isFinite(baseVersion) && baseVersion !== Number(currentBlueprint.version || 1)) {
    return {
      status: 409,
      conflict: true,
      error: 'Version conflict',
      blueprint: currentBlueprint
    };
  }

  const next = JSON.parse(JSON.stringify(currentBlueprint));
  next.terrain = next.terrain || {
    form: 'stone',
    traits: normalizeTraits(),
    heightDelta: { encoding: 'sparse-i16-b64', grid: 64, data: '' },
    splatmap: { encoding: 'rle-u8-b64', channels: ALLOWED_SPLAT_CHANNELS.slice(), data: '' }
  };
  next.structures = Array.isArray(next.structures) ? next.structures : [];
  next.paths = Array.isArray(next.paths) ? next.paths : [];
  next.relicSlots = Array.isArray(next.relicSlots) ? next.relicSlots : [];
  const mergedUnlocked = new Set([
    ...DEFAULT_STARTER_ASSETS,
    ...(Array.isArray(next.unlockedAssetRefs) ? next.unlockedAssetRefs : [])
  ]);
  next.unlockedAssetRefs = Array.from(mergedUnlocked);

  const unlockedSet = mergedUnlocked;
  const appliedOps = [];

  for (let i = 0; i < rawOps.length; i++) {
    const op = rawOps[i];
    const type = String(op?.type || '').trim();
    const opId = safeId(op?.opId || `op_${Date.now().toString(36)}_${i}`, 48);
    const payload = op?.payload && typeof op.payload === 'object' ? op.payload : {};

    if (type === 'terrain.setForm') {
      const form = String(payload.form || '');
      if (!ALLOWED_FORMS.has(form)) return { status: 400, error: `Invalid terrain form: ${form}` };
      next.terrain.form = form;
      appliedOps.push({ opId, type, payload: { form } });
      continue;
    }

    if (type === 'terrain.setTraits') {
      next.terrain.traits = normalizeTraits({ ...next.terrain.traits, ...payload });
      appliedOps.push({ opId, type, payload: next.terrain.traits });
      continue;
    }

    if (type === 'terrain.patchHeight') {
      const grid = Number(payload.grid || 64);
      if (![32, 64, 128].includes(grid)) return { status: 400, error: 'Invalid heightDelta grid' };
      const data = String(payload.data || '');
      if (data.length > MAX_HEIGHT_DELTA_CHARS || (data && !/^[A-Za-z0-9+/=_-]+$/.test(data))) {
        return { status: 400, error: 'Invalid heightDelta payload' };
      }
      next.terrain.heightDelta = {
        encoding: 'sparse-i16-b64',
        grid,
        data
      };
      appliedOps.push({ opId, type, payload: { grid, bytes: data.length } });
      continue;
    }

    if (type === 'terrain.patchSplat') {
      const data = String(payload.data || '');
      if (data.length > MAX_SPLATMAP_CHARS || (data && !/^[A-Za-z0-9+/=_-]+$/.test(data))) {
        return { status: 400, error: 'Invalid splatmap payload' };
      }
      next.terrain.splatmap = {
        encoding: 'rle-u8-b64',
        channels: ALLOWED_SPLAT_CHANNELS.slice(),
        data
      };
      appliedOps.push({ opId, type, payload: { bytes: data.length } });
      continue;
    }

    if (type === 'biome.switch') {
      const biomeId = String(payload.biomeId || '');
      if (!ALLOWED_BIOMES.has(biomeId)) return { status: 400, error: `Invalid biomeId: ${biomeId}` };
      next.biomeId = biomeId;
      appliedOps.push({ opId, type, payload: { biomeId } });
      continue;
    }

    if (type === 'structure.place') {
      const check = validateStructurePlacement(payload, unlockedSet);
      if (check.error) return { status: 400, error: check.error };
      const idx = next.structures.findIndex((s) => s.uid === check.structure.uid);
      if (idx >= 0) {
        next.structures[idx] = check.structure;
      } else {
        if (next.structures.length >= MAX_STRUCTURES_PER_WORLD) {
          return { status: 400, error: `Structure limit reached (max ${MAX_STRUCTURES_PER_WORLD})` };
        }
        next.structures.push(check.structure);
      }
      appliedOps.push({ opId, type, payload: check.structure });
      continue;
    }

    if (type === 'structure.remove') {
      const uid = safeId(payload.uid, 40);
      if (!uid) return { status: 400, error: 'Missing structure uid' };
      next.structures = next.structures.filter((s) => s.uid !== uid);
      appliedOps.push({ opId, type, payload: { uid } });
      continue;
    }

    if (type === 'path.add') {
      const check = validatePathPlacement(payload);
      if (check.error) return { status: 400, error: check.error };
      const idx = next.paths.findIndex((p) => p.uid === check.path.uid);
      if (idx >= 0) {
        next.paths[idx] = check.path;
      } else {
        if (next.paths.length >= MAX_PATHS_PER_WORLD) {
          return { status: 400, error: `Path limit reached (max ${MAX_PATHS_PER_WORLD})` };
        }
        next.paths.push(check.path);
      }
      appliedOps.push({ opId, type, payload: check.path });
      continue;
    }

    if (type === 'path.remove') {
      const uid = safeId(payload.uid, 40);
      if (!uid) return { status: 400, error: 'Missing path uid' };
      next.paths = next.paths.filter((p) => p.uid !== uid);
      appliedOps.push({ opId, type, payload: { uid } });
      continue;
    }

    if (type === 'relic.mount') {
      const relicId = safeId(payload.relicId, 40);
      const assetRef = safeId(payload.assetRef, 48);
      const slot = Math.max(0, Math.min(MAX_RELIC_SLOTS - 1, Math.floor(Number(payload.slot) || 0)));
      if (!relicId || !assetRef) return { status: 400, error: 'Invalid relic mount payload' };
      if (!unlockedSet.has(assetRef)) return { status: 400, error: `Relic asset not unlocked: ${assetRef}` };
      const filtered = next.relicSlots.filter((r) => r.relicId !== relicId && r.slot !== slot);
      filtered.push({ relicId, assetRef, slot });
      next.relicSlots = filtered.slice(0, MAX_RELIC_SLOTS);
      appliedOps.push({ opId, type, payload: { relicId, assetRef, slot } });
      continue;
    }

    if (type === 'relic.unmount') {
      const relicId = safeId(payload.relicId, 40);
      if (!relicId) return { status: 400, error: 'Missing relicId' };
      next.relicSlots = next.relicSlots.filter((r) => r.relicId !== relicId);
      appliedOps.push({ opId, type, payload: { relicId } });
      continue;
    }

    return { status: 400, error: `Unsupported op type: ${type}` };
  }

  next.version = Number(currentBlueprint.version || 1) + 1;
  next.updatedAt = Date.now();
  if (clientTxId) {
    next.recentTxIds = [...recentTxIds, clientTxId].slice(-MAX_RECENT_TX_IDS);
  }
  next.rulesDigest = computeRulesDigest(next);

  return {
    status: 200,
    idempotent: false,
    blueprint: next,
    appliedOps
  };
}
