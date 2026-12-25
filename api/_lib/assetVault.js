import crypto from 'crypto';

// 私有资产内部映射表（仅限服务端按单条 assetRef 精准解析，绝不提供全量枚举接口）
const PRIVATE_ASSET_CATALOG = Object.freeze({
  'struct.pavilion.zen_v1': {
    r2Key: 'structures/pavilion_zen_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'struct.lantern_stone_v1': {
    r2Key: 'structures/lantern_stone_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'struct.teahouse_wood_v1': {
    r2Key: 'structures/teahouse_wood_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'struct.lighthouse_star_v1': {
    r2Key: 'structures/lighthouse_star_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'struct.windmill_mini_v1': {
    r2Key: 'structures/windmill_mini_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'struct.campfire_warm_v1': {
    r2Key: 'structures/campfire_warm_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'struct.dock_boat_v1': {
    r2Key: 'structures/dock_boat_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'struct.windchime_arch_v1': {
    r2Key: 'structures/windchime_arch_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'comp.traveler.cloak_v1': {
    r2Key: 'companions/traveler_cloak_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'companion.traveler_3a_v1': {
    r2Key: 'companions/traveler_3a_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'companion.cat_3a_v1': {
    r2Key: 'companions/cat_3a_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'companion.dog_3a_v1': {
    r2Key: 'companions/dog_3a_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'companion.deer_3a_v1': {
    r2Key: 'companions/deer_3a_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'companion.panda_3a_v1': {
    r2Key: 'companions/panda_3a_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'starter'
  },
  'relic.lantern_jade_v1': {
    r2Key: 'relics/lantern_jade_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'relic'
  },
  'relic.compass_star_v1': {
    r2Key: 'relics/compass_star_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'relic'
  },
  'relic.bell_wind_v1': {
    r2Key: 'relics/bell_wind_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'relic'
  },
  'relic.stone_moon_v1': {
    r2Key: 'relics/stone_moon_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'relic'
  },
  'tex.rock_triplanar_v1': {
    r2Key: 'textures/rock_triplanar_v1.ktx2',
    format: 'ktx2',
    contentType: 'image/ktx2',
    tier: 'biome'
  },
  'tex.moss_triplanar_v1': {
    r2Key: 'textures/moss_triplanar_v1.ktx2',
    format: 'ktx2',
    contentType: 'image/ktx2',
    tier: 'biome'
  },
  // Stage A: Blender 4.5 3A 六边形无限山脉私有资产（KTX2 + Draco + FSAV 混淆流）
  'range.hex.ridge_spire_v1': {
    r2Key: 'range/hex_ridge_spire_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'range'
  },
  'range.hex.canyon_falls_v1': {
    r2Key: 'range/hex_canyon_falls_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'range'
  },
  'range.hex.saddle_cloud_v1': {
    r2Key: 'range/hex_saddle_cloud_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'range'
  },
  'range.kit.cliff_rock_v1': {
    r2Key: 'range/cliff_rock_eastern_kit_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'range'
  },
  'range.kit.tripo_hero_rock_v1': {
    r2Key: 'range/tripo_hero_rock_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'range'
  },
  'range.poi.cliff_pavilion_v1': {
    r2Key: 'range/poi_cliff_pavilion_3a_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'range'
  },
  'range.poi.tripo_pavilion_v1': {
    r2Key: 'range/tripo_pavilion_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'range'
  },
  'range.poi.cloud_bridge_v1': {
    r2Key: 'range/poi_cloud_bridge_3a_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'range'
  },
  'range.poi.living_vine_bridge_v1': {
    r2Key: 'range/living_vine_bridge_v1.glb',
    format: 'glb-draco',
    contentType: 'model/gltf-binary',
    tier: 'range'
  },
  // Stage 1: 真实星表（HYG 肉眼/近邻恒星 + Gaia 银河盘/银核采样，紧凑二进制 .fstar v1 + FSAV 混淆流）
  'cosmos.hyg_naked_eye_v1': {
    r2Key: 'cosmos/hyg_naked_eye_v1.fstar',
    format: 'fstar-v1',
    contentType: 'application/octet-stream',
    tier: 'cosmos'
  },
  'cosmos.gaia_milkyway_v1': {
    r2Key: 'cosmos/gaia_milkyway_v1.fstar',
    format: 'fstar-v1',
    contentType: 'application/octet-stream',
    tier: 'cosmos'
  }
});

export const FSAV_MAGIC = new Uint8Array([0x46, 0x53, 0x41, 0x56]); // "FSAV"
export const FSAV_HEADER_BYTES = 16;
export const FSAV_MAX_OBFUSCATE_BYTES = 4096;
export const DEFAULT_ASSET_TOKEN_TTL_SEC = 90;
export const MAX_SIGN_BATCH_SIZE = 16;

function getAssetSecret(secretOverride) {
  if (secretOverride) return String(secretOverride);
  const isProd = process.env.VERCEL_ENV === 'production' || process.env.CF_WORKER_ENV === 'production';
  const secret = process.env.FUSHAN_ASSET_SECRET || process.env.FUSHAN_SESSION_SECRET || (isProd ? '' : 'dev_asset_secret_change_me');
  if (isProd && !secret) throw new Error('Missing FUSHAN_ASSET_SECRET / FUSHAN_SESSION_SECRET in production');
  return secret;
}

function toBase64Url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const normalized = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

export function resolvePrivateAsset(assetRef) {
  const key = String(assetRef || '').trim();
  if (!key || !Object.prototype.hasOwnProperty.call(PRIVATE_ASSET_CATALOG, key)) return null;
  return { assetRef: key, ...PRIVATE_ASSET_CATALOG[key] };
}

export function isAllowedAssetOrigin(origin, configuredOrigin = '') {
  const raw = String(origin || '').trim().replace(/\/+$/, '');
  if (!raw) return false;
  const allowList = new Set([
    'https://mountain.flowupx.io',
    'https://flowupx.io'
  ]);
  if (configuredOrigin && configuredOrigin !== '*') {
    for (const part of String(configuredOrigin).split(',')) {
      const cleaned = part.trim().replace(/\/+$/, '');
      if (cleaned) allowList.add(cleaned);
    }
  }
  if (allowList.has(raw)) return true;
  // 本地开发与 Vercel 预览域放行
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(raw)) return true;
  if (/^https:\/\/solitary-mountain-vercel[a-z0-9-]*\.vercel\.app$/.test(raw)) return true;
  return false;
}

export function deriveFsavKeyBytes(nonceHex, secretOverride) {
  const secret = getAssetSecret(secretOverride);
  return crypto.createHmac('sha256', secret).update(`fsav-key:${nonceHex}`).digest().subarray(0, 16);
}

export function signAssetGrant({
  assetRef,
  planetId = '',
  ownerHash = '',
  origin = '',
  ttlSec = DEFAULT_ASSET_TOKEN_TTL_SEC,
  secret
}) {
  const meta = resolvePrivateAsset(assetRef);
  if (!meta) return null;

  const signingSecret = getAssetSecret(secret);
  const now = Date.now();
  const exp = now + Math.max(15, Math.min(300, Number(ttlSec) || DEFAULT_ASSET_TOKEN_TTL_SEC)) * 1000;
  const nonceHex = crypto.randomBytes(8).toString('hex');
  const payload = {
    a: meta.assetRef,
    p: String(planetId || '').slice(0, 48),
    o: String(ownerHash || '').slice(0, 24),
    or: String(origin || '').replace(/\/+$/, '').slice(0, 120),
    n: nonceHex,
    e: exp
  };

  const bodyB64 = toBase64Url(JSON.stringify(payload));
  const sig = toBase64Url(crypto.createHmac('sha256', signingSecret).update(bodyB64).digest());
  const token = `${bodyB64}.${sig}`;
  const decodeKey = deriveFsavKeyBytes(nonceHex, signingSecret).toString('hex');

  return {
    token,
    decodeKey,
    expiresAt: exp,
    format: meta.format,
    r2Key: meta.r2Key
  };
}

export function verifyAssetGrant(token, { origin = '', secret, now = Date.now() } = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return { ok: false, error: 'Malformed token' };
  const [bodyB64, sigB64] = parts;
  if (!bodyB64 || !sigB64) return { ok: false, error: 'Malformed token' };

  const signingSecret = getAssetSecret(secret);
  const expectedSig = toBase64Url(crypto.createHmac('sha256', signingSecret).update(bodyB64).digest());
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: 'Invalid token signature' };
  }

  let payload;
  try {
    payload = JSON.parse(fromBase64Url(bodyB64).toString('utf8'));
  } catch {
    return { ok: false, error: 'Corrupt token payload' };
  }

  if (!payload?.e || now > Number(payload.e)) {
    return { ok: false, error: 'Token expired' };
  }
  const meta = resolvePrivateAsset(payload.a);
  if (!meta) {
    return { ok: false, error: 'Unknown asset' };
  }
  const boundOrigin = String(payload.or || '').replace(/\/+$/, '');
  const reqOrigin = String(origin || '').replace(/\/+$/, '');
  if (boundOrigin && reqOrigin && boundOrigin !== reqOrigin) {
    return { ok: false, error: 'Origin mismatch' };
  }

  const decodeKeyBytes = deriveFsavKeyBytes(String(payload.n || ''), signingSecret);
  return {
    ok: true,
    meta,
    nonceHex: String(payload.n || ''),
    decodeKeyBytes,
    expiresAt: Number(payload.e),
    planetId: String(payload.p || '')
  };
}

// 轻量流式头部混淆（16字节 FSAV 头 + 前 4KB 关键结构区 PRNG-XOR 掩码）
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

export function encodeFsavEnvelope(rawBytes, nonceHex, decodeKeyBytes) {
  const src = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
  const obfLen = Math.min(FSAV_MAX_OBFUSCATE_BYTES, src.byteLength);
  const out = new Uint8Array(FSAV_HEADER_BYTES + src.byteLength);
  out.set(FSAV_MAGIC, 0);
  out[4] = 1; // version
  out[5] = 1; // flags: header-xor
  out[6] = obfLen & 0xff;
  out[7] = (obfLen >>> 8) & 0xff;

  const nonceBuf = Buffer.from(String(nonceHex || '').padEnd(16, '0').slice(0, 16), 'hex');
  out.set(nonceBuf.subarray(0, 8), 8);
  out.set(src, FSAV_HEADER_BYTES);

  if (obfLen > 0) {
    applyFsavMaskInPlace(out, FSAV_HEADER_BYTES, obfLen, decodeKeyBytes);
  }
  return out;
}

export function decodeFsavEnvelope(encodedBytes, decodeKeyHex) {
  const buf = encodedBytes instanceof Uint8Array ? encodedBytes : new Uint8Array(encodedBytes);
  if (buf.byteLength < FSAV_HEADER_BYTES) throw new Error('FSAV buffer too small');
  for (let i = 0; i < 4; i++) {
    if (buf[i] !== FSAV_MAGIC[i]) throw new Error('Invalid FSAV magic');
  }
  const version = buf[4];
  if (version !== 1) throw new Error(`Unsupported FSAV version: ${version}`);
  const obfLen = buf[6] | (buf[7] << 8);
  const payload = buf.slice(FSAV_HEADER_BYTES);
  const keyBytes = Buffer.from(String(decodeKeyHex || ''), 'hex');
  if (keyBytes.length !== 16) throw new Error('Invalid FSAV decodeKey');
  const clampedObf = Math.min(obfLen, payload.byteLength);
  if (clampedObf > 0) {
    applyFsavMaskInPlace(payload, 0, clampedObf, keyBytes);
  }
  return payload;
}
