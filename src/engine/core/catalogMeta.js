// 纯数据目录元信息（零 Three.js 依赖，供 UI 与渲染解耦共享，防止静态导入拖入重型 3D 引擎包）

export const COMPANION_LIST = [
  { id: 'traveler', unlockMins: 0, unlockAct: null, collectorOnly: false },
  { id: 'cat', unlockMins: 0, unlockAct: null, collectorOnly: false },
  { id: 'panda', unlockMins: 0, unlockAct: null, collectorOnly: false },
  { id: 'dog', unlockMins: 5, unlockAct: 'lantern', collectorOnly: false },
  { id: 'deer', unlockMins: 15, unlockAct: 'oracle', collectorOnly: false }
];

export function isCompanionUnlocked(meta, archive = {}, collectorUnlocked = false) {
  if (!meta) return false;
  if (collectorUnlocked) return true;
  if (meta.collectorOnly) return false;
  const mins = Number(archive?.focusMinutes || 0);
  if ((meta.unlockMins || 0) <= 0 || mins >= (meta.unlockMins || 0)) return true;
  if (meta.unlockAct === 'lantern' && (archive?.lanterns?.length || 0) >= 1) return true;
  if (meta.unlockAct === 'oracle' && (archive?.oracles?.length || 0) >= 1) return true;
  return false;
}

export const ART_STYLE_LIST = [
  { id: 'natural', mode: 3.0 },
  { id: 'ethereal', mode: 0.0 },
  { id: 'inkWash', mode: 1.0 },
  { id: 'animeScenic', mode: 2.0 }
];

export const MOUNTAIN_FORM_LIST = [
  { id: 'stone', index: 0 },
  { id: 'crystal', index: 1 },
  { id: 'earth', index: 2 },
  { id: 'bronze', index: 3 },
  { id: 'gold', index: 4 },
  { id: 'silver', index: 5 }
];

export const BIOME_LIST = [
  { id: 'mountain', icon: '⛰️', zh: '原典孤山', en: 'Solitary Peak', ja: '孤山' },
  { id: 'island', icon: '🏝️', zh: '潮汐星屿', en: 'Tidal Island', ja: '潮汐の星島' },
  { id: 'meadow', icon: '🌿', zh: '风拂星原', en: 'Star Meadow', ja: '星原の草原' },
  { id: 'desert', icon: '🏜️', zh: '琥珀沙海', en: 'Amber Desert', ja: '琥珀の砂海' },
  { id: 'forest', icon: '🌲', zh: '幽荧秘林', en: 'Glow Forest', ja: '幽蛍の森' }
];

export const BUILDER_STRUCTURES = [
  { assetRef: 'struct.teahouse_wood_v1', icon: '🏡', zh: '木屋茶室', en: 'Teahouse', poiKind: 'rest' },
  { assetRef: 'struct.lighthouse_star_v1', icon: '🗼', zh: '星海灯塔', en: 'Lighthouse', poiKind: 'landmark' },
  { assetRef: 'struct.windmill_mini_v1', icon: '🌬️', zh: '迷你风车', en: 'Windmill', poiKind: 'landmark' },
  { assetRef: 'struct.campfire_warm_v1', icon: '🔥', zh: '暖光营火', en: 'Campfire', poiKind: 'warmth' },
  { assetRef: 'struct.dock_boat_v1', icon: '⛵', zh: '码头小舟', en: 'Dock & Boat', poiKind: 'shore' },
  { assetRef: 'struct.windchime_arch_v1', icon: '🎐', zh: '祈愿风铃', en: 'Windchime', poiKind: 'rest' },
  { assetRef: 'struct.pavilion.zen_v1', icon: '🏯', zh: '望星古亭', en: 'Zen Pavilion', poiKind: 'rest' },
  { assetRef: 'struct.lantern_stone_v1', icon: '🏮', zh: '引路石灯', en: 'Stone Lantern', poiKind: 'landmark' }
];
