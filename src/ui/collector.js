// 浮山声景与天象典藏包通行证管理（默认 3 天免费体验 · 后续需激活码 · 分享链接被打开自动获取）
const COLLECTOR_KEY = 'fushan_collector_pass';
const COLLECTOR_SOURCE_KEY = 'fushan_collector_source';
const COLLECTOR_CODE_KEY = 'fushan_collector_code';
const TRIAL_START_KEY = 'fushan_collector_trial_start';
const SHARE_VISITOR_KEY = 'fushan_collector_share_visitor';

export const COLLECTOR_TRIAL_DAYS = 3;
const TRIAL_DURATION_MS = COLLECTOR_TRIAL_DAYS * 24 * 60 * 60 * 1000;
const VALID_PASS_PREFIXES = ['FUSHAN-VIP', 'FUSHAN-COLLECTOR', 'SOLITARY-', '浮山典藏'];

const BOT_VISITOR_IDS = new Set([
  'FS-25·3D9A·CHRONO',
  'FS-24·7C1E·MIST',
  'FS-23·4B2A·SOL',
  'FS-22·9E01·AURORA',
  'FS-21·1A77·DUSK',
  'FS-20·6F3C·NORTH',
  'FS-26·7C1E·MIST',
  'FS-GUEST'
]);

function safeGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key, val) {
  try {
    localStorage.setItem(key, String(val));
  } catch {}
}

export function ensureCollectorTrialStarted(now = Date.now()) {
  const existing = Number(safeGet(TRIAL_START_KEY) || 0);
  if (Number.isFinite(existing) && existing > 0) return existing;
  safeSet(TRIAL_START_KEY, now);
  return now;
}

export function isPermanentCollector() {
  return safeGet(COLLECTOR_KEY) === '1';
}

export function getCollectorStatus(now = Date.now()) {
  if (isPermanentCollector()) {
    return {
      unlocked: true,
      mode: 'permanent',
      source: safeGet(COLLECTOR_SOURCE_KEY) || 'code',
      code: safeGet(COLLECTOR_CODE_KEY) || '',
      shareVisitor: safeGet(SHARE_VISITOR_KEY) || '',
      remainingMs: Infinity,
      remainingDays: Infinity,
      remainingHours: Infinity
    };
  }
  const trialStart = ensureCollectorTrialStarted(now);
  const elapsed = Math.max(0, now - trialStart);
  const remainingMs = Math.max(0, TRIAL_DURATION_MS - elapsed);
  const active = remainingMs > 0;
  return {
    unlocked: active,
    mode: active ? 'trial' : 'expired',
    source: active ? 'trial' : 'none',
    code: '',
    shareVisitor: '',
    remainingMs,
    remainingDays: active ? Math.ceil(remainingMs / (24 * 60 * 60 * 1000)) : 0,
    remainingHours: active ? Math.max(1, Math.ceil(remainingMs / (60 * 60 * 1000))) : 0
  };
}

export function isCollectorUnlocked(now = Date.now()) {
  return getCollectorStatus(now).unlocked;
}

export function setCollectorUnlocked(enabled, meta = {}) {
  safeSet(COLLECTOR_KEY, enabled ? '1' : '0');
  if (enabled) {
    if (meta.source) safeSet(COLLECTOR_SOURCE_KEY, meta.source);
    if (meta.code) safeSet(COLLECTOR_CODE_KEY, meta.code);
    if (meta.visitorId) safeSet(SHARE_VISITOR_KEY, meta.visitorId);
  }
  return Boolean(enabled);
}

export function activateCollectorCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return false;
  const ok = VALID_PASS_PREFIXES.some((p) => code.startsWith(p.toUpperCase()));
  if (ok) {
    setCollectorUnlocked(true, { source: 'code', code });
  }
  return ok;
}

export function isRealShareVisitor(visitorId, selfPlanetId = '') {
  const vid = String(visitorId || '').trim();
  if (!vid) return false;
  if (selfPlanetId && vid === String(selfPlanetId).trim()) return false;
  if (BOT_VISITOR_IDS.has(vid)) return false;
  return true;
}

function buildShareAutoCode(homeSeed, visitorId) {
  const raw = `${homeSeed || 0}:${visitorId || ''}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const tag = (h >>> 0).toString(36).toUpperCase().padStart(4, '0').slice(0, 4);
  return `FUSHAN-VIP-S${tag}`;
}

// 当分享链接被真实旅人打开后，自动生成专属激活码并永久激活典藏通行证
export function claimCollectorFromShare(visitorId, homeSeed, selfPlanetId = '') {
  if (!isRealShareVisitor(visitorId, selfPlanetId)) {
    return { granted: false, alreadyPermanent: isPermanentCollector() };
  }
  if (isPermanentCollector()) {
    return { granted: false, alreadyPermanent: true, code: safeGet(COLLECTOR_CODE_KEY) || '' };
  }
  const code = buildShareAutoCode(homeSeed, visitorId);
  setCollectorUnlocked(true, { source: 'share', code, visitorId: String(visitorId).trim() });
  return { granted: true, alreadyPermanent: false, code, visitorId: String(visitorId).trim() };
}
