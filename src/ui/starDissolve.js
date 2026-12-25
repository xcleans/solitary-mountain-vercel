// 全站二级交互「星尘凝结 · 化星消散」轻量 2D Canvas 粒子引擎
// 性能策略：仅在有消散星尘/星环涟漪存活的 ~0.7s 内运行 rAF，粒子归零即彻底休眠（平时 0% CPU / 0% GPU）

const SEASON_PALETTES = {
  spring: ['#ffd8ea', '#fff4e2', '#f6d58e', '#c6f6e4'],
  summer: ['#7be3f6', '#b8ffd6', '#f6d58e', '#eaf7ff'],
  autumn: ['#ffd28c', '#f5a55d', '#f6d58e', '#fff1d8'],
  winter: ['#dff2ff', '#ffffff', '#9ed4ff', '#f5e7c8'],
  stargaze: ['#b8d4ff', '#f2f6ff', '#ffe8be', '#7be3f6']
};

let canvas = null;
let ctx = null;
let rafId = 0;
let dpr = 1;
let width = 0;
let height = 0;
let lastTs = 0;
let contextProvider = null;

const particles = [];
const ripples = [];

function prefersReducedMotion() {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function setStarDissolveContextProvider(fn) {
  contextProvider = typeof fn === 'function' ? fn : null;
}

function getActivePalette() {
  const info = contextProvider?.() || {};
  if (info.isStargaze) return SEASON_PALETTES.stargaze;
  return SEASON_PALETTES[info.seasonId] || SEASON_PALETTES.spring;
}

function ensureCanvas() {
  if (typeof document === 'undefined') return false;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'starDissolveCanvas';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:95;';
    document.body.appendChild(canvas);
    ctx = canvas.getContext('2d');
    const resize = () => {
      if (!canvas || !ctx) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth || 1280;
      height = window.innerHeight || 720;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });
  }
  return Boolean(ctx);
}

function startLoop() {
  if (rafId || !ctx) return;
  lastTs = performance.now();
  const step = (now) => {
    const dt = Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000));
    lastTs = now;
    ctx.clearRect(0, 0, width, height);

    // 1) 绘制星环坍缩/展开涟漪
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      rp.age += dt;
      const t = rp.age / rp.life;
      if (t >= 1) {
        ripples.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      const radius = rp.r0 + (rp.r1 - rp.r0) * ease;
      const alpha = (1 - t) * rp.alpha;
      ctx.save();
      ctx.strokeStyle = rp.color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 1.2 * (1 - t * 0.5);
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, Math.max(1, radius), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 2) 绘制飘散星尘微粒（柔光核 + 亮星十字微芒 + 丝滑拖尾）
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        particles.splice(i, 1);
        continue;
      }
      const t = p.age / p.life;
      p.prevX = p.x;
      p.prevY = p.y;

      // 空气微阻 + 山风轻扬涡旋
      const sway = Math.sin(p.age * p.freq + p.phase) * p.swayAmp;
      p.vx = p.vx * Math.pow(p.drag, dt * 60) + (p.ax + sway * 0.15) * dt;
      p.vy = p.vy * Math.pow(p.drag, dt * 60) + p.ay * dt;
      p.x += p.vx * dt * 60;
      p.y += p.vy * dt * 60;

      const fadeIn = Math.min(1, t * 7.0);
      const fadeOut = Math.pow(1 - t, 1.55);
      const twinkle = 0.72 + 0.28 * Math.sin(p.age * 16 + p.phase);
      const alpha = p.alpha * fadeIn * fadeOut * twinkle;
      if (alpha < 0.01) continue;

      const sz = p.size * (1 - t * 0.35);

      // 极轻星尘拖尾
      const dx = p.x - p.prevX;
      const dy = p.y - p.prevY;
      if (dx * dx + dy * dy > 0.35) {
        ctx.strokeStyle = p.color;
        ctx.globalAlpha = alpha * 0.38;
        ctx.lineWidth = Math.max(0.7, sz * 0.55);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x - dx * 2.2, p.y - dy * 2.2);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }

      // 柔光外晕
      ctx.fillStyle = p.color;
      ctx.globalAlpha = alpha * 0.28;
      ctx.beginPath();
      ctx.arc(p.x, p.y, sz * 2.35, 0, Math.PI * 2);
      ctx.fill();

      // 白炽核心
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = alpha * 0.92;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.6, sz * 0.72), 0, Math.PI * 2);
      ctx.fill();

      // 约 26% 亮星粒叠加极细四角星芒
      if (p.sparkle && sz > 1.25) {
        const arm = sz * 3.4 * (0.75 + 0.25 * twinkle);
        ctx.strokeStyle = p.color;
        ctx.globalAlpha = alpha * 0.65;
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(p.x - arm, p.y);
        ctx.lineTo(p.x + arm, p.y);
        ctx.moveTo(p.x, p.y - arm);
        ctx.lineTo(p.x, p.y + arm);
        ctx.stroke();
      }
    }
    ctx.restore();

    if (particles.length > 0 || ripples.length > 0) {
      rafId = requestAnimationFrame(step);
    } else {
      rafId = 0;
      ctx.clearRect(0, 0, width, height);
    }
  };
  rafId = requestAnimationFrame(step);
}

/**
 * 将即将关闭/发送的二级界面元素在原位溶解为微光星尘，随山风飘散入星海
 * @param {HTMLElement|null} el
 * @param {{ style?: 'card' | 'drawer' | 'ascend', count?: number }} opts
 */
export function dissolveElementToStars(el, { style = 'card', count } = {}) {
  if (!el || prefersReducedMotion()) return;
  const rect = el.getBoundingClientRect?.();
  if (!rect || rect.width < 8 || rect.height < 8) return;
  if (!ensureCanvas()) return;

  const palette = getActivePalette();
  const isDrawer = style === 'drawer';
  const isAscend = style === 'ascend';
  const n = count || (isDrawer ? 46 : (isAscend ? 36 : 28));
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;

  for (let i = 0; i < n; i++) {
    let x;
    let y;
    if (isDrawer) {
      // 侧抽屉：沿左侧星光边界与内部均匀采样，向左上方星海飘散
      const alongLeftEdge = Math.random() < 0.55;
      x = alongLeftEdge
        ? rect.left + Math.random() * Math.min(36, rect.width * 0.22)
        : rect.left + Math.random() * rect.width * 0.85;
      y = rect.top + Math.random() * rect.height;
    } else {
      // 卡片/底部条：60% 沿四周边框起散，40% 内部星屑溶解
      if (Math.random() < 0.6) {
        const edge = Math.floor(Math.random() * 4);
        if (edge === 0) { x = rect.left + Math.random() * rect.width; y = rect.top; }
        else if (edge === 1) { x = rect.left + Math.random() * rect.width; y = rect.bottom; }
        else if (edge === 2) { x = rect.left; y = rect.top + Math.random() * rect.height; }
        else { x = rect.right; y = rect.top + Math.random() * rect.height; }
      } else {
        x = rect.left + Math.random() * rect.width;
        y = rect.top + Math.random() * rect.height;
      }
    }

    let vx;
    let vy;
    let ax;
    let ay;
    if (isDrawer) {
      vx = -0.9 - Math.random() * 1.9;
      vy = -0.55 - Math.random() * 1.15;
      ax = -0.35;
      ay = -0.45;
    } else if (isAscend) {
      // 放灯/问风发送：向中心微聚并轻盈升空，与 3D 天灯/蒲公英接力
      const toCenter = (cx - x) / Math.max(80, rect.width);
      vx = toCenter * (0.9 + Math.random() * 0.9) + (Math.random() - 0.5) * 0.55;
      vy = -1.6 - Math.random() * 1.9;
      ax = (Math.random() - 0.5) * 0.25;
      ay = -0.9;
    } else {
      // 常规浮卡：柔和向上与微风飘散
      const outX = (x - cx) / Math.max(60, rect.width);
      vx = outX * 0.65 + (Math.random() - 0.35) * 0.85;
      vy = -0.55 - Math.random() * 1.25;
      ax = 0.22;
      ay = -0.48;
    }

    particles.push({
      x,
      y,
      prevX: x,
      prevY: y,
      vx,
      vy,
      ax,
      ay,
      drag: 0.972,
      size: 1.0 + Math.random() * 1.95,
      alpha: 0.68 + Math.random() * 0.32,
      color: palette[i % palette.length],
      age: 0,
      life: (isAscend ? 0.62 : 0.52) + Math.random() * 0.38,
      phase: Math.random() * Math.PI * 2,
      freq: 3.0 + Math.random() * 4.5,
      swayAmp: 0.5 + Math.random() * 1.2,
      sparkle: Math.random() < 0.28
    });
  }

  // 卡片收起时在中心补一圈极淡微光星纹
  if (!isDrawer) {
    ripples.push({
      x: cx,
      y: cy,
      r0: Math.min(rect.width, rect.height) * 0.22,
      r1: Math.max(rect.width, rect.height) * 0.56,
      age: 0,
      life: 0.45,
      alpha: 0.22,
      color: palette[0]
    });
  }

  startLoop();
}

/**
 * 星环菜单展开/收起时的中心星纹涟漪 + 微尘爆发
 */
export function pulseOrbitRingFX(el, opening = false) {
  if (!el || prefersReducedMotion()) return;
  const rect = el.getBoundingClientRect?.();
  if (!rect || rect.width < 4) return;
  if (!ensureCanvas()) return;

  const palette = getActivePalette();
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;

  ripples.push({
    x: cx,
    y: cy,
    r0: opening ? 10 : 38,
    r1: opening ? 48 : 8,
    age: 0,
    life: 0.42,
    alpha: opening ? 0.38 : 0.32,
    color: opening ? '#7be3f6' : '#f6d58e'
  });

  const n = opening ? 10 : 14;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const sp = opening ? (0.9 + Math.random() * 1.1) : (0.45 + Math.random() * 0.9);
    const rStart = opening ? 12 : (24 + Math.random() * 24);
    particles.push({
      x: cx + Math.cos(ang) * rStart,
      y: cy + Math.sin(ang) * rStart,
      prevX: cx + Math.cos(ang) * rStart,
      prevY: cy + Math.sin(ang) * rStart,
      vx: Math.cos(ang) * (opening ? sp : -sp * 0.5) + (opening ? 0 : -0.3),
      vy: Math.sin(ang) * (opening ? sp : -sp * 0.5) - 0.35,
      ax: 0,
      ay: -0.35,
      drag: 0.95,
      size: 0.9 + Math.random() * 1.35,
      alpha: 0.72,
      color: palette[i % palette.length],
      age: 0,
      life: 0.38 + Math.random() * 0.28,
      phase: Math.random() * Math.PI * 2,
      freq: 5.0,
      swayAmp: 0.4,
      sparkle: i % 3 === 0
    });
  }

  startLoop();
}

export function getStarDissolveStats() {
  return {
    activeParticles: particles.length,
    activeRipples: ripples.length,
    running: Boolean(rafId)
  };
}
