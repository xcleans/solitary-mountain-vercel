import crypto from 'crypto';
import { applyCors, checkRateLimit, decryptAtRest, encryptAtRest, ensureSeeded, KEYS, redis } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  if (!(await checkRateLimit(req))) return res.status(429).json({ ok: false, error: 'Too many requests' });

  const { fromPlanetId, text } = req.body || {};
  const cleanText = String(text || '').trim().slice(0, 140);
  if (!fromPlanetId || !cleanText) return res.status(400).json({ ok: false, error: 'Missing lantern content' });

  await ensureSeeded();
  const list = (await redis.lrange(KEYS.lanterns, 0, 299)) || [];
  const pool = list.filter((l) => l && l.fromPlanetId !== fromPlanetId);
  const picked = pool.length ? pool[crypto.randomInt(0, pool.length)] : list[0];

  await redis.lpush(KEYS.lanterns, {
    id: `lan_${crypto.randomBytes(4).toString('hex')}`,
    fromPlanetId: String(fromPlanetId).slice(0, 32),
    textEnc: encryptAtRest(cleanText),
    createdAt: Date.now()
  });
  await redis.ltrim(KEYS.lanterns, 0, 299);

  return res.status(200).json({
    ok: true,
    received: picked
      ? { fromPlanetId: picked.fromPlanetId, text: decryptAtRest(picked.textEnc), createdAt: picked.createdAt }
      : null
  });
}
