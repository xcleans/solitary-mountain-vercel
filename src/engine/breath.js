// 12 秒非对称生命呼吸曲线：
// 0~4s   轻缓吸气（上浮微张）
// 4~5s   顶峰悬停（失重静止感）
// 5~11s  绵长呼气（缓缓沉降归于沉静）
// 11~12s 谷底留白
export const BREATH_CYCLE_SEC = 12.0;

function easeInOutSine(x) {
  return -(Math.cos(Math.PI * x) - 1) * 0.5;
}

function easeInOutCubic(x) {
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function sampleBreath(timeSec, phaseLagSec = 0) {
  let t = (timeSec - phaseLagSec) % BREATH_CYCLE_SEC;
  if (t < 0) t += BREATH_CYCLE_SEC;

  if (t < 4.0) {
    return easeInOutSine(t / 4.0);
  }
  if (t < 5.0) {
    return 1.0;
  }
  if (t < 11.0) {
    return 1.0 - easeInOutCubic((t - 5.0) / 6.0);
  }
  return 0.0;
}
