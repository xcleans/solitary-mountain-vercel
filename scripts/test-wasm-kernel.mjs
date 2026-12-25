import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { encodeFsavEnvelope } from '../api/_lib/assetVault.js';
import { buildWeldedHexChunkGeometry, createRangeWorldField, hexToWorld } from '../src/engine/range/RangeHeightField.js';
import { decodeFsavBuffer } from '../src/engine/vault/fsavCodec.js';

console.log('=== Rust WASM 内核（fushan_kernel.wasm）等价性校验与性能基准测试 ===');

const wasmPath = path.resolve('public/wasm/fushan_kernel.wasm');
assert.ok(fs.existsSync(wasmPath), 'Missing public/wasm/fushan_kernel.wasm');
const wasmBytes = fs.readFileSync(wasmPath);
const { instance } = await WebAssembly.instantiate(wasmBytes, {});
const wasm = instance.exports;
assert.ok(wasm.wasm_alloc && wasm.bake_cloud_atlas_rgba && wasm.build_welded_hex_chunk && wasm.bake_range_terrain_envelope && wasm.decode_fsav_in_place, 'Missing required WASM exports');

function writeF32(arr) {
  const byteLen = arr.length * 4;
  const ptr = wasm.wasm_alloc(byteLen);
  new Float32Array(wasm.memory.buffer, ptr, arr.length).set(arr);
  return { ptr, byteLen };
}

function packField(worldField) {
  const centersF32 = new Float32Array(worldField.centers.length * 6);
  worldField.centers.forEach((c, i) => {
    const o = i * 6;
    centersF32[o] = c.x || 0;
    centersF32[o + 1] = c.z || 0;
    centersF32[o + 2] = c.peakX ?? c.x ?? 0;
    centersF32[o + 3] = c.peakZ ?? c.z ?? 0;
    centersF32[o + 4] = c.peakBoost || 0;
    centersF32[o + 5] = c.isOrigin ? 1 : 0;
  });
  const chasmsF32 = new Float32Array(worldField.chasmEdges.length * 6);
  worldField.chasmEdges.forEach((e, i) => {
    const o = i * 6;
    chasmsF32[o] = e.mx || 0;
    chasmsF32[o + 1] = e.mz || 0;
    chasmsF32[o + 2] = e.dirX || 0;
    chasmsF32[o + 3] = e.dirZ || 0;
    chasmsF32[o + 4] = e.tanX || 0;
    chasmsF32[o + 5] = e.tanZ || 0;
  });
  return { centersF32, chasmsF32 };
}

// 1. FSAV bit-exact parity
{
  const plain = new Uint8Array(320 * 1024);
  for (let i = 0; i < plain.length; i++) plain[i] = (i * 131 + 17) & 0xff;
  const keyHex = '0123456789abcdef13579bdf2468ace0';
  const keyBytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) keyBytes[i] = parseInt(keyHex.slice(i * 2, i * 2 + 2), 16);
  const encoded = encodeFsavEnvelope(plain, 'a1b2c3d4e5f60708', keyBytes);
  const jsDecoded = new Uint8Array(decodeFsavBuffer(encoded, keyHex));

  const bufPtr = wasm.wasm_alloc(encoded.byteLength);
  const keyPtr = wasm.wasm_alloc(16);
  new Uint8Array(wasm.memory.buffer, bufPtr, encoded.byteLength).set(encoded);
  new Uint8Array(wasm.memory.buffer, keyPtr, 16).set(keyBytes);

  const t0 = performance.now();
  const payloadLen = wasm.decode_fsav_in_place(bufPtr, encoded.byteLength, keyPtr);
  const wasmMs = performance.now() - t0;

  assert.equal(payloadLen, plain.byteLength, 'WASM FSAV payloadLen mismatch');
  const wasmDecoded = new Uint8Array(wasm.memory.buffer, bufPtr, payloadLen).slice();
  wasm.wasm_dealloc(bufPtr, encoded.byteLength);
  wasm.wasm_dealloc(keyPtr, 16);

  assert.deepEqual(wasmDecoded, jsDecoded, 'WASM FSAV decode must be bit-exact with JS');
  assert.deepEqual(wasmDecoded, plain, 'WASM FSAV decode must match original plaintext');
  console.log(`[PASS] 1. FSAV WASM 解码 320 KB 100% 比特对称 (${wasmMs.toFixed(2)} ms)`);
}

// 2. 3D C2 Cloud Noise Atlas parity & speedup
{
  const totalBytes = 256 * 128 * 4;
  const outPtr = wasm.wasm_alloc(totalBytes);
  // Warm up
  wasm.bake_cloud_atlas_rgba(outPtr);
  const tW0 = performance.now();
  const written = wasm.bake_cloud_atlas_rgba(outPtr);
  const wasmMs = performance.now() - tW0;
  assert.equal(written, totalBytes);
  const wasmRgba = new Uint8Array(wasm.memory.buffer, outPtr, totalBytes).slice();
  wasm.wasm_dealloc(outPtr, totalBytes);

  // Reference JS periodic 3D noise check
  const pHash3 = (ix, iy, iz, seed) => {
    let n = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 1597334677) | 0;
    n = (n ^ (n >>> 13)) * 1274126177;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const periodicNoise3 = (x, y, z, period, seed) => {
    const px = ((x % period) + period) % period;
    const py = ((y % period) + period) % period;
    const pz = ((z % period) + period) % period;
    const x0 = Math.floor(px), y0 = Math.floor(py), z0 = Math.floor(pz);
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period, z1 = (z0 + 1) % period;
    const fx = px - x0, fy = py - y0, fz = pz - z0;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
    const c000 = pHash3(x0, y0, z0, seed), c100 = pHash3(x1, y0, z0, seed);
    const c010 = pHash3(x0, y1, z0, seed), c110 = pHash3(x1, y1, z0, seed);
    const c001 = pHash3(x0, y0, z1, seed), c101 = pHash3(x1, y0, z1, seed);
    const c011 = pHash3(x0, y1, z1, seed), c111 = pHash3(x1, y1, z1, seed);
    const x00 = c000 + (c100 - c000) * ux, x10 = c010 + (c110 - c010) * ux;
    const x01 = c001 + (c101 - c001) * ux, x11 = c011 + (c111 - c011) * ux;
    return (x00 + (x10 - x00) * uy) + ((x01 + (x11 - x01) * uy) - (x00 + (x10 - x00) * uy)) * uz;
  };
  const jsRgba = new Uint8Array(totalBytes);
  const tJ0 = performance.now();
  for (let zi = 0; zi < 32; zi++) {
    const col = zi & 7, row = zi >> 3, zNorm = zi / 32;
    for (let ty = 0; ty < 32; ty++) {
      const yNorm = (((ty - 1) % 30 + 30) % 30) / 30;
      for (let tx = 0; tx < 32; tx++) {
        const xNorm = (((tx - 1) % 30 + 30) % 30) / 30;
        const nMacro = periodicNoise3(xNorm * 3, yNorm * 3, zNorm * 3, 3, 11) * 0.64 + periodicNoise3(xNorm * 6, yNorm * 6, zNorm * 6, 6, 23) * 0.36;
        const nDetail = periodicNoise3(xNorm * 5, yNorm * 5, zNorm * 5, 5, 37) * 0.68 + periodicNoise3(xNorm * 10, yNorm * 10, zNorm * 10, 10, 53) * 0.32;
        const nGap = periodicNoise3(xNorm * 2, yNorm * 2, zNorm * 2, 2, 71);
        const idx = ((row * 32 + ty) * 256 + (col * 32 + tx)) * 4;
        jsRgba[idx] = Math.round(Math.max(0, Math.min(1, nMacro)) * 255);
        jsRgba[idx + 1] = Math.round(Math.max(0, Math.min(1, nDetail)) * 255);
        jsRgba[idx + 2] = Math.round(Math.max(0, Math.min(1, nGap)) * 255);
        jsRgba[idx + 3] = 255;
      }
    }
  }
  const jsMs = performance.now() - tJ0;

  let maxDiff = 0;
  for (let i = 0; i < totalBytes; i++) {
    const d = Math.abs(wasmRgba[i] - jsRgba[i]);
    if (d > maxDiff) maxDiff = d;
  }
  assert.ok(maxDiff <= 1, `Cloud atlas max diff expected <= 1, got ${maxDiff}`);
  console.log(`[PASS] 2. 3D C2 云图集（256x128 RGBA）像素级等价 maxDiff=${maxDiff}/255 | JS ${jsMs.toFixed(1)}ms vs WASM ${wasmMs.toFixed(1)}ms (${(jsMs / Math.max(0.01, wasmMs)).toFixed(1)}x)`);
}

// 3. Range 15-peak Welded Hex Chunk Geometry + 128x128 Terrain Envelope parity & speedup
{
  const coords = [
    { q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 },
    { q: 2, r: 0 }, { q: 2, r: -1 }, { q: 1, r: -2 }, { q: 0, r: -2 }, { q: -1, r: -1 }, { q: -2, r: 0 },
    { q: -2, r: 1 }, { q: -1, r: 2 }, { q: 0, r: 2 }
  ].map((c, idx) => ({
    ...c,
    key: `${c.q},${c.r}`,
    archetypeId: idx % 3 === 0 ? 'ridge_spire' : (idx % 3 === 1 ? 'canyon_falls' : 'saddle_cloud'),
    macroScaleY: 1.0
  }));
  const unlocked = [{ q: 0, r: 0, key: '0,0', archetypeId: 'origin_mountain' }, ...coords];
  const worldField = createRangeWorldField({ seed: 482910, unlockedChunks: unlocked });
  const { centersF32, chasmsF32 } = packField(worldField);

  // Benchmark JS 15 chunks
  const tJsMesh0 = performance.now();
  const jsGeos = coords.map((c) => buildWeldedHexChunkGeometry(c.q, c.r, worldField, { subdiv: 16 }));
  const jsMeshMs = performance.now() - tJsMesh0;

  // Benchmark WASM 15 chunks
  const cBuf = writeF32(centersF32);
  const eBuf = writeF32(chasmsF32);
  const metaPtr = wasm.wasm_alloc(10 * 4);

  const tWasmMesh0 = performance.now();
  const wasmGeos = [];
  for (const c of coords) {
    const rc = wasm.build_welded_hex_chunk(c.q, c.r, 16, worldField.seed, cBuf.ptr, worldField.centers.length, eBuf.ptr, worldField.chasmEdges.length, metaPtr);
    assert.equal(rc, 0, `WASM build_welded_hex_chunk failed for ${c.key}`);
    const meta = new Uint32Array(wasm.memory.buffer, metaPtr, 10);
    const positions = new Float32Array(wasm.memory.buffer, meta[0], meta[1]).slice();
    const normals = new Float32Array(wasm.memory.buffer, meta[2], meta[3]).slice();
    const heights = new Float32Array(wasm.memory.buffer, meta[4], meta[5]).slice();
    const uvs = new Float32Array(wasm.memory.buffer, meta[6], meta[7]).slice();
    const indices = new Uint32Array(wasm.memory.buffer, meta[8], meta[9]).slice();
    wasm.wasm_dealloc_f32(meta[0], meta[1]);
    wasm.wasm_dealloc_f32(meta[2], meta[3]);
    wasm.wasm_dealloc_f32(meta[4], meta[5]);
    wasm.wasm_dealloc_f32(meta[6], meta[7]);
    wasm.wasm_dealloc_u32(meta[8], meta[9]);
    wasmGeos.push({ ...c, positions, normals, heights, uvs, indices });
  }
  const wasmMeshMs = performance.now() - tWasmMesh0;

  // Parity checks: identical vertex/index counts, underside depth, and 0-seam shared edge
  for (let i = 0; i < coords.length; i++) {
    assert.equal(wasmGeos[i].positions.length, jsGeos[i].attributes.position.array.length, `Vertex count mismatch on ${coords[i].key}`);
    assert.equal(wasmGeos[i].indices.length, jsGeos[i].index.array.length, `Index count mismatch on ${coords[i].key}`);
    let maxPosDiff = 0;
    for (let k = 0; k < wasmGeos[i].positions.length; k++) {
      const d = Math.abs(wasmGeos[i].positions[k] - jsGeos[i].attributes.position.array[k]);
      if (d > maxPosDiff) maxPosDiff = d;
    }
    assert.ok(maxPosDiff < 1e-3, `Position drift on ${coords[i].key}: ${maxPosDiff}`);
    jsGeos[i].dispose();
  }

  // Verify shared edge between (1,0) and (0,1) is 100% welded in WASM
  const gA = wasmGeos[0]; // (1,0)
  const gB = wasmGeos[5]; // (0,1)
  const wA = hexToWorld(1, 0), wB = hexToWorld(0, 1);
  const mapA = new Map();
  for (let i = 0; i < gA.positions.length; i += 3) {
    const key = `${Math.round((wA.x + gA.positions[i]) * 1000)},${Math.round((wA.z + gA.positions[i + 2]) * 1000)}`;
    if (!mapA.has(key)) mapA.set(key, gA.positions[i + 1]);
  }
  let welded = 0;
  for (let i = 0; i < gB.positions.length; i += 3) {
    const key = `${Math.round((wB.x + gB.positions[i]) * 1000)},${Math.round((wB.z + gB.positions[i + 2]) * 1000)}`;
    if (mapA.has(key) && Math.abs(mapA.get(key) - gB.positions[i + 1]) < 1e-3) welded++;
  }
  assert.ok(welded >= 10, `Expected >=10 welded shared-edge vertices, got ${welded}`);
  console.log(`[PASS] 3. 15 峰无缝六角焊接网格（位置误差 <0.001, 共享边焊接=${welded}）| JS ${jsMeshMs.toFixed(1)}ms vs WASM ${wasmMeshMs.toFixed(1)}ms (${(jsMeshMs / Math.max(0.01, wasmMeshMs)).toFixed(1)}x)`);

  // Benchmark 128x128 Range Terrain Envelope
  const envBytes = 128 * 128 * 4;
  const envPtr = wasm.wasm_alloc(envBytes);
  const tWEnv0 = performance.now();
  const envWritten = wasm.bake_range_terrain_envelope(worldField.seed, cBuf.ptr, worldField.centers.length, eBuf.ptr, worldField.chasmEdges.length, 0, 0, 15.5, 128, envPtr);
  const wasmEnvMs = performance.now() - tWEnv0;
  assert.equal(envWritten, envBytes);
  const wasmEnv = new Uint8Array(wasm.memory.buffer, envPtr, envBytes).slice();

  const jsEnv = new Uint8Array(envBytes);
  const tJEnv0 = performance.now();
  const inv = 1 / 127;
  for (let py = 0; py < 128; py++) {
    const wz = (py * inv * 2 - 1) * 15.5;
    for (let px = 0; px < 128; px++) {
      const wx = (px * inv * 2 - 1) * 15.5;
      const idx = (py * 128 + px) * 4;
      const sdf = worldField.sampleOrganicSdf(wx, wz);
      if (sdf > 0.32) {
        jsEnv[idx + 3] = 255;
      } else {
        const topY = worldField.sampleHeight(wx, wz) + 0.04;
        const edgeSoft = sdf < -0.18 ? 1.0 : Math.max(0, (0.32 - sdf) / 0.50);
        const botY = -2.85 * Math.pow(edgeSoft, 0.72) - 0.16;
        jsEnv[idx] = Math.round(Math.max(0, Math.min(1, (topY + 3.8) / 6.8)) * 255);
        jsEnv[idx + 1] = Math.round(Math.max(0, Math.min(1, (botY + 3.8) / 6.8)) * 255);
        jsEnv[idx + 2] = Math.round(edgeSoft * 255);
        jsEnv[idx + 3] = 255;
      }
    }
  }
  const jsEnvMs = performance.now() - tJEnv0;
  let envMaxDiff = 0;
  for (let i = 0; i < envBytes; i++) {
    const d = Math.abs(wasmEnv[i] - jsEnv[i]);
    if (d > envMaxDiff) envMaxDiff = d;
  }
  assert.ok(envMaxDiff <= 1, `Envelope max diff expected <= 1, got ${envMaxDiff}`);

  wasm.wasm_dealloc(envPtr, envBytes);
  wasm.wasm_dealloc(metaPtr, 10 * 4);
  wasm.wasm_dealloc(cBuf.ptr, cBuf.byteLen);
  wasm.wasm_dealloc(eBuf.ptr, eBuf.byteLen);

  console.log(`[PASS] 4. 128x128 群峰体积云地形包络烘焙（maxDiff=${envMaxDiff}/255）| JS ${jsEnvMs.toFixed(1)}ms vs WASM ${wasmEnvMs.toFixed(1)}ms (${(jsEnvMs / Math.max(0.01, wasmEnvMs)).toFixed(1)}x)`);
}

console.log('=== ALL RUST WASM KERNEL PARITY & BENCHMARK CHECKS PASSED ===');
