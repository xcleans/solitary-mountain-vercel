import { computeKernel } from '../core/ComputeKernel.js';
import { decodeFsavBuffer } from './fsavCodec.js';

// 私有资产鉴权加载器：短期签名请求 → 流式拉取 → 内存 FSAV 解密 → Draco/GLB 懒解码 → 字节级 LRU 缓存
const DEFAULT_MAX_BYTES = 48 * 1024 * 1024; // 48 MB 内存上限

export class AssetVaultClient {
  constructor({ api, renderer = null, maxBytes = DEFAULT_MAX_BYTES, dracoDecoderPath = '/draco/', basisTranscoderPath = '/basis/' } = {}) {
    this.api = api;
    this.renderer = renderer;
    this.maxBytes = maxBytes;
    this.dracoDecoderPath = dracoDecoderPath;
    this.basisTranscoderPath = basisTranscoderPath;

    this._cache = new Map(); // assetRef -> { value, bytes, format, dispose }
    this._totalBytes = 0;
    this._inFlight = new Map();
    this._gltfLoaderPromise = null;
    this._ktx2Loader = null;
    // 静默预热 Rust WASM + Web Worker 内核，确保大资产 FSAV 解码与地形算力就绪且不阻塞首屏
    computeKernel.warmUp?.().catch?.(() => {});
  }

  setRenderer(renderer) {
    this.renderer = renderer;
    if (this._ktx2Loader && renderer) {
      try { this._ktx2Loader.detectSupport(renderer); } catch {}
    }
  }

  get cacheStats() {
    return {
      entries: this._cache.size,
      bytes: this._totalBytes,
      maxBytes: this.maxBytes
    };
  }

  has(assetRef) {
    return this._cache.has(assetRef);
  }

  getCached(assetRef) {
    const entry = this._cache.get(assetRef);
    if (!entry) return null;
    // 刷新 LRU 顺序
    this._cache.delete(assetRef);
    this._cache.set(assetRef, entry);
    return entry.value;
  }

  _putCache(assetRef, entry) {
    if (this._cache.has(assetRef)) {
      const prev = this._cache.get(assetRef);
      this._totalBytes -= prev.bytes;
      try { prev.dispose?.(); } catch {}
      this._cache.delete(assetRef);
    }
    this._cache.set(assetRef, entry);
    this._totalBytes += entry.bytes;
    this._evictIfNeeded(assetRef);
  }

  _evictIfNeeded(protectRef) {
    while (this._totalBytes > this.maxBytes && this._cache.size > 1) {
      const oldestKey = this._cache.keys().next().value;
      if (oldestKey === protectRef) break;
      const oldest = this._cache.get(oldestKey);
      this._cache.delete(oldestKey);
      if (oldest) {
        this._totalBytes -= oldest.bytes;
        try { oldest.dispose?.(); } catch {}
      }
    }
  }

  async _getGltfLoader(useDraco = false) {
    if (!this._gltfLoaderPromise) {
      this._gltfLoaderPromise = (async () => {
        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
        const loader = new GLTFLoader();
        if (this.dracoDecoderPath) {
          try {
            const { DRACOLoader } = await import('three/examples/jsm/loaders/DRACOLoader.js');
            const draco = new DRACOLoader();
            draco.setDecoderPath(this.dracoDecoderPath);
            loader.setDRACOLoader(draco);
          } catch {}
        }
        if (this.basisTranscoderPath) {
          try {
            const { KTX2Loader } = await import('three/examples/jsm/loaders/KTX2Loader.js');
            const ktx2 = new KTX2Loader();
            ktx2.setTranscoderPath(this.basisTranscoderPath);
            if (this.renderer) ktx2.detectSupport(this.renderer);
            this._ktx2Loader = ktx2;
            loader.setKTX2Loader(ktx2);
          } catch {}
        }
        return loader;
      })();
    }
    return await this._gltfLoaderPromise;
  }

  async _parseGlb(arrayBuffer, format = 'glb') {
    const loader = await this._getGltfLoader(format === 'glb-draco');
    return await new Promise((resolve, reject) => {
      loader.parse(arrayBuffer, '', resolve, reject);
    });
  }

  async prefetch(assetRefs = [], { planetId = '', parse = true } = {}) {
    const needed = [...new Set(assetRefs.filter(Boolean))].filter((ref) => !this._cache.has(ref) && !this._inFlight.has(ref));
    if (!needed.length) return {};
    if (!this.api || typeof this.api.signAssets !== 'function') return {};

    const signRes = await this.api.signAssets({ assetRefs: needed, planetId });
    if (!signRes?.ok || !signRes.grants) return {};

    const results = {};
    await Promise.all(
      Object.entries(signRes.grants).map(async ([assetRef, grant]) => {
        const task = this._fetchAndDecode(assetRef, grant, { parse });
        this._inFlight.set(assetRef, task);
        try {
          const val = await task;
          if (val) results[assetRef] = val;
        } finally {
          this._inFlight.delete(assetRef);
        }
      })
    );
    return results;
  }

  async load(assetRef, { planetId = '', parse = true } = {}) {
    const cached = this.getCached(assetRef);
    if (cached) return cached;
    if (this._inFlight.has(assetRef)) return await this._inFlight.get(assetRef);

    const fetched = await this.prefetch([assetRef], { planetId, parse });
    return fetched[assetRef] || this.getCached(assetRef) || null;
  }

  async _fetchAndDecode(assetRef, grant, { parse }) {
    if (!grant?.url || !grant?.decodeKey) return null;
    const res = await fetch(grant.url, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit'
    });
    if (!res.ok) {
      throw new Error(`Asset stream rejected (${res.status}) for ${assetRef}`);
    }
    const encryptedBuf = await res.arrayBuffer();
    const rawBuffer = (await computeKernel.decodeFsavAsync(encryptedBuf, grant.decodeKey))
      || decodeFsavBuffer(encryptedBuf, grant.decodeKey);
    const bytes = rawBuffer.byteLength;

    let value = rawBuffer;
    let dispose = null;

    if (parse && (grant.format === 'glb-draco' || grant.format === 'glb')) {
      const gltf = await this._parseGlb(rawBuffer, grant.format);
      value = gltf;
      dispose = () => {
        gltf?.scene?.traverse?.((obj) => {
          obj.geometry?.dispose?.();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m?.dispose?.());
          else obj.material?.dispose?.();
        });
      };
    }

    this._putCache(assetRef, { value, bytes, format: grant.format, dispose });
    return value;
  }

  clear() {
    for (const entry of this._cache.values()) {
      try { entry.dispose?.(); } catch {}
    }
    this._cache.clear();
    this._inFlight.clear();
    this._totalBytes = 0;
  }
}
