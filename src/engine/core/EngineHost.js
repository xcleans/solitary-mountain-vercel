// 薄渲染宿主（EngineHost）：统一调度 QualityManager、WorldStore、CommandBus、BiomeRegistry、AssetVaultClient 与 ECS 子系统

export class EngineHost {
  constructor({ container, qualityManager, worldStore, commandBus, biomeRegistry, assetVault }) {
    this.container = container;
    this.quality = qualityManager;
    this.worldStore = worldStore;
    this.commandBus = commandBus;
    this.biomeRegistry = biomeRegistry;
    this.assetVault = assetVault;

    this._systems = new Map();
    this._activeBiome = null;
    this._mounted = false;
    this._disposed = false;
    this._rafId = 0;
    this._lastTs = 0;
  }

  registerSystem(name, system) {
    if (!name || !system) throw new Error('registerSystem requires name and system instance');
    this._systems.set(name, system);
    return this;
  }

  getSystem(name) {
    return this._systems.get(name) || null;
  }

  async mountBiome(biomeId, sceneContext = {}) {
    if (this._activeBiome?.id === biomeId) return this._activeBiome;
    if (this._activeBiome) {
      try { this._activeBiome.dispose?.(); } catch {}
      this._activeBiome = null;
    }
    if (!this.biomeRegistry) return null;
    const mod = await this.biomeRegistry.instantiate(biomeId, {
      host: this,
      worldStore: this.worldStore,
      assetVault: this.assetVault,
      quality: this.quality
    });
    if (mod) {
      await mod.mount?.(sceneContext);
      if (this.worldStore?.blueprint) {
        mod.applyBlueprint?.(this.worldStore.blueprint);
      }
      this._activeBiome = mod;
    }
    return mod;
  }

  get activeBiome() {
    return this._activeBiome;
  }

  start(onFrame) {
    if (this._mounted || this._disposed) return;
    this._mounted = true;
    this._lastTs = performance.now();
    const loop = (ts) => {
      if (this._disposed || !this._mounted) return;
      this._rafId = requestAnimationFrame(loop);
      const rawDt = Math.max(0, (ts - this._lastTs) / 1000);
      this._lastTs = ts;
      const dt = Math.min(0.05, rawDt);

      this.quality?.recordFrame(rawDt);
      for (const sys of this._systems.values()) {
        sys.update?.(dt, ts);
      }
      this._activeBiome?.update?.(dt, ts);
      onFrame?.(dt, ts);
    };
    this._rafId = requestAnimationFrame(loop);
  }

  stop() {
    this._mounted = false;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
  }

  resize(width, height) {
    for (const sys of this._systems.values()) {
      sys.resize?.(width, height);
    }
    this._activeBiome?.resize?.(width, height);
  }

  dispose() {
    this.stop();
    this._disposed = true;
    try { this._activeBiome?.dispose?.(); } catch {}
    this._activeBiome = null;
    for (const sys of this._systems.values()) {
      try { sys.dispose?.(); } catch {}
    }
    this._systems.clear();
    this.assetVault?.clear?.();
  }
}
