// 全站二级交互「星尘聚合 · 灼光溶蚀 · 化星消散」GPU 同步遮罩 + 2D Canvas 粒子引擎
// 消散：原位残影发热泛金 → GPU 原生线性/径向渐进溶蚀（0 异步 PNG 解码卡顿）→ 活体灼光前沿持续剥离余烬星尘，冷却为季节星色随风飘散
// 出现：四周星海微光弧线奔涌汇聚 → 灼亮星轨光框点亮 → 菜单由内向外发热凝结显形并逐渐冷却为通透星幕
// 性能策略：仅在动效存活期运行 rAF，粒子与任务归零立即彻底休眠（平时 0% CPU / 0% GPU）

const SEASON_PALETTES = {
  spring: ['#ffd8ea', '#fff4e2', '#f6d58e', '#c6f6e4'],
  summer: ['#7be3f6', '#b8ffd6', '#f6d58e', '#eaf7ff'],
  autumn: ['#ffd28c', '#f5a55d', '#f6d58e', '#fff1d8'],
  winter: ['#dff2ff', '#ffffff', '#9ed4ff', '#f5e7c8'],
  stargaze: ['#b8d4ff', '#f2f6ff', '#ffe8be', '#7be3f6']
};

const EMBER_HOT = '#ffca78';
const EMBER_CORE = '#fff5dc';

let canvas = null;
let ctx = null;
let rafId = 0;
let dpr = 1;
let width = 0;
let height = 0;
let lastTs = 0;
let contextProvider = null;
let styleInjected = false;

const particles = [];
const ripples = [];
const jobs = [];
const spriteCache = new Map();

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

function injectStyle() {
  if (styleInjected || typeof document === 'undefined') return;
  styleInjected = true;
  const st = document.createElement('style');
  st.id = 'starDissolveRuntimeStyle';
  st.textContent = `
.sd-ghosted { visibility: hidden !important; transition: none !important; animation: none !important; }
.sd-ghost {
  position: fixed !important;
  margin: 0 !important;
  pointer-events: none !important;
  z-index: 94 !important;
  transform: none !important;
  animation: none !important;
  transition: none !important;
  box-sizing: border-box !important;
  overflow: hidden !important;
  will-change: transform, filter, opacity;
}
.sd-ghost * { pointer-events: none !important; animation-play-state: paused !important; }
.sd-forming {
  animation: none !important;
  transition: none !important;
  will-change: filter, opacity;
}
`;
  document.head.appendChild(st);
}

function ensureCanvas() {
  if (typeof document === 'undefined') return false;
  injectStyle();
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

// 预渲染柔光精灵（按色值缓存），单帧数百粒子 drawImage 仍稳 60fps
function getGlowSprite(color) {
  let sp = spriteCache.get(color);
  if (sp) return sp;
  sp = document.createElement('canvas');
  sp.width = sp.height = 64;
  const g = sp.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.2, color);
  grad.addColorStop(0.55, `${color}55`);
  grad.addColorStop(1, `${color}00`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  spriteCache.set(color, sp);
  return sp;
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function setGradientMask(el, gradientCss) {
  el.style.webkitMaskImage = gradientCss;
  el.style.maskImage = gradientCss;
}

function clearMask(el) {
  el.style.webkitMaskImage = '';
  el.style.maskImage = '';
}

function drawRoundedRectPath(c, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  c.beginPath();
  if (typeof c.roundRect === 'function') {
    c.roundRect(x, y, w, h, rr);
  } else {
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + h, rr);
    c.arcTo(x + w, y + h, x, y + h, rr);
    c.arcTo(x, y + h, x, y, rr);
    c.arcTo(x, y, x + w, y, rr);
    c.closePath();
  }
}

// ---------- 粒子生成 ----------
function spawnDissolveEmber(x, y, style, palette, cx, rectW) {
  let vx;
  let vy;
  let ax;
  let ay;
  if (style === 'drawer') {
    // 抽屉从左向右溶蚀，剥离出的余烬星尘向左上方星海轻扬飘散
    vx = -0.85 - Math.random() * 1.95;
    vy = -0.45 - Math.random() * 1.35;
    ax = -0.38;
    ay = -0.52;
  } else if (style === 'ascend') {
    // 放灯 / 问风发送：向中轴微聚并轻盈升入夜空
    const toC = (cx - x) / Math.max(80, rectW);
    vx = toC * (0.9 + Math.random() * 0.85) + (Math.random() - 0.5) * 0.6;
    vy = -1.55 - Math.random() * 2.1;
    ax = (Math.random() - 0.5) * 0.25;
    ay = -0.95;
  } else if (style === 'sat') {
    const ang = Math.random() * Math.PI * 2;
    const sp = 0.65 + Math.random() * 1.35;
    vx = Math.cos(ang) * sp;
    vy = Math.sin(ang) * sp - 0.55;
    ax = -0.15;
    ay = -0.45;
  } else {
    // 底部浮条 / 浮卡 / 弹窗：随山风斜向上飘散化星
    const outX = (x - cx) / Math.max(70, rectW);
    vx = outX * 0.72 + (Math.random() - 0.38) * 1.15;
    vy = -0.65 - Math.random() * 1.55;
    ax = 0.28;
    ay = -0.58;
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
    drag: 0.982,
    size: 1.35 + Math.random() * 2.45,
    alpha: 0.82 + Math.random() * 0.18,
    coolColor: palette[(Math.random() * palette.length) | 0],
    hot: true,
    age: 0,
    life: 0.95 + Math.random() * 0.82,
    phase: Math.random() * Math.PI * 2,
    freq: 3.2 + Math.random() * 4.2,
    swayAmp: 0.55 + Math.random() * 1.35,
    sparkle: Math.random() < 0.34
  });
}

function spawnGatherStar(sx, sy, tx, ty, color, delay, life) {
  particles.push({
    gather: true,
    sx,
    sy,
    tx,
    ty,
    x: sx,
    y: sy,
    prevX: sx,
    prevY: sy,
    swirl: (Math.random() - 0.5) * 76,
    size: 1.25 + Math.random() * 2.1,
    alpha: 0.85 + Math.random() * 0.15,
    coolColor: color,
    age: -delay,
    life,
    phase: Math.random() * Math.PI * 2,
    sparkle: Math.random() < 0.36
  });
}

function drawStarParticle(p, alpha, sz, useHot) {
  const col = useHot ? EMBER_HOT : p.coolColor;
  const dx = p.x - p.prevX;
  const dy = p.y - p.prevY;
  const distSq = dx * dx + dy * dy;

  // 丝滑彗尾拖痕
  if (distSq > 0.25) {
    const tailScale = p.gather ? 3.1 : 2.5;
    ctx.strokeStyle = col;
    ctx.globalAlpha = alpha * (p.gather ? 0.52 : 0.42);
    ctx.lineWidth = Math.max(0.8, sz * 0.62);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x - dx * tailScale, p.y - dy * tailScale);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }

  // 柔光外晕
  const sprite = getGlowSprite(col);
  const r = sz * (useHot ? 3.9 : 3.3);
  ctx.globalAlpha = alpha * (useHot ? 0.72 : 0.58);
  ctx.drawImage(sprite, p.x - r, p.y - r, r * 2, r * 2);

  // 白炽星核
  ctx.fillStyle = useHot ? EMBER_CORE : '#ffffff';
  ctx.globalAlpha = alpha * 0.95;
  ctx.beginPath();
  ctx.arc(p.x, p.y, Math.max(0.65, sz * 0.68), 0, Math.PI * 2);
  ctx.fill();

  // 亮星十字星芒
  if (p.sparkle && sz > 1.2) {
    const arm = sz * (useHot ? 4.2 : 3.6);
    ctx.strokeStyle = useHot ? EMBER_CORE : col;
    ctx.globalAlpha = alpha * 0.72;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(p.x - arm, p.y);
    ctx.lineTo(p.x + arm, p.y);
    ctx.moveTo(p.x, p.y - arm);
    ctx.lineTo(p.x, p.y + arm);
    ctx.stroke();
  }
}

// ---------- 任务步进（GPU 原生梯度遮罩 + 灼热溶蚀/凝结前沿） ----------
function stepDissolveJob(job, dt) {
  job.t += dt;
  const { el, rect, style, palette, delay, dur, borderRadius } = job;
  const heatIn = Math.min(1, job.t / Math.max(0.06, delay));
  const local = Math.max(0, job.t - delay);
  const p = Math.min(1, local / dur);
  const ep = easeInOutCubic(p);

  // 1) 残影发热发光 + 轻盈风漂
  const dx = style === 'drawer' ? ep * 12 : (style === 'sat' ? 0 : ep * 4);
  const dy = style === 'drawer' ? -ep * 5 : (style === 'ascend' ? -ep * 28 : -ep * 12);
  const left = rect.left + dx;
  const top = rect.top + dy;
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;

  // 灼热阶段亮度明显攀升，随后伴随溶蚀柔化
  const glowBoost = heatIn * (1 - p * 0.25);
  const blurPx = ep * 2.2;
  el.style.filter = `brightness(${(1 + glowBoost * 0.62).toFixed(3)}) saturate(${(1 + glowBoost * 0.35).toFixed(3)}) blur(${blurPx.toFixed(2)}px)`;
  el.style.boxShadow = `0 0 ${(18 + glowBoost * 24).toFixed(1)}px rgba(255, 206, 128, ${(glowBoost * 0.58).toFixed(3)}), inset 0 0 ${(14 + glowBoost * 20).toFixed(1)}px rgba(255, 232, 180, ${(glowBoost * 0.36).toFixed(3)})`;
  el.style.borderColor = `rgba(255, 224, 162, ${(0.35 + glowBoost * 0.6).toFixed(3)})`;

  // 2) 发热蓄能期：边缘先亮起余烬光框并冒出火星
  if (local <= 0.001) {
    ctx.save();
    ctx.strokeStyle = EMBER_HOT;
    ctx.globalAlpha = heatIn * 0.55;
    ctx.lineWidth = 1.6 + heatIn * 1.4;
    ctx.shadowColor = EMBER_HOT;
    ctx.shadowBlur = 16;
    drawRoundedRectPath(ctx, left, top, rect.width, rect.height, borderRadius);
    ctx.stroke();
    ctx.restore();

    // 预热期在边缘零星蹦出火星
    const warmSparks = style === 'sat' ? 1 : 3;
    for (let s = 0; s < warmSparks; s++) {
      const side = Math.random();
      const sx = style === 'drawer'
        ? left + Math.random() * Math.min(26, rect.width * 0.16)
        : left + Math.random() * rect.width;
      const sy = side < 0.5 ? top + Math.random() * rect.height : top + rect.height - Math.random() * 14;
      spawnDissolveEmber(sx, sy, style, palette, left + rect.width * 0.5, rect.width);
    }
    return true;
  }

  // 3) GPU 原生同步遮罩扫过（0 异步解码，60fps 丝滑溶蚀）
  const feather = style === 'sat' ? 32 : 22;
  const frontPct = ep * (100 + feather) - feather * 0.5;
  const a = Math.max(0, frontPct - feather * 0.65).toFixed(1);
  const m = Math.max(0, Math.min(100, frontPct)).toFixed(1);
  const b = Math.min(100, frontPct + feather * 0.65).toFixed(1);

  if (style === 'drawer') {
    // 侧抽屉：从靠近山体的左缘向右侧渐进溶蚀
    setGradientMask(el, `linear-gradient(90deg, transparent ${a}%, rgba(0,0,0,0.45) ${m}%, black ${b}%)`);
  } else if (style === 'ascend') {
    // 放灯/问风发送：从底部向上燃尽升腾
    setGradientMask(el, `linear-gradient(0deg, transparent ${a}%, rgba(0,0,0,0.45) ${m}%, black ${b}%)`);
  } else if (style === 'sat') {
    // 卫星按钮：从外缘向核心坍缩溶散
    const inner = Math.max(0, (1 - ep) * 115).toFixed(1);
    setGradientMask(el, `radial-gradient(circle, black ${Math.max(0, inner - 26).toFixed(1)}%, transparent ${inner}%)`);
  } else {
    // 常规卡片/浮条：顺山风微斜扫过溶蚀
    setGradientMask(el, `linear-gradient(15deg, transparent ${a}%, rgba(0,0,0,0.45) ${m}%, black ${b}%)`);
  }

  // 4) 在移动的溶蚀前沿绘制「灼热余烬丝带」+ 持续剥离星尘粒子
  const hotSprite = getGlowSprite(EMBER_HOT);
  const coreSprite = getGlowSprite(EMBER_CORE);
  const fadeEdge = Math.sin(Math.min(1, p) * Math.PI);
  const emitBudget = Math.max(1, Math.round(job.emitPerSec * dt));

  if (style === 'drawer') {
    const fxBase = left + (ep * 1.04 - 0.02) * rect.width;
    const steps = Math.max(14, Math.round(rect.height / 20));
    for (let s = 0; s <= steps; s++) {
      const frac = s / steps;
      const wave = Math.sin(frac * 9.5 + job.t * 8.5 + job.seed) * 10 + Math.cos(frac * 17 - job.t * 6) * 4;
      const fx = Math.max(left, Math.min(left + rect.width, fxBase + wave));
      const fy = top + frac * rect.height;
      const puffR = 16 + Math.sin(frac * 13 + job.t * 14) * 5;
      ctx.globalAlpha = 0.42 * (0.35 + 0.65 * fadeEdge);
      ctx.drawImage(hotSprite, fx - puffR, fy - puffR, puffR * 2, puffR * 2);
      ctx.globalAlpha = 0.34 * (0.35 + 0.65 * fadeEdge);
      ctx.drawImage(coreSprite, fx - puffR * 0.45, fy - puffR * 0.45, puffR * 0.9, puffR * 0.9);
    }
    for (let k = 0; k < emitBudget; k++) {
      const frac = Math.random();
      const wave = Math.sin(frac * 9.5 + job.t * 8.5 + job.seed) * 11;
      const fx = Math.max(left, Math.min(left + rect.width, fxBase + wave + (Math.random() - 0.5) * 18));
      const fy = top + frac * rect.height;
      spawnDissolveEmber(fx, fy, style, palette, left + rect.width * 0.5, rect.width);
    }
  } else if (style === 'sat') {
    const cx = left + rect.width * 0.5;
    const cy = top + rect.height * 0.5;
    const rr = Math.max(4, (1 - ep) * rect.width * 0.65);
    ctx.globalAlpha = 0.62 * (1 - ep * 0.5);
    ctx.drawImage(hotSprite, cx - rr * 2.2, cy - rr * 2.2, rr * 4.4, rr * 4.4);
    for (let k = 0; k < emitBudget; k++) {
      const ang = Math.random() * Math.PI * 2;
      spawnDissolveEmber(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr, style, palette, cx, rect.width);
    }
  } else {
    // 卡片 / 底部条 / 弹窗：从下缘向上（略带斜风波纹）溶蚀前沿
    const fyBase = top + rect.height * (1.02 - ep * 1.04);
    const steps = Math.max(12, Math.round(rect.width / 22));
    for (let s = 0; s <= steps; s++) {
      const frac = s / steps;
      const tilt = style === 'ascend' ? 0 : (frac - 0.5) * rect.height * 0.24;
      const wave = Math.sin(frac * 10 + job.t * 9 + job.seed) * 7 + Math.cos(frac * 19 - job.t * 7) * 3;
      const fx = left + frac * rect.width;
      const fy = Math.max(top, Math.min(top + rect.height, fyBase + tilt + wave));
      const puffR = 14 + Math.sin(frac * 11 + job.t * 15) * 4.5;
      ctx.globalAlpha = 0.44 * (0.35 + 0.65 * fadeEdge);
      ctx.drawImage(hotSprite, fx - puffR, fy - puffR, puffR * 2, puffR * 2);
      ctx.globalAlpha = 0.35 * (0.35 + 0.65 * fadeEdge);
      ctx.drawImage(coreSprite, fx - puffR * 0.42, fy - puffR * 0.42, puffR * 0.84, puffR * 0.84);
    }
    for (let k = 0; k < emitBudget; k++) {
      const frac = Math.random();
      const tilt = style === 'ascend' ? 0 : (frac - 0.5) * rect.height * 0.24;
      const wave = Math.sin(frac * 10 + job.t * 9 + job.seed) * 8;
      const fx = left + frac * rect.width;
      const fy = Math.max(top, Math.min(top + rect.height, fyBase + tilt + wave + (Math.random() - 0.5) * 14));
      spawnDissolveEmber(fx, fy, style, palette, left + rect.width * 0.5, rect.width);
    }
  }

  if (job.t >= delay + dur) {
    job.finish();
    return false;
  }
  return true;
}

function stepMaterializeJob(job, dt) {
  job.t += dt;
  const { el, rect, style, palette, delay, dur, borderRadius } = job;
  const preP = Math.min(1, job.t / Math.max(0.05, delay));
  const local = Math.max(0, job.t - delay);
  const p = Math.min(1, local / dur);
  const ep = easeOutCubic(p);

  // 1) 星轨光框随星尘汇聚先灼亮，凝结完成后柔和退去
  const frameGlow = local <= 0
    ? Math.pow(preP, 1.4) * 0.78
    : (1 - ep) * 0.85;
  if (frameGlow > 0.02) {
    ctx.save();
    ctx.strokeStyle = p < 0.45 ? EMBER_HOT : palette[0];
    ctx.globalAlpha = frameGlow * 0.75;
    ctx.lineWidth = 1.4 + frameGlow * 2.0;
    ctx.shadowColor = p < 0.45 ? EMBER_HOT : palette[0];
    ctx.shadowBlur = 18 * frameGlow;
    drawRoundedRectPath(ctx, rect.left, rect.top, rect.width, rect.height, borderRadius);
    ctx.stroke();

    // 四角星芒高光点
    const starSprite = getGlowSprite(p < 0.4 ? EMBER_CORE : palette[0]);
    const cr = 10 + frameGlow * 14;
    ctx.globalAlpha = frameGlow * 0.65;
    ctx.drawImage(starSprite, rect.left - cr, rect.top - cr, cr * 2, cr * 2);
    ctx.drawImage(starSprite, rect.right - cr, rect.top - cr, cr * 2, cr * 2);
    ctx.drawImage(starSprite, rect.left - cr, rect.bottom - cr, cr * 2, cr * 2);
    ctx.drawImage(starSprite, rect.right - cr, rect.bottom - cr, cr * 2, cr * 2);
    ctx.restore();
  }

  // 2) 星尘汇拢预热期：菜单本体先隐形蓄能，待星尘抵达再开始凝结
  if (local <= 0.001) {
    el.style.opacity = '0.02';
    setGradientMask(el, 'radial-gradient(circle at 50% 50%, black 0%, transparent 1%)');
    return true;
  }

  // 3) GPU 原生同步遮罩凝结显形 + 发热泛亮冷却过程
  if (style === 'drawer') {
    // 抽屉从右侧星幕向内凝结展开
    const reach = ep * 128;
    const edgeA = Math.max(0, reach - 24).toFixed(1);
    const edgeB = Math.min(130, reach).toFixed(1);
    setGradientMask(el, `linear-gradient(270deg, black ${edgeA}%, rgba(0,0,0,0.45) ${((+edgeA + +edgeB) * 0.5).toFixed(1)}%, transparent ${edgeB}%)`);

    // 凝结前沿辉光丝带
    if (p < 0.92) {
      const fx = rect.right - Math.min(1, ep * 1.05) * rect.width;
      const fuseSprite = getGlowSprite(p < 0.45 ? EMBER_HOT : palette[0]);
      const steps = Math.max(12, Math.round(rect.height / 24));
      for (let s = 0; s <= steps; s++) {
        const fy = rect.top + (s / steps) * rect.height;
        const r = 14 * (1 - p * 0.6);
        ctx.globalAlpha = 0.42 * (1 - p);
        ctx.drawImage(fuseSprite, fx - r, fy - r, r * 2, r * 2);
      }
    }
  } else {
    // 卡片 / 底部条 / 弹窗 / 卫星按钮：从灼亮中心向外凝结成实体
    const radius = ep * 145;
    const inner = Math.max(0, radius - 32).toFixed(1);
    setGradientMask(el, `radial-gradient(circle at 50% 50%, black ${inner}%, rgba(0,0,0,0.4) ${Math.max(0, radius - 14).toFixed(1)}%, transparent ${radius.toFixed(1)}%)`);
  }

  // 凝结初期发热高亮（brightness 1.75 + blur 4.5px），随固化冷却到 1.0 / 0px
  const heatRemain = Math.pow(1 - ep, 1.35);
  el.style.opacity = Math.min(1, 0.12 + ep * 0.96).toFixed(3);
  el.style.filter = heatRemain > 0.02
    ? `brightness(${(1 + heatRemain * 0.78).toFixed(3)}) saturate(${(1 + heatRemain * 0.35).toFixed(3)}) blur(${(heatRemain * 4.5).toFixed(2)}px)`
    : '';

  if (job.t >= delay + dur) {
    job.finish();
    return false;
  }
  return true;
}

function startLoop() {
  if (rafId || !ctx) return;
  lastTs = performance.now();
  const step = (now) => {
    const dt = Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000));
    lastTs = now;
    ctx.clearRect(0, 0, width, height);

    // 1) 星环涟漪
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      rp.age += dt;
      const t = rp.age / rp.life;
      if (t >= 1) { ripples.splice(i, 1); continue; }
      const ease = easeOutCubic(t);
      const radius = rp.r0 + (rp.r1 - rp.r0) * ease;
      ctx.save();
      ctx.strokeStyle = rp.color;
      ctx.globalAlpha = (1 - t) * rp.alpha;
      ctx.lineWidth = 1.4 * (1 - t * 0.45);
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, Math.max(1, radius), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 2) 叠光混合模式绘制溶蚀/凝结前沿 + 全部星尘微粒
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (let i = jobs.length - 1; i >= 0; i--) {
      const alive = jobs[i].isOut
        ? stepDissolveJob(jobs[i], dt)
        : stepMaterializeJob(jobs[i], dt);
      if (!alive) jobs.splice(i, 1);
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age < 0) continue;
      if (p.age >= p.life) { particles.splice(i, 1); continue; }
      const t = p.age / p.life;
      p.prevX = p.x;
      p.prevY = p.y;

      if (p.gather) {
        // 星尘汇聚：沿优雅弧线奔向菜单，撞击融合瞬间发亮变金
        const e = easeInOutCubic(t);
        const ddx = p.tx - p.sx;
        const ddy = p.ty - p.sy;
        const len = Math.hypot(ddx, ddy) || 1;
        const arc = Math.sin(t * Math.PI) * p.swirl;
        p.x = p.sx + ddx * e + (-ddy / len) * arc;
        p.y = p.sy + ddy * e + (ddx / len) * arc;
        const alpha = p.alpha * Math.min(1, t * 4.5) * (t > 0.82 ? (1 - t) / 0.18 : 1);
        const fusing = t > 0.68;
        const sz = p.size * (fusing ? (1 + (t - 0.68) * 2.2) : 1);
        drawStarParticle(p, alpha, sz, fusing);
        continue;
      }

      // 飘散星尘：初生灼热金光 → 0.25s 后逐渐冷却为季节星色，随山风摇曳远去
      const sway = Math.sin(p.age * p.freq + p.phase) * p.swayAmp;
      p.vx = p.vx * Math.pow(p.drag, dt * 60) + (p.ax + sway * 0.16) * dt;
      p.vy = p.vy * Math.pow(p.drag, dt * 60) + p.ay * dt;
      p.x += p.vx * dt * 60;
      p.y += p.vy * dt * 60;

      const fadeIn = Math.min(1, t * 8);
      const fadeOut = Math.pow(1 - t, 1.45);
      const twinkle = 0.72 + 0.28 * Math.sin(p.age * 16 + p.phase);
      const alpha = p.alpha * fadeIn * fadeOut * twinkle;
      if (alpha < 0.01) continue;
      const stillHot = Boolean(p.hot) && t < 0.28;
      drawStarParticle(p, alpha, p.size * (1 - t * 0.32), stillHot);
    }

    ctx.restore();

    if (particles.length > 0 || ripples.length > 0 || jobs.length > 0) {
      rafId = requestAnimationFrame(step);
    } else {
      rafId = 0;
      ctx.clearRect(0, 0, width, height);
    }
  };
  rafId = requestAnimationFrame(step);
}

const COPY_PROPS = [
  'display', 'flexDirection', 'flexWrap', 'alignItems', 'justifyContent', 'gap', 'textAlign',
  'backgroundColor', 'backgroundImage', 'border', 'borderRadius', 'boxShadow', 'padding',
  'color', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
  'backdropFilter', 'webkitBackdropFilter', 'opacity'
];

function cancelJobsFor(el) {
  for (let i = jobs.length - 1; i >= 0; i--) {
    if (jobs[i].source === el || jobs[i].el === el) {
      jobs[i].finish();
      jobs.splice(i, 1);
    }
  }
}

/**
 * 将即将关闭/发送的二级界面元素「灼光溶蚀 · 化星消散」
 * 需在元素被隐藏之前调用（调用方随后可立即隐藏原元素，残影无缝接管溶解过程）
 * @param {HTMLElement|null} el
 * @param {{ style?: 'card' | 'drawer' | 'ascend' | 'sat', count?: number }} opts
 */
export function dissolveElementToStars(el, { style = 'card', count } = {}) {
  if (!el || prefersReducedMotion()) return;
  const rect = el.getBoundingClientRect?.();
  if (!rect || rect.width < 8 || rect.height < 8) return;
  if (!ensureCanvas()) return;
  cancelJobsFor(el);

  const cs = getComputedStyle(el);
  const ghost = el.cloneNode(true);
  ghost.removeAttribute('id');
  ghost.setAttribute('aria-hidden', 'true');
  for (const prop of COPY_PROPS) {
    try { ghost.style[prop] = cs[prop]; } catch { /* noop */ }
  }
  if (cs.display === 'none') ghost.style.display = 'block';
  // 确保透明玻璃面板在遮罩扫过时视觉饱满不闪烁
  if (!cs.backgroundColor || cs.backgroundColor === 'rgba(0, 0, 0, 0)') {
    ghost.style.backgroundColor = 'rgba(10, 16, 28, 0.84)';
  }
  ghost.classList.add('sd-ghost');
  ghost.classList.remove('sd-forming', 'sd-ghosted');
  Object.assign(ghost.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    right: 'auto',
    bottom: 'auto',
    maxHeight: 'none',
    maxWidth: 'none',
    minHeight: '0',
    visibility: 'visible',
    opacity: '1',
    filter: 'none'
  });

  const borderRadius = parseFloat(cs.borderRadius) || 18;
  const dur = style === 'drawer' ? 0.92 : (style === 'sat' ? 0.48 : 0.78);
  const delay = style === 'sat' ? 0.06 : 0.14;
  const totalParticles = count || (style === 'drawer' ? 240 : (style === 'ascend' ? 170 : (style === 'sat' ? 28 : 155)));

  const job = {
    isOut: true,
    style,
    source: el,
    el: ghost,
    rect,
    borderRadius,
    palette: getActivePalette(),
    seed: Math.random() * 100,
    t: 0,
    delay,
    dur,
    emitPerSec: totalParticles / dur,
    finish: () => {
      ghost.remove();
      el.classList.remove('sd-ghosted');
    }
  };

  document.body.appendChild(ghost);

  // 保持内部滚动位置一致（如星幕抽屉正文）
  if (style === 'drawer' || el.scrollHeight > el.clientHeight) {
    const srcNodes = el.querySelectorAll('*');
    const dstNodes = ghost.querySelectorAll('*');
    for (let i = 0; i < srcNodes.length && i < dstNodes.length; i++) {
      if (srcNodes[i].scrollTop > 0) dstNodes[i].scrollTop = srcNodes[i].scrollTop;
    }
    ghost.scrollTop = el.scrollTop;
  }

  el.classList.add('sd-ghosted');
  jobs.push(job);

  if (style !== 'drawer' && style !== 'sat') {
    ripples.push({
      x: rect.left + rect.width * 0.5,
      y: rect.top + rect.height * 0.5,
      r0: Math.min(rect.width, rect.height) * 0.2,
      r1: Math.max(rect.width, rect.height) * 0.62,
      age: 0,
      life: 0.56,
      alpha: 0.24,
      color: EMBER_HOT
    });
  }
  startLoop();
}

/**
 * 元素刚变为可见时调用：四周星海微光弧线汇聚 → 灼亮星框点亮 → 菜单发热凝结显形
 * @param {HTMLElement|null} el
 * @param {{ style?: 'card' | 'drawer' | 'sat', count?: number, targetRect?: DOMRect | { left: number, top: number, width: number, height: number, right?: number, bottom?: number } }} opts
 */
export function materializeElementFromStars(el, { style = 'card', count, targetRect } = {}) {
  if (!el || prefersReducedMotion()) return;
  if (!ensureCanvas()) return;
  el.classList.remove('sd-ghosted');
  cancelJobsFor(el);

  // 先挂载 .sd-forming 禁用旧 CSS animation/transition，再测量最终精准几何位置
  el.classList.add('sd-forming');
  const rawRect = targetRect || el.getBoundingClientRect?.();
  if (!rawRect || rawRect.width < 8 || rawRect.height < 8) {
    el.classList.remove('sd-forming');
    return;
  }
  const rect = {
    left: rawRect.left,
    top: rawRect.top,
    width: rawRect.width,
    height: rawRect.height,
    right: rawRect.right ?? (rawRect.left + rawRect.width),
    bottom: rawRect.bottom ?? (rawRect.top + rawRect.height)
  };

  const cs = getComputedStyle(el);
  const borderRadius = parseFloat(cs.borderRadius) || 18;
  const palette = getActivePalette();
  const gatherLife = style === 'sat' ? 0.34 : 0.44;
  const delay = style === 'sat' ? 0.14 : 0.2;
  const dur = style === 'drawer' ? 0.58 : (style === 'sat' ? 0.34 : 0.48);

  const job = {
    isOut: false,
    style,
    source: el,
    el,
    rect,
    borderRadius,
    palette,
    t: 0,
    delay,
    dur,
    finish: () => {
      clearMask(el);
      el.style.filter = '';
      el.style.opacity = '';
      el.classList.remove('sd-forming');
    }
  };

  el.classList.add('sd-forming');
  el.style.opacity = '0.02';
  setGradientMask(el, 'radial-gradient(circle at 50% 50%, black 0%, transparent 1%)');
  jobs.push(job);

  // 汇聚星尘：60% 精准落在菜单四周边框（组成轮廓），40% 落在内部（凝结主体）
  const n = count || (style === 'drawer' ? 165 : (style === 'sat' ? 20 : 115));
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  for (let i = 0; i < n; i++) {
    let tx;
    let ty;
    if (Math.random() < 0.58) {
      const edge = i % 4;
      if (edge === 0) { tx = rect.left + Math.random() * rect.width; ty = rect.top; }
      else if (edge === 1) { tx = rect.left + Math.random() * rect.width; ty = rect.bottom; }
      else if (edge === 2) { tx = rect.left; ty = rect.top + Math.random() * rect.height; }
      else { tx = rect.right; ty = rect.top + Math.random() * rect.height; }
    } else {
      tx = rect.left + (0.12 + Math.random() * 0.76) * rect.width;
      ty = rect.top + (0.12 + Math.random() * 0.76) * rect.height;
    }

    const ang = Math.atan2(ty - cy, tx - cx) + (Math.random() - 0.5) * 0.9;
    const dist = (style === 'sat' ? 42 : 72) + Math.random() * (style === 'sat' ? 70 : 165);
    const sx = Math.min(width - 4, Math.max(4, tx + Math.cos(ang) * dist));
    const sy = Math.min(height - 4, Math.max(4, ty + Math.sin(ang) * dist));
    spawnGatherStar(
      sx,
      sy,
      tx,
      ty,
      palette[i % palette.length],
      Math.random() * (style === 'sat' ? 0.1 : 0.18),
      gatherLife + Math.random() * 0.18
    );
  }
  startLoop();
}

/**
 * 监听元素由隐藏变为可见（style/class 变化），自动触发「星尘聚合凝结」
 */
export function watchStarMaterialize(el, isVisible, opts = {}) {
  if (!el || typeof MutationObserver === 'undefined') return () => {};
  const { target, ...fxOpts } = opts;
  let wasVisible = Boolean(isVisible(el));
  const mo = new MutationObserver(() => {
    const vis = Boolean(isVisible(el));
    if (vis && !wasVisible) {
      const targetEl = (typeof target === 'function' ? target() : target) || el;
      materializeElementFromStars(targetEl, fxOpts);
    }
    wasVisible = vis;
  });
  mo.observe(el, { attributes: true, attributeFilter: ['style', 'class'] });
  return () => mo.disconnect();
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
    r0: opening ? 10 : 42,
    r1: opening ? 54 : 8,
    age: 0,
    life: 0.46,
    alpha: opening ? 0.44 : 0.36,
    color: opening ? '#7be3f6' : EMBER_HOT
  });

  const n = opening ? 14 : 18;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const sp = opening ? (1.0 + Math.random() * 1.2) : (0.55 + Math.random() * 1.0);
    const rStart = opening ? 12 : (24 + Math.random() * 24);
    const x = cx + Math.cos(ang) * rStart;
    const y = cy + Math.sin(ang) * rStart;
    particles.push({
      x,
      y,
      prevX: x,
      prevY: y,
      vx: Math.cos(ang) * (opening ? sp : -sp * 0.45) + (opening ? 0 : -0.3),
      vy: Math.sin(ang) * (opening ? sp : -sp * 0.45) - 0.35,
      ax: 0,
      ay: -0.38,
      drag: 0.96,
      size: 1.05 + Math.random() * 1.45,
      alpha: 0.8,
      coolColor: palette[i % palette.length],
      hot: !opening,
      age: 0,
      life: 0.45 + Math.random() * 0.32,
      phase: Math.random() * Math.PI * 2,
      freq: 5.0,
      swayAmp: 0.45,
      sparkle: i % 3 === 0
    });
  }
  startLoop();
}

export function getStarDissolveStats() {
  return {
    activeParticles: particles.length,
    activeRipples: ripples.length,
    activeJobs: jobs.length,
    running: Boolean(rafId)
  };
}
