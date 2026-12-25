// 特性开关：保留底层模块代码，按需预览开关控制实验性特性；
// 本地 ?v2preview=1 开启活体孤山 V2 工具；线上/本地 ?preview=range 开启千里浮山六边形云海退散原型；
// 真实星表（HYG + Gaia）物理光学星空与双姿势观星体验已正式并入主站默认开启（?preview=legacy_stars 可临时回退旧星空）
const _params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
const isV2Preview = _params?.get('v2preview') === '1';
const isRangePreview = _params?.get('preview') === 'range';
const isLegacyStars = _params?.get('preview') === 'legacy_stars';

export const FEATURE_FLAGS = Object.freeze({
  ENABLE_BIOME_UNIVERSE: false,
  ENABLE_TERRAIN_SCULPT: isV2Preview,
  ENABLE_POETIC_BUILDER: isV2Preview,
  ENABLE_ISLAND_IMMERSION: isV2Preview,
  ENABLE_INFINITE_RANGE: isRangePreview,
  ENABLE_REAL_STARFIELD: !isLegacyStars
});
