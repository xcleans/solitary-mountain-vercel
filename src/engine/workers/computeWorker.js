// =========================================================================
// computeWorker.js: Dedicated Web Worker hosting Rust WASM fushan_kernel.wasm
// - All heavy geometry, 3D C2 cloud atlas, terrain envelope & FSAV unmasking
//   run off the main thread in compiled Rust WASM.
// - All outputs are transferred zero-copy via Transferable ArrayBuffers.
// =========================================================================

let wasmPromise = null;

async function getWasm() {
  if (!wasmPromise) {
    wasmPromise = (async () => {
      const wasmUrl = new URL('/wasm/fushan_kernel.wasm', self.location.origin);
      const res = await fetch(wasmUrl);
      if (!res.ok) throw new Error(`WASM fetch HTTP ${res.status}`);
      let instantiated;
      if (typeof WebAssembly.instantiateStreaming === 'function') {
        try {
          instantiated = await WebAssembly.instantiateStreaming(res.clone(), {});
        } catch {
          const bytes = await res.arrayBuffer();
          instantiated = await WebAssembly.instantiate(bytes, {});
        }
      } else {
        const bytes = await res.arrayBuffer();
        instantiated = await WebAssembly.instantiate(bytes, {});
      }
      return instantiated.instance.exports;
    })();
  }
  return await wasmPromise;
}

function writeF32Array(wasm, arr) {
  if (!arr || !arr.length) return { ptr: 0, byteLen: 0 };
  const byteLen = arr.length * 4;
  const ptr = wasm.wasm_alloc(byteLen);
  new Float32Array(wasm.memory.buffer, ptr, arr.length).set(arr);
  return { ptr, byteLen };
}

function hexTo16Bytes(hex) {
  const clean = String(hex || '').trim();
  if (clean.length !== 32 || !/^[a-fA-F0-9]{32}$/.test(clean)) {
    throw new Error('Invalid FSAV decodeKey');
  }
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function handleBakeCloudAtlas(wasm) {
  const totalBytes = 256 * 128 * 4;
  const ptr = wasm.wasm_alloc(totalBytes);
  try {
    const written = wasm.bake_cloud_atlas_rgba(ptr);
    if (written !== totalBytes) throw new Error(`Unexpected cloud atlas byte count: ${written}`);
    const out = new Uint8Array(totalBytes);
    out.set(new Uint8Array(wasm.memory.buffer, ptr, totalBytes));
    return { payload: { rgba: out }, transfers: [out.buffer] };
  } finally {
    wasm.wasm_dealloc(ptr, totalBytes);
  }
}

function handleBakeRangeEnvelope(wasm, data) {
  const { seed, centersF32, centersCount, chasmsF32, chasmsCount, ox, oz, extent, size = 128 } = data;
  const totalBytes = size * size * 4;
  const cBuf = writeF32Array(wasm, centersF32);
  const eBuf = writeF32Array(wasm, chasmsF32);
  const outPtr = wasm.wasm_alloc(totalBytes);
  try {
    const written = wasm.bake_range_terrain_envelope(
      seed >>> 0,
      cBuf.ptr,
      centersCount | 0,
      eBuf.ptr,
      chasmsCount | 0,
      ox,
      oz,
      extent,
      size | 0,
      outPtr
    );
    if (written !== totalBytes) throw new Error(`Unexpected envelope bytes: ${written}`);
    const out = new Uint8Array(totalBytes);
    out.set(new Uint8Array(wasm.memory.buffer, outPtr, totalBytes));
    return { payload: { rgba: out, size }, transfers: [out.buffer] };
  } finally {
    if (cBuf.ptr) wasm.wasm_dealloc(cBuf.ptr, cBuf.byteLen);
    if (eBuf.ptr) wasm.wasm_dealloc(eBuf.ptr, eBuf.byteLen);
    wasm.wasm_dealloc(outPtr, totalBytes);
  }
}

function handleBuildRangeChunks(wasm, data) {
  const { seed, centersF32, centersCount, chasmsF32, chasmsCount, chunkCoords, subdiv = 16 } = data;
  const cBuf = writeF32Array(wasm, centersF32);
  const eBuf = writeF32Array(wasm, chasmsF32);
  const metaPtr = wasm.wasm_alloc(10 * 4);
  const chunks = [];
  const transfers = [];

  try {
    for (let i = 0; i < chunkCoords.length; i++) {
      const { q, r, key } = chunkCoords[i];
      const rc = wasm.build_welded_hex_chunk(
        q | 0,
        r | 0,
        subdiv | 0,
        seed >>> 0,
        cBuf.ptr,
        centersCount | 0,
        eBuf.ptr,
        chasmsCount | 0,
        metaPtr
      );
      if (rc !== 0) throw new Error(`build_welded_hex_chunk failed (${rc}) for ${q},${r}`);

      const meta = new Uint32Array(wasm.memory.buffer, metaPtr, 10);
      const posPtr = meta[0], posLen = meta[1];
      const normPtr = meta[2], normLen = meta[3];
      const hPtr = meta[4], hLen = meta[5];
      const uvPtr = meta[6], uvLen = meta[7];
      const idxPtr = meta[8], idxLen = meta[9];

      try {
        const positions = new Float32Array(posLen);
        positions.set(new Float32Array(wasm.memory.buffer, posPtr, posLen));
        const normals = new Float32Array(normLen);
        normals.set(new Float32Array(wasm.memory.buffer, normPtr, normLen));
        const heights = new Float32Array(hLen);
        heights.set(new Float32Array(wasm.memory.buffer, hPtr, hLen));
        const uvs = new Float32Array(uvLen);
        uvs.set(new Float32Array(wasm.memory.buffer, uvPtr, uvLen));
        const indices = new Uint32Array(idxLen);
        indices.set(new Uint32Array(wasm.memory.buffer, idxPtr, idxLen));

        chunks.push({ q, r, key, positions, normals, heights, uvs, indices });
        transfers.push(positions.buffer, normals.buffer, heights.buffer, uvs.buffer, indices.buffer);
      } finally {
        wasm.wasm_dealloc_f32(posPtr, posLen);
        wasm.wasm_dealloc_f32(normPtr, normLen);
        wasm.wasm_dealloc_f32(hPtr, hLen);
        wasm.wasm_dealloc_f32(uvPtr, uvLen);
        wasm.wasm_dealloc_u32(idxPtr, idxLen);
      }
    }
    return { payload: { chunks }, transfers };
  } finally {
    if (cBuf.ptr) wasm.wasm_dealloc(cBuf.ptr, cBuf.byteLen);
    if (eBuf.ptr) wasm.wasm_dealloc(eBuf.ptr, eBuf.byteLen);
    wasm.wasm_dealloc(metaPtr, 10 * 4);
  }
}

function handleDecodeFsav(wasm, data) {
  const { buffer, decodeKeyHex } = data;
  const src = new Uint8Array(buffer);
  const keyBytes = hexTo16Bytes(decodeKeyHex);
  const bufPtr = wasm.wasm_alloc(src.byteLength);
  const keyPtr = wasm.wasm_alloc(16);
  try {
    new Uint8Array(wasm.memory.buffer, bufPtr, src.byteLength).set(src);
    new Uint8Array(wasm.memory.buffer, keyPtr, 16).set(keyBytes);
    const payloadLen = wasm.decode_fsav_in_place(bufPtr, src.byteLength, keyPtr);
    if (payloadLen < 0) throw new Error(`FSAV WASM decode failed (${payloadLen})`);
    const out = new Uint8Array(payloadLen);
    out.set(new Uint8Array(wasm.memory.buffer, bufPtr, payloadLen));
    return { payload: { buffer: out.buffer }, transfers: [out.buffer] };
  } finally {
    wasm.wasm_dealloc(bufPtr, src.byteLength);
    wasm.wasm_dealloc(keyPtr, 16);
  }
}

self.onmessage = async (ev) => {
  const { id, type, data } = ev.data || {};
  try {
    const wasm = await getWasm();
    if (type === 'ping') {
      self.postMessage({ id, ok: true, payload: { ready: true } });
      return;
    }
    let result;
    if (type === 'bakeCloudAtlas') {
      result = handleBakeCloudAtlas(wasm);
    } else if (type === 'bakeRangeEnvelope') {
      result = handleBakeRangeEnvelope(wasm, data);
    } else if (type === 'buildRangeChunks') {
      result = handleBuildRangeChunks(wasm, data);
    } else if (type === 'decodeFsav') {
      result = handleDecodeFsav(wasm, data);
    } else {
      throw new Error(`Unknown worker op: ${type}`);
    }
    self.postMessage({ id, ok: true, payload: result.payload }, result.transfers || []);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) });
  }
};
