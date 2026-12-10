// 隐私友好型无 Cookie 轻量漏斗埋点（零 PII，仅记录匿名事件计数至 Cloudflare D1 analytics_daily）
const ANALYTICS_ENDPOINT = 'https://api.flowupx.io/api/analytics/hit';
const ALLOWED_EVENTS = new Set([
  'visit',
  'genesis_complete',
  'enter_galaxy',
  'warp_planet',
  'claim_relic',
  'send_lantern',
  'ask_dandelion',
  'export_card',
  'export_video',
  'key_bind',
  'key_restore'
]);

export function trackFunnelEvent(event, { oncePerSession = true } = {}) {
  if (!ALLOWED_EVENTS.has(event)) return;
  if (typeof location === 'undefined' || location.hostname !== 'mountain.flowupx.io') return;

  const ssKey = `fushan_evt_${event}`;
  if (oncePerSession) {
    try {
      if (sessionStorage.getItem(ssKey) === '1') return;
      sessionStorage.setItem(ssKey, '1');
    } catch {
      // ignore storage quota errors
    }
  }

  const payload = JSON.stringify({ site: 'mountain', event });
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      if (navigator.sendBeacon(ANALYTICS_ENDPOINT, blob)) return;
    }
    fetch(ANALYTICS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true
    }).catch(() => {});
  } catch {
    // 静默忽略网络异常，绝不干扰主交互
  }
}
