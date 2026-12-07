import crypto from 'crypto';
import { Redis } from '@upstash/redis';
import { BOT_LANTERNS, BOT_PLANETS, storedBotPlanet } from './bots.js';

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
  lanterns: 'fushan:lanterns',
  visitors: (seed) => `fushan:visitors:${seed}`,
  twinPulse: (seed) => `fushan:twin:${seed}`,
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

export async function recordVisit(seed, fromPlanetId) {
  const seedKey = cleanId(seed);
  const from = cleanId(fromPlanetId);
  if (!seedKey || !from) return [];
  await redis.lpush(KEYS.visitors(seedKey), { fromPlanetId: from, at: Date.now() });
  await redis.ltrim(KEYS.visitors(seedKey), 0, 6);
  return (await redis.lrange(KEYS.visitors(seedKey), 0, 6)) || [];
}

export async function pushPulse(seed, pulse) {
  const seedKey = cleanId(seed);
  if (!seedKey) return [];
  await redis.lpush(KEYS.twinPulse(seedKey), pulse);
  await redis.ltrim(KEYS.twinPulse(seedKey), 0, 19);
  return (await redis.lrange(KEYS.twinPulse(seedKey), 0, 19)) || [];
}

const REVIVE_MS = 6 * 3600 * 1000;

function sealPlanet(bot, now) {
  const planet = storedBotPlanet(bot, now);
  planet.relics = planet.relics.map((relic) => ({
    id: relic.id,
    name: relic.name,
    noteEnc: encryptAtRest(relic.note),
    claimed: false
  }));
  return planet;
}

export async function ensureBotWorld() {
  await ensureSeeded();
  const now = Date.now();
  for (const bot of BOT_PLANETS) {
    let planet = await redis.get(KEYS.planet(bot.planetId));
    if (!planet) {
      planet = sealPlanet(bot, now);
      await Promise.all([
        redis.set(KEYS.planet(bot.planetId), planet),
        redis.sadd(KEYS.planetsIndex, bot.planetId),
        redis.sadd(KEYS.exiledIndex, bot.planetId)
      ]);
      continue;
    }
    if (!String(planet.ownerHash || '').startsWith('bot:')) continue;
    let changed = false;
    for (const relic of planet.relics || []) {
      if (relic.claimed && now - (relic.claimedAt || 0) > REVIVE_MS) {
        relic.claimed = false;
        delete relic.claimedAt;
        changed = true;
      }
    }
    if (changed) await redis.set(KEYS.planet(bot.planetId), planet);
  }

  const list = (await redis.lrange(KEYS.lanterns, 0, 299)) || [];
  if (list.length >= BOT_LANTERNS.length) return;
  const present = new Set(list.map((item) => `${item?.fromPlanetId}|${decryptAtRest(item?.textEnc)}`));
  for (const lantern of BOT_LANTERNS) {
    const key = `${lantern.fromPlanetId}|${lantern.text}`;
    if (present.has(key)) continue;
    await redis.lpush(KEYS.lanterns, {
      id: `lan_bot_${crypto.randomBytes(3).toString('hex')}`,
      fromPlanetId: lantern.fromPlanetId,
      textEnc: encryptAtRest(lantern.text),
      createdAt: now - 3600 * 1000,
      bot: true
    });
  }
  await redis.ltrim(KEYS.lanterns, 0, 299);
}

export async function ensureSeeded() {
  if (await redis.get(KEYS.seeded)) return;
  const locked = await redis.set('fushan:init:lock', '1', { nx: true, ex: 30 });
  if (!locked) return;
  if (await redis.get(KEYS.seeded)) return;

  const now = Date.now();
  const writes = [];
  for (const bot of BOT_PLANETS) {
    const planet = sealPlanet(bot, now);
    writes.push(redis.set(KEYS.planet(bot.planetId), planet));
    writes.push(redis.sadd(KEYS.planetsIndex, bot.planetId));
    writes.push(redis.sadd(KEYS.exiledIndex, bot.planetId));
  }
  for (const lantern of BOT_LANTERNS) {
    writes.push(redis.lpush(KEYS.lanterns, {
      id: `lan_bot_${crypto.randomBytes(3).toString('hex')}`,
      fromPlanetId: lantern.fromPlanetId,
      textEnc: encryptAtRest(lantern.text),
      createdAt: now - 3600 * 1000,
      bot: true
    }));
  }
  writes.push(redis.set(KEYS.seeded, 'bots-v1'));
  await Promise.all(writes);
}

export async function runExileSweep() {
  const ids = (await redis.smembers(KEYS.planetsIndex)) || [];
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
        redis.sadd(KEYS.exiledIndex, id)
      ]);
      exiledCount += 1;
    }
  }
  return exiledCount;
}
