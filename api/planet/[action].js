import { checkRateLimit, cleanId, cleanText, KEYS, redis, signSessionToken, verifySessionToken, withStore } from '../_lib/vault.js';

export default async function handler(req, res) {
  const action = String(req.query?.action || '').trim().toLowerCase();

  if (action === 'bind') {
    return await withStore(req, res, async () => {
      if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
      if (!(await checkRateLimit(req, 20, 'bind'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

      const ownerHash = cleanText(req.body?.ownerHash, 128).toLowerCase();
      if (!/^[a-f0-9]{32,128}$/.test(ownerHash)) return res.status(400).json({ ok: false, error: 'Invalid ownerHash' });
      const snapshot = cleanText(req.body?.encryptedSnapshot, 64000);

      const now = Date.now();
      const existingId = await redis.get(KEYS.owner(ownerHash));
      if (existingId) {
        const existing = await redis.get(KEYS.planet(existingId));
        if (existing) {
          existing.lastSeenAt = now;
          existing.exiled = false;
          if (snapshot) existing.encryptedSnapshot = snapshot;
          await Promise.all([
            redis.set(KEYS.planet(existingId), existing),
            redis.srem(KEYS.exiledIndex, existingId),
            redis.sadd(KEYS.activeIndex, existingId)
          ]);
          return res.status(200).json({
            ok: true,
            restored: true,
            planetId: existing.planetId,
            seed: existing.seed,
            encryptedSnapshot: existing.encryptedSnapshot,
            sessionToken: signSessionToken(ownerHash)
          });
        }
      }

      const planetId = cleanId(req.body?.planetId);
      if (!planetId) return res.status(404).json({ ok: false, error: '未在云端找到该灵魂星匙对应的浮山' });
      const occupied = await redis.get(KEYS.planet(planetId));
      if (occupied && occupied.ownerHash && occupied.ownerHash !== ownerHash) {
        return res.status(409).json({ ok: false, error: 'Planet ID already bound' });
      }
      const planet = {
        planetId,
        seed: Number(req.body?.seed) || 0,
        ownerHash,
        exiled: false,
        lastSeenAt: now,
        encryptedSnapshot: snapshot,
        relics: []
      };

      await Promise.all([
        redis.set(KEYS.planet(planetId), planet),
        redis.set(KEYS.owner(ownerHash), planetId),
        redis.sadd(KEYS.planetsIndex, planetId),
        redis.sadd(KEYS.activeIndex, planetId)
      ]);

      return res.status(200).json({ ok: true, restored: false, planetId, sessionToken: signSessionToken(ownerHash) });
    });
  }

  if (action === 'sync') {
    return await withStore(req, res, async () => {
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

  return res.status(404).json({ ok: false, error: 'Not Found' });
}
