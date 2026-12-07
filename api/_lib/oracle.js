import crypto from 'crypto';

const AI_PROVIDER = (process.env.FUSHAN_AI_PROVIDER || 'auto').toLowerCase();
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';
const OPENAI_BASE_URL = (process.env.FUSHAN_AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const OPENAI_API_KEY = process.env.FUSHAN_AI_API_KEY || '';
const OPENAI_MODEL = process.env.FUSHAN_AI_MODEL || 'gpt-4o-mini';

const FALLBACK_ORACLES = [
  '山风不问归期，云散时答案自会落在石阶上。',
  '把急促的呼吸交给松涛，慢下来的那一刻已在路上。',
  '星轨从不催促黎明，你只需照亮脚下这一步。',
  '落叶归根并非结束，而是为下一季留出空隙。'
];

const SYSTEM_PROMPT =
  '你是《浮山》中的山灵，语言极简、诗意、治愈、低熵，只输出 18~38 字的自然禅意回响，不说教、不列点、不堆砌感叹号。';

async function callGemini(userPrompt, signal) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-goog-api-key': GEMINI_API_KEY },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: { temperature: 0.85, maxOutputTokens: 90 }
    }),
    signal
  });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
  if (!text) throw new Error('Empty Gemini response');
  return text.replace(/^["「『]+|["」』]+$/g, '').slice(0, 80);
}

async function callOpenAi(userPrompt, signal) {
  const res = await fetch(`${OPENAI_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      temperature: 0.85,
      max_tokens: 90,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt }
      ]
    }),
    signal
  });
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
  const data = await res.json();
  const text = String(data?.choices?.[0]?.message?.content || '').trim();
  if (!text) throw new Error('Empty OpenAI response');
  return text.replace(/^["「『]+|["」』]+$/g, '').slice(0, 80);
}

export async function generateDandelionOracle({ question, planetId, season, weather }) {
  const userPrompt = `星球：${planetId || 'FS-UNKNOWN'} | 季节天气：${season || '静谧'}/${weather || '微风'} | 疑问：「${question}」`;
  const chain = [];
  if (AI_PROVIDER === 'gemini' && GEMINI_API_KEY) chain.push('gemini');
  else if (AI_PROVIDER === 'openai' && OPENAI_API_KEY) chain.push('openai');
  else {
    if (GEMINI_API_KEY) chain.push('gemini');
    if (OPENAI_API_KEY) chain.push('openai');
  }

  for (const provider of chain) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const answer =
        provider === 'gemini'
          ? await callGemini(userPrompt, controller.signal)
          : await callOpenAi(userPrompt, controller.signal);
      clearTimeout(timer);
      return { answer, source: provider };
    } catch {
      clearTimeout(timer);
    }
  }
  return { answer: FALLBACK_ORACLES[crypto.randomInt(0, FALLBACK_ORACLES.length)], source: 'fallback' };
}
