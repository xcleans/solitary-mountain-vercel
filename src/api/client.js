// 统一后端联机客户端（Vercel 同域 / 自定义域名 / Mock 兜底 + 星海总图 + 双向双生共鸣 + 访客留石）
const MOCK_EXILED_PLANETS = [
  {
    planetId: 'FS-25·3D9A·CHRONO',
    seed: 3948172,
    exiled: true,
    daysAdrift: 95,
    relics: [
      { id: 'relic_chrono_1', name: '琥珀星尘瓶', note: '若有人穿过光缝来到这里，请替我听一场秋风。', claimed: false },
      { id: 'relic_chrono_2', name: '逆熵怀表残片', note: '时间在这里停在了第 28 个黄昏。', claimed: false }
    ]
  },
  {
    planetId: 'FS-25·7F2B·MIST',
    seed: 7182934,
    exiled: true,
    daysAdrift: 118,
    relics: [
      { id: 'relic_mist_1', name: '松风风铃骨', note: '山顶起雾的那天，我把焦虑留在云海里了。', claimed: false }
    ]
  },
  {
    planetId: 'FS-24·9A1C·VALE',
    seed: 5521983,
    exiled: true,
    daysAdrift: 142,
    relics: [
      { id: 'relic_vale_1', name: '初雪琉璃印', note: '愿下一位拾得它的旅人，今夜好眠。', claimed: false }
    ]
  },
  {
    planetId: 'FS-25·4E8D·SOL',
    seed: 8832145,
    exiled: true,
    daysAdrift: 103,
    relics: [
      { id: 'relic_sol_1', name: '旧日星图残页', note: '走慢一点，星海不会催促任何一颗孤星。', claimed: false }
    ]
  }
];

const MOCK_LANTERNS = [
  { fromPlanetId: 'FS-26·7C1E·MIST', text: '今天山顶起雾了，慢一点也没关系。' },
  { fromPlanetId: 'FS-26·4B2A·SOL', text: '把焦虑折成纸船，放进星海里漂走吧。' }
];

const FALLBACK_ORACLES = [
  '山风不问归期，云散时答案自会落在石阶上。',
  '把急促的呼吸交给松涛，慢下来的那一刻已在路上。',
  '星轨从不催促黎明，你只需照亮脚下这一步。',
  '落叶归根并非结束，而是为下一季留出空隙。'
];

export class FuShanApiClient {
  constructor() {
    this.sessionToken = localStorage.getItem('fushan_session_token') || '';
    this.isLive = false;
    this.reloadConfig();
  }

  reloadConfig() {
    this.forceMock = localStorage.getItem('fushan_force_mock') === '1';
    const customUrl = (localStorage.getItem('fushan_custom_api_url') || '').trim();
    const defaultOrigin = typeof location !== 'undefined' && location.protocol.startsWith('http') ? location.origin : '';
    this.baseUrl = this.forceMock ? '' : (customUrl || defaultOrigin).replace(/\/+$/, '');
  }

  setConfig({ forceMock, customUrl }) {
    localStorage.setItem('fushan_force_mock', forceMock ? '1' : '0');
    localStorage.setItem('fushan_custom_api_url', String(customUrl || '').trim());
    this.reloadConfig();
  }

  async _request(path, { method = 'GET', body, auth = false } = {}) {
    if (this.forceMock || !this.baseUrl) throw new Error('mock_mode');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8500);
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
      if (!res.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${res.status}`);
      this.isLive = true;
      return data;
    } finally {
      clearTimeout(timer);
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
      if (err.message !== 'mock_mode' && !payload.planetId) throw err;
      return { ok: true, restored: !payload.planetId, planetId: payload.planetId || 'FS-26·MOCK·RESTORE', seed: payload.seed || 482910, mock: true };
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
        planets: MOCK_EXILED_PLANETS.map((p) => ({
          ...p,
          relics: p.relics.filter((r) => !r.claimed),
          relicCount: p.relics.filter((r) => !r.claimed).length,
          exiled: p.relics.some((r) => !r.claimed)
        }))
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
        planets: MOCK_EXILED_PLANETS
          .map((p) => ({ ...p, relics: p.relics.filter((r) => !r.claimed) }))
          .filter((p) => p.relics.length > 0)
      };
    }
  }

  async claimRelic(targetPlanetId, relicId, fromPlanetId, clientId) {
    try {
      return await this._request('/api/wilderness/claim', { method: 'POST', body: { targetPlanetId, relicId, fromPlanetId, clientId } });
    } catch {
      for (const p of MOCK_EXILED_PLANETS) {
        if (p.planetId === targetPlanetId) {
          const found = p.relics.find((r) => r.id === relicId);
          if (found) {
            found.claimed = true;
            return { ok: true, mock: true, relic: { ...found, fromPlanetId: targetPlanetId } };
          }
        }
      }
      return {
        ok: true,
        mock: true,
        relic: { id: relicId, name: '琥珀星尘瓶', note: '一段来自荒芜星海的回响。', fromPlanetId: targetPlanetId }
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

  async askDandelion(payload) {
    try {
      return await this._request('/api/dandelion/oracle', { method: 'POST', body: payload });
    } catch {
      return {
        ok: true,
        mock: true,
        source: 'fallback',
        answer: FALLBACK_ORACLES[Math.floor(Math.random() * FALLBACK_ORACLES.length)]
      };
    }
  }

  async getVisitors(seed) {
    try {
      return await this._request(`/api/visitors/${encodeURIComponent(seed)}`);
    } catch {
      return { ok: true, stones: [{ fromPlanetId: 'FS-26·7C1E·MIST', at: Date.now() - 3600000 }] };
    }
  }

  async leaveVisitorStone(seed, fromPlanetId, clientId) {
    try {
      return await this._request(`/api/visitors/${encodeURIComponent(seed)}`, { method: 'POST', body: { fromPlanetId, clientId } });
    } catch {
      return {
        ok: true,
        mock: true,
        stones: [
          { fromPlanetId, at: Date.now() },
          { fromPlanetId: 'FS-26·7C1E·MIST', at: Date.now() - 3600000 }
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
}
