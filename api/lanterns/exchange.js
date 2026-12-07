import crypto from 'crypto';
import { liveRobot, pickBotLantern } from '../_lib/bots.js';
import { persistLiveRobot } from '../_lib/seed.js';
import { applyCors, checkRateLimit, cleanId, cleanText, decryptAtRest, encryptAtRest, ensureBotWorld, KEYS, publishLive, redis, redisConfigured, withStore } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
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
    if (!(await checkRateLimit(req, 20))) return res.status(429).json({ ok: false, error: 'Too many requests' });

    await ensureBotWorld();
    const born = await persistLiveRobot();
    const list = (await redis.lrange(KEYS.lanterns, 0, 299)) || [];
    const pool = list.filter((item) => item && item.fromPlanetId && item.fromPlanetId !== fromPlanetId);
    const picked = pool.length ? pool[crypto.randomInt(0, pool.length)] : null;
    const received = born || (picked
      ? { fromPlanetId: picked.fromPlanetId, text: decryptAtRest(picked.textEnc), createdAt: picked.createdAt }
      : pickBotLantern(fromPlanetId));

    const clientId = cleanId(req.body?.clientId, 24);
    await redis.lpush(KEYS.lanterns, {
      id: `lan_${crypto.randomBytes(4).toString('hex')}`,
      fromPlanetId,
      textEnc: encryptAtRest(cleanBody),
      createdAt: Date.now()
    });
    await publishLive({ type: 'lantern', fromPlanetId, text: cleanBody, clientId });
    await redis.ltrim(KEYS.lanterns, 0, 299);

    return res.status(200).json({
      ok: true,
      source: born ? 'live' : picked ? 'store' : 'bot',
      received
    });
  });
}
