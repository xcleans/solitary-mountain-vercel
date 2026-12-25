// =========================================================================
// ComputeKernel.js: Unified Rust WASM + Web Worker Async Compute Gateway
// - Runs heavy math (Range welded hex meshes, 3D C2 cloud atlas, 128x128
//   Range terrain envelope & FSAV decoding) off-main-thread in Rust WASM.
// - Zero-risk automatic fallback: returns null cleanly in Node.js tests or
//   if WebAssembly/Worker is unavailable, letting callers fall back to JS.
// =========================================================================

function packRangeFieldInputs(worldField) {
  const centers = worldField?.centers || [];
  const chasms = worldField?.chasmEdges || [];

  const centersF32 = new Float32Array(centers.length * 6);
  for (let i = 0; i < centers.length; i++) {
    const c = centers[i];
    const o = i * 6;
    centersF32[o] = Number(c.x || 0);
    centersF32[o + 1] = Number(c.z || 0);
    centersF32[o + 2] = Number(c.peakX ?? c.x ?? 0);
    centersF32[o + 3] = Number(c.peakZ ?? c.z ?? 0);
    centersF32[o + 4] = Number(c.peakBoost || 0);
    centersF32[o + 5] = c.isOrigin ? 1.0 : 0.0;
  }

  const chasmsF32 = new Float32Array(chasms.length * 6);
  for (let i = 0; i < chasms.length; i++) {
    const e = chasms[i];
    const o = i * 6;
    chasmsF32[o] = Number(e.mx || 0);
    chasmsF32[o + 1] = Number(e.mz || 0);
    chasmsF32[o + 2] = Number(e.dirX || 0);
    chasmsF32[o + 3] = Number(e.dirZ || 0);
    chasmsF32[o + 4] = Number(e.tanX || 0);
    chasmsF32[o + 5] = Number(e.tanZ || 0);
  }

  return {
    seed: (Number(worldField?.seed) || 102) >>> 0,
    centersF32,
    centersCount: centers.length,
    chasmsF32,
    chasmsCount: chasms.length
  };
}

class ComputeKernelClient {
  constructor() {
    this._worker = null;
    this._disabled = false;
    this._ready = false;
    this._reqId = 1;
    this._pending = new Map();
    this._cloudAtlasPromise = null;
  }

  get isReady() {
    return this._ready && !this._disabled && Boolean(this._worker);
  }

  _ensureWorker() {
    if (this._disabled) return null;
    if (this._worker) return this._worker;
    if (typeof window === 'undefined' || typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') {
      this._disabled = true;
      return null;
    }
    try {
      const worker = new Worker(new URL('../workers/computeWorker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (ev) => {
        const { id, ok, payload, error } = ev.data || {};
        const entry = this._pending.get(id);
        if (!entry) return;
        this._pending.delete(id);
        if (ok) {
          this._ready = true;
          entry.resolve(payload);
        } else {
          entry.reject(new Error(error || 'WASM Worker error'));
        }
      };
      worker.onerror = () => {
        this._disabled = true;
        this._ready = false;
        for (const entry of this._pending.values()) {
          entry.reject(new Error('WASM Worker crashed'));
        }
        this._pending.clear();
        try { worker.terminate(); } catch {}
        this._worker = null;
      };
      this._worker = worker;
      return worker;
    } catch {
      this._disabled = true;
      return null;
    }
  }

  _call(type, data = null, transfers = []) {
    const worker = this._ensureWorker();
    if (!worker) return Promise.resolve(null);
    const id = this._reqId++;
    return new Promise((resolve) => {
      this._pending.set(id, {
        resolve,
        reject: () => resolve(null)
      });
      try {
        worker.postMessage({ id, type, data }, transfers);
      } catch {
        this._pending.delete(id);
        resolve(null);
      }
    });
  }

  warmUp() {
    if (this._disabled || this._ready) return Promise.resolve(this._ready);
    return this._call('ping').then((res) => Boolean(res?.ready));
  }

  bakeCloudAtlasAsync() {
    if (this._disabled) return Promise.resolve(null);
    if (!this._cloudAtlasPromise) {
      this._cloudAtlasPromise = this._call('bakeCloudAtlas').then((res) => {
        if (!res?.rgba) {
          this._cloudAtlasPromise = null;
          return null;
        }
        return res.rgba;
      });
    }
    return this._cloudAtlasPromise;
  }

  async bakeRangeTerrainEnvelopeAsync({ worldField, floatingOrigin = null, extent = 15.5, size = 128 }) {
    if (this._disabled || !worldField) return null;
    const packed = packRangeFieldInputs(worldField);
    const res = await this._call(
      'bakeRangeEnvelope',
      {
        ...packed,
        ox: Number(floatingOrigin?.offset?.x || 0),
        oz: Number(floatingOrigin?.offset?.z || 0),
        extent: Number(extent || 15.5),
        size
      },
      [packed.centersF32.buffer, packed.chasmsF32.buffer]
    );
    return res?.rgba ? { rgba: res.rgba, size: res.size || size } : null;
  }

  async buildRangeChunksAsync({ worldField, chunkCoords = [], subdiv = 16 }) {
    if (this._disabled || !worldField || !chunkCoords.length) return null;
    const packed = packRangeFieldInputs(worldField);
    const res = await this._call(
      'buildRangeChunks',
      {
        ...packed,
        chunkCoords: chunkCoords.map((c) => ({ q: c.q, r: c.r, key: c.key })),
        subdiv
      },
      [packed.centersF32.buffer, packed.chasmsF32.buffer]
    );
    return Array.isArray(res?.chunks) ? res.chunks : null;
  }

  async decodeFsavAsync(arrayBuffer, decodeKeyHex) {
    if (this._disabled || !this._ready || !(arrayBuffer instanceof ArrayBuffer)) return null;
    // 保留调用方输入缓冲不 detach，确保极端异常下仍可 100% 无损降级 JS 解码；输出缓冲仍由 Worker Transferable 零拷贝回传
    const res = await this._call('decodeFsav', { buffer: arrayBuffer, decodeKeyHex });
    return res?.buffer || null;
  }
}

export const computeKernel = new ComputeKernelClient();
