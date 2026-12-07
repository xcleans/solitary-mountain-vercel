import crypto from 'crypto';
import { Redis } from '@upstash/redis';

export const EXILE_DAYS = Number(process.env.EXILE_DAYS || 90);
export const EXILE_MS = EXILE_DAYS * 24 * 3600 * 1000;

const MASTER_KEY_HEX = process.env.FUSHAN_MASTER_KEY || '0'.repeat(64);
const SESSION_SECRET = process.env.FUSHAN_SESSION_SECRET || 'dev_session_secret_change_me';
const MASTER_KEY = Buffer.from(MASTER_KEY_HEX.slice(0, 64).padEnd(64, '0'), 'hex');

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';

export function redisConfigured() {
  return Boolean(REDIS_URL && REDIS_TOKEN);
}

export const redis = new Redis({
  url: REDIS_URL || 'https://unused.upstash.io',
  token: REDIS_TOKEN || 'unused'
});

export function cleanId(value, max = 32) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

export function cleanText(value, max) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

export async function withStore(req, res, handler, bot) {
  if (applyCors(req, res)) return;
  if (!redisConfigured()) {
    if (bot) return bot();
    return res.status(503).json({ ok: false, error: 'Store unavailable' });
  }
  try {
    await handler();
  } catch {
    if (!res.writableEnded) res.status(503).json({ ok: false, error: 'Store unavailable' });
  }
}

export const KEYS = {
  planet: (id) => `fushan:planet:${id}`,
  owner: (hash) => `fushan:owner:${hash}`,
  planetsIndex: 'fushan:planets:index',
  exiledIndex: 'fushan:exiled:index',
  activeIndex: 'fushan:active:index',
  robotIndex: 'fushan:robots:index',
  lanterns: 'fushan:lanterns',
  visitors: (seed) => `fushan:visitors:${seed}`,
  twinPulse: (seed) => `fushan:twin:${seed}`,
  live: 'fushan:live',
  rate: (digest) => `fushan:rl:${digest}`,
  seeded: 'fushan:init:seeded'
};

export function encryptAtRest(plainText) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', MASTER_KEY, iv);
  const enc = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}.${tag.toString('hex')}.${enc.toString('hex')}`;
}

export function decryptAtRest(payload) {
  try {
    const [ivHex, tagHex, encHex] = String(payload || '').split('.');
    if (!ivHex || !tagHex || !encHex) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', MASTER_KEY, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

export function signSessionToken(ownerHash) {
  const exp = Date.now() + 30 * 24 * 3600 * 1000;
  const body = `${ownerHash}.${exp}`;
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('hex');
  return `${body}.${sig}`;
}

export function verifySessionToken(token) {
  const [ownerHash, expStr, sig] = String(token || '').split('.');
  if (!ownerHash || !expStr || !sig || Date.now() > Number(expStr)) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(`${ownerHash}.${expStr}`).digest('hex');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  return crypto.timingSafeEqual(a, b) ? ownerHash : null;
}

export function applyCors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true;
  }
  return false;
}

export async function checkRateLimit(req, limit = 60) {
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!redisUrl || !redisToken) return true;
  const rawIp = String(req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
  const digest = crypto.createHmac('sha256', SESSION_SECRET).update(rawIp).digest('hex').slice(0, 16);
  const key = KEYS.rate(digest);
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, 60);
  return count <= limit;
}

export async function publishLive(event) {
  if (!redisConfigured()) return;
  const item = {
    id: crypto.randomBytes(4).toString('hex'),
    at: Date.now(),
    ...event
  };
  await redis.lpush(KEYS.live, item);
  await redis.ltrim(KEYS.live, 0, 199);
}

export async function recordVisit(seed, fromPlanetId, clientId = '') {
  const seedKey = cleanId(seed);
  const from = cleanId(fromPlanetId);
  if (!seedKey || !from) return [];
  const at = Date.now();
  await redis.lpush(KEYS.visitors(seedKey), { fromPlanetId: from, at });
  await redis.ltrim(KEYS.visitors(seedKey), 0, 6);
  await publishLive({ type: 'visit', fromPlanetId: from, seed: seedKey, clientId: cleanId(clientId, 24) });
  return (await redis.lrange(KEYS.visitors(seedKey), 0, 6)) || [];
}

export async function pushPulse(seed, pulse) {
  const seedKey = cleanId(seed);
  if (!seedKey) return [];
  await redis.lpush(KEYS.twinPulse(seedKey), pulse);
  await redis.ltrim(KEYS.twinPulse(seedKey), 0, 19);
  await publishLive({ type: 'meteor', fromPlanetId: pulse.fromPlanetId, seed: seedKey, clientId: cleanId(pulse.clientId, 24) });
  return (await redis.lrange(KEYS.twinPulse(seedKey), 0, 19)) || [];
}

export async function ensureBotWorld() {
  const marker = await redis.get(KEYS.seeded);
  if (marker === 'world-v2') return;
}

export async function ensureSeeded() {
  await ensureBotWorld();
}

export async function runExileSweep() {
  const ids = (await redis.smembers(KEYS.activeIndex)) || [];
  const now = Date.now();
  let exiledCount = 0;

  for (const id of ids) {
    const p = await redis.get(KEYS.planet(id));
    if (!p || p.exiled) continue;
    if (now - (p.lastSeenAt || 0) >= EXILE_MS) {
      p.exiled = true;
      p.exiledAt = now;
      if (!Array.isArray(p.relics) || p.relics.length === 0) {
        p.relics = [
          {
            id: `relic_${crypto.randomBytes(4).toString('hex')}`,
            name: '凝结岁物结晶',
            noteEnc: encryptAtRest('这座浮山曾静静陪伴过某段远去的时光。'),
            claimed: false
          }
        ];
      }
      await Promise.all([
        redis.set(KEYS.planet(id), p),
        redis.sadd(KEYS.exiledIndex, id),
        redis.srem(KEYS.activeIndex, id)
      ]);
      exiledCount += 1;
    }
  }
  return exiledCount;
}
