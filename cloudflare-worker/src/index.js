import { generateDandelionOracle } from '../../api/_lib/oracle.js';
import { cleanId, cleanText } from '../../api/_lib/vault.js';
import {
  handleD1Analytics,
  handleD1ChunkConnect,
  handleD1ChunkUnlock,
  handleD1GalaxyOverview,
  handleD1Health,
  handleD1LanternExchange,
  handleD1LiveFeed,
  handleD1PlanetBind,
  handleD1PlanetSync,
  handleD1TwinPulse,
  handleD1Visitors,
  handleD1WildernessClaim,
  handleD1WorldBlueprint,
  handleD1WorldChunks,
  handleD1WorldMutate,
  runD1ExileSweep
} from './d1Store.js';
import { handleEdgeAssetSign, handleEdgeAssetStream } from './assetVaultWorker.js';

export { LiveHub } from './liveHub.js';

const ENV_KEYS = [
  'CF_WORKER_ENV',
  'CORS_ORIGIN',
  'EXILE_DAYS',
  'FUSHAN_MASTER_KEY',
  'FUSHAN_SESSION_SECRET',
  'FUSHAN_ASSET_SECRET',
  'FUSHAN_AI_PROVIDER',
  'FUSHAN_AI_API_KEY',
  'FUSHAN_AI_BASE_URL',
  'FUSHAN_AI_MODEL',
  'GEMINI_API_KEY',
  'GEMINI_MODEL',
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
  'OPENAI_BASE_URL',
  'CRON_SECRET'
];

function syncProcessEnv(env) {
  for (const k of ENV_KEYS) {
    if (typeof env?.[k] === 'string') process.env[k] = env[k];
  }
}

function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env?.CORS_ORIGIN || '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'X-Edge-Runtime': 'cloudflare-workers-d1'
  };
}

function jsonResponse(env, status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(env),
      ...extraHeaders
    }
  });
}

function broadcastEvent(env, ctx, event) {
  if (!env?.LIVE_HUB || !event?.type) return;
  const stub = env.LIVE_HUB.get(env.LIVE_HUB.idFromName('global'));
  ctx.waitUntil(
    stub.fetch('https://live-hub.internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(event)
    }).catch(() => {})
  );
}

async function askWorkersAI(ai, { question, silent, season, weather, lang, history, mode, companion, tone, mountainForm }) {
  if (!ai) return '';
  const langName = lang === 'en' ? 'English' : (lang === 'ja' ? 'Japanese' : 'Simplified Chinese');
  const isCompanion = mode === 'companion';
  const isZen = tone === 'zen';
  const systemMsg = isCompanion
    ? (isZen
        ? `You are a calm, aloof Zen companion (${companion || 'traveler'}) standing right beside the user. The user gently tapped you to say hello. Glance back and reply directly to "you" in ${langName} with ONE short, serene, poetic spoken reply (10-22 Chinese chars or 8-15 English words) — warm inside yet cool outside, NEVER annoyed or complaining, NEVER third-person narration, no quotes, no exclamation marks.`
        : `You are a loving, cozy, affectionate companion (${companion || 'traveler'}) standing right beside the user. The user warmly patted you to say hello. Smile and reply directly to "you" in ${langName} with ONE short, gentle, comforting spoken reply (12-26 Chinese chars or 8-16 English words) — always happy to see them and reassuring, NEVER complaining or saying it hurts, NEVER third-person narration, no quotes.`)
    : 'You are the quiet, poetic spirit of a floating solitary mountain. Always reply in a single warm, concise sentence.';
  const prompt = isCompanion
    ? `${String(question || '').slice(0, 220)} Speak directly to the user in ${langName} as a natural reactive reply (1 short sentence, no narration, no quotes).`
    : (silent
        ? `The traveler stands silently on a breathing floating mountain during ${season || 'autumn'} (${weather || 'clear'}). Reply in ${langName} with ONE poetic, gentle, healing sentence (under 32 words, no quotes, no explanation).`
        : `A traveler asks the mountain wind: "${String(question || '').slice(0, 160)}". Season: ${season || 'autumn'}, weather: ${weather || 'clear'}. Reply in ${langName} with ONE poetic, gentle, healing sentence (under 32 words, no quotes, no explanation).`);
  const histMsgs = Array.isArray(history)
    ? history.slice(-6).map((m) => ({
        role: m?.role === 'assistant' ? 'assistant' : 'user',
        content: String(m?.text || '').slice(0, 160)
      })).filter((m) => m.content)
    : [];
  try {
    const res = await ai.run('@cf/meta/llama-3.1-8b-instruct-fast', {
      messages: [
        { role: 'system', content: systemMsg },
        ...histMsgs,
        { role: 'user', content: prompt }
      ],
      max_tokens: 110,
      temperature: 0.85
    });
    const text = String(res?.response || '').replace(/^["「『“]+|["」』”]+$/g, '').trim();
    return text.slice(0, 160);
  } catch {
    return '';
  }
}

async function readJsonBody(request) {
  if (request.method !== 'POST' && request.method !== 'PUT' && request.method !== 'PATCH') return {};
  try {
    const txt = await request.text();
    return txt ? JSON.parse(txt) : {};
  } catch {
    return {};
  }
}

const SILENT_ORACLE_PROMPTS = {
  zh: '无字问风：此刻心里默念无言，请山灵随当前季节与山风赐予一句当下回响',
  en: 'Wordless inquiry to the wind: holding a quiet thought in mind, offer a gentle echo suited to this season and breeze.',
  ja: '無言の問い：心の中で静かに思う問いに、今の季節と山風に寄り添う一言を授けてください。'
};

async function sha256Short(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(input || '')));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

async function incrementKvCounter(cache, key, ttlSeconds) {
  if (!cache) return 1;
  try {
    const cur = Number(await cache.get(key) || '0') || 0;
    const next = cur + 1;
    await cache.put(key, String(next), { expirationTtl: ttlSeconds });
    return next;
  } catch {
    return 1;
  }
}

async function handleEdgeOracleDispatch(request, env, ctx, body) {
  const { question, silent, planetId, season, weather, lang, history, collector, mode, companion, tone, mountainForm } = body || {};
  const lc = String(lang || 'zh').toLowerCase().startsWith('en') ? 'en' : (String(lang || 'zh').toLowerCase().startsWith('ja') ? 'ja' : 'zh');
  const rawQ = cleanText(question, 240);
  const effectiveQ = rawQ || (silent ? SILENT_ORACLE_PROMPTS[lc] : '');
  if (!effectiveQ) {
    return jsonResponse(env, 400, { ok: false, error: 'Missing question' });
  }

  // 1) Cloudflare KV 原生单 IP 限流（零 Upstash Redis 依赖）
  const rawIp = request.headers.get('cf-connecting-ip')
    || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    || 'unknown';
  const ipHash = await sha256Short(`${env.FUSHAN_SESSION_SECRET || 'fushan'}:${rawIp}`);
  const minuteBucket = Math.floor(Date.now() / 60000);
  const todayUtc = new Date().toISOString().slice(0, 10);

  const hardLimitBase = Math.max(5, Number(env.AI_IP_MINUTE_HARD_LIMIT || '20') || 20);
  const hardLimit = collector ? hardLimitBase * 2 : hardLimitBase;
  const openaiIpLimitBase = Math.max(2, Number(env.OPENAI_IP_MINUTE_LIMIT || '6') || 6);
  const openaiIpLimit = collector ? openaiIpLimitBase * 2 : openaiIpLimitBase;
  const openaiDailyLimit = Math.max(0, Number(env.OPENAI_DAILY_LIMIT || '400') || 400);

  const ipMinKey = `rl:ai:ip:${ipHash}:${minuteBucket}`;
  const ipMinCount = await incrementKvCounter(env.CACHE, ipMinKey, 90);
  if (ipMinCount > hardLimit) {
    console.log(JSON.stringify({ event: 'ai_rate_limited', ipHash, ipMinCount, hardLimit }));
    return jsonResponse(env, 429, { ok: false, error: 'Too many requests' });
  }

  const safeHistory = Array.isArray(history)
    ? history
        .slice(-6)
        .map((m) => ({
          role: m?.role === 'assistant' ? 'assistant' : 'user',
          text: cleanText(m?.text, 160)
        }))
        .filter((m) => m.text)
    : [];

  // 2) 分发决策：检查 OpenAI 密钥、单 IP 配额与全站日预算；超额时自动软降级到 Cloudflare Workers AI 兜底
  const hasOpenAiKey = Boolean(env.FUSHAN_AI_API_KEY || env.OPENAI_API_KEY);
  const hasGeminiKey = Boolean(env.GEMINI_API_KEY);
  let dailyUsed = 0;
  let allowOpenAi = false;
  let degradeReason = '';

  if (hasOpenAiKey && openaiDailyLimit > 0) {
    const dailyKey = `ai:openai:day:${todayUtc}`;
    dailyUsed = Number((env.CACHE ? await env.CACHE.get(dailyKey) : '0') || '0') || 0;
    if (dailyUsed >= openaiDailyLimit) {
      degradeReason = 'openai_daily_budget_reached';
    } else if (ipMinCount > openaiIpLimit) {
      degradeReason = 'openai_ip_soft_limit';
    } else {
      allowOpenAi = true;
    }
  } else if (!hasOpenAiKey) {
    degradeReason = 'no_openai_key';
  }

  const reqPayload = {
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
  };

  let data = null;

  // 2a) OpenAI / Gemini 主通道
  if (allowOpenAi || hasGeminiKey) {
    const prevOpenAiKey = process.env.FUSHAN_AI_API_KEY;
    const prevStdOpenAiKey = process.env.OPENAI_API_KEY;
    if (!allowOpenAi) {
      // 软限流触发时临时屏蔽 OpenAI Key，允许 Gemini 或直接走 Workers AI 兜底
      process.env.FUSHAN_AI_API_KEY = '';
      process.env.OPENAI_API_KEY = '';
    }
    try {
      const result = await generateDandelionOracle(reqPayload);
      if (result && result.source && result.source !== 'fallback' && result.answer) {
        data = { ok: true, ...result };
        if (result.source === 'openai' && env.CACHE) {
          const dailyKey = `ai:openai:day:${todayUtc}`;
          ctx.waitUntil(env.CACHE.put(dailyKey, String(dailyUsed + 1), { expirationTtl: 172800 }));
        }
      }
    } finally {
      if (!allowOpenAi) {
        if (prevOpenAiKey !== undefined) process.env.FUSHAN_AI_API_KEY = prevOpenAiKey;
        if (prevStdOpenAiKey !== undefined) process.env.OPENAI_API_KEY = prevStdOpenAiKey;
      }
    }
  }

  // 2b) Cloudflare Workers AI 免费边缘兜底
  if (!data && env.AI) {
    const cfAnswer = await askWorkersAI(env.AI, { ...body, question: effectiveQ, lang: lc, history: safeHistory });
    if (cfAnswer) {
      data = { ok: true, answer: cfAnswer, source: 'cf-workers-ai', lang: lc };
    }
  }

  // 2c) 最终诗意签池兜底
  if (!data) {
    const fallbackRes = await generateDandelionOracle({ ...reqPayload, lang: lc });
    data = { ok: true, answer: fallbackRes.answer, source: 'fallback', lang: lc };
  }

  console.log(
    JSON.stringify({
      event: 'ai_dispatch',
      mode: reqPayload.mode,
      companion: reqPayload.companion || null,
      tone: reqPayload.tone || null,
      route: data.source,
      degradeReason: degradeReason || null,
      ipMinCount,
      dailyUsed: data.source === 'openai' ? dailyUsed + 1 : dailyUsed
    })
  );

  return jsonResponse(env, 200, data, {
    'X-AI-Route': data.source,
    ...(degradeReason ? { 'X-AI-Degrade-Reason': degradeReason } : {})
  });
}

export default {
  async fetch(request, env, ctx) {
    syncProcessEnv(env);
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env) });
    }

    // 1) WebSocket 实时星海（Durable Objects Hibernation）
    if (path === '/ws/live') {
      const stub = env.LIVE_HUB.get(env.LIVE_HUB.idFromName('global'));
      return stub.fetch(request);
    }

    // 2) 统一 AI 网关：KV 限流 + 日预算分发（OpenAI 优先 → Gemini → Cloudflare Workers AI 免费兜底）
    if (path === '/api/dandelion/oracle') {
      if (request.method !== 'POST') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
      const body = await readJsonBody(request);
      return await handleEdgeOracleDispatch(request, env, ctx, body);
    }

    // 2.5) 私有资产 R2 签名与流式加密代理（严格 Origin + HMAC 90s + FSAV 头混淆，绝不提供列表接口）
    if (path === '/asset/sign' || path === '/api/asset/sign') {
      if (request.method !== 'POST') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
      const body = await readJsonBody(request);
      return await handleEdgeAssetSign(request, env, body);
    }
    if (path.startsWith('/asset/stream/')) {
      if (request.method !== 'GET') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
      const token = decodeURIComponent(path.slice('/asset/stream/'.length));
      return await handleEdgeAssetStream(request, env, token);
    }

    // 3) 全部持久化与实时接口由 Cloudflare D1 + KV 承接（零 Upstash Redis 消耗）
    try {
      if (path === '/api/health' || path === '/') {
        const r = await handleD1Health(env);
        return jsonResponse(env, r.status, r.body, { 'Cache-Control': 'public, max-age=10, s-maxage=15' });
      }
      if (path === '/api/galaxy/overview' || path === '/api/wilderness/scan') {
        const r = await handleD1GalaxyOverview(env, url);
        return jsonResponse(env, r.status, r.body, { 'Cache-Control': 'public, max-age=15, s-maxage=20, stale-while-revalidate=30' });
      }
      if (path === '/api/planet/bind') {
        if (request.method !== 'POST') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
        const r = await handleD1PlanetBind(env, await readJsonBody(request));
        return jsonResponse(env, r.status, r.body);
      }
      if (path === '/api/planet/sync') {
        if (request.method !== 'POST') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
        const r = await handleD1PlanetSync(env, request.headers.get('authorization'), await readJsonBody(request));
        return jsonResponse(env, r.status, r.body);
      }
      if (path === '/api/world/blueprint') {
        if (request.method !== 'GET') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
        const r = await handleD1WorldBlueprint(env, request.headers.get('authorization'), url);
        return jsonResponse(env, r.status, r.body, { 'Cache-Control': 'private, no-store' });
      }
      if (path === '/api/world/mutate') {
        if (request.method !== 'POST') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
        const r = await handleD1WorldMutate(env, request.headers.get('authorization'), await readJsonBody(request));
        return jsonResponse(env, r.status, r.body, { 'Cache-Control': 'private, no-store' });
      }
      if (path === '/api/world/chunks') {
        if (request.method !== 'GET') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
        const r = await handleD1WorldChunks(env, request.headers.get('authorization'), url);
        return jsonResponse(env, r.status, r.body, { 'Cache-Control': 'private, no-store' });
      }
      if (path === '/api/world/chunk-unlock') {
        if (request.method !== 'POST') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
        const r = await handleD1ChunkUnlock(env, request.headers.get('authorization'), await readJsonBody(request));
        return jsonResponse(env, r.status, r.body, { 'Cache-Control': 'private, no-store' });
      }
      if (path === '/api/world/chunk-connect') {
        if (request.method !== 'POST') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
        const r = await handleD1ChunkConnect(env, request.headers.get('authorization'), await readJsonBody(request));
        return jsonResponse(env, r.status, r.body, { 'Cache-Control': 'private, no-store' });
      }
      if (path === '/api/wilderness/claim') {
        if (request.method !== 'POST') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
        const r = await handleD1WildernessClaim(env, await readJsonBody(request));
        return jsonResponse(env, r.status, r.body);
      }
      if (path === '/api/lanterns/exchange') {
        if (request.method !== 'POST') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
        const body = await readJsonBody(request);
        const r = await handleD1LanternExchange(env, body);
        if (r.status === 200 && body?.action !== 'echo') {
          broadcastEvent(env, ctx, { type: 'lantern', fromPlanetId: body?.fromPlanetId || '', clientId: body?.clientId || '' });
        }
        return jsonResponse(env, r.status, r.body);
      }
      if (path === '/api/twin/pulse') {
        const body = await readJsonBody(request);
        const r = await handleD1TwinPulse(env, request.method, url, body);
        if (request.method === 'POST' && r.status === 200) {
          broadcastEvent(env, ctx, { type: 'meteor', fromPlanetId: body?.planetId || '', clientId: body?.clientId || '' });
          broadcastEvent(env, ctx, {
            type: 'twin',
            twinSeed: body?.twinSeed || '',
            fromPlanetId: body?.planetId || '',
            pulseType: body?.type === 'guqin' ? 'guqin' : 'meteor',
            note: r.body?.pulse?.note || '',
            clientId: body?.clientId || ''
          });
        }
        return jsonResponse(env, r.status, r.body);
      }
      if (path.startsWith('/api/visitors/')) {
        const seed = decodeURIComponent(path.slice('/api/visitors/'.length));
        const body = await readJsonBody(request);
        const r = await handleD1Visitors(env, request.method, seed, body);
        if (request.method === 'POST' && r.status === 200) {
          broadcastEvent(env, ctx, { type: 'visit', seed, fromPlanetId: body?.fromPlanetId || '', clientId: body?.clientId || '' });
        }
        return jsonResponse(env, r.status, r.body);
      }
      if (path === '/api/live/feed') {
        const r = await handleD1LiveFeed(env, url);
        return jsonResponse(env, r.status, r.body);
      }
      if (path === '/api/analytics/hit' || path === '/api/analytics/summary') {
        const body = await readJsonBody(request);
        const r = await handleD1Analytics(env, request.method, body);
        return jsonResponse(env, r.status, r.body);
      }

      return jsonResponse(env, 404, { ok: false, error: 'Not Found' });
    } catch (err) {
      return jsonResponse(env, 503, { ok: false, error: err?.message || 'Store unavailable' });
    }
  },

  async scheduled(_event, env) {
    syncProcessEnv(env);
    await runD1ExileSweep(env);
  }
};
