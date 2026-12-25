// 全站二级交互「柔光星尘聚合 · 整体裂变化星」轻量 2D Canvas 引擎
// 视觉准则：
// 1) 零左右/上下滑动、零圆形光环与圆形遮罩孔洞
// 2) 出现：柔和细碎的星尘向菜单全域汇拢，菜单原地如星雾凝结般随星尘渐显（微暖泛光 → 冷却通透）
// 3) 隐藏：菜单原地整体裂解虚化，全域同步逸出细碎柔光菱形星片与拖尾微尘飘入星海
// 4) 低刺眼度：克制叠加亮度与颗粒尺寸，避免白曝刺眼；粒子归零即彻底休眠（0% CPU / 0% GPU）

const SEASON_PALETTES = {
  spring: ['#f2c4da', '#f3e4cf', '#e8c788', '#b4e4d2'],
  summer: ['#7ecce0', '#a6e6c4', '#e8c788', '#d2e6f5'],
  autumn: ['#e8be84', '#e09a5c', '#e6c58a', '#f0dec4'],
  winter: ['#c6ddf2', '#e4effa', '#8fc0e8', '#e6d8be'],
  stargaze: ['#a2c0eb', '#dce6f7', '#e8d4ae', '#7ecce0']
};

const EMBER_SOFT = '#e8ba78';
const EMBER_CORE = '#f6ebd6';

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

// 预渲染克制柔和的光晕精灵（低中心亮度、无刺眼白曝）
function getGlowSprite(color) {
  let sp = spriteCache.get(color);
  if (sp) return sp;
  sp = document.createElement('canvas');
  sp.width = sp.height = 48;
  const g = sp.getContext('2d');
  const grad = g.createRadialGradient(24, 24, 0, 24, 24, 24);
  grad.addColorStop(0, `${color}cc`);
  grad.addColorStop(0.28, `${color}66`);
  grad.addColorStop(0.65, `${color}1e`);
  grad.addColorStop(1, `${color}00`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 48, 48);
  spriteCache.set(color, sp);
  return sp;
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

// ---------- 粒子生成（细碎柔和、无过曝、无圆形光环） ----------
function spawnFissionStar(x, y, style, palette, cx, cy, isShard = false) {
  const dx = x - cx;
  const dy = y - cy;
  const dist = Math.hypot(dx, dy) || 1;
  const outSp = style === 'sat' ? (0.48 + Math.random() * 0.72) : (0.28 + Math.random() * 0.68);
  const randAng = Math.random() * Math.PI * 2;
  let vx = (dx / dist) * outSp + Math.cos(randAng) * 0.52;
  let vy = (dy / dist) * (outSp * 0.55) + Math.sin(randAng) * 0.42 - (style === 'ascend' ? 1.25 : 0.58) - Math.random() * 0.85;
  const ax = (Math.random() - 0.48) * 0.24;
  const ay = style === 'ascend' ? -0.76 : -0.44;
  if (style === 'drawer') vx -= 0.25 + Math.random() * 0.45;

  particles.push({
    x,
    y,
    prevX: x,
    prevY: y,
    vx,
    vy,
    ax,
    ay,
    drag: 0.984,
    size: isShard ? (1.15 + Math.random() * 1.15) : (0.75 + Math.random() * 0.95),
    alpha: 0.52 + Math.random() * 0.24,
    coolColor: palette[(Math.random() * palette.length) | 0],
    hot: true,
    isShard,
    rot: Math.random() * Math.PI * 2,
    vRot: (Math.random() - 0.5) * 5.2,
    age: 0,
    life: 0.88 + Math.random() * 0.76,
    phase: Math.random() * Math.PI * 2,
    freq: 2.8 + Math.random() * 3.6,
    swayAmp: 0.45 + Math.random() * 1.0,
    sparkle: isShard && Math.random() < 0.45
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
    swirl: (Math.random() - 0.5) * 62,
    size: 0.8 + Math.random() * 1.0,
    alpha: 0.48 + Math.random() * 0.24,
    coolColor: color,
    age: -delay,
    life,
    phase: Math.random() * Math.PI * 2,
    sparkle: Math.random() < 0.22
  });
}

function drawStarParticle(p, alpha, sz, useHot) {
  const col = useHot ? EMBER_SOFT : p.coolColor;
  const dx = p.x - p.prevX;
  const dy = p.y - p.prevY;
  const distSq = dx * dx + dy * dy;

  // 细轻拖尾
  if (distSq > 0.24) {
    const tailScale = p.gather ? 2.4 : 2.0;
    ctx.strokeStyle = col;
    ctx.globalAlpha = alpha * 0.32;
    ctx.lineWidth = Math.max(0.6, sz * 0.52);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x - dx * tailScale, p.y - dy * tailScale);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }

  // 柔和微晕（克制尺寸与透明度，绝不过曝）
  const sprite = getGlowSprite(col);
  const r = sz * 2.5;
  ctx.globalAlpha = alpha * 0.42;
  ctx.drawImage(sprite, p.x - r, p.y - r, r * 2, r * 2);

  // 菱形碎星片（无圆盘感）
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.isShard ? p.rot : 0);
  ctx.fillStyle = useHot ? EMBER_CORE : '#f2f6ff';
  ctx.globalAlpha = alpha * 0.72;
  const s = Math.max(0.65, sz * 0.78);
  ctx.beginPath();
  ctx.moveTo(0, -s * 1.35);
  ctx.lineTo(s * 0.75, 0);
  ctx.lineTo(0, s * 1.35);
  ctx.lineTo(-s * 0.75, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 极细十字微芒
  if (p.sparkle && sz > 0.95) {
    const arm = sz * 3.0;
    ctx.strokeStyle = useHot ? EMBER_CORE : col;
    ctx.globalAlpha = alpha * 0.40;
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.moveTo(p.x - arm, p.y); ctx.lineTo(p.x + arm, p.y);
    ctx.moveTo(p.x, p.y - arm); ctx.lineTo(p.x, p.y + arm);
    ctx.stroke();
  }
}

// ---------- 任务步进 1：整体裂解 · 化星飘散（0 滑动、0 圆形） ----------
function stepFissionJob(job, dt) {
  job.t += dt;
  const { el, rect, style, palette, delay, dur, cx, cy } = job;
  const heatIn = Math.min(1, job.t / Math.max(0.05, delay));
  const local = Math.max(0, job.t - delay);
  const p = Math.min(1, local / dur);
  const ep = easeInOutCubic(p);

  // 原地微微泛暖 → 整体柔雾化淡出（无任何圆形孔洞，无任何左右/上下滑动）
  const warm = heatIn * (1 - p * 0.45);
  el.style.filter = `brightness(${(1 + warm * 0.24).toFixed(3)}) blur(${(ep * 5.2).toFixed(2)}px)`;
  el.style.opacity = Math.max(0, 1 - Math.pow(ep, 1.15)).toFixed(3);

  // 在整块菜单全域持续同步剥离细碎菱形星片（呈现整体裂解化星飘散）
  if (p < 0.85) {
    const emitCount = Math.max(1, Math.round(job.emitPerSec * dt));
    for (let k = 0; k < emitCount; k++) {
      // 45% 沿四边逸散，55% 从菜单内部全域同步裂出
      let x;
      let y;
      if (Math.random() < 0.45) {
        const edge = Math.floor(Math.random() * 4);
        if (edge === 0) { x = rect.left + Math.random() * rect.width; y = rect.top + Math.random() * 8; }
        else if (edge === 1) { x = rect.left + Math.random() * rect.width; y = rect.bottom - Math.random() * 8; }
        else if (edge === 2) { x = rect.left + Math.random() * 8; y = rect.top + Math.random() * rect.height; }
        else { x = rect.right - Math.random() * 8; y = rect.top + Math.random() * rect.height; }
      } else {
        x = rect.left + Math.random() * rect.width;
        y = rect.top + Math.random() * rect.height;
      }
      spawnFissionStar(x, y, style, palette, cx, cy, Math.random() < 0.45);
    }
  }

  if (job.t >= delay + dur) {
    job.finish();
    return false;
  }
  return true;
}

// ---------- 任务步进 2：星尘汇拢 · 原地渐显（0 滑动、0 圆形） ----------
function stepAssembleJob(job, dt) {
  job.t += dt;
  const { el, delay, dur } = job;
  const local = Math.max(0, job.t - delay);
  const p = Math.min(1, local / dur);
  const ep = easeOutCubic(p);

  if (local <= 0.001) {
    el.style.opacity = '0';
    el.style.filter = 'brightness(1.25) blur(5px)';
    return true;
  }

  // 随星尘落定原地渐显并由柔光微暖冷却为清晰玻璃（无圆形遮罩、无滑动）
  const heatRemain = Math.pow(1 - ep, 1.4);
  el.style.opacity = ep.toFixed(3);
  el.style.filter = heatRemain > 0.02
    ? `brightness(${(1 + heatRemain * 0.24).toFixed(3)}) blur(${(heatRemain * 4.5).toFixed(2)}px)`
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

    ctx.save();
    ctx.globalCompositeOperation = 'screen';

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
        const e = easeInOutCubic(t);
        const ddx = p.tx - p.sx;
        const ddy = p.ty - p.sy;
        const len = Math.hypot(ddx, ddy) || 1;
        const arc = Math.sin(t * Math.PI) * p.swirl;
        p.x = p.sx + ddx * e + (-ddy / len) * arc;
        p.y = p.sy + ddy * e + (ddx / len) * arc;
        const alpha = p.alpha * Math.min(1, t * 4.2) * (t > 0.78 ? (1 - t) / 0.22 : 1);
        const fusing = t > 0.68;
        drawStarParticle(p, alpha, p.size * (fusing ? 1.2 : 1.0), fusing);
        continue;
      }

      const sway = Math.sin(p.age * p.freq + p.phase) * p.swayAmp;
      p.vx = p.vx * Math.pow(p.drag, dt * 60) + (p.ax + sway * 0.14) * dt;
      p.vy = p.vy * Math.pow(p.drag, dt * 60) + p.ay * dt;
      p.x += p.vx * dt * 60;
      p.y += p.vy * dt * 60;
      if (p.isShard) p.rot += p.vRot * dt;

      const fadeIn = Math.min(1, t * 7.5);
      const fadeOut = Math.pow(1 - t, 1.5);
      const twinkle = 0.76 + 0.24 * Math.sin(p.age * 14 + p.phase);
      const alpha = p.alpha * fadeIn * fadeOut * twinkle;
      if (alpha < 0.01) continue;
      const stillHot = Boolean(p.hot) && t < 0.24;
      drawStarParticle(p, alpha, p.size * (1 - t * 0.28), stillHot);
    }

    ctx.restore();

    if (particles.length > 0 || jobs.length > 0) {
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
  'color', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'opacity'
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
 * 菜单关闭/隐藏：零滑动、零圆形，原地整体裂解为柔和星尘飘走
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

  const dur = style === 'drawer' ? 0.56 : (style === 'sat' ? 0.34 : 0.48);
  const delay = style === 'sat' ? 0.03 : 0.08;
  const totalParticles = count || (style === 'drawer' ? 88 : (style === 'sat' ? 12 : 56));

  const job = {
    isOut: true,
    style,
    source: el,
    el: ghost,
    rect,
    cx: rect.left + rect.width * 0.5,
    cy: rect.top + rect.height * 0.5,
    palette: getActivePalette(),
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
 * 菜单打开/出现：零滑动、零圆形，四周柔和星尘汇拢并原地凝结显形
 */
export function materializeElementFromStars(el, { style = 'card', count, targetRect } = {}) {
  if (!el || prefersReducedMotion()) return;
  if (!ensureCanvas()) return;
  el.classList.remove('sd-ghosted');
  cancelJobsFor(el);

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

  const palette = getActivePalette();
  const delay = style === 'sat' ? 0.10 : 0.14;
  const dur = style === 'drawer' ? 0.44 : (style === 'sat' ? 0.28 : 0.38);

  const job = {
    isOut: false,
    style,
    source: el,
    el,
    rect,
    palette,
    t: 0,
    delay,
    dur,
    finish: () => {
      el.style.filter = '';
      el.style.opacity = '';
      el.classList.remove('sd-forming');
    }
  };

  el.style.opacity = '0';
  el.style.filter = 'brightness(1.25) blur(5px)';
  jobs.push(job);

  const n = count || (style === 'drawer' ? 76 : (style === 'sat' ? 10 : 48));
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  for (let i = 0; i < n; i++) {
    let tx;
    let ty;
    if (Math.random() < 0.55) {
      const edge = i % 4;
      if (edge === 0) { tx = rect.left + Math.random() * rect.width; ty = rect.top; }
      else if (edge === 1) { tx = rect.left + Math.random() * rect.width; ty = rect.bottom; }
      else if (edge === 2) { tx = rect.left; ty = rect.top + Math.random() * rect.height; }
      else { tx = rect.right; ty = rect.top + Math.random() * rect.height; }
    } else {
      tx = rect.left + (0.08 + Math.random() * 0.84) * rect.width;
      ty = rect.top + (0.08 + Math.random() * 0.84) * rect.height;
    }
    const ang = Math.atan2(ty - cy, tx - cx) + (Math.random() - 0.5) * 1.1;
    const dist = (style === 'sat' ? 32 : 52) + Math.random() * (style === 'sat' ? 48 : 115);
    const sx = Math.min(width - 4, Math.max(4, tx + Math.cos(ang) * dist));
    const sy = Math.min(height - 4, Math.max(4, ty + Math.sin(ang) * dist));
    const pDelay = Math.random() * 0.14;
    const life = (style === 'sat' ? 0.26 : 0.36) + Math.random() * 0.14;
    spawnGatherStar(sx, sy, tx, ty, palette[i % palette.length], pDelay, life);
  }
  startLoop();
}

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
 * 星环展开/收起微尘（彻底移除圆形扩散环，仅保留柔和微星散逸）
 */
export function pulseOrbitRingFX(el, opening = false) {
  if (!el || prefersReducedMotion()) return;
  const rect = el.getBoundingClientRect?.();
  if (!rect || rect.width < 4) return;
  if (!ensureCanvas()) return;

  const palette = getActivePalette();
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  const n = opening ? 8 : 10;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const sp = opening ? (0.65 + Math.random() * 0.75) : (0.4 + Math.random() * 0.65);
    const rStart = opening ? 10 : (18 + Math.random() * 18);
    const x = cx + Math.cos(ang) * rStart;
    const y = cy + Math.sin(ang) * rStart;
    particles.push({
      x,
      y,
      prevX: x,
      prevY: y,
      vx: Math.cos(ang) * (opening ? sp : -sp * 0.4),
      vy: Math.sin(ang) * (opening ? sp : -sp * 0.4) - 0.25,
      ax: 0,
      ay: -0.28,
      drag: 0.96,
      size: 0.75 + Math.random() * 0.85,
      alpha: 0.52,
      coolColor: palette[i % palette.length],
      hot: !opening,
      isShard: i % 2 === 0,
      rot: Math.random() * Math.PI,
      vRot: (Math.random() - 0.5) * 4,
      age: 0,
      life: 0.42 + Math.random() * 0.26,
      phase: Math.random() * Math.PI * 2,
      freq: 4.5,
      swayAmp: 0.35,
      sparkle: i % 3 === 0
    });
  }
  startLoop();
}

export function getStarDissolveStats() {
  return {
    activeParticles: particles.length,
    activeRipples: 0,
    activeJobs: jobs.length,
    running: Boolean(rafId)
  };
}
