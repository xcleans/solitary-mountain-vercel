// 4 档画质自动分级与运行时 FPS 自适应降级管理器（含 Canvas 2D 兜底判定）
export const QUALITY_TIERS = Object.freeze({
  ultra: {
    id: 'ultra',
    maxDpr: 2.0,
    bloom: true,
    pmrem: true,
    shadows: true,
    instancingScale: 1.0,
    cloudLayers: 3,
    particleScale: 1.0
  },
  high: {
    id: 'high',
    maxDpr: 1.75,
    bloom: true,
    pmrem: true,
    shadows: false,
    instancingScale: 0.85,
    cloudLayers: 2,
    particleScale: 0.85
  },
  medium: {
    id: 'medium',
    maxDpr: 1.35,
    bloom: false,
    pmrem: true,
    shadows: false,
    instancingScale: 0.65,
    cloudLayers: 2,
    particleScale: 0.65
  },
  low: {
    id: 'low',
    maxDpr: 1.0,
    bloom: false,
    pmrem: false,
    shadows: false,
    instancingScale: 0.45,
    cloudLayers: 1,
    particleScale: 0.45
  }
});

const TIER_ORDER = ['ultra', 'high', 'medium', 'low'];

export function detectWebGLSupport() {
  if (typeof document === 'undefined') return { webgl2: false, webgl1: false, fallback2d: true };
  try {
    const canvas = document.createElement('canvas');
    const gl2 = canvas.getContext('webgl2', { powerPreference: 'high-performance' });
    if (gl2) return { webgl2: true, webgl1: true, fallback2d: false };
    const gl1 = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (gl1) return { webgl2: false, webgl1: true, fallback2d: false };
  } catch {}
  return { webgl2: false, webgl1: false, fallback2d: true };
}

export class QualityManager {
  constructor({ onChange, forcedTier } = {}) {
    this._onChange = onChange || null;
    this._support = detectWebGLSupport();
    this._tier = QUALITY_TIERS[forcedTier] ? forcedTier : this._detectInitialTier();
    this._emaFps = 60;
    this._lowFpsSec = 0;
    this._locked = Boolean(forcedTier);
  }

  _detectInitialTier() {
    if (this._support.fallback2d) return 'low';
    const isMobile = typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    const mem = typeof navigator !== 'undefined' ? Number(navigator.deviceMemory || 0) : 0;
    const cores = typeof navigator !== 'undefined' ? Number(navigator.hardwareConcurrency || 0) : 0;
    if (isMobile) {
      if ((mem && mem <= 3) || (cores && cores <= 4)) return 'low';
      return 'medium';
    }
    if (!this._support.webgl2 || (mem && mem <= 4)) return 'medium';
    return (cores && cores >= 8) ? 'ultra' : 'high';
  }

  get support() {
    return this._support;
  }

  get tier() {
    return this._tier;
  }

  get profile() {
    return QUALITY_TIERS[this._tier] || QUALITY_TIERS.medium;
  }

  get emaFps() {
    return this._emaFps;
  }

  setTier(tierId, lock = true) {
    if (!QUALITY_TIERS[tierId]) return false;
    this._locked = lock;
    if (this._tier === tierId) return false;
    this._tier = tierId;
    this._onChange?.(this.profile);
    return true;
  }

  recordFrame(rawDtSec) {
    if (rawDtSec <= 0 || rawDtSec > 0.25) return;
    const instFps = 1 / rawDtSec;
    this._emaFps = this._emaFps * 0.92 + instFps * 0.08;
    if (this._locked) return;

    if (this._emaFps < 34) {
      this._lowFpsSec += rawDtSec;
      if (this._lowFpsSec >= 2.2) {
        this._lowFpsSec = 0;
        const idx = TIER_ORDER.indexOf(this._tier);
        if (idx >= 0 && idx < TIER_ORDER.length - 1) {
          this._tier = TIER_ORDER[idx + 1];
          this._onChange?.(this.profile);
        }
      }
    } else {
      this._lowFpsSec = Math.max(0, this._lowFpsSec - rawDtSec * 0.5);
    }
  }
}
