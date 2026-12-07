import { applyCors, checkRateLimit, KEYS, redis, signSessionToken } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  if (!(await checkRateLimit(req))) return res.status(429).json({ ok: false, error: 'Too many requests' });

  const { ownerHash, planetId, seed, encryptedSnapshot } = req.body || {};
  if (!ownerHash || String(ownerHash).length < 16) return res.status(400).json({ ok: false, error: 'Invalid ownerHash' });

  const now = Date.now();
  const existingId = await redis.get(KEYS.owner(ownerHash));
  if (existingId) {
    const existing = await redis.get(KEYS.planet(existingId));
    if (existing) {
      existing.lastSeenAt = now;
      existing.exiled = false;
      if (encryptedSnapshot) existing.encryptedSnapshot = String(encryptedSnapshot);
      await Promise.all([
        redis.set(KEYS.planet(existingId), existing),
        redis.srem(KEYS.exiledIndex, existingId)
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

  if (!planetId) return res.status(400).json({ ok: false, error: 'Missing planetId' });
  const cleanId = String(planetId).slice(0, 32);
  const planet = {
    planetId: cleanId,
    seed: Number(seed || 0),
    ownerHash: String(ownerHash),
    exiled: false,
    lastSeenAt: now,
    encryptedSnapshot: String(encryptedSnapshot || ''),
    relics: []
  };

  await Promise.all([
    redis.set(KEYS.planet(cleanId), planet),
    redis.set(KEYS.owner(ownerHash), cleanId),
    redis.sadd(KEYS.planetsIndex, cleanId)
  ]);

  return res.status(200).json({ ok: true, restored: false, planetId: cleanId, sessionToken: signSessionToken(ownerHash) });
}
