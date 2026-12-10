import healthHandler from '../../api/health.js';
import galaxyOverviewHandler from '../../api/galaxy/overview.js';
import planetBindHandler from '../../api/planet/bind.js';
import planetSyncHandler from '../../api/planet/sync.js';
import wildernessScanHandler from '../../api/wilderness/scan.js';
import wildernessClaimHandler from '../../api/wilderness/claim.js';
import lanternExchangeHandler from '../../api/lanterns/exchange.js';
import dandelionOracleHandler from '../../api/dandelion/oracle.js';
import twinPulseHandler from '../../api/twin/pulse.js';
import visitorsHandler from '../../api/visitors/[seed].js';
import liveFeedHandler from '../../api/live/feed.js';
import { runExileSweep } from '../../api/_lib/vault.js';

export { LiveHub } from './liveHub.js';

const ENV_KEYS = [
  'CF_WORKER_ENV',
  'CORS_ORIGIN',
  'EXILE_DAYS',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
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

async function askWorkersAI(ai, { question, silent, season, weather, lang }) {
  if (!ai) return '';
  const langName = lang === 'en' ? 'English' : (lang === 'ja' ? 'Japanese' : 'Simplified Chinese');
  const prompt = silent
    ? `The traveler stands silently on a breathing floating mountain during ${season || 'autumn'} (${weather || 'clear'}). Reply in ${langName} with ONE poetic, gentle, healing sentence (under 28 words, no quotes, no explanation).`
    : `A traveler asks the mountain wind: "${String(question || '').slice(0, 120)}". Season: ${season || 'autumn'}, weather: ${weather || 'clear'}. Reply in ${langName} with ONE poetic, gentle, healing sentence (under 28 words, no quotes, no explanation).`;
  try {
    const res = await ai.run('@cf/meta/llama-3.1-8b-instruct-fast', {
      messages: [
        { role: 'system', content: 'You are the quiet, poetic spirit of a floating solitary mountain. Always reply in a single warm, concise sentence.' },
        { role: 'user', content: prompt }
      ],
      max_tokens: 80,
      temperature: 0.78
    });
    const text = String(res?.response || '').replace(/^["「『“]+|["」』”]+$/g, '').trim();
    return text.slice(0, 120);
  } catch {
    return '';
  }
}

async function runHandler(handler, request, url, extraQuery = {}) {
  const headers = {};
  request.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  if (!headers['x-forwarded-for'] && headers['cf-connecting-ip']) {
    headers['x-forwarded-for'] = headers['cf-connecting-ip'];
  }

  const query = { ...extraQuery };
  for (const [k, v] of url.searchParams.entries()) query[k] = v;

  let body = {};
  if (request.method === 'POST' || request.method === 'PUT' || request.method === 'PATCH') {
    try {
      const txt = await request.text();
      body = txt ? JSON.parse(txt) : {};
    } catch {
      body = {};
    }
  }

  const req = { method: request.method, headers, query, body, url: url.pathname + url.search };

  let statusCode = 200;
  const outHeaders = new Headers();
  let responseBody = null;
  let ended = false;

  const res = {
    get writableEnded() { return ended; },
    setHeader(k, v) { outHeaders.set(k, String(v)); },
    status(code) { statusCode = code; return this; },
    json(data) {
      outHeaders.set('Content-Type', 'application/json; charset=utf-8');
      responseBody = JSON.stringify(data);
      ended = true;
      return this;
    },
    end(txt = '') {
      responseBody = txt || null;
      ended = true;
      return this;
    }
  };

  await handler(req, res);
  return { statusCode, headers: outHeaders, bodyText: responseBody, reqBody: body };
}

export default {
  async fetch(request, env, ctx) {
    syncProcessEnv(env);
    const url = new URL(request.url);
    const path = url.pathname;

    // 1) WebSocket 实时星海（Durable Objects Hibernation）
    if (path === '/ws/live') {
      const stub = env.LIVE_HUB.get(env.LIVE_HUB.idFromName('global'));
      return stub.fetch(request);
    }

    // 2) 路由分发至共享的 api/* 处理器
    let handler = null;
    let extraQuery = {};
    let edgeCache = '';

    if (path === '/api/health' || path === '/') {
      handler = healthHandler;
      edgeCache = 'public, max-age=10, s-maxage=15';
    } else if (path === '/api/galaxy/overview') {
      handler = galaxyOverviewHandler;
      edgeCache = 'public, max-age=15, s-maxage=20, stale-while-revalidate=30';
    } else if (path === '/api/planet/bind') {
      handler = planetBindHandler;
    } else if (path === '/api/planet/sync') {
      handler = planetSyncHandler;
    } else if (path === '/api/wilderness/scan') {
      handler = wildernessScanHandler;
    } else if (path === '/api/wilderness/claim') {
      handler = wildernessClaimHandler;
    } else if (path === '/api/lanterns/exchange') {
      handler = lanternExchangeHandler;
    } else if (path === '/api/dandelion/oracle') {
      handler = dandelionOracleHandler;
    } else if (path === '/api/twin/pulse') {
      handler = twinPulseHandler;
    } else if (path === '/api/live/feed') {
      handler = liveFeedHandler;
    } else if (path.startsWith('/api/visitors/')) {
      handler = visitorsHandler;
      extraQuery = { seed: decodeURIComponent(path.slice('/api/visitors/'.length)) };
    }

    if (!handler) {
      return new Response(JSON.stringify({ ok: false, error: 'Not Found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }

    const result = await runHandler(handler, request, url, extraQuery);

    // 3) 答案蒲公英：若外部 AI 未配置或降级，自动由 Cloudflare Workers AI 免费边缘生成诗意回响
    if (path === '/api/dandelion/oracle' && request.method === 'POST' && result.statusCode === 200 && result.bodyText) {
      try {
        const parsed = JSON.parse(result.bodyText);
        if (parsed.source === 'fallback' && env.AI) {
          const cfAnswer = await askWorkersAI(env.AI, result.reqBody || {});
          if (cfAnswer) {
            parsed.answer = cfAnswer;
            parsed.source = 'cf-workers-ai';
            result.bodyText = JSON.stringify(parsed);
          }
        }
      } catch {}
    }

    // 4) 成功写入事件后实时广播至 WebSocket 星海（替代 4s / 12s 轮询）
    if (request.method === 'POST' && result.statusCode === 200) {
      if (path === '/api/lanterns/exchange' && result.reqBody?.action !== 'echo') {
        broadcastEvent(env, ctx, {
          type: 'lantern',
          fromPlanetId: result.reqBody?.fromPlanetId || '',
          clientId: result.reqBody?.clientId || ''
        });
      } else if (path === '/api/twin/pulse') {
        broadcastEvent(env, ctx, {
          type: 'meteor',
          fromPlanetId: result.reqBody?.planetId || '',
          clientId: result.reqBody?.clientId || ''
        });
        broadcastEvent(env, ctx, {
          type: 'twin',
          twinSeed: result.reqBody?.twinSeed || '',
          fromPlanetId: result.reqBody?.planetId || '',
          pulseType: result.reqBody?.type === 'guqin' ? 'guqin' : 'meteor',
          clientId: result.reqBody?.clientId || ''
        });
      } else if (path.startsWith('/api/visitors/')) {
        broadcastEvent(env, ctx, {
          type: 'visit',
          seed: extraQuery.seed || '',
          fromPlanetId: result.reqBody?.fromPlanetId || '',
          clientId: result.reqBody?.clientId || ''
        });
      }
    }

    if (edgeCache && request.method === 'GET' && result.statusCode === 200) {
      result.headers.set('Cache-Control', edgeCache);
    }
    result.headers.set('X-Edge-Runtime', 'cloudflare-workers');

    return new Response(result.bodyText, {
      status: result.statusCode,
      headers: result.headers
    });
  },

  async scheduled(_event, env) {
    syncProcessEnv(env);
    await runExileSweep();
  }
};
