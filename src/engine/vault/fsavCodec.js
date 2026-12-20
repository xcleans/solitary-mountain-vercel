// 纯前端 FSAV 私有资产流内存解码器（零依赖、与 api/_lib/assetVault.js 完全比特对称）

const FSAV_MAGIC = [0x46, 0x53, 0x41, 0x56]; // "FSAV"
const FSAV_HEADER_BYTES = 16;

function hexToBytes(hex) {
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

function applyFsavMaskInPlace(bytes, offset, length, keyBytes) {
  let s0 = (keyBytes[0] | (keyBytes[1] << 8) | (keyBytes[2] << 16) | (keyBytes[3] << 24)) >>> 0;
  let s1 = (keyBytes[4] | (keyBytes[5] << 8) | (keyBytes[6] << 16) | (keyBytes[7] << 24)) >>> 0;
  const k2 = (keyBytes[8] | (keyBytes[9] << 8) | (keyBytes[10] << 16) | (keyBytes[11] << 24)) >>> 0;
  const k3 = (keyBytes[12] | (keyBytes[13] << 8) | (keyBytes[14] << 16) | (keyBytes[15] << 24)) >>> 0;
  s0 = (s0 ^ k2 ^ 0x46534156) >>> 0 || 0x9e3779b9;
  s1 = (s1 ^ k3 ^ 0x56415346) >>> 0 || 0x85ebca6b;

  for (let i = 0; i < length; i++) {
    s0 = (s0 ^ (s0 << 13)) >>> 0;
    s0 = (s0 ^ (s0 >>> 17)) >>> 0;
    s0 = (s0 ^ (s0 << 5)) >>> 0;
    s1 = (s1 + 0x9e3779b9) >>> 0;
    const mask = ((s0 ^ s1) >>> ((i & 3) * 8)) & 0xff;
    bytes[offset + i] ^= mask;
  }
}

export function decodeFsavBuffer(inputBuffer, decodeKeyHex) {
  const src = inputBuffer instanceof Uint8Array ? inputBuffer : new Uint8Array(inputBuffer);
  if (src.byteLength < FSAV_HEADER_BYTES) {
    throw new Error('FSAV stream truncated');
  }
  for (let i = 0; i < 4; i++) {
    if (src[i] !== FSAV_MAGIC[i]) {
      throw new Error('Invalid FSAV magic header');
    }
  }
  const version = src[4];
  if (version !== 1) {
    throw new Error(`Unsupported FSAV version: ${version}`);
  }
  const obfLen = src[6] | (src[7] << 8);
  const keyBytes = hexToBytes(decodeKeyHex);

  const payload = src.slice(FSAV_HEADER_BYTES);
  const clampedObf = Math.min(obfLen, payload.byteLength);
  if (clampedObf > 0) {
    applyFsavMaskInPlace(payload, 0, clampedObf, keyBytes);
  }
  return payload.buffer;
}
