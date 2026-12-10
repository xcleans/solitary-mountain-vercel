// 浮山声景与天象典藏包通行证管理（零广告、一次性买断/轻订阅预留钩子）
const COLLECTOR_KEY = 'fushan_collector_pass';
const VALID_PASS_PREFIXES = ['FUSHAN-VIP', 'FUSHAN-COLLECTOR', 'SOLITARY-', '浮山典藏'];

export function isCollectorUnlocked() {
  try {
    return localStorage.getItem(COLLECTOR_KEY) === '1';
  } catch {
    return false;
  }
}

export function setCollectorUnlocked(enabled) {
  try {
    localStorage.setItem(COLLECTOR_KEY, enabled ? '1' : '0');
  } catch {}
  return Boolean(enabled);
}

export function activateCollectorCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return false;
  const ok = VALID_PASS_PREFIXES.some((p) => code.startsWith(p.toUpperCase()));
  if (ok) setCollectorUnlocked(true);
  return ok;
}
