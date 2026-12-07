import { applyCors, checkRateLimit } from '../_lib/vault.js';
import { generateDandelionOracle } from '../_lib/oracle.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  if (!(await checkRateLimit(req, 20))) return res.status(429).json({ ok: false, error: 'Too many requests' });

  const { question, planetId, season, weather } = req.body || {};
  const q = String(question || '').trim().slice(0, 120);
  if (!q) return res.status(400).json({ ok: false, error: 'Missing question' });

  const result = await generateDandelionOracle({ question: q, planetId, season, weather });
  return res.status(200).json({ ok: true, ...result });
}
