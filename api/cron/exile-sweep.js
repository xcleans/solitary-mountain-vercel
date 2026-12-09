import crypto from 'crypto';
import { redisConfigured, runExileSweep } from '../_lib/vault.js';

function isAuthorizedCron(req) {
  const secret = process.env.CRON_SECRET || '';
  if (!secret) return process.env.VERCEL_ENV !== 'production';
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(String(req.headers.authorization || ''));
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export default async function handler(req, res) {
  if (!isAuthorizedCron(req)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  if (!redisConfigured()) return res.status(503).json({ ok: false, error: 'Store unavailable' });
  try {
    const exiledCount = await runExileSweep();
    return res.status(200).json({ ok: true, exiledCount });
  } catch {
    return res.status(503).json({ ok: false, error: 'Store unavailable' });
  }
}
