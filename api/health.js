import { applyCors, EXILE_DAYS } from './_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  return res.status(200).json({ ok: true, service: 'fushan-vercel', version: '2.2.0', exileDays: EXILE_DAYS });
}
