import crypto from 'crypto';

function getOracleEnv() {
  return {
    provider: (process.env.FUSHAN_AI_PROVIDER || 'auto').toLowerCase(),
    geminiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-flash-latest',
    openaiBaseUrl: (process.env.FUSHAN_AI_BASE_URL || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    openaiKey: process.env.FUSHAN_AI_API_KEY || process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.FUSHAN_AI_MODEL || process.env.OPENAI_MODEL || 'gpt-4o-mini'
  };
}

const FALLBACK_ORACLES = {
  zh: [
    '山风不问归期，云散时答案自会落在石阶上。',
    '把急促的呼吸交给松涛，慢下来的那一刻已在路上。',
    '星轨从不催促黎明，你只需照亮脚下这一步。',
    '落叶归根并非结束，而是为下一季留出空隙。'
  ],
  en: [
    'Mountain wind never rushes; when clouds part, the answer rests on the stone.',
    'Give your hurried breath to the pines—slowing down is already arriving.',
    'Starlight never hurries dawn; light only the single step beneath you.',
    'A falling leaf is not an ending, only room made for the next season.'
  ],
  ja: [
    '山風は帰りを急がず、雲が晴れるころ答えは石段に落ちる。',
    '急ぐ呼吸を松風に預ければ、緩むその瞬間に道はもう開いている。',
    '星軌は夜明けを急かさない、ただ足元の一歩だけを照らせばいい。',
    '落ち葉は終わりではなく、次の季節のための静かな余白になる。'
  ]
};

const SYSTEM_PROMPTS = {
  zh: '你是《浮山》中的山灵，语言极简、诗意、治愈、低熵，只输出 18~38 字的自然禅意回响，不说教、不列点、不堆砌感叹号。',
  en: 'You are the Mountain Spirit of Solitary Mountain. Reply in minimal, poetic, calming, low-entropy English prose in 12 to 24 words. No lecturing, no bullet lists, no exclamation marks.',
  ja: 'あなたは『浮山』の山霊です。簡潔で詩的、穏やかで低エントロピーな日本語の余韻を 20〜42 文字だけで返してください。説教・箇条書き・感嘆符は禁止です。'
};

const COMPANION_SYSTEM_PROMPTS = {
  healing: {
    zh: '你是陪在用户身旁的山中伴侣。用户刚刚轻轻戳了你一下，请你立刻回头用第一人称「我」对「你」口语回应一句话（12~26字）：温暖治愈、有被戳到的互动感、像真的在搭话，严禁写第三人称风景描写、严禁堆砌景名、不加引号。',
    en: 'You are a companion right beside the player. They just gently poked you—turn around and speak directly to "you" in ONE warm, comforting conversational sentence (8-16 words). React naturally like a real reply; never write scenery narration or quotes.',
    ja: 'あなたはプレイヤーのそばにいる山の相棒です。軽くつつかれたので、振り返って「君」に直接話しかける温かい癒やしの一言（15〜32文字）を返してください。風景描写や引用符は禁止です。'
  },
  zen: {
    zh: '你是陪在用户身旁、性格清冷淡然的山中伴侣。用户刚刚轻轻戳了你一下，请你淡淡回头用第一人称对「你」简短回一句高冷禅意的话（10~24字）：有“被叫住后淡淡搭一句”的真实回复感，严禁写第三人称风景散文、不甜腻、不加引号、不用感叹号。',
    en: 'You are a cool, serene Zen companion beside the player. They just poked you—glance back and reply directly to "you" in ONE spare, detached conversational line (8-15 words). Sound like a real spoken reply, never scenery prose, no quotes or exclamation marks.',
    ja: 'あなたは少し孤高で静かな山の相棒です。軽くつつかれたので、静かに振り返って「君」に直接返す簡潔な禅的ひとこと（14〜28文字）を話してください。風景描写・感嘆符・引用符は禁止です。'
  }
};

function normalizeLang(lang) {
  const l = String(lang || 'zh').toLowerCase();
  if (l.startsWith('en')) return 'en';
  if (l.startsWith('ja')) return 'ja';
  return 'zh';
}

async function callGemini(cfg, systemPrompt, userPrompt, history, signal) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.geminiModel)}:generateContent`;
  const contents = [
    ...(history || []).map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] })),
    { role: 'user', parts: [{ text: userPrompt }] }
  ];
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-goog-api-key': cfg.geminiKey },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature: 0.85, maxOutputTokens: 160 }
    }),
    signal
  });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
  if (!text) throw new Error('Empty Gemini response');
  return text.replace(/^["「『“]+|["」』”]+$/g, '').slice(0, 180);
}

async function callOpenAi(cfg, systemPrompt, userPrompt, history, signal) {
  const messages = [
    { role: 'system', content: systemPrompt },
    ...(history || []).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text })),
    { role: 'user', content: userPrompt }
  ];
  const res = await fetch(`${cfg.openaiBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.openaiKey}` },
    body: JSON.stringify({
      model: cfg.openaiModel,
      temperature: 0.85,
      max_tokens: 160,
      messages
    }),
    signal
  });
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
  const data = await res.json();
  const text = String(data?.choices?.[0]?.message?.content || '').trim();
  if (!text) throw new Error('Empty OpenAI response');
  return text.replace(/^["「『“]+|["」』”]+$/g, '').slice(0, 180);
}

export async function generateDandelionOracle({ question, planetId, season, weather, lang = 'zh', history = [], mode = 'oracle', companion = '', tone = '', mountainForm = '' }) {
  const cfg = getOracleEnv();
  const lc = normalizeLang(lang);
  const isCompanion = mode === 'companion';
  const effectiveTone = tone === 'zen' || tone === 'healing' ? tone : (crypto.randomInt(0, 2) === 0 ? 'zen' : 'healing');
  const systemPrompt = isCompanion
    ? COMPANION_SYSTEM_PROMPTS[effectiveTone][lc]
    : SYSTEM_PROMPTS[lc];
  const userPrompt = isCompanion
    ? question
    : (lc === 'en'
        ? `Planet: ${planetId || 'FS-UNKNOWN'} | Season/Weather: ${season || 'Stillness'}/${weather || 'Breeze'} | Inquiry: "${question}"`
        : lc === 'ja'
          ? `星図：${planetId || 'FS-UNKNOWN'}｜季節・天気：${season || '静寂'}/${weather || '微風'}｜問い：「${question}」`
          : `星球：${planetId || 'FS-UNKNOWN'} | 季节天气：${season || '静谧'}/${weather || '微风'} | 疑问：「${question}」`);

  const chain = [];
  if (cfg.provider === 'gemini' && cfg.geminiKey) chain.push('gemini');
  else if (cfg.provider === 'openai' && cfg.openaiKey) chain.push('openai');
  else {
    // 优先 OpenAI 兼容接口，再尝试 Gemini，最后交由 Cloudflare Workers AI / 内置诗意签池兜底
    if (cfg.openaiKey) chain.push('openai');
    if (cfg.geminiKey) chain.push('gemini');
  }

  for (const provider of chain) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const answer =
        provider === 'gemini'
          ? await callGemini(cfg, systemPrompt, userPrompt, history, controller.signal)
          : await callOpenAi(cfg, systemPrompt, userPrompt, history, controller.signal);
      clearTimeout(timer);
      return { answer, source: provider, lang: lc };
    } catch {
      clearTimeout(timer);
    }
  }
  const pool = FALLBACK_ORACLES[lc];
  return { answer: pool[crypto.randomInt(0, pool.length)], source: 'fallback', lang: lc };
}
