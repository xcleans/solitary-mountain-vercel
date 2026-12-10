import { mulberry32 } from './seasons.js';

export const RELIC_CATALOG = [
  {
    id: 'relic_amber_bottle',
    kind: 'amber_bottle',
    names: { zh: '琥珀星尘瓶', en: 'Amber Stardust Vial', ja: '琥珀の星塵瓶' },
    note: '若有人穿过光缝来到这里，请替我听一场秋风。'
  },
  {
    id: 'relic_chrono_watch',
    kind: 'chrono_watch',
    names: { zh: '逆熵怀表残片', en: 'Entropy Pocket Watch Shard', ja: '逆エントロピー懐中時計の破片' },
    note: '时间在这里停在了第 28 个黄昏。'
  },
  {
    id: 'relic_wind_chime',
    kind: 'wind_chime',
    names: { zh: '松风风铃骨', en: 'Pine-Breeze Chime Bone', ja: '松風と風鈴の骨片' },
    note: '山顶起雾的那天，我把焦虑留在云海里了。'
  },
  {
    id: 'relic_snow_seal',
    kind: 'snow_seal',
    names: { zh: '初雪琉璃印', en: 'First-Snow Glass Seal', ja: '初雪の瑠璃印' },
    note: '愿下一位拾得它的旅人，今夜好眠。'
  },
  {
    id: 'relic_stone_lantern',
    kind: 'stone_lantern',
    names: { zh: '旧夜石灯笼', en: 'Old-Night Stone Lantern', ja: '旧夜の石灯籠' },
    note: '灯芯不灭，只是等一个愿意停下脚步的人。'
  },
  {
    id: 'relic_cloud_arch',
    kind: 'arch',
    names: { zh: '云海残拱石门', en: 'Cloud-Sea Broken Arch', ja: '雲海の残拱石門' },
    note: '跨过这道半截石门，云端便不再有界限。'
  },
  {
    id: 'relic_star_monolith',
    kind: 'monolith',
    names: { zh: '旧日星图碑', en: 'Ancient Star-Chart Stele', ja: '古の星図石碑' },
    note: '碑文刻着一颗旧星的坐标，如今归于寂静。'
  },
  {
    id: 'relic_pine_bonsai',
    kind: 'bonsai',
    names: { zh: '星尘古松枝', en: 'Stardust Ancient Pine Bough', ja: '星塵の古松枝' },
    note: '在风最硬的崖边活下来，才懂柔软的分量。'
  },
  {
    id: 'relic_paper_boat',
    kind: 'paper_boat',
    names: { zh: '折纸星舟', en: 'Folded Star Skiff', ja: '折り紙の星舟' },
    note: '折纸时没想远方，却顺着星风漂到了这里。'
  },
  {
    id: 'relic_hourglass',
    kind: 'hourglass',
    names: { zh: '倒流沙漏', en: 'Reversing Hourglass', ja: '逆流する砂時計' },
    note: '沙粒往回走的时候，连遗憾也变得轻盈。'
  },
  {
    id: 'relic_moon_crescent',
    kind: 'crescent',
    names: { zh: '碎月弯钩', en: 'Crescent Moon Splinter', ja: '欠けた三日月の破片' },
    note: '缺了一角也无妨，刚好勾住今晚的星光。'
  },
  {
    id: 'relic_wish_bell',
    kind: 'bell',
    names: { zh: '远山祈愿钟', en: 'Distant-Peak Prayer Bell', ja: '遠山の祈願鐘' },
    note: '轻敲一下就好，回声会慢慢传回心底。'
  }
];

// 可配置的遗珍不定期随机生成参数（支持 localStorage 覆盖）
export const DEFAULT_RELIC_SPAWN_CONFIG = {
  irregularChance: 0.24,      // 每次刷新/扫描触发不定期额外生成的概率
  minIntervalMs: 45 * 1000,     // 两次不定期生成之间的最短冷却间隔（毫秒）
  maxRelicsPerPlanet: 4         // 单颗荒芜星最多共存未拾取遗珍数
};

export function getRelicSpawnConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem('fushan_relic_spawn_cfg') || 'null');
    if (saved && typeof saved === 'object') {
      return {
        irregularChance: typeof saved.irregularChance === 'number' ? saved.irregularChance : DEFAULT_RELIC_SPAWN_CONFIG.irregularChance,
        minIntervalMs: typeof saved.minIntervalMs === 'number' ? saved.minIntervalMs : DEFAULT_RELIC_SPAWN_CONFIG.minIntervalMs,
        maxRelicsPerPlanet: typeof saved.maxRelicsPerPlanet === 'number' ? saved.maxRelicsPerPlanet : DEFAULT_RELIC_SPAWN_CONFIG.maxRelicsPerPlanet
      };
    }
  } catch {}
  return { ...DEFAULT_RELIC_SPAWN_CONFIG };
}

export function setRelicSpawnConfig(partial = {}) {
  const next = { ...getRelicSpawnConfig(), ...partial };
  localStorage.setItem('fushan_relic_spawn_cfg', JSON.stringify(next));
  return next;
}

export const FLOWUPX_GIFT_RELICS = {
  autumn_leaf: {
    id: 'relic_flowupx_autumn_leaf',
    kind: 'autumn_leaf',
    names: { zh: '秋叶信物', en: 'Autumn Leaf Token', ja: '秋葉の栞' },
    note: '从「看落叶」拾得的一枚秋色，安放在浮山风里。',
    fromSite: 'leaves.flowupx.io'
  }
};

const ALL_RELIC_CATALOG = [...RELIC_CATALOG, ...Object.values(FLOWUPX_GIFT_RELICS)];
const KIND_BY_ID = Object.fromEntries(ALL_RELIC_CATALOG.map((item) => [item.id, item.kind]));

export function inferRelicKind(relicOrId) {
  if (!relicOrId) return 'amber_bottle';
  if (typeof relicOrId === 'object') {
    if (relicOrId.kind) return relicOrId.kind;
    if (relicOrId.id) {
      const baseId = String(relicOrId.id).replace(/_[0-9a-f]{4}$/i, '');
      if (KIND_BY_ID[baseId]) return KIND_BY_ID[baseId];
    }
    const nameStr = String(relicOrId.name || '');
    const hit = ALL_RELIC_CATALOG.find((c) => Object.values(c.names).includes(nameStr));
    return hit ? hit.kind : 'amber_bottle';
  }
  const baseId = String(relicOrId).replace(/_[0-9a-f]{4}$/i, '');
  return KIND_BY_ID[baseId] || 'amber_bottle';
}

// 仅翻译遗珍「名称」，绝不翻译前任主人的「寄语」（寄语是主人留下的原始印记）
export function getLocalizedRelicName(relicOrId, lang = 'zh') {
  const kind = inferRelicKind(relicOrId);
  const item = ALL_RELIC_CATALOG.find((c) => c.kind === kind) || RELIC_CATALOG[0];
  const lc = String(lang || 'zh').toLowerCase();
  if (lc.startsWith('en')) return item.names.en;
  if (lc.startsWith('ja')) return item.names.ja;
  return item.names.zh;
}

// 为荒芜星生成初始遗珍并支持不定期随机追加
export function rollPlanetRelics(seed, { allowIrregular = true, now = Date.now() } = {}) {
  const cfg = getRelicSpawnConfig();
  const rand = mulberry32(Number(seed || 100001) + 509);
  const initialCount = 1 + Math.floor(rand() * 2);
  const chosen = [];
  const used = new Set();

  for (let i = 0; i < initialCount; i++) {
    let idx = Math.floor(rand() * RELIC_CATALOG.length);
    while (used.has(idx) && used.size < RELIC_CATALOG.length) {
      idx = (idx + 1) % RELIC_CATALOG.length;
    }
    used.add(idx);
    const base = RELIC_CATALOG[idx];
    chosen.push({
      id: `${base.id}_${seed}`,
      kind: base.kind,
      name: base.names.zh,
      note: base.note,
      claimed: false
    });
  }

  if (allowIrregular && chosen.length < cfg.maxRelicsPerPlanet) {
    const bucket = Math.floor(now / Math.max(1000, cfg.minIntervalMs));
    const dynRand = mulberry32((Number(seed || 0) ^ (bucket * 2654435761)) >>> 0);
    if (dynRand() < cfg.irregularChance) {
      let extraIdx = Math.floor(dynRand() * RELIC_CATALOG.length);
      while (used.has(extraIdx) && used.size < RELIC_CATALOG.length) {
        extraIdx = (extraIdx + 1) % RELIC_CATALOG.length;
      }
      const extraBase = RELIC_CATALOG[extraIdx];
      chosen.push({
        id: `${extraBase.id}_${seed}_b${bucket % 999}`,
        kind: extraBase.kind,
        name: extraBase.names.zh,
        note: extraBase.note,
        claimed: false,
        irregular: true
      });
    }
  }

  return chosen;
}
