import { checkRateLimit, cleanId, cleanText, KEYS, redis, signSessionToken, withStore } from '../_lib/vault.js';

export default async function handler(req, res) {
  await withStore(req, res, async () => {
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
