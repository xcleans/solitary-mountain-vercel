import { applyCors, checkRateLimit, KEYS, redis, verifySessionToken } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  if (!(await checkRateLimit(req))) return res.status(429).json({ ok: false, error: 'Too many requests' });

  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const ownerHash = verifySessionToken(token);
  if (!ownerHash) return res.status(401).json({ ok: false, error: 'Invalid sessionToken' });

  const planetId = await redis.get(KEYS.owner(ownerHash));
  if (!planetId) return res.status(404).json({ ok: false, error: 'Planet not found' });

  const planet = await redis.get(KEYS.planet(planetId));
  if (!planet) return res.status(404).json({ ok: false, error: 'Planet not found' });

  planet.lastSeenAt = Date.now();
  planet.exiled = false;
  if (req.body?.encryptedSnapshot) planet.encryptedSnapshot = String(req.body.encryptedSnapshot);

  await Promise.all([
    redis.set(KEYS.planet(planetId), planet),
    redis.srem(KEYS.exiledIndex, planetId)
  ]);

  return res.status(200).json({ ok: true, lastSeenAt: planet.lastSeenAt });
}
