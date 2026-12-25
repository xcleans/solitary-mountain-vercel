import { cleanId, verifySessionToken } from '../../api/_lib/vault.js';
import {
  encodeFsavEnvelope,
  isAllowedAssetOrigin,
  MAX_SIGN_BATCH_SIZE,
  signAssetGrant,
  verifyAssetGrant
} from '../../api/_lib/assetVault.js';
import { collectMountedAssetRefs, createDefaultBlueprint, DEFAULT_STARTER_ASSETS } from '../../api/_lib/worldBlueprint.js';

function vaultCorsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || 'https://mountain.flowupx.io',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin'
  };
}

function jsonResp(status, body, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      ...vaultCorsHeaders(origin)
    }
  });
}

async function resolveAllowedAssetSet(env, { ownerHash, planetId }) {
  if (ownerHash && env.DB) {
    const owned = await env.DB.prepare('SELECT planet_id, seed, relics_json FROM planets WHERE owner_hash = ?')
      .bind(ownerHash)
      .first();
    if (owned && (!planetId || planetId === owned.planet_id)) {
      const bpRow = await env.DB.prepare('SELECT blueprint_json FROM world_blueprints WHERE planet_id = ?')
        .bind(owned.planet_id)
        .first()
        .catch(() => null);
      if (bpRow?.blueprint_json) {
        try {
          const bp = JSON.parse(bpRow.blueprint_json);
          return {
            planetId: owned.planet_id,
            allowedSet: new Set([
              ...DEFAULT_STARTER_ASSETS,
              ...(bp.unlockedAssetRefs || []),
              ...collectMountedAssetRefs(bp)
            ])
          };
        } catch {}
      }
      let relics = [];
      try { relics = JSON.parse(owned.relics_json || '[]'); } catch {}
      const bp = createDefaultBlueprint({ planetId: owned.planet_id, seed: Number(owned.seed || 0), relics });
      return {
        planetId: owned.planet_id,
        allowedSet: new Set([...bp.unlockedAssetRefs, ...collectMountedAssetRefs(bp)])
      };
    }
  }

  if (planetId && env.DB) {
    const bpRow = await env.DB.prepare('SELECT blueprint_json FROM world_blueprints WHERE planet_id = ?')
      .bind(planetId)
      .first()
      .catch(() => null);
    const rangeStarterRefs = DEFAULT_STARTER_ASSETS.filter((r) => r.startsWith('range.') || r.startsWith('companion.') || r.startsWith('cosmos.'));
    if (bpRow?.blueprint_json) {
      try {
        const bp = JSON.parse(bpRow.blueprint_json);
        return { planetId, allowedSet: new Set([...collectMountedAssetRefs(bp), ...rangeStarterRefs]) };
      } catch {}
    }
    const row = await env.DB.prepare('SELECT seed, relics_json FROM planets WHERE planet_id = ?')
      .bind(planetId)
      .first()
      .catch(() => null);
    if (row) {
      let relics = [];
      try { relics = JSON.parse(row.relics_json || '[]'); } catch {}
      const bp = createDefaultBlueprint({ planetId, seed: Number(row.seed || 0), relics });
      return { planetId, allowedSet: new Set([...collectMountedAssetRefs(bp), ...rangeStarterRefs]) };
    }
  }

  return { planetId: planetId || '', allowedSet: new Set(DEFAULT_STARTER_ASSETS) };
}

export async function handleEdgeAssetSign(request, env, body) {
  const origin = String(request.headers.get('origin') || '').trim();
  if (!isAllowedAssetOrigin(origin, env.CORS_ORIGIN)) {
    return jsonResp(403, { ok: false, error: 'Origin not permitted' }, env.CORS_ORIGIN);
  }

  // KV 速率限制（60 req/min/IP）
  if (env.CACHE) {
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const bucket = Math.floor(Date.now() / 60000);
    const rlKey = `rl:asset:${ip}:${bucket}`;
    const count = (Number(await env.CACHE.get(rlKey).catch(() => '0')) || 0) + 1;
    await env.CACHE.put(rlKey, String(count), { expirationTtl: 90 }).catch(() => {});
    if (count > 60) {
      return jsonResp(429, { ok: false, error: 'Too many asset sign requests' }, origin);
    }
  }

  const rawRefs = Array.isArray(body?.assetRefs) ? body.assetRefs : [];
  const uniqueRefs = [...new Set(rawRefs.map((r) => String(r || '').trim()).filter(Boolean))].slice(0, MAX_SIGN_BATCH_SIZE);
  if (!uniqueRefs.length) {
    return jsonResp(400, { ok: false, error: 'Missing assetRefs' }, origin);
  }

  const authHeader = request.headers.get('authorization') || '';
  const token = String(authHeader).replace(/^Bearer\s+/i, '');
  const ownerHash = token ? verifySessionToken(token) : null;
  const requestedPlanetId = cleanId(body?.planetId, 48);

  const { planetId, allowedSet } = await resolveAllowedAssetSet(env, {
    ownerHash,
    planetId: requestedPlanetId
  });

  const urlObj = new URL(request.url);
  const streamOrigin = urlObj.origin;
  const signingSecret = env.FUSHAN_ASSET_SECRET || env.FUSHAN_SESSION_SECRET;

  const grants = {};
  let earliestExp = Infinity;
  for (const ref of uniqueRefs) {
    if (!allowedSet.has(ref)) continue;
    const g = signAssetGrant({
      assetRef: ref,
      planetId,
      ownerHash: ownerHash || '',
      origin,
      secret: signingSecret
    });
    if (!g) continue;
    earliestExp = Math.min(earliestExp, g.expiresAt);
    grants[ref] = {
      url: `${streamOrigin}/asset/stream/${g.token}`,
      decodeKey: g.decodeKey,
      format: g.format,
      expiresAt: g.expiresAt
    };
  }

  return jsonResp(200, {
    ok: true,
    expiresAt: Number.isFinite(earliestExp) ? earliestExp : Date.now(),
    grants
  }, origin);
}

export async function handleEdgeAssetStream(request, env, token) {
  const origin = String(request.headers.get('origin') || '').trim();
  const referer = String(request.headers.get('referer') || '').trim();
  const effectiveOrigin = origin || (referer ? (() => { try { return new URL(referer).origin; } catch { return ''; } })() : '');

  if (!isAllowedAssetOrigin(effectiveOrigin, env.CORS_ORIGIN)) {
    return jsonResp(403, { ok: false, error: 'Direct or cross-origin asset access denied' }, env.CORS_ORIGIN);
  }

  const secFetchDest = String(request.headers.get('sec-fetch-dest') || '').toLowerCase();
  if (secFetchDest === 'document' || secFetchDest === 'iframe') {
    return jsonResp(403, { ok: false, error: 'Browser navigation to raw asset denied' }, effectiveOrigin);
  }

  const signingSecret = env.FUSHAN_ASSET_SECRET || env.FUSHAN_SESSION_SECRET;
  const verified = verifyAssetGrant(token, { origin: effectiveOrigin, secret: signingSecret });
  if (!verified.ok) {
    return jsonResp(401, { ok: false, error: verified.error || 'Unauthorized asset token' }, effectiveOrigin);
  }

  if (!env.ASSETS_VAULT) {
    return jsonResp(503, { ok: false, error: 'Asset vault R2 bucket not bound' }, effectiveOrigin);
  }

  const obj = await env.ASSETS_VAULT.get(verified.meta.r2Key);
  if (!obj) {
    return jsonResp(404, { ok: false, error: 'Asset object not uploaded yet' }, effectiveOrigin);
  }

  const rawBuf = new Uint8Array(await obj.arrayBuffer());
  const encoded = encodeFsavEnvelope(rawBuf, verified.nonceHex, verified.decodeKeyBytes);

  return new Response(encoded, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(encoded.byteLength),
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'X-Asset-Format': verified.meta.format,
      'X-Asset-Encoding': 'fsav-v1',
      ...vaultCorsHeaders(effectiveOrigin)
    }
  });
}
