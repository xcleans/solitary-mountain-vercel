// 全站二级交互「星群组合漏出 · 整体裂变化星」GPU 原生多核遮罩 + 2D Canvas 粒子引擎
// 出现：无任何左右/上下滑动；四周星尘奔涌至菜单全域 14~22 个星核，星星落定处通过 GPU 多中心径向遮罩同步绽开，随星群组合一块块漏出融合成完整菜单
// 隐藏：无任何左右/上下滑动；菜单原地蓄热泛亮，全域 14~22 处灼热星孔同步裂变扩张，整块菜单同时碎裂化作密集星尘与微晶碎光向星海飘散
// 性能策略：纯 GPU 原生 CSS radial-gradient 多核遮罩（0 异步 PNG 解码），动效结束后 rAF 彻底休眠（平时 0% CPU / 0% GPU）

const SEASON_PALETTES = {
  spring: ['#ffd8ea', '#fff4e2', '#f6d58e', '#c6f6e4'],
  summer: ['#7be3f6', '#b8ffd6', '#f6d58e', '#eaf7ff'],
  autumn: ['#ffd28c', '#f5a55d', '#f6d58e', '#fff1d8'],
  winter: ['#dff2ff', '#ffffff', '#9ed4ff', '#f5e7c8'],
  stargaze: ['#b8d4ff', '#f2f6ff', '#ffe8be', '#7be3f6']
};

const EMBER_HOT = '#ffca78';
const EMBER_CORE = '#fff6df';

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
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  box-sizing: border-box !important;
  overflow: hidden !important;
  will-change: filter, opacity;
}
.sd-ghost * { pointer-events: none !important; animation-play-state: paused !important; }
.sd-forming {
  animation: none !important;
  transition: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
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

// 预渲染柔光精灵（按色值缓存）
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

function easeOutQuart(t) {
  return 1 - Math.pow(1 - t, 4);
}

function setMask(el, maskCss, composite = 'add') {
  el.style.webkitMaskImage = maskCss;
  el.style.maskImage = maskCss;
  if (composite === 'intersect') {
    el.style.webkitMaskComposite = 'source-in';
    el.style.maskComposite = 'intersect';
  } else {
    el.style.webkitMaskComposite = 'source-over';
    el.style.maskComposite = 'add';
  }
}

function clearMask(el) {
  el.style.webkitMaskImage = '';
  el.style.maskImage = '';
  el.style.webkitMaskComposite = '';
  el.style.maskComposite = '';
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

// 在菜单区域内按抖动网格均匀生成 N 个有机星核（确保全区域同时覆盖，绝不呈单向滑动）
function createStarNodes(rect, style) {
  let cols;
  let rows;
  if (style === 'sat') {
    cols = 2;
    rows = 2;
  } else if (style === 'drawer') {
    cols = 2;
    rows = 4; // 8 个大跨度星核遍布整条侧抽屉（合成器开销降 2.5x，视觉更通透）
  } else if (rect.width > rect.height * 2.4) {
    cols = 4;
    rows = 2; // 8 个星核遍布宽底栏
  } else {
    cols = 3;
    rows = 2; // 6 个星核遍布常规卡片/弹窗
  }

  const cellW = rect.width / cols;
  const cellH = rect.height / rows;
  const maxR = Math.hypot(cellW, cellH) * 0.88;
  const nodes = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const u = (c + 0.18 + Math.random() * 0.64) / cols;
      const v = (r + 0.18 + Math.random() * 0.64) / rows;
      nodes.push({
        u,
        v,
        x: rect.left + u * rect.width,
        y: rect.top + v * rect.height,
        maxR: maxR * (0.95 + Math.random() * 0.25),
        // 随机错峰，完全打散方向感，呈现「整体处处同时裂变 / 处处星星组合漏出」
        delayFrac: Math.random() * 0.34,
        spanFrac: 0.56 + Math.random() * 0.22,
        phase: Math.random() * Math.PI * 2,
        burstDone: false
      });
    }
  }
  return nodes;
}

// ---------- 粒子生成 ----------
function spawnFissionStar(x, y, style, palette, cx, cy, isShard = false) {
  const dx = x - cx;
  const dy = y - cy;
  const dist = Math.hypot(dx, dy) || 1;
  // 从整体各处裂变后，向外轻微炸散并随山风轻盈向上飘走（绝不单向平推）
  const outSp = style === 'sat' ? (0.7 + Math.random() * 1.1) : (0.35 + Math.random() * 0.95);
  const randAng = Math.random() * Math.PI * 2;
  let vx = (dx / dist) * outSp + Math.cos(randAng) * 0.72;
  let vy = (dy / dist) * (outSp * 0.65) + Math.sin(randAng) * 0.55 - (style === 'ascend' ? 1.55 : 0.75) - Math.random() * 1.15;
  let ax = (Math.random() - 0.45) * 0.32;
  let ay = style === 'ascend' ? -0.95 : -0.58;

  if (style === 'drawer') {
    vx -= 0.35 + Math.random() * 0.65;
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
    size: isShard ? (1.8 + Math.random() * 2.4) : (1.1 + Math.random() * 2.0),
    alpha: 0.85 + Math.random() * 0.15,
    coolColor: palette[(Math.random() * palette.length) | 0],
    hot: true,
    isShard,
    rot: Math.random() * Math.PI * 2,
    vRot: (Math.random() - 0.5) * 7.0,
    age: 0,
    life: 0.95 + Math.random() * 0.88,
    phase: Math.random() * Math.PI * 2,
    freq: 3.0 + Math.random() * 4.2,
    swayAmp: 0.55 + Math.random() * 1.25,
    sparkle: isShard || Math.random() < 0.38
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
    swirl: (Math.random() - 0.5) * 84,
    size: 1.2 + Math.random() * 2.0,
    alpha: 0.86 + Math.random() * 0.14,
    coolColor: color,
    age: -delay,
    life,
    phase: Math.random() * Math.PI * 2,
    sparkle: Math.random() < 0.42
  });
}

function drawStarParticle(p, alpha, sz, useHot) {
  const col = useHot ? EMBER_HOT : p.coolColor;
  const dx = p.x - p.prevX;
  const dy = p.y - p.prevY;
  const distSq = dx * dx + dy * dy;

  // 丝滑彗尾拖痕
  if (distSq > 0.22) {
    const tailScale = p.gather ? 3.2 : 2.6;
    ctx.strokeStyle = col;
    ctx.globalAlpha = alpha * (p.gather ? 0.55 : 0.44);
    ctx.lineWidth = Math.max(0.8, sz * 0.62);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x - dx * tailScale, p.y - dy * tailScale);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }

  // 柔光外晕
  const sprite = getGlowSprite(col);
  const r = sz * (useHot ? 4.0 : 3.4);
  ctx.globalAlpha = alpha * (useHot ? 0.74 : 0.60);
  ctx.drawImage(sprite, p.x - r, p.y - r, r * 2, r * 2);

  // 裂变星片菱形核心 / 柔和圆核
  if (p.isShard && sz > 1.3) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.fillStyle = useHot ? EMBER_CORE : '#ffffff';
    ctx.globalAlpha = alpha * 0.92;
    const s = sz * 0.95;
    ctx.beginPath();
    ctx.moveTo(0, -s * 1.4);
    ctx.lineTo(s * 0.85, 0);
    ctx.lineTo(0, s * 1.4);
    ctx.lineTo(-s * 0.85, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  } else {
    ctx.fillStyle = useHot ? EMBER_CORE : '#ffffff';
    ctx.globalAlpha = alpha * 0.96;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(0.65, sz * 0.68), 0, Math.PI * 2);
    ctx.fill();
  }

  // 亮星十字星芒
  if (p.sparkle && sz > 1.15) {
    const arm = sz * (useHot ? 4.4 : 3.8);
    ctx.strokeStyle = useHot ? EMBER_CORE : col;
    ctx.globalAlpha = alpha * 0.74;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(p.x - arm, p.y);
    ctx.lineTo(p.x + arm, p.y);
    ctx.moveTo(p.x, p.y - arm);
    ctx.lineTo(p.x, p.y + arm);
    ctx.stroke();
  }
}

// ---------- 任务步进 1：整体裂变 · 化星飘散（0 滑动，全域星孔同时炸散） ----------
function stepFissionJob(job, dt) {
  job.t += dt;
  const { el, rect, style, palette, nodes, delay, dur, borderRadius, cx, cy } = job;
  const heatIn = Math.min(1, job.t / Math.max(0.05, delay));
  const local = Math.max(0, job.t - delay);
  const p = Math.min(1, local / dur);
  const ep = easeInOutCubic(p);

  // 原地静止蓄热（绝不做左右或上下滑动）
  const glowBoost = heatIn * (1 - p * 0.2);
  const blurPx = ep * 2.4;
  el.style.filter = `brightness(${(1 + glowBoost * 0.68).toFixed(3)}) saturate(${(1 + glowBoost * 0.35).toFixed(3)}) blur(${blurPx.toFixed(2)}px)`;
  el.style.boxShadow = `0 0 ${(16 + glowBoost * 28).toFixed(1)}px rgba(255, 208, 130, ${(glowBoost * 0.62).toFixed(3)}), inset 0 0 ${(12 + glowBoost * 22).toFixed(1)}px rgba(255, 236, 185, ${(glowBoost * 0.4).toFixed(3)})`;
  el.style.borderColor = `rgba(255, 228, 170, ${(0.35 + glowBoost * 0.62).toFixed(3)})`;
  // 末段平滑透明归零，保证全浏览器无任何残留边角
  el.style.opacity = (p < 0.58 ? 1 : Math.max(0, 1 - (p - 0.58) / 0.42)).toFixed(3);

  const hotSprite = getGlowSprite(EMBER_HOT);
  const coreSprite = getGlowSprite(EMBER_CORE);

  // 1) 蓄热龟裂期：菜单全域各星核同时点亮星裂火点 + 整体边框发热
  if (local <= 0.001) {
    ctx.save();
    ctx.strokeStyle = EMBER_HOT;
    ctx.globalAlpha = heatIn * 0.62;
    ctx.lineWidth = 1.5 + heatIn * 1.4;
    ctx.shadowColor = EMBER_HOT;
    ctx.shadowBlur = 16;
    drawRoundedRectPath(ctx, rect.left, rect.top, rect.width, rect.height, borderRadius);
    ctx.stroke();
    ctx.restore();

    for (let i = 0; i < nodes.length; i++) {
      const nd = nodes[i];
      const r = 8 + heatIn * 16;
      ctx.globalAlpha = heatIn * 0.58;
      ctx.drawImage(hotSprite, nd.x - r, nd.y - r, r * 2, r * 2);
      ctx.globalAlpha = heatIn * 0.52;
      ctx.drawImage(coreSprite, nd.x - r * 0.45, nd.y - r * 0.45, r * 0.9, r * 0.9);
    }
    return true;
  }

  // 2) 全域同步星孔裂变：用多中心反向 radial-gradient 交集（约 30Hz 更新遮罩字符串，60fps 绘制星尘与余烬环）
  const shouldUpdateMask = (job.t - (job.lastMaskT || -1)) >= 0.032 || p >= 0.96;
  const holeLayers = shouldUpdateMask ? [] : null;
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i];
    const np = Math.min(1, Math.max(0, (p - nd.delayFrac) / nd.spanFrac));
    const nEase = easeOutCubic(np);
    const pxR = nEase * nd.maxR * 1.18;
    const featherPx = Math.max(10, nd.maxR * 0.28);

    if (holeLayers && pxR > 0.5) {
      const inner = Math.max(0, pxR - featherPx * 0.55).toFixed(1);
      const outer = (pxR + featherPx * 0.55).toFixed(1);
      holeLayers.push(
        `radial-gradient(circle at ${(nd.u * 100).toFixed(1)}% ${(nd.v * 100).toFixed(1)}%, transparent ${inner}px, black ${outer}px)`
      );
    }

    // 裂孔刚炸开瞬间：爆发一簇菱形微晶星片
    if (!nd.burstDone && np > 0.04) {
      nd.burstDone = true;
      const burstN = style === 'sat' ? 5 : (style === 'drawer' ? 14 : 11);
      for (let b = 0; b < burstN; b++) {
        const ang = (b / burstN) * Math.PI * 2 + Math.random() * 0.5;
        const rr = 4 + Math.random() * 20;
        spawnFissionStar(nd.x + Math.cos(ang) * rr, nd.y + Math.sin(ang) * rr, style, palette, cx, cy, b % 2 === 0);
      }
    }

    // 正在扩大的裂孔边缘：绘制灼热余烬环 + 持续剥离星尘
    if (np > 0.01 && np < 0.92) {
      const ringAlpha = Math.sin(np * Math.PI) * 0.56;
      ctx.save();
      ctx.strokeStyle = EMBER_HOT;
      ctx.globalAlpha = ringAlpha;
      ctx.lineWidth = 1.6 + (1 - np) * 1.6;
      ctx.beginPath();
      ctx.arc(nd.x, nd.y, Math.max(2, pxR * 0.88), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const rimPts = style === 'sat' ? 2 : 4;
      for (let k = 0; k < rimPts; k++) {
        const ang = Math.random() * Math.PI * 2;
        const rx = nd.x + Math.cos(ang) * pxR * 0.85;
        const ry = nd.y + Math.sin(ang) * pxR * 0.85;
        if (rx >= rect.left - 8 && rx <= rect.right + 8 && ry >= rect.top - 8 && ry <= rect.bottom + 8) {
          const puffR = 12 + (1 - np) * 10;
          ctx.globalAlpha = ringAlpha * 0.72;
          ctx.drawImage(hotSprite, rx - puffR, ry - puffR, puffR * 2, puffR * 2);
          if (Math.random() < job.rimEmitChance) {
            spawnFissionStar(rx, ry, style, palette, cx, cy, Math.random() < 0.34);
          }
        }
      }
    }
  }

  if (holeLayers && holeLayers.length > 0) {
    job.lastMaskT = job.t;
    setMask(el, holeLayers.join(', '), 'intersect');
  }

  if (job.t >= delay + dur) {
    job.finish();
    return false;
  }
  return true;
}

// ---------- 任务步进 2：星群组合 · 逐渐漏出成匣（0 滑动，星星在哪聚集菜单就在哪漏出） ----------
function stepAssembleJob(job, dt) {
  job.t += dt;
  const { el, rect, style, palette, nodes, delay, dur, borderRadius } = job;
  const preP = Math.min(1, job.t / Math.max(0.05, delay));
  const local = Math.max(0, job.t - delay);
  const p = Math.min(1, local / dur);
  const ep = easeOutQuart(p);

  const hotSprite = getGlowSprite(EMBER_HOT);
  const coolSprite = getGlowSprite(palette[0]);

  // 1) 星轨轮廓微光：随星尘聚合从淡亮到融合，完成后柔和隐去
  const frameGlow = local <= 0
    ? Math.pow(preP, 1.6) * 0.55
    : Math.sin(Math.min(1, p) * Math.PI) * 0.72;
  if (frameGlow > 0.02) {
    ctx.save();
    ctx.strokeStyle = p < 0.5 ? EMBER_HOT : palette[0];
    ctx.globalAlpha = frameGlow * 0.65;
    ctx.lineWidth = 1.2 + frameGlow * 1.6;
    ctx.shadowColor = p < 0.5 ? EMBER_HOT : palette[0];
    ctx.shadowBlur = 16 * frameGlow;
    drawRoundedRectPath(ctx, rect.left, rect.top, rect.width, rect.height, borderRadius);
    ctx.stroke();
    ctx.restore();
  }

  // 2) 星尘汇拢预热期：菜单全隐，只见满天星尘向各星核奔涌汇聚
  if (local <= 0.001) {
    el.style.opacity = '0.01';
    setMask(el, 'radial-gradient(circle at 50% 50%, black 0px, transparent 1px)', 'add');
    return true;
  }

  // 3) 随星星组合逐渐漏出：约 30Hz 更新多核径向遮罩，60fps 绘制星核高光
  const shouldUpdateMask = (job.t - (job.lastMaskT || -1)) >= 0.032 || p >= 0.96;
  const revealLayers = shouldUpdateMask ? [] : null;
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i];
    const np = Math.min(1, Math.max(0, (p - nd.delayFrac) / nd.spanFrac));
    if (np <= 0.001) continue;
    const nEase = easeOutCubic(np);
    const pxR = nEase * nd.maxR * 1.28;
    const featherPx = Math.max(12, nd.maxR * 0.34);
    if (revealLayers) {
      const inner = Math.max(0, pxR - featherPx * 0.55).toFixed(1);
      const outer = (pxR + featherPx * 0.55).toFixed(1);
      revealLayers.push(
        `radial-gradient(circle at ${(nd.u * 100).toFixed(1)}% ${(nd.v * 100).toFixed(1)}%, black ${inner}px, transparent ${outer}px)`
      );
    }

    // 星星落定、菜单刚漏出的瞬间在星核处闪耀一团灼亮星辉，随后柔和冷却
    if (np < 0.85) {
      const flare = Math.sin(np * Math.PI);
      const r = 14 + flare * 22;
      ctx.globalAlpha = flare * 0.60;
      ctx.drawImage(np < 0.45 ? hotSprite : coolSprite, nd.x - r, nd.y - r, r * 2, r * 2);
      if (np < 0.55) {
        const arm = 6 + flare * 16;
        ctx.strokeStyle = EMBER_CORE;
        ctx.globalAlpha = flare * 0.68;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(nd.x - arm, nd.y); ctx.lineTo(nd.x + arm, nd.y);
        ctx.moveTo(nd.x, nd.y - arm); ctx.lineTo(nd.x, nd.y + arm);
        ctx.stroke();
      }
    }
  }

  if (revealLayers) {
    job.lastMaskT = job.t;
    if (revealLayers.length > 0) {
      setMask(el, revealLayers.join(', '), 'add');
    } else {
      setMask(el, 'radial-gradient(circle at 50% 50%, black 0px, transparent 1px)', 'add');
    }
  }

  // 刚漏出的星块带暖亮发热微光，随整块融合逐渐冷却为清晰通透玻璃
  const heatRemain = Math.pow(1 - ep, 1.3);
  el.style.opacity = Math.min(1, 0.25 + ep * 0.85).toFixed(3);
  el.style.filter = heatRemain > 0.02
    ? `brightness(${(1 + heatRemain * 0.72).toFixed(3)}) saturate(${(1 + heatRemain * 0.32).toFixed(3)}) blur(${(heatRemain * 3.2).toFixed(2)}px)`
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

    // 2) 叠光混合绘制裂变/聚合光效与全部星尘
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (let i = jobs.length - 1; i >= 0; i--) {
      const alive = jobs[i].isOut
        ? stepFissionJob(jobs[i], dt)
        : stepAssembleJob(jobs[i], dt);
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
        // 汇聚星尘：沿星海弧线精准落入各星核，抵达瞬间发热变金点亮对应区域
        const e = easeInOutCubic(t);
        const ddx = p.tx - p.sx;
        const ddy = p.ty - p.sy;
        const len = Math.hypot(ddx, ddy) || 1;
        const arc = Math.sin(t * Math.PI) * p.swirl;
        p.x = p.sx + ddx * e + (-ddy / len) * arc;
        p.y = p.sy + ddy * e + (ddx / len) * arc;
        const alpha = p.alpha * Math.min(1, t * 4.5) * (t > 0.80 ? (1 - t) / 0.20 : 1);
        const fusing = t > 0.65;
        const sz = p.size * (fusing ? (1 + (t - 0.65) * 2.2) : 1);
        drawStarParticle(p, alpha, sz, fusing);
        continue;
      }

      // 裂变飘散星尘：初生炽金微晶 → 逐渐冷却为季节星色，随山风摇曳远去
      const sway = Math.sin(p.age * p.freq + p.phase) * p.swayAmp;
      p.vx = p.vx * Math.pow(p.drag, dt * 60) + (p.ax + sway * 0.16) * dt;
      p.vy = p.vy * Math.pow(p.drag, dt * 60) + p.ay * dt;
      p.x += p.vx * dt * 60;
      p.y += p.vy * dt * 60;
      if (p.isShard) p.rot += p.vRot * dt;

      const fadeIn = Math.min(1, t * 8);
      const fadeOut = Math.pow(1 - t, 1.45);
      const twinkle = 0.72 + 0.28 * Math.sin(p.age * 16 + p.phase);
      const alpha = p.alpha * fadeIn * fadeOut * twinkle;
      if (alpha < 0.01) continue;
      const stillHot = Boolean(p.hot) && t < 0.30;
      drawStarParticle(p, alpha, p.size * (1 - t * 0.30), stillHot);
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
 * 菜单关闭/隐藏：无任何滑动，原位整体蓄热裂变为密集星尘与微晶碎光飘走
 */
export function dissolveElementToStars(el, { style = 'card' } = {}) {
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
  const nodes = createStarNodes(rect, style);
  const dur = style === 'drawer' ? 0.82 : (style === 'sat' ? 0.44 : 0.72);
  const delay = style === 'sat' ? 0.05 : 0.12;

  const job = {
    isOut: true,
    style,
    source: el,
    el: ghost,
    rect,
    cx: rect.left + rect.width * 0.5,
    cy: rect.top + rect.height * 0.5,
    borderRadius,
    palette: getActivePalette(),
    nodes,
    t: 0,
    delay,
    dur,
    rimEmitChance: style === 'drawer' ? 0.22 : (style === 'sat' ? 0.32 : 0.28),
    finish: () => {
      ghost.remove();
      el.classList.remove('sd-ghosted');
    }
  };

  document.body.appendChild(ghost);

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
  startLoop();
}

/**
 * 菜单打开/出现：无任何滑动，四周星尘向全域各星核汇聚组合，菜单随星群落点逐渐漏出融合成型
 */
export function materializeElementFromStars(el, { style = 'card', count, targetRect } = {}) {
  if (!el || prefersReducedMotion()) return;
  if (!ensureCanvas()) return;
  el.classList.remove('sd-ghosted');
  cancelJobsFor(el);

  // 先挂载 .sd-forming 屏蔽旧 CSS 动画/过渡，再测量精准最终几何位置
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
  const nodes = createStarNodes(rect, style);
  const delay = style === 'sat' ? 0.14 : 0.20;
  const dur = style === 'drawer' ? 0.64 : (style === 'sat' ? 0.36 : 0.54);

  const job = {
    isOut: false,
    style,
    source: el,
    el,
    rect,
    borderRadius,
    palette,
    nodes,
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

  el.style.opacity = '0.01';
  setMask(el, 'radial-gradient(circle at 50% 50%, black 0px, transparent 1px)', 'add');
  jobs.push(job);

  // 将大量星尘精准分配飞向这 12~18 个星核（确保视觉上「星星飞到哪，菜单就在哪逐渐漏出」）
  const perNode = count
    ? Math.max(6, Math.round(count / nodes.length))
    : (style === 'drawer' ? 22 : (style === 'sat' ? 6 : 18));
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;

  for (let ni = 0; ni < nodes.length; ni++) {
    const nd = nodes[ni];
    // 粒子抵达时间与该星核的遮罩漏出启动时刻严格对齐
    const arriveTime = delay + nd.delayFrac * dur + 0.04;
    for (let k = 0; k < perNode; k++) {
      const tx = nd.x + (Math.random() - 0.5) * 26;
      const ty = nd.y + (Math.random() - 0.5) * 26;
      const ang = Math.atan2(ty - cy, tx - cx) + (Math.random() - 0.5) * 1.35;
      const dist = (style === 'sat' ? 38 : 68) + Math.random() * (style === 'sat' ? 68 : 165);
      const sx = Math.min(width - 4, Math.max(4, tx + Math.cos(ang) * dist));
      const sy = Math.min(height - 4, Math.max(4, ty + Math.sin(ang) * dist));
      const pDelay = Math.random() * Math.max(0.04, arriveTime * 0.42);
      const life = Math.max(0.24, arriveTime - pDelay + Math.random() * 0.14);
      spawnGatherStar(sx, sy, tx, ty, palette[(ni + k) % palette.length], pDelay, life);
    }
  }
  startLoop();
}

/**
 * 监听元素由隐藏变为可见（style/class 变化），自动触发「星群组合漏出」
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
      vx: Math.cos(ang) * (opening ? sp : -sp * 0.45),
      vy: Math.sin(ang) * (opening ? sp : -sp * 0.45) - 0.35,
      ax: 0,
      ay: -0.38,
      drag: 0.96,
      size: 1.05 + Math.random() * 1.45,
      alpha: 0.8,
      coolColor: palette[i % palette.length],
      hot: !opening,
      isShard: false,
      rot: 0,
      vRot: 0,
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
