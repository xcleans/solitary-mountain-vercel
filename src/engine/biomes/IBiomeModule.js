// 地貌插件统一契约（IBiomeModule）：所有地貌（孤山/潮汐星屿/草原/沙漠/森林）均须实现该接口

export const REQUIRED_BIOME_METHODS = Object.freeze([
  'mount',
  'update',
  'sampleHeight',
  'applyBlueprint',
  'dispose'
]);

export function assertValidBiomeModule(mod, expectedId = '') {
  if (!mod || typeof mod !== 'object') {
    throw new Error(`Invalid biome module instance (${expectedId || 'unknown'})`);
  }
  if (!mod.id || typeof mod.id !== 'string') {
    throw new Error(`Biome module missing string id (${expectedId || 'unknown'})`);
  }
  if (expectedId && mod.id !== expectedId) {
    throw new Error(`Biome id mismatch: expected "${expectedId}", got "${mod.id}"`);
  }
  for (const method of REQUIRED_BIOME_METHODS) {
    if (typeof mod[method] !== 'function') {
      throw new Error(`Biome "${mod.id}" missing required method "${method}()"`);
    }
  }
  return mod;
}
