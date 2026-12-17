import dandelionOracleHandler from '../../api/dandelion/oracle.js';
import {
  handleD1Analytics,
  handleD1GalaxyOverview,
  handleD1Health,
  handleD1LanternExchange,
  handleD1LiveFeed,
  handleD1PlanetBind,
  handleD1PlanetSync,
  handleD1TwinPulse,
  handleD1Visitors,
  handleD1WildernessClaim,
  runD1ExileSweep
} from './d1Store.js';

export { LiveHub } from './liveHub.js';

const ENV_KEYS = [
  'CF_WORKER_ENV',
  'CORS_ORIGIN',
  'EXILE_DAYS',
  'FUSHAN_MASTER_KEY',
  'FUSHAN_SESSION_SECRET',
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

    // 2) 答案蒲公英：优先 OpenAI 兼容接口 → Gemini → Cloudflare Workers AI 免费边缘兜底
    if (path === '/api/dandelion/oracle') {
      if (request.method !== 'POST') return jsonResponse(env, 405, { ok: false, error: 'Method Not Allowed' });
      const body = await readJsonBody(request);
      const headers = {};
      request.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      if (!headers['x-forwarded-for'] && headers['cf-connecting-ip']) headers['x-forwarded-for'] = headers['cf-connecting-ip'];
      let status = 200;
      let data = null;
      await dandelionOracleHandler(
        { method: 'POST', headers, query: {}, body },
        { setHeader() {}, status(c) { status = c; return this; }, json(d) { data = d; return this; }, end() { return this; } }
      );
      if (status === 200 && data?.source === 'fallback' && env.AI) {
        const cfAnswer = await askWorkersAI(env.AI, body);
        if (cfAnswer) {
          data.answer = cfAnswer;
          data.source = 'cf-workers-ai';
        }
      }
      return jsonResponse(env, status, data || { ok: false, error: 'Oracle error' });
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
