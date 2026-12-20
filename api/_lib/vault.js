import crypto from 'crypto';
import { Redis } from '@upstash/redis';

export const EXILE_DAYS = Number(process.env.EXILE_DAYS || 90);
export const EXILE_MS = EXILE_DAYS * 24 * 3600 * 1000;

function getMasterKey() {
  const isProd = process.env.VERCEL_ENV === 'production' || process.env.CF_WORKER_ENV === 'production';
  const hex = process.env.FUSHAN_MASTER_KEY || (isProd ? '' : '0'.repeat(64));
  if (isProd && !hex) throw new Error('Missing required FUSHAN_MASTER_KEY in production');
  return Buffer.from(hex.slice(0, 64).padEnd(64, '0'), 'hex');
}

function getSessionSecret() {
  const isProd = process.env.VERCEL_ENV === 'production' || process.env.CF_WORKER_ENV === 'production';
  const secret = process.env.FUSHAN_SESSION_SECRET || (isProd ? '' : 'dev_session_secret_change_me');
  if (isProd && !secret) throw new Error('Missing required FUSHAN_SESSION_SECRET in production');
  return secret;
}

export function redisConfigured() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
  return Boolean(url && token);
}

let cachedRedisKey = '';
let cachedRedisClient = null;
function getRedisClient() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || 'https://unused.upstash.io';
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || 'unused';
  const key = `${url}|${token}`;
  if (!cachedRedisClient || cachedRedisKey !== key) {
    cachedRedisKey = key;
    cachedRedisClient = new Redis({ url, token });
  }
  return cachedRedisClient;
}

export const redis = new Proxy({}, {
  get(_target, prop) {
    const client = getRedisClient();
    const val = client[prop];
    return typeof val === 'function' ? val.bind(client) : val;
  }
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
  worldBlueprint: (id) => `fushan:world:bp:${id}`,
  worldOps: (id) => `fushan:world:ops:${id}`,
  planetsIndex: 'fushan:planets:index',
  exiledIndex: 'fushan:exiled:index',
  emptyExiledIndex: 'fushan:exiled:empty',
  activeIndex: 'fushan:active:index',
  robotIndex: 'fushan:robots:index',
  lanterns: 'fushan:lanterns',
  inbox: (id) => `fushan:inbox:${id}`,
  visitors: (seed) => `fushan:visitors:${seed}`,
  twinPulse: (seed) => `fushan:twin:${seed}`,
  live: 'fushan:live',
  rate: (digest) => `fushan:rl:${digest}`,
  seeded: 'fushan:init:seeded'
};

export function encryptAtRest(plainText) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getMasterKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}.${tag.toString('hex')}.${enc.toString('hex')}`;
}

export function decryptAtRest(payload) {
  try {
    const [ivHex, tagHex, encHex] = String(payload || '').split('.');
    if (!ivHex || !tagHex || !encHex) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', getMasterKey(), Buffer.from(ivHex, 'hex'));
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
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('hex');
  return `${body}.${sig}`;
}

export function verifySessionToken(token) {
  const [ownerHash, expStr, sig] = String(token || '').split('.');
  if (!ownerHash || !expStr || !sig || Date.now() > Number(expStr)) return null;
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(`${ownerHash}.${expStr}`).digest('hex');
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

export async function checkRateLimit(req, limit = 60, bucket = 'default') {
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!redisUrl || !redisToken) return true;
  const rawIp = String(req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
  const digest = crypto.createHmac('sha256', getSessionSecret()).update(rawIp).digest('hex').slice(0, 16);
  const safeBucket = cleanId(bucket, 24) || 'default';
  const key = KEYS.rate(`${safeBucket}:${digest}`);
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
  const key = KEYS.visitors(seedKey);
  const existing = (await redis.lrange(key, 0, 14)) || [];
  const deduped = existing.filter((item) => item && item.fromPlanetId && item.fromPlanetId !== from);
  const next = [{ fromPlanetId: from, at }, ...deduped].slice(0, 7);
  await redis.del(key);
  if (next.length) await redis.rpush(key, ...next);
  await publishLive({ type: 'visit', fromPlanetId: from, seed: seedKey, clientId: cleanId(clientId, 24) });
  return next;
}

export async function pushPulse(seed, pulse) {
  const seedKey = cleanId(seed);
  if (!seedKey) return [];
  await redis.lpush(KEYS.twinPulse(seedKey), pulse);
  await redis.ltrim(KEYS.twinPulse(seedKey), 0, 19);
  await publishLive({ type: 'meteor', fromPlanetId: pulse.fromPlanetId, seed: seedKey, clientId: cleanId(pulse.clientId, 24) });
  return (await redis.lrange(KEYS.twinPulse(seedKey), 0, 19)) || [];
}

export const RELIC_POOL = [
  { id: 'relic_amber_bottle', kind: 'amber_bottle', name: '琥珀星尘瓶', note: '若有人穿过光缝来到这里，请替我听一场秋风。' },
  { id: 'relic_chrono_watch', kind: 'chrono_watch', name: '逆熵怀表残片', note: '时间在这里停在了第 28 个黄昏。' },
  { id: 'relic_wind_chime', kind: 'wind_chime', name: '松风风铃骨', note: '山顶起雾的那天，我把焦虑留在云海里了。' },
  { id: 'relic_snow_seal', kind: 'snow_seal', name: '初雪琉璃印', note: '愿下一位拾得它的旅人，今夜好眠。' },
  { id: 'relic_stone_lantern', kind: 'stone_lantern', name: '旧夜石灯笼', note: '灯芯不灭，只是等一个愿意停下脚步的人。' },
  { id: 'relic_cloud_arch', kind: 'arch', name: '云海残拱石门', note: '跨过这道半截石门，云端便不再有界限。' },
  { id: 'relic_star_monolith', kind: 'monolith', name: '旧日星图碑', note: '碑文刻着一颗旧星的坐标，如今归于寂静。' },
  { id: 'relic_pine_bonsai', kind: 'bonsai', name: '星尘古松枝', note: '在风最硬的崖边活下来，才懂柔软的分量。' },
  { id: 'relic_paper_boat', kind: 'paper_boat', name: '折纸星舟', note: '折纸时没想远方，却顺着星风漂到了这里。' },
  { id: 'relic_hourglass', kind: 'hourglass', name: '倒流沙漏', note: '沙粒往回走的时候，连遗憾也变得轻盈。' },
  { id: 'relic_moon_crescent', kind: 'crescent', name: '碎月弯钩', note: '缺了一角也无妨，刚好勾住今晚的星光。' },
  { id: 'relic_wish_bell', kind: 'bell', name: '远山祈愿钟', note: '轻敲一下就好，回声会慢慢传回心底。' }
];

export function getRelicSpawnConfig(override = {}) {
  const chance = override.irregularChance ?? process.env.FUSHAN_RELIC_IRREGULAR_CHANCE;
  const interval = override.minIntervalMs ?? process.env.FUSHAN_RELIC_SPAWN_INTERVAL_MS;
  const maxActive = override.maxActiveRelics ?? process.env.FUSHAN_RELIC_MAX_PER_PLANET;
  const num = (v, fallback) => {
    const n = Number(v);
    return v === undefined || v === null || v === '' || !Number.isFinite(n) ? fallback : n;
  };
  return {
    irregularChance: Math.min(1, Math.max(0, num(chance, 0.24))),
    minIntervalMs: Math.max(5000, num(interval, 60000)),
    maxActiveRelics: Math.min(8, Math.max(1, num(maxActive, 4)))
  };
}

export function spawnConfigFromQuery(query = {}) {
  const override = {};
  if (query.chance !== undefined && query.chance !== '') override.irregularChance = Number(query.chance);
  if (query.intervalMs !== undefined && query.intervalMs !== '') override.minIntervalMs = Number(query.intervalMs);
  if (query.max !== undefined && query.max !== '') override.maxActiveRelics = Number(query.max);
  return getRelicSpawnConfig(override);
}

export function maybeSpawnIrregularRelic(planet, now = Date.now(), override = {}) {
  if (!planet || !planet.exiled) return false;
  if (!Array.isArray(planet.relics)) planet.relics = [];
  const cfg = getRelicSpawnConfig(override);
  const unclaimed = planet.relics.filter((relic) => !relic.claimed);
  if (unclaimed.length >= cfg.maxActiveRelics) return false;
  const lastAt = Number(planet.lastIrregularSpawnAt || 0);
  if (lastAt && now - lastAt < cfg.minIntervalMs) return false;
  if (Math.random() > cfg.irregularChance) return false;

  const usedKinds = new Set(unclaimed.map((relic) => relic.kind).filter(Boolean));
  const candidates = RELIC_POOL.filter((item) => !usedKinds.has(item.kind));
  const pool = candidates.length ? candidates : RELIC_POOL;
  const picked = pool[crypto.randomInt(0, pool.length)];
  planet.relics.push({
    id: `${picked.id}_${crypto.randomBytes(2).toString('hex')}`,
    kind: picked.kind,
    name: picked.name,
    noteEnc: encryptAtRest(picked.note),
    claimed: false,
    irregular: true,
    spawnedAt: now
  });
  planet.lastIrregularSpawnAt = now;
  return true;
}

export function publicRelic(relic) {
  const byName = RELIC_POOL.find((item) => item.name === relic.name);
  return {
    id: relic.id,
    kind: relic.kind || byName?.kind || 'amber_bottle',
    name: relic.name,
    note: decryptAtRest(relic.noteEnc)
  };
}

export async function ensureBotWorld() {}

export async function ensureSeeded() {}

export async function runExileSweep() {
  const ids = (await redis.smembers(KEYS.activeIndex)) || [];
  if (!ids.length) return 0;
  const now = Date.now();
  let exiledCount = 0;

  const CHUNK_SIZE = 100;
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const chunk = ids.slice(i, i + CHUNK_SIZE);
    const planets = (await redis.mget(...chunk.map((id) => KEYS.planet(id)))) || [];
    for (let j = 0; j < chunk.length; j++) {
      const id = chunk[j];
      const p = planets[j];
      if (!p || p.exiled) continue;
      if (now - (p.lastSeenAt || 0) >= EXILE_MS) {
        p.exiled = true;
        p.exiledAt = now;
        if (!Array.isArray(p.relics) || p.relics.length === 0) {
          p.relics = [
            {
              id: `relic_${crypto.randomBytes(4).toString('hex')}`,
              kind: 'amber_bottle',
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
  }
  return exiledCount;
}
