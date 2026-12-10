import crypto from 'crypto';
import { liveRobot, pickBotLantern } from '../_lib/bots.js';
import { persistLiveRobot } from '../_lib/seed.js';
import { applyCors, checkRateLimit, cleanId, cleanText, decryptAtRest, encryptAtRest, ensureBotWorld, KEYS, publishLive, redis, redisConfigured, withStore } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });

  // 微光共鸣：同一函数复用，保持 Vercel Hobby 12 函数上限内
  if (req.body?.action === 'echo') {
    const toPlanetId = cleanId(req.body?.toPlanetId);
    const fromPlanetId = cleanId(req.body?.fromPlanetId);
    const lanternId = cleanId(req.body?.lanternId, 48);
    const preview = cleanText(req.body?.preview, 40);
    if (!toPlanetId || !fromPlanetId || toPlanetId === fromPlanetId) {
      return res.status(400).json({ ok: false, error: 'Invalid echo target' });
    }
    if (!redisConfigured()) {
      return res.status(200).json({ ok: true, source: 'bot', echoed: true });
    }
    await withStore(req, res, async () => {
      if (!(await checkRateLimit(req, 30, 'echo'))) {
        return res.status(429).json({ ok: false, error: 'Too many requests' });
      }
      const key = KEYS.inbox(toPlanetId);
      const entry = {
        id: `echo_${crypto.randomBytes(4).toString('hex')}`,
        type: 'echo',
        fromPlanetId,
        lanternId,
        preview,
        at: Date.now()
      };
      await redis.lpush(key, entry);
      await redis.ltrim(key, 0, 29);
      await redis.expire(key, 14 * 86400);
      return res.status(200).json({ ok: true, echoed: true, entry });
    });
    return;
  }

  const fromPlanetId = cleanId(req.body?.fromPlanetId);
  const cleanBody = cleanText(req.body?.text, 140);
  if (!fromPlanetId || !cleanBody) return res.status(400).json({ ok: false, error: 'Missing lantern content' });
  if (!redisConfigured()) {
    const born = liveRobot();
    return res.status(200).json({
      ok: true,
      source: 'bot',
      received: { fromPlanetId: born.planetId, text: born.need, createdAt: Date.now(), live: true }
    });
  }
  await withStore(req, res, async () => {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    if (!(await checkRateLimit(req, 20, 'lantern'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

    const list = (await redis.lrange(KEYS.lanterns, 0, 299)) || [];
    const pool = list.filter((item) => item && item.fromPlanetId && item.fromPlanetId !== fromPlanetId);
    const humanPool = pool.filter((item) => !item.bot);
    const botPool = pool.filter((item) => item.bot);

    let received = null;
    let source = 'bot';
    if (humanPool.length > 0) {
      const picked = humanPool[crypto.randomInt(0, humanPool.length)];
      received = { id: picked.id || '', fromPlanetId: picked.fromPlanetId, text: decryptAtRest(picked.textEnc), createdAt: picked.createdAt };
      source = 'store';
    } else if (botPool.length > 0) {
      const picked = botPool[crypto.randomInt(0, botPool.length)];
      received = { id: picked.id || '', fromPlanetId: picked.fromPlanetId, text: decryptAtRest(picked.textEnc), createdAt: picked.createdAt };
      source = 'bot';
    } else {
      const born = await persistLiveRobot();
      received = born || pickBotLantern(fromPlanetId);
      source = born ? 'live' : 'bot';
    }

    const clientId = cleanId(req.body?.clientId, 24);
    await redis.lpush(KEYS.lanterns, {
      id: `lan_${crypto.randomBytes(4).toString('hex')}`,
      fromPlanetId,
      textEnc: encryptAtRest(cleanBody),
      createdAt: Date.now(),
      bot: false
    });
    await publishLive({ type: 'lantern', fromPlanetId, clientId });
    await redis.ltrim(KEYS.lanterns, 0, 299);

    return res.status(200).json({
      ok: true,
      source,
      received
    });
  });
}
