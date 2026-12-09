import { checkRateLimit, cleanText, KEYS, redis, verifySessionToken, withStore } from '../_lib/vault.js';

export default async function handler(req, res) {
  await withStore(req, res, async () => {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    if (!(await checkRateLimit(req, 30, 'sync'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const ownerHash = verifySessionToken(token);
    if (!ownerHash) return res.status(401).json({ ok: false, error: 'Invalid sessionToken' });

    const planetId = await redis.get(KEYS.owner(ownerHash));
    if (!planetId) return res.status(404).json({ ok: false, error: 'Planet not found' });
    const planet = await redis.get(KEYS.planet(planetId));
    if (!planet) return res.status(404).json({ ok: false, error: 'Planet not found' });

    planet.lastSeenAt = Date.now();
    planet.exiled = false;
    const snapshot = cleanText(req.body?.encryptedSnapshot, 64000);
    if (snapshot) planet.encryptedSnapshot = snapshot;

    await Promise.all([
      redis.set(KEYS.planet(planetId), planet),
      redis.srem(KEYS.exiledIndex, planetId),
      redis.sadd(KEYS.activeIndex, planetId)
    ]);

    return res.status(200).json({ ok: true, lastSeenAt: planet.lastSeenAt });
  });
}
