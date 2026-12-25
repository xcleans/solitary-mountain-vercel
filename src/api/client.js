import { rollPlanetRelics } from '../engine/relics.js';
// 统一后端联机客户端（Vercel 同域 / 自定义域名 / Mock 兜底 + 星海总图 + 双向双生共鸣 + 访客留石）
const MOCK_EXILED_SEEDS = [
  { planetId: 'FS-25·3D9A·CHRONO', seed: 3948172, daysAdrift: 95 },
  { planetId: 'FS-25·7F2B·MIST', seed: 7182934, daysAdrift: 118 },
  { planetId: 'FS-24·9A1C·VALE', seed: 5521983, daysAdrift: 142 },
  { planetId: 'FS-25·4E8D·SOL', seed: 8832145, daysAdrift: 103 },
  { planetId: 'FS-24·6B4E·ARCH', seed: 6291847, daysAdrift: 129 },
  { planetId: 'FS-25·2C8F·BELL', seed: 4719203, daysAdrift: 109 }
];

const MOCK_LANTERNS = [
  { fromPlanetId: 'FS-26·7C1E·MIST', text: '今天山顶起雾了，慢一点也没关系。' },
  { fromPlanetId: 'FS-26·4B2A·SOL', text: '把焦虑折成纸船，放进星海里漂走吧。' }
];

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

const EDGE_API_ORIGIN = 'https://api.flowupx.io';

export class FuShanApiClient {
  constructor() {
    this.sessionToken = localStorage.getItem('fushan_session_token') || '';
    this.isLive = false;
    this._ws = null;
    this._wsConnected = false;
    this._wsPingTimer = 0;
    this._wsReconnectTimer = 0;
    this.reloadConfig();
  }

  reloadConfig() {
    this.forceMock = localStorage.getItem('fushan_force_mock') === '1';
    const customUrl = (localStorage.getItem('fushan_custom_api_url') || '').trim();
    const isProdHost = typeof location !== 'undefined' && location.hostname === 'mountain.flowupx.io';
    const defaultOrigin = isProdHost
      ? EDGE_API_ORIGIN
      : (typeof location !== 'undefined' && location.protocol.startsWith('http') ? location.origin : '');
    this.baseUrl = this.forceMock ? '' : (customUrl || defaultOrigin).replace(/\/+$/, '');
  }

  setConfig({ forceMock, customUrl }) {
    localStorage.setItem('fushan_force_mock', forceMock ? '1' : '0');
    localStorage.setItem('fushan_custom_api_url', String(customUrl || '').trim());
    this.reloadConfig();
  }

  async _request(path, { method = 'GET', body, auth = false, timeoutMs = 5000 } = {}) {
    if (this.forceMock || !this.baseUrl) throw new Error('mock_mode');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (auth && this.sessionToken) headers.Authorization = `Bearer ${this.sessionToken}`;
      const res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
      const data = await res.json();
      if (res.status === 401 && auth) {
        this.sessionToken = '';
        localStorage.removeItem('fushan_session_token');
      }
      if (!res.ok || data?.ok === false) {
        const err = new Error(data?.error || `HTTP ${res.status}`);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      this.isLive = true;
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async getWorldChunks({ planetId = '', seed = 0, q = 0, r = 0, ring = 2 } = {}) {
    try {
      const qs = new URLSearchParams({
        planetId: String(planetId || ''),
        seed: String(seed || 0),
        q: String(q || 0),
        r: String(r || 0),
        ring: String(ring || 2)
      });
      return await this._request(`/api/world/chunks?${qs.toString()}`, { auth: Boolean(this.sessionToken) });
    } catch {
      return { ok: false, offline: true };
    }
  }

  async unlockWorldChunk({ planetId = '', seed = 0, q, r } = {}) {
    try {
      return await this._request('/api/world/chunk-unlock', {
        method: 'POST',
        auth: Boolean(this.sessionToken),
        body: { planetId, seed, q, r }
      });
    } catch {
      return { ok: false, offline: true };
    }
  }

  async connectWorldChunks({ planetId = '', seed = 0, q1, r1, q2, r2 } = {}) {
    try {
      return await this._request('/api/world/chunk-connect', {
        method: 'POST',
        auth: Boolean(this.sessionToken),
        body: { planetId, seed, q1, r1, q2, r2 }
      });
    } catch {
      return { ok: false, offline: true };
    }
  }

  async checkHealth() {
    if (this.forceMock) {
      this.isLive = false;
      return { live: false, forcedMock: true };
    }
    try {
      const res = await this._request('/api/health');
      return { live: true, ...res };
    } catch {
      this.isLive = false;
      return { live: false, service: 'mock-fallback' };
    }
  }

  async bindPlanet(payload) {
    try {
      const res = await this._request('/api/planet/bind', { method: 'POST', body: payload });
      if (res.sessionToken) {
        this.sessionToken = res.sessionToken;
        localStorage.setItem('fushan_session_token', res.sessionToken);
      }
      return res;
    } catch (err) {
      if (err.message === 'mock_mode' || this.forceMock) {
        return {
          ok: true,
          restored: !payload.planetId,
          planetId: payload.planetId || 'FS-26·MOCK·RESTORE',
          seed: payload.seed || 482910,
          mock: true
        };
      }
      throw err;
    }
  }

  async syncPlanet(encryptedSnapshot) {
    if (!this.sessionToken) return { ok: false, skipped: true };
    try {
      return await this._request('/api/planet/sync', { method: 'POST', auth: true, body: { encryptedSnapshot } });
    } catch {
      return { ok: true, lastSeenAt: Date.now(), mock: true };
    }
  }

  // Phase 1: 服务端权威世界蓝图（断网/无后端时仅返回基础地形轮廓壳，不包含私有资产解锁与规则）
  async getWorldBlueprint({ planetId = '', seed = 0 } = {}) {
    try {
      const qs = new URLSearchParams();
      if (planetId) qs.set('planetId', String(planetId));
      if (seed) qs.set('seed', String(seed));
      const query = qs.toString() ? `?${qs.toString()}` : '';
      return await this._request(`/api/world/blueprint${query}`, { auth: Boolean(this.sessionToken) });
    } catch {
      return {
        ok: true,
        offlineShell: true,
        isOwner: false,
        blueprint: {
          schemaVersion: 1,
          planetId: planetId || `FS-OFFLINE-${seed || 0}`,
          seed: Number(seed || 0),
          biomeId: 'mountain',
          version: 0,
          terrain: { form: 'stone', traits: { peak: 0.5, forest: 0.5, islets: 0.5 } },
          structures: [],
          relicSlots: [],
          mountedAssetRefs: []
        }
      };
    }
  }

  async mutateWorld({ baseVersion, clientTxId, ops } = {}) {
    if (!this.sessionToken) return { ok: false, error: 'Not authenticated' };
    try {
      return await this._request('/api/world/mutate', {
        method: 'POST',
        auth: true,
        body: { baseVersion, clientTxId, ops }
      });
    } catch (err) {
      if (err?.status === 409 && err?.data) {
        return { ok: false, conflict: true, ...err.data };
      }
      return { ok: false, error: err?.message || 'Mutate failed' };
    }
  }

  async signAssets({ assetRefs = [], planetId = '' } = {}) {
    if (!Array.isArray(assetRefs) || !assetRefs.length) {
      return { ok: false, grants: {}, error: 'Empty assetRefs' };
    }
    try {
      return await this._request('/asset/sign', {
        method: 'POST',
        auth: Boolean(this.sessionToken),
        body: { assetRefs, planetId }
      });
    } catch {
      // 防复制边界：离线或无后端时绝不返回本地伪造资产授权
      return { ok: false, offline: true, grants: {} };
    }
  }

  _buildMockExiledPlanets() {
    this._claimedMockRelicIds = this._claimedMockRelicIds || new Set();
    const now = Date.now();
    return MOCK_EXILED_SEEDS.map((meta) => {
      const relics = rollPlanetRelics(meta.seed, { allowIrregular: true, now })
        .filter((r) => !this._claimedMockRelicIds.has(r.id));
      return {
        planetId: meta.planetId,
        seed: meta.seed,
        exiled: relics.length > 0,
        daysAdrift: meta.daysAdrift,
        relicCount: relics.length,
        relics
      };
    });
  }

  async getGalaxyOverview(spawn) {
    try {
      const query = spawn
        ? `?chance=${encodeURIComponent(spawn.irregularChance)}&intervalMs=${encodeURIComponent(spawn.minIntervalMs)}&max=${encodeURIComponent(spawn.maxRelicsPerPlanet)}`
        : '';
      return await this._request(`/api/galaxy/overview${query}`);
    } catch {
      return {
        ok: true,
        mock: true,
        planets: this._buildMockExiledPlanets()
      };
    }
  }

  async scanWilderness() {
    try {
      return await this._request('/api/wilderness/scan');
    } catch {
      return {
        ok: true,
        mock: true,
        planets: this._buildMockExiledPlanets().filter((p) => p.relics.length > 0)
      };
    }
  }

  async claimRelic(targetPlanetId, relicId, fromPlanetId, clientId) {
    try {
      return await this._request('/api/wilderness/claim', { method: 'POST', body: { targetPlanetId, relicId, fromPlanetId, clientId } });
    } catch {
      this._claimedMockRelicIds = this._claimedMockRelicIds || new Set();
      let matched = null;
      for (const p of this._buildMockExiledPlanets()) {
        if (p.planetId === targetPlanetId) {
          const found = p.relics.find((r) => r.id === relicId);
          if (found) {
            matched = { ...found, fromPlanetId: targetPlanetId };
            break;
          }
        }
      }
      this._claimedMockRelicIds.add(relicId);
      if (matched) return { ok: true, mock: true, relic: matched };
      return {
        ok: true,
        mock: true,
        relic: { id: relicId, kind: 'amber_bottle', name: '琥珀星尘瓶', note: '若有人穿过光缝来到这里，请替我听一场秋风。', fromPlanetId: targetPlanetId }
      };
    }
  }

  async exchangeLantern(fromPlanetId, text, clientId) {
    try {
      return await this._request('/api/lanterns/exchange', { method: 'POST', body: { fromPlanetId, text, clientId } });
    } catch {
      const pick = MOCK_LANTERNS[Math.floor(Math.random() * MOCK_LANTERNS.length)];
      MOCK_LANTERNS.push({ fromPlanetId, text });
      return { ok: true, mock: true, received: pick };
    }
  }

  async echoLantern({ toPlanetId, fromPlanetId, lanternId, preview }) {
    try {
      return await this._request('/api/lanterns/exchange', {
        method: 'POST',
        body: { action: 'echo', toPlanetId, fromPlanetId, lanternId, preview }
      });
    } catch {
      return { ok: true, mock: true, echoed: true };
    }
  }

  async getInbox({ planetId, seed, twinSeed, since }) {
    try {
      const qs = new URLSearchParams({
        mode: 'inbox',
        planetId: String(planetId || ''),
        seed: String(seed || ''),
        twinSeed: String(twinSeed || ''),
        since: String(since || 0)
      });
      return await this._request(`/api/live/feed?${qs.toString()}`);
    } catch {
      return { ok: true, mock: true, echoes: [], visitors: [], twinPulses: [], now: Date.now() };
    }
  }

  async askDandelion(payload) {
    try {
      return await this._request('/api/dandelion/oracle', { method: 'POST', body: payload, timeoutMs: 10000 });
    } catch (err) {
      if (String(err?.message || '').includes('429') || String(err?.message || '').includes('Too many')) {
        throw err;
      }
      // 仅当当前 baseUrl 不是 api.flowupx.io 时，才跨源尝试边缘网关兜底，避免重复打同一网关
      if (this.baseUrl !== EDGE_API_ORIGIN) {
        try {
          const edgeRes = await fetch(`${EDGE_API_ORIGIN}/api/dandelion/oracle`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const edgeData = await edgeRes.json();
          if (edgeRes.ok && edgeData?.ok && edgeData?.answer) return edgeData;
        } catch {}
      }
      const pool = FALLBACK_ORACLES[payload?.lang] || FALLBACK_ORACLES.zh;
      return {
        ok: true,
        mock: true,
        source: 'fallback',
        answer: pool[Math.floor(Math.random() * pool.length)]
      };
    }
  }

  async getVisitors(seed) {
    try {
      return await this._request(`/api/visitors/${encodeURIComponent(seed)}`);
    } catch {
      return { ok: true, mock: true, source: 'bot', stones: [{ fromPlanetId: 'FS-26·7C1E·MIST', at: Date.now() - 3600000 }] };
    }
  }

  async leaveVisitorStone(seed, fromPlanetId, clientId, material = 'frost') {
    try {
      return await this._request(`/api/visitors/${encodeURIComponent(seed)}`, { method: 'POST', body: { fromPlanetId, clientId, material } });
    } catch {
      return {
        ok: true,
        mock: true,
        stones: [
          { fromPlanetId, material, at: Date.now() },
          { fromPlanetId: 'FS-26·7C1E·MIST', material: 'amber', at: Date.now() - 3600000 }
        ]
      };
    }
  }

  async sendTwinPulse(payload) {
    try {
      return await this._request('/api/twin/pulse', { method: 'POST', body: payload });
    } catch {
      return { ok: true, echoed: true, mock: true };
    }
  }

  async liveFeed(since, clientId) {
    try {
      const query = `?since=${encodeURIComponent(since || 0)}&client=${encodeURIComponent(clientId || '')}`;
      return await this._request(`/api/live/feed${query}`);
    } catch {
      return { ok: true, now: Date.now(), events: [] };
    }
  }

  async pollTwinPulse(twinSeed) {
    if (!twinSeed || !this.isLive) return null;
    try {
      const res = await this._request(`/api/twin/pulse?twinSeed=${encodeURIComponent(twinSeed)}`);
      return res.pulse || null;
    } catch {
      return null;
    }
  }

  isSocketOpen() {
    return Boolean(this._wsConnected && this._ws && this._ws.readyState === WebSocket.OPEN);
  }

  updateSocketMeta(meta = {}) {
    if (!this.isSocketOpen()) return;
    try {
      this._ws.send(JSON.stringify({ type: 'meta', ...meta }));
    } catch {}
  }

  connectLiveSocket({ clientId, planetId, seed, twinSeed, onEvent }) {
    if (this.forceMock || typeof WebSocket === 'undefined') return;
    const origin = (this.baseUrl && this.baseUrl.includes('api.flowupx.io')) ? this.baseUrl : EDGE_API_ORIGIN;
    const wsBase = origin.replace(/^http/, 'ws');
    let delay = 3000;

    const connect = () => {
      if (this.forceMock) return;
      try {
        const qs = new URLSearchParams({
          clientId: String(clientId || ''),
          planetId: String(planetId || ''),
          seed: String(seed || ''),
          twinSeed: String(twinSeed || '')
        });
        const ws = new WebSocket(`${wsBase}/ws/live?${qs.toString()}`);
        this._ws = ws;

        ws.onopen = () => {
          this._wsConnected = true;
          delay = 3000;
          clearInterval(this._wsPingTimer);
          this._wsPingTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              try { ws.send('{"type":"ping"}'); } catch {}
            }
          }, 25000);
        };

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data || '{}'));
            if (msg?.type && msg.type !== 'pong') onEvent?.(msg);
          } catch {}
        };

        ws.onclose = () => {
          this._wsConnected = false;
          clearInterval(this._wsPingTimer);
          clearTimeout(this._wsReconnectTimer);
          this._wsReconnectTimer = setTimeout(connect, delay);
          delay = Math.min(20000, Math.round(delay * 1.6));
        };

        ws.onerror = () => {
          try { ws.close(); } catch {}
        };
      } catch {
        this._wsConnected = false;
      }
    };

    connect();
  }
}
