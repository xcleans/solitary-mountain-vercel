// 全站二级交互「星尘合成 · 化星消散」轻量 2D Canvas + CSS Mask 引擎
// 消散：原位残影 → 微热泛光 → 噪声烧蚀溶解（余烬发光边缘）→ 每个蚀去的碎片化作星尘随山风飘散
// 合成：四周星尘汇聚飞入 → 元素沿噪声纹理由内向外凝结显形（冷辉合成边缘）
// 性能策略：仅在动效存活的 ~0.8s 内运行 rAF，归零即休眠（平时 0% CPU / 0% GPU）；遮罩为 ≤56×96 的小图

const SEASON_PALETTES = {
  spring: ['#ffd8ea', '#fff4e2', '#f6d58e', '#c6f6e4'],
  summer: ['#7be3f6', '#b8ffd6', '#f6d58e', '#eaf7ff'],
  autumn: ['#ffd28c', '#f5a55d', '#f6d58e', '#fff1d8'],
  winter: ['#dff2ff', '#ffffff', '#9ed4ff', '#f5e7c8'],
  stargaze: ['#b8d4ff', '#f2f6ff', '#ffe8be', '#7be3f6']
};
const EMBER_HOT = '#ffcf8a';
const EMBER_CORE = '#fff3dc';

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
  st.textContent = `
.sd-ghosted { visibility: hidden !important; transition: none !important; animation: none !important; }
.sd-ghost { position: fixed !important; margin: 0 !important; pointer-events: none !important; z-index: 94 !important;
  transform: none !important; animation: none !important; box-sizing: border-box !important; overflow: hidden !important;
  -webkit-mask-size: 100% 100%; mask-size: 100% 100%; -webkit-mask-repeat: no-repeat; mask-repeat: no-repeat;
  transition: filter 0.14s ease-out !important; }
.sd-ghost * { pointer-events: none !important; animation-play-state: paused !important; }
.sd-forming { -webkit-mask-size: 100% 100%; mask-size: 100% 100%; -webkit-mask-repeat: no-repeat; mask-repeat: no-repeat; }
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

// 预渲染柔光精灵（按颜色缓存），drawImage 远比逐个径向渐变便宜
function getGlowSprite(color) {
  let sp = spriteCache.get(color);
  if (sp) return sp;
  sp = document.createElement('canvas');
  sp.width = sp.height = 64;
  const g = sp.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.18, color);
  grad.addColorStop(0.5, `${color}55`);
  grad.addColorStop(1, `${color}00`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  spriteCache.set(color, sp);
  return sp;
}

// ---------- 噪声场 ----------
function hash2(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function valueNoise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function buildField(cols, rows, style) {
  const seed = (Math.random() * 1e6) | 0;
  const field = new Float32Array(cols * rows);
  const aspect = rows / Math.max(1, cols);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const nx = (i / cols) * 4.2;
      const ny = (j / rows) * 4.2 * aspect;
      const n = valueNoise(nx, ny, seed) * 0.62 + valueNoise(nx * 2.3, ny * 2.3, seed + 7) * 0.28 + hash2(i, j, seed + 3) * 0.1;
      const u = i / Math.max(1, cols - 1);
      const vv = j / Math.max(1, rows - 1);
      let bias;
      if (style === 'drawer') bias = u; // 从靠近画面的左缘先被蚀去，向右收尽
      else if (style === 'ascend') bias = 1 - vv; // 自下而上，宛如被放飞
      else if (style === 'sat') bias = 0.5;
      else bias = vv * 0.55 + Math.abs(u - 0.5) * 0.45; // 卡片：自上沿与两侧先散
      field[j * cols + i] = n * 0.58 + bias * 0.42;
    }
  }
  // 归一化到 [0,1]，保证进度条全程有效
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < field.length; k++) { lo = Math.min(lo, field[k]); hi = Math.max(hi, field[k]); }
  const span = Math.max(1e-4, hi - lo);
  for (let k = 0; k < field.length; k++) field[k] = (field[k] - lo) / span;
  return field;
}

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
function easeInOut(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function createMaskSurface(rect) {
  const cols = Math.max(14, Math.min(56, Math.round(rect.width / 8)));
  const rows = Math.max(10, Math.min(96, Math.round(rect.height / 8)));
  const mc = document.createElement('canvas');
  mc.width = cols;
  mc.height = rows;
  const mctx = mc.getContext('2d');
  const img = mctx.createImageData(cols, rows);
  return { cols, rows, mc, mctx, img };
}

function applyMask(job, alphaFn) {
  const { cols, rows, img, mctx, mc, el } = job;
  const d = img.data;
  for (let k = 0, n = cols * rows; k < n; k++) {
    const o = k * 4;
    d[o] = 255; d[o + 1] = 255; d[o + 2] = 255;
    d[o + 3] = Math.round(alphaFn(k) * 255);
  }
  mctx.putImageData(img, 0, 0);
  const url = `url(${mc.toDataURL()})`;
  el.style.webkitMaskImage = url;
  el.style.maskImage = url;
}

function clearMask(el) {
  el.style.webkitMaskImage = '';
  el.style.maskImage = '';
}

// ---------- 粒子 ----------
function spawnDrift(x, y, style, palette, cx, rectW, warm) {
  let vx;
  let vy;
  let ax;
  let ay;
  if (style === 'drawer') {
    vx = -0.7 - Math.random() * 1.6; vy = -0.5 - Math.random() * 1.1; ax = -0.3; ay = -0.5;
  } else if (style === 'ascend') {
    const toC = (cx - x) / Math.max(80, rectW);
    vx = toC * (0.8 + Math.random() * 0.8) + (Math.random() - 0.5) * 0.5; vy = -1.4 - Math.random() * 1.8; ax = 0; ay = -0.9;
  } else {
    vx = (x - cx) / Math.max(60, rectW) * 0.7 + (Math.random() - 0.4) * 0.7; vy = -0.5 - Math.random() * 1.2; ax = 0.18; ay = -0.5;
  }
  particles.push({
    x, y, prevX: x, prevY: y, vx, vy, ax, ay,
    drag: 0.972,
    size: 0.9 + Math.random() * 1.8,
    alpha: 0.7 + Math.random() * 0.3,
    color: warm && Math.random() < 0.45 ? EMBER_HOT : palette[(Math.random() * palette.length) | 0],
    age: 0,
    life: 0.55 + Math.random() * 0.45,
    phase: Math.random() * Math.PI * 2,
    freq: 3 + Math.random() * 4.5,
    swayAmp: 0.5 + Math.random() * 1.2,
    sparkle: Math.random() < 0.28
  });
}

function spawnGather(sx, sy, tx, ty, color, delay, life) {
  particles.push({
    gather: true, sx, sy, tx, ty,
    x: sx, y: sy, prevX: sx, prevY: sy,
    swirl: (Math.random() - 0.5) * 60,
    size: 0.9 + Math.random() * 1.6,
    alpha: 0.75 + Math.random() * 0.25,
    color,
    age: -delay,
    life,
    phase: Math.random() * Math.PI * 2,
    sparkle: Math.random() < 0.3
  });
}

function drawParticle(p, alpha, sz) {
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
  const sprite = getGlowSprite(p.color);
  const r = sz * 3.2;
  ctx.globalAlpha = alpha * 0.55;
  ctx.drawImage(sprite, p.x - r, p.y - r, r * 2, r * 2);
  ctx.fillStyle = '#ffffff';
  ctx.globalAlpha = alpha * 0.9;
  ctx.beginPath();
  ctx.arc(p.x, p.y, Math.max(0.55, sz * 0.62), 0, Math.PI * 2);
  ctx.fill();
  if (p.sparkle && sz > 1.2) {
    const arm = sz * 3.4;
    ctx.strokeStyle = p.color;
    ctx.globalAlpha = alpha * 0.6;
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.moveTo(p.x - arm, p.y); ctx.lineTo(p.x + arm, p.y);
    ctx.moveTo(p.x, p.y - arm); ctx.lineTo(p.x, p.y + arm);
    ctx.stroke();
  }
}

// ---------- 溶解 / 合成任务推进 ----------
const BAND = 0.11;

function stepJob(job, dt) {
  job.t += dt;
  const local = job.t - job.delay;
  const p = Math.min(1, Math.max(0, local / job.dur));
  const thr = -BAND + easeInOut(p) * (1 + BAND * 2);
  const { field, cols, rows, rect, burned, isOut } = job;
  const cw = rect.width / cols;
  const ch = rect.height / rows;

  // 1) 消散前的「发热」：残影微微泛光增亮
  if (isOut && job.el) {
    const heat = Math.min(1, job.t / 0.1) * (1 - p * 0.6);
    job.el.style.filter = `brightness(${(1 + heat * 0.38).toFixed(3)}) saturate(${(1 + heat * 0.25).toFixed(3)})`;
  }

  if (local >= 0) {
    applyMask(job, (k) => {
      const f = field[k];
      return isOut ? smoothstep(thr, thr + BAND, f) : 1 - smoothstep(thr - BAND, thr, f);
    });

    // 2) 余烬 / 合成辉光边缘 + 新蚀去碎片化星
    const glowColor = isOut ? EMBER_HOT : job.palette[0];
    const sprite = getGlowSprite(glowColor);
    const coreSprite = getGlowSprite(isOut ? EMBER_CORE : '#ffffff');
    const flicker = 0.8 + 0.2 * Math.sin(job.t * 38);
    const glowR = Math.max(cw, ch) * 1.35;
    for (let k = 0, n = cols * rows; k < n; k++) {
      const f = field[k];
      const dist = isOut ? f - thr : thr - f;
      const i = k % cols;
      const j = (k / cols) | 0;
      const x = rect.left + (i + 0.5) * cw;
      const y = rect.top + (j + 0.5) * ch;
      if (dist > -0.01 && dist < BAND * 0.9) {
        const e = (1 - dist / (BAND * 0.9)) * flicker * (1 - p * 0.25);
        ctx.globalAlpha = e * 0.5;
        ctx.drawImage(sprite, x - glowR, y - glowR, glowR * 2, glowR * 2);
        if (e > 0.62) {
          const cr = glowR * 0.45;
          ctx.globalAlpha = (e - 0.62) * 1.3;
          ctx.drawImage(coreSprite, x - cr, y - cr, cr * 2, cr * 2);
        }
      }
      if (!burned[k] && dist <= 0) {
        burned[k] = 1;
        if (isOut && Math.random() < job.spawnProb) {
          spawnDrift(x + (Math.random() - 0.5) * cw, y + (Math.random() - 0.5) * ch, job.style, job.palette, job.cx, rect.width, true);
        }
      }
    }
  }

  if (job.t >= job.delay + job.dur) {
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

    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      rp.age += dt;
      const t = rp.age / rp.life;
      if (t >= 1) { ripples.splice(i, 1); continue; }
      const ease = 1 - Math.pow(1 - t, 3);
      const radius = rp.r0 + (rp.r1 - rp.r0) * ease;
      ctx.save();
      ctx.strokeStyle = rp.color;
      ctx.globalAlpha = (1 - t) * rp.alpha;
      ctx.lineWidth = 1.2 * (1 - t * 0.5);
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, Math.max(1, radius), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (let i = jobs.length - 1; i >= 0; i--) {
      if (!stepJob(jobs[i], dt)) jobs.splice(i, 1);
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
        // 星尘汇聚：弧线飞入目标点，抵达瞬间轻闪
        const e = easeInOut(t);
        const ddx = p.tx - p.sx;
        const ddy = p.ty - p.sy;
        const len = Math.hypot(ddx, ddy) || 1;
        const arc = Math.sin(t * Math.PI) * p.swirl;
        p.x = p.sx + ddx * e + (-ddy / len) * arc;
        p.y = p.sy + ddy * e + (ddx / len) * arc;
        const alpha = p.alpha * Math.min(1, t * 5) * (t > 0.85 ? (1 - t) / 0.15 : 1);
        drawParticle(p, alpha, p.size * (1 + (t > 0.8 ? (t - 0.8) * 2.5 : 0)));
        continue;
      }
      const sway = Math.sin(p.age * p.freq + p.phase) * p.swayAmp;
      p.vx = p.vx * Math.pow(p.drag, dt * 60) + (p.ax + sway * 0.15) * dt;
      p.vy = p.vy * Math.pow(p.drag, dt * 60) + p.ay * dt;
      p.x += p.vx * dt * 60;
      p.y += p.vy * dt * 60;
      const fadeIn = Math.min(1, t * 7);
      const fadeOut = Math.pow(1 - t, 1.55);
      const twinkle = 0.72 + 0.28 * Math.sin(p.age * 16 + p.phase);
      const alpha = p.alpha * fadeIn * fadeOut * twinkle;
      if (alpha < 0.01) continue;
      // 暖色余烬随飘散逐渐冷却为季节星色
      drawParticle(p, alpha, p.size * (1 - t * 0.35));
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
 * 将即将关闭/发送的二级界面元素「化星消散」：原位残影发热 → 噪声烧蚀 → 碎片化作星尘飘散
 * 需在元素被隐藏之前调用（调用方随后可立即隐藏原元素）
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
    filter: 'none',
    transition: 'filter 0.14s ease-out'
  });

  const mask = createMaskSurface(rect);
  const job = {
    isOut: true,
    style,
    source: el,
    el: ghost,
    rect,
    ...mask,
    field: buildField(mask.cols, mask.rows, style),
    burned: new Uint8Array(mask.cols * mask.rows),
    palette: getActivePalette(),
    cx: rect.left + rect.width / 2,
    t: 0,
    delay: 0.07,
    dur: style === 'drawer' ? 0.72 : (style === 'sat' ? 0.42 : 0.6),
    spawnProb: 0,
    finish: () => {
      ghost.remove();
      el.classList.remove('sd-ghosted');
    }
  };
  const budget = count || (style === 'drawer' ? 110 : (style === 'ascend' ? 70 : (style === 'sat' ? 12 : 60)));
  job.spawnProb = Math.min(1, budget / (mask.cols * mask.rows));

  applyMask(job, () => 1);
  document.body.appendChild(ghost);

  // 保持内部滚动位置一致（例如抽屉正文）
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
      x: job.cx,
      y: rect.top + rect.height / 2,
      r0: Math.min(rect.width, rect.height) * 0.22,
      r1: Math.max(rect.width, rect.height) * 0.56,
      age: 0,
      life: 0.5,
      alpha: 0.16,
      color: job.palette[0]
    });
  }
  startLoop();
}

/**
 * 元素刚变为可见时调用：四周星尘汇聚飞入，元素沿噪声纹理凝结显形
 * @param {HTMLElement|null} el
 * @param {{ style?: 'card' | 'drawer' | 'sat', count?: number }} opts
 */
export function materializeElementFromStars(el, { style = 'card', count } = {}) {
  if (!el || prefersReducedMotion()) return;
  if (!ensureCanvas()) return;
  el.classList.remove('sd-ghosted');
  cancelJobsFor(el);
  const rect = el.getBoundingClientRect?.();
  if (!rect || rect.width < 8 || rect.height < 8) return;

  const palette = getActivePalette();
  const mask = createMaskSurface(rect);
  const field = buildField(mask.cols, mask.rows, style === 'drawer' ? 'drawer' : 'sat');
  // 合成从中心向外凝结：叠加径向偏置
  for (let j = 0; j < mask.rows; j++) {
    for (let i = 0; i < mask.cols; i++) {
      const u = i / Math.max(1, mask.cols - 1) - 0.5;
      const v = j / Math.max(1, mask.rows - 1) - 0.5;
      const k = j * mask.cols + i;
      field[k] = field[k] * 0.55 + Math.min(1, Math.hypot(u, v) * 1.4) * 0.45;
    }
  }

  const gatherLife = style === 'sat' ? 0.26 : 0.34;
  const job = {
    isOut: false,
    style,
    source: el,
    el,
    rect,
    ...mask,
    field,
    burned: new Uint8Array(mask.cols * mask.rows),
    palette,
    cx: rect.left + rect.width / 2,
    t: 0,
    delay: gatherLife * 0.55,
    dur: style === 'drawer' ? 0.5 : (style === 'sat' ? 0.3 : 0.42),
    spawnProb: 0,
    finish: () => {
      clearMask(el);
      el.classList.remove('sd-forming');
    }
  };
  el.classList.add('sd-forming');
  applyMask(job, () => 0);
  jobs.push(job);

  const n = count || (style === 'drawer' ? 60 : (style === 'sat' ? 8 : 40));
  const cx = job.cx;
  const cy = rect.top + rect.height / 2;
  for (let i = 0; i < n; i++) {
    const tx = cx + (Math.random() - 0.5) * rect.width * 0.7;
    const ty = cy + (Math.random() - 0.5) * rect.height * 0.7;
    const ang = Math.random() * Math.PI * 2;
    const dist = Math.max(rect.width, rect.height) * 0.5 + 30 + Math.random() * 90;
    const sx = Math.min(width - 4, Math.max(4, cx + Math.cos(ang) * dist));
    const sy = Math.min(height - 4, Math.max(4, cy + Math.sin(ang) * dist));
    spawnGather(sx, sy, tx, ty, palette[i % palette.length], Math.random() * 0.08, gatherLife + Math.random() * 0.1);
  }
  startLoop();
}

/**
 * 监听元素由隐藏变为可见（style/class 变化），自动触发星尘合成
 * MutationObserver 回调在绘制前执行，初始全透明遮罩可避免首帧闪现
 */
export function watchStarMaterialize(el, isVisible, opts = {}) {
  if (!el || typeof MutationObserver === 'undefined') return () => {};
  const { target, ...fxOpts } = opts;
  let wasVisible = Boolean(isVisible(el));
  const mo = new MutationObserver(() => {
    const vis = Boolean(isVisible(el));
    if (vis && !wasVisible) materializeElementFromStars((typeof target === 'function' ? target() : target) || el, fxOpts);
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
    x: cx, y: cy,
    r0: opening ? 10 : 38,
    r1: opening ? 48 : 8,
    age: 0, life: 0.42,
    alpha: opening ? 0.38 : 0.32,
    color: opening ? '#7be3f6' : '#f6d58e'
  });

  const n = opening ? 10 : 14;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const sp = opening ? (0.9 + Math.random() * 1.1) : (0.45 + Math.random() * 0.9);
    const rStart = opening ? 12 : (24 + Math.random() * 24);
    const x = cx + Math.cos(ang) * rStart;
    const y = cy + Math.sin(ang) * rStart;
    particles.push({
      x, y, prevX: x, prevY: y,
      vx: Math.cos(ang) * (opening ? sp : -sp * 0.5) + (opening ? 0 : -0.3),
      vy: Math.sin(ang) * (opening ? sp : -sp * 0.5) - 0.35,
      ax: 0, ay: -0.35, drag: 0.95,
      size: 0.9 + Math.random() * 1.35,
      alpha: 0.72,
      color: palette[i % palette.length],
      age: 0, life: 0.38 + Math.random() * 0.28,
      phase: Math.random() * Math.PI * 2, freq: 5.0, swayAmp: 0.4,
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
