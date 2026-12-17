import { applyCors, checkRateLimit, cleanId, cleanText } from '../_lib/vault.js';
import { generateDandelionOracle } from '../_lib/oracle.js';

const SILENT_PROMPTS = {
  zh: '无字问风：此刻心里默念无言，请山灵随当前季节与山风赐予一句当下回响',
  en: 'Wordless inquiry to the wind: holding a quiet thought in mind, offer a gentle echo suited to this season and breeze.',
  ja: '無言の問い：心の中で静かに思う問いに、今の季節と山風に寄り添う一言を授けてください。'
};

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  const { question, silent, planetId, season, weather, lang, history, collector, mode, companion, tone, mountainForm } = req.body || {};
  const limit = collector ? 60 : 20;
  if (!(await checkRateLimit(req, limit, collector ? 'oracle_vip' : 'oracle'))) {
    return res.status(429).json({ ok: false, error: 'Too many requests' });
  }

  const lc = String(lang || 'zh').toLowerCase().startsWith('en') ? 'en' : (String(lang || 'zh').toLowerCase().startsWith('ja') ? 'ja' : 'zh');
  const rawQ = cleanText(question, 220);
  const effectiveQ = rawQ || (silent ? SILENT_PROMPTS[lc] : '');
  if (!effectiveQ) return res.status(400).json({ ok: false, error: 'Missing question' });

  const safeHistory = Array.isArray(history)
    ? history
        .slice(-6)
        .map((m) => ({
          role: m?.role === 'assistant' ? 'assistant' : 'user',
          text: cleanText(m?.text, 160)
        }))
        .filter((m) => m.text)
    : [];

  const result = await generateDandelionOracle({
    question: effectiveQ,
    planetId: cleanId(planetId, 32),
    season: cleanText(season, 24),
    weather: cleanText(weather, 24),
    lang: lc,
    history: safeHistory,
    mode: mode === 'companion' ? 'companion' : 'oracle',
    companion: cleanId(companion, 20),
    tone: tone === 'zen' || tone === 'healing' ? tone : '',
    mountainForm: cleanText(mountainForm, 32)
  });
  return res.status(200).json({ ok: true, ...result });
}
