import crypto from 'crypto';
import { checkRateLimit, cleanId, cleanText, decryptAtRest, encryptAtRest, ensureSeeded, KEYS, redis, withStore } from '../_lib/vault.js';

export default async function handler(req, res) {
  await withStore(req, res, async () => {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    if (!(await checkRateLimit(req, 20))) return res.status(429).json({ ok: false, error: 'Too many requests' });

    const fromPlanetId = cleanId(req.body?.fromPlanetId);
    const cleanBody = cleanText(req.body?.text, 140);
    if (!fromPlanetId || !cleanBody) return res.status(400).json({ ok: false, error: 'Missing lantern content' });

    await ensureSeeded();
    const list = (await redis.lrange(KEYS.lanterns, 0, 299)) || [];
    const pool = list.filter((item) => item && item.fromPlanetId && item.fromPlanetId !== fromPlanetId);
    const picked = pool.length ? pool[crypto.randomInt(0, pool.length)] : null;

    await redis.lpush(KEYS.lanterns, {
      id: `lan_${crypto.randomBytes(4).toString('hex')}`,
      fromPlanetId,
      textEnc: encryptAtRest(cleanBody),
      createdAt: Date.now()
    });
    await redis.ltrim(KEYS.lanterns, 0, 299);

    return res.status(200).json({
      ok: true,
      received: picked
        ? { fromPlanetId: picked.fromPlanetId, text: decryptAtRest(picked.textEnc), createdAt: picked.createdAt }
        : null
    });
  });
}
