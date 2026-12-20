// 纯数据目录元信息（零 Three.js 依赖，供 UI 与渲染解耦共享，防止静态导入拖入重型 3D 引擎包）

export const COMPANION_LIST = [
  { id: 'traveler', unlockMins: 0, collectorOnly: false },
  { id: 'cat', unlockMins: 0, collectorOnly: false },
  { id: 'dog', unlockMins: 15, collectorOnly: false },
  { id: 'panda', unlockMins: 30, collectorOnly: false },
  { id: 'deer', unlockMins: 999, collectorOnly: true }
];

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
