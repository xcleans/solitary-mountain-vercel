import crypto from 'crypto';

export const BLUEPRINT_SCHEMA_VERSION = 1;
export const ALLOWED_BIOMES = new Set(['mountain', 'island', 'meadow', 'desert', 'forest']);
export const ALLOWED_FORMS = new Set(['stone', 'crystal', 'earth', 'bronze', 'gold', 'silver']);
export const ALLOWED_SPLAT_CHANNELS = ['rock', 'moss', 'snow', 'sand', 'water'];

export const MAX_STRUCTURES_PER_WORLD = 48;
export const MAX_RELIC_SLOTS = 24;
export const MAX_OPS_PER_MUTATION = 20;
export const MAX_HEIGHT_DELTA_CHARS = 24576; // ~16KB base64
export const MAX_SPLATMAP_CHARS = 24576;
export const MAX_RECENT_TX_IDS = 32;

export const DEFAULT_STARTER_ASSETS = [
  'struct.pavilion.zen_v1',
  'struct.lantern_stone_v1',
  'comp.traveler.cloak_v1'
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
    relicSlots: Array.isArray(blueprint.relicSlots) ? blueprint.relicSlots : [],
    mountedAssetRefs: mounted,
    rulesDigest: blueprint.rulesDigest || computeRulesDigest(blueprint)
  };
  if (isOwner) {
    out.unlockedAssetRefs = Array.isArray(blueprint.unlockedAssetRefs)
      ? blueprint.unlockedAssetRefs
      : DEFAULT_STARTER_ASSETS.slice();
  }
  return out;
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
  return {
    structure: {
      uid,
      assetRef,
      pos: [Number(x.toFixed(4)), Number(y.toFixed(4)), Number(z.toFixed(4))],
      rotY,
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
  next.relicSlots = Array.isArray(next.relicSlots) ? next.relicSlots : [];
  next.unlockedAssetRefs = Array.isArray(next.unlockedAssetRefs)
    ? next.unlockedAssetRefs
    : DEFAULT_STARTER_ASSETS.slice();

  const unlockedSet = new Set(next.unlockedAssetRefs);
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
