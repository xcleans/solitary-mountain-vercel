import { assertValidBiomeModule } from './IBiomeModule.js';

// 地貌插件注册中心（支持动态 import() 懒加载，避免所有地貌打进首屏主包）
export class BiomeRegistry {
  constructor() {
    this._loaders = new Map();
    this._loadedFactories = new Map();
  }

  register(biomeId, loaderFn, meta = {}) {
    const id = String(biomeId || '').trim();
    if (!id || typeof loaderFn !== 'function') {
      throw new Error('BiomeRegistry.register requires (biomeId, loaderFn)');
    }
    this._loaders.set(id, { loaderFn, meta });
    return this;
  }

  has(biomeId) {
    return this._loaders.has(String(biomeId || '').trim());
  }

  listRegistered() {
    return Array.from(this._loaders.entries()).map(([id, entry]) => ({
      id,
      ...entry.meta
    }));
  }

  async instantiate(biomeId, context = {}) {
    const id = String(biomeId || '').trim();
    const entry = this._loaders.get(id);
    if (!entry) throw new Error(`Unknown biomeId: "${id}"`);

    let factory = this._loadedFactories.get(id);
    if (!factory) {
      const mod = await entry.loaderFn();
      factory = typeof mod === 'function' ? mod : (mod?.createBiome || mod?.default);
      if (typeof factory !== 'function') {
        throw new Error(`Biome loader for "${id}" did not resolve to a factory function`);
      }
      this._loadedFactories.set(id, factory);
    }

    const instance = await factory(context);
    return assertValidBiomeModule(instance, id);
  }
}
