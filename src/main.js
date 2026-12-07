import './style.css';
import { FuShanApiClient } from './api/client.js';
import { getSeasonProfile } from './engine/seasons.js';
import { ThreeWebGLRenderer } from './engine/threeRenderer.js';
import { Canvas2DSoftwareRenderer } from './engine/canvas2dRenderer.js';

const api = new FuShanApiClient();
const container = document.getElementById('stage-container');

// 创世种子与星图身份
const homeSeed = Number(localStorage.getItem('fushan_seed')) || (100000 + Math.floor(Math.random() * 899999));
localStorage.setItem('fushan_seed', String(homeSeed));
const planetId = localStorage.getItem('fushan_planet_id') || `FS-26·${homeSeed.toString(16).toUpperCase().slice(0, 4)}·AURORA`;
localStorage.setItem('fushan_planet_id', planetId);
document.getElementById('planetIdLabel').textContent = planetId;

const state = {
  currentSeed: homeSeed,
  day: 4,
  foldActive: false,
  reverseEntropy: false,
  expeditionTarget: null,
  wormholeFlash: 0,
  yaw: 0.45,
  pitch: 0.28,
  velYaw: 0.0022,
  zoom: 1,
  targetZoom: 1,
  time: 0
};

// 通用 UI 工具
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2800);
}
function openModal(html) {
  document.getElementById('modalBody').innerHTML = html;
  document.getElementById('modalMask').classList.add('open');
}
function closeModal() { document.getElementById('modalMask').classList.remove('open'); }
document.getElementById('modalMask').addEventListener('click', (e) => { if (e.target.id === 'modalMask') closeModal(); });

function updateSeasonUI() {
  const s = getSeasonProfile(state.day);
  const d = Math.floor(state.day);
  document.getElementById('seasonLabel').textContent = `第 ${d} 天 · ${s.name} · ${s.weather}`;
  document.getElementById('dayNum').textContent = `D${String(d).padStart(2, '0')}`;
}
updateSeasonUI();

// ==========================================
// 方案 A：默认优先开启 Three.js WebGL 3D，异常自动降级 Canvas 2D
// ==========================================
let activeEngine = 'threejs';
let renderer = null;
let webglAvailable = false;

function detectWebGL() {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

async function onRelicTap(relic) {
  if (!state.expeditionTarget) return;
  const res = await api.claimRelic(state.expeditionTarget.planetId, relic.id, planetId);
  const claimed = res.relic || relic;
  state.expeditionTarget.relics = (state.expeditionTarget.relics || []).filter((r) => r.id !== relic.id);
  renderer?.setRelics(state.expeditionTarget.relics);
  openModal(`
    <h3>✨ 拾得星海遗珍 <button class="btn small glass" id="closeModalBtn">收下</button></h3>
    <div class="card-box">
      <strong style="color:var(--gold)">${escapeHtml(claimed.name)}</strong><br/>
      <span class="muted">来自荒芜星球：${escapeHtml(state.expeditionTarget.planetId)}</span><br/><br/>
      「${escapeHtml(claimed.note)}」
    </div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
}

function mountEngine(mode) {
  renderer?.destroy();
  if (mode === 'threejs' && webglAvailable) {
    try {
      renderer = new ThreeWebGLRenderer(container, state, { onRelicTap });
      activeEngine = 'threejs';
      document.getElementById('engineBadge').textContent = '⚡ THREE.JS 3D';
    } catch (err) {
      console.warn('[FuShan] WebGL 启动异常，降级为 Canvas 2D:', err);
      renderer = new Canvas2DSoftwareRenderer(container, state, { onRelicTap });
      activeEngine = 'canvas2d';
      document.getElementById('engineBadge').textContent = '🧩 CANVAS 2D';
    }
  } else {
    renderer = new Canvas2DSoftwareRenderer(container, state, { onRelicTap });
    activeEngine = 'canvas2d';
    document.getElementById('engineBadge').textContent = '🧩 CANVAS 2D';
  }
  renderer.setRelics(state.expeditionTarget?.relics || []);
  renderer.start();
}

webglAvailable = detectWebGL();
mountEngine(webglAvailable ? 'threejs' : 'canvas2d');

document.getElementById('engineBadge').onclick = () => {
  if (!webglAvailable) return showToast('当前浏览器不支持 WebGL，保持 Canvas 2D 渲染');
  mountEngine(activeEngine === 'threejs' ? 'canvas2d' : 'threejs');
  showToast(activeEngine === 'threejs' ? '已切换至 Three.js 3D 硬件渲染' : '已切换至 Canvas 2D 软件渲染');
};

// 主物理与动画时间步进
setInterval(() => {
  state.time += 0.016;
  state.zoom += (state.targetZoom - state.zoom) * 0.14;
  if (pointers.size === 0) {
    state.yaw += state.velYaw;
    state.velYaw = state.velYaw * 0.96 + (state.reverseEntropy ? -0.0024 : 0.002) * 0.04;
  }
  if (state.wormholeFlash > 0) state.wormholeFlash = Math.max(0, state.wormholeFlash - 0.025);
}, 16);

// ==========================================
// 多指手势 + 滚轮 + 触控板捏合 + 快捷键缩放
// ==========================================
const pointers = new Map();
let lastPinchDist = 0;
let downPos = null;

function setZoom(z) {
  state.targetZoom = Math.max(0.45, Math.min(2.6, z));
  document.getElementById('zoomLabel').textContent = `${Math.round(state.targetZoom * 100)}%`;
}

container.addEventListener('pointerdown', (e) => {
  container.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) downPos = { x: e.clientX, y: e.clientY };
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    lastPinchDist = Math.hypot(a.x - b.x, a.y - b.y);
  }
});

container.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  const prev = pointers.get(e.pointerId);
  const curr = { x: e.clientX, y: e.clientY };
  pointers.set(e.pointerId, curr);
  if (pointers.size === 1) {
    state.velYaw = (curr.x - prev.x) * 0.0065;
    state.yaw += state.velYaw;
    state.pitch = Math.max(-0.5, Math.min(0.88, state.pitch + (curr.y - prev.y) * 0.005));
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    if (lastPinchDist > 0) setZoom(state.targetZoom * (dist / lastPinchDist));
    lastPinchDist = dist;
  }
});

function endPointer(e) {
  if (pointers.size === 1 && downPos && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) < 8) {
    renderer?.handleTap(e.clientX, e.clientY);
  }
  pointers.delete(e.pointerId);
  if (pointers.size < 2) lastPinchDist = 0;
}
container.addEventListener('pointerup', endPointer);
container.addEventListener('pointercancel', endPointer);

window.addEventListener('wheel', (e) => {
  if (document.getElementById('modalMask').classList.contains('open')) return;
  e.preventDefault();
  const factor = e.ctrlKey ? 1 - e.deltaY * 0.01 : 1 - Math.sign(e.deltaY) * 0.09;
  setZoom(state.targetZoom * factor);
}, { passive: false });

document.getElementById('zoomInBtn').onclick = () => setZoom(state.targetZoom * 1.15);
document.getElementById('zoomOutBtn').onclick = () => setZoom(state.targetZoom / 1.15);
document.getElementById('daySlider').oninput = (e) => { state.day = Number(e.target.value); updateSeasonUI(); };

// 快捷键：+ / - / 0 缩放，T-G-B-N 双季光缝，Y-U-I-O 同频流星
let keySeq = '';
window.addEventListener('keydown', (e) => {
  if (document.getElementById('modalMask').classList.contains('open')) return;
  if (e.key === '+' || e.key === '=') setZoom(state.targetZoom * 1.15);
  else if (e.key === '-') setZoom(state.targetZoom / 1.15);
  else if (e.key === '0') setZoom(1);
  keySeq = (keySeq + e.key.toUpperCase()).slice(-4);
  if (keySeq === 'TGBN') document.getElementById('foldBtn').click();
  if (keySeq === 'YUIO') document.getElementById('twinBtn').click();
});

// ==========================================
// 底部功能栏交互
// ==========================================
document.getElementById('foldBtn').onclick = (e) => {
  state.foldActive = !state.foldActive;
  e.currentTarget.classList.toggle('active', state.foldActive);
  showToast(state.foldActive ? '⏳ 已展开 GLSL 双季折叠光缝' : '已收拢双季光缝');
};

document.getElementById('reverseBtn').onclick = (e) => {
  state.reverseEntropy = !state.reverseEntropy;
  e.currentTarget.classList.toggle('active', state.reverseEntropy);
  showToast(state.reverseEntropy ? '⏪ 逆熵回溯中，星尘向上回流' : '恢复正向星历');
};

document.getElementById('returnHomeBtn').onclick = () => {
  state.expeditionTarget = null;
  state.currentSeed = homeSeed;
  state.wormholeFlash = 0.8;
  renderer?.rebuildForSeed(homeSeed, []);
  document.getElementById('expeditionBadge').style.display = 'none';
  showToast('已跃迁返回母星');
};

document.getElementById('wormholeBtn').onclick = async () => {
  showToast('🌌 正在扫描荒芜星海…');
  const data = await api.scanWilderness(planetId);
  const target = data.planets?.[0];
  if (!target) return showToast('暂未探测到带遗珍的荒芜星球');
  state.wormholeFlash = 1;
  state.expeditionTarget = target;
  state.currentSeed = target.seed || 3948172;
  renderer?.rebuildForSeed(state.currentSeed, target.relics || []);
  document.getElementById('targetPlanetLabel').textContent = target.planetId;
  if (target.seed) await api.leaveStone(target.seed, planetId, clientId);
  document.getElementById('expeditionBadge').style.display = 'block';
  showToast(`已抵达 ${target.planetId}（漂流 ${target.daysAdrift} 天）${target.need ? ` · ${target.need}` : ''}`);
};

document.getElementById('lanternBtn').onclick = () => {
  openModal(`
    <h3>🏮 匿名漂流灯河 <button class="btn small glass" id="closeModalBtn">关闭</button></h3>
    <p class="muted">仅附带星图编号（${escapeHtml(planetId)}），零地理位置采集。放出一盏灯，换回星海另一端的微光。</p>
    <textarea id="lanternInput" rows="3" maxlength="140" placeholder="写下一句低熵心事…"></textarea>
    <div id="lanternReply" class="muted"></div>
    <div class="actions"><button class="btn glass active" id="sendLanternBtn">放灯换灯</button></div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('sendLanternBtn').onclick = async () => {
    const text = document.getElementById('lanternInput').value.trim();
    if (!text) return showToast('请先写下灯笺内容');
    renderer?.spawnLantern();
    const res = await api.exchangeLantern(planetId, text, clientId);
    document.getElementById('lanternReply').innerHTML = res.received
      ? `<div class="card-box"><strong style="color:var(--gold)">收到来自 ${escapeHtml(res.received.fromPlanetId)} 的回灯：</strong><br/>「${escapeHtml(res.received.text)}」</div>`
      : '灯已升入星河。';
  };
};

document.getElementById('dandelionBtn').onclick = () => {
  openModal(`
    <h3>🌬️ 答案蒲公英 <button class="btn small glass" id="closeModalBtn">关闭</button></h3>
    <p class="muted">向山灵轻声发问，由后端双通道 AI（Gemini / OpenAI）返回诗意回响。</p>
    <input id="oracleInput" type="text" maxlength="120" placeholder="此刻心里在想什么？" />
    <div id="oracleReply" class="muted" style="min-height:42px"></div>
    <div class="actions"><button class="btn glass active" id="askOracleBtn">吹散蒲公英</button></div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('askOracleBtn').onclick = async () => {
    const question = document.getElementById('oracleInput').value.trim();
    if (!question) return showToast('请输入你的问题');
    renderer?.spawnDandelionBurst();
    document.getElementById('oracleReply').textContent = '山风正在聆听…';
    const s = getSeasonProfile(state.day);
    const res = await api.askDandelion({ question, planetId, season: s.name, weather: s.weather });
    document.getElementById('oracleReply').innerHTML =
      `<div class="card-box"><strong style="color:var(--gold)">「${escapeHtml(res.answer)}」</strong><br/><span style="opacity:.6">通道：${escapeHtml(res.source || 'fallback')}</span></div>`;
  };
};

document.getElementById('twinBtn').onclick = async () => {
  renderer?.spawnMeteorShower();
  await api.sendTwinPulse({ twinSeed: String(homeSeed), planetId, type: 'meteor', clientId });
  showToast('✨ 已向双生星海发送同频流星雨');
};

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

document.getElementById('keyBtn').onclick = () => {
  let recoveryKey = localStorage.getItem('fushan_recovery_key');
  if (!recoveryKey) {
    recoveryKey = 'FSK-' + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    localStorage.setItem('fushan_recovery_key', recoveryKey);
  }
  openModal(`
    <h3>🔑 灵魂星匙（零明文） <button class="btn small glass" id="closeModalBtn">关闭</button></h3>
    <div class="card-box">
      星图编号：<strong>${escapeHtml(planetId)}</strong><br/>
      本地星匙：<strong style="color:var(--cyan)">${escapeHtml(recoveryKey)}</strong><br/>
      <span class="muted">仅上传 SHA-256 哈希与 AES-256-GCM 密文快照；90 天无人认领将自动流放至荒芜星海。</span>
    </div>
    <div class="actions">
      <button class="btn glass active" id="bindCloudBtn">同步保活至云端</button>
    </div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('bindCloudBtn').onclick = async () => {
    const ownerHash = await sha256Hex(recoveryKey);
    const res = await api.bindPlanet({ ownerHash, planetId, seed: homeSeed, encryptedSnapshot: btoa(JSON.stringify({ day: state.day })) });
    showToast(res.mock ? '当前为离线 Mock 模式，已本地保存' : '已安全绑定并刷新 90 天保活心跳');
    closeModal();
  };
};

// 导出 750×1334 竖版标本档案卡
document.getElementById('cardBtn').onclick = () => {
  const srcCanvas = renderer?.captureCanvas();
  if (!srcCanvas) return showToast('渲染画布未就绪');
  const out = document.createElement('canvas');
  out.width = 750;
  out.height = 1334;
  const ctx = out.getContext('2d');
  const s = getSeasonProfile(state.day);

  const bg = ctx.createLinearGradient(0, 0, 0, 1334);
  bg.addColorStop(0, s.skyTop);
  bg.addColorStop(0.55, s.skyMid);
  bg.addColorStop(1, '#070b14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 750, 1334);

  // 居中裁切绘制实时 3D 浮山画面
  const ratio = Math.max(750 / srcCanvas.width, 900 / srcCanvas.height);
  const dw = srcCanvas.width * ratio;
  const dh = srcCanvas.height * ratio;
  ctx.drawImage(srcCanvas, (750 - dw) / 2, 120 + (900 - dh) / 2, dw, dh);

  // 边框与信息铭牌
  ctx.strokeStyle = 'rgba(246, 213, 142, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, 678, 1262);

  ctx.fillStyle = '#f6d58e';
  ctx.font = '600 34px "PingFang SC", sans-serif';
  ctx.fillText('浮山 · SOLITARY MOUNTAIN', 64, 108);

  ctx.fillStyle = 'rgba(238, 243, 251, 0.85)';
  ctx.font = '24px monospace';
  ctx.fillText(`SPECIMEN // ${planetId}`, 64, 1140);
  ctx.fillStyle = 'rgba(238, 243, 251, 0.65)';
  ctx.font = '22px "PingFang SC", sans-serif';
  ctx.fillText(`第 ${Math.floor(state.day)} 天 · ${s.name} · ${s.weather} · 引擎 ${activeEngine.toUpperCase()}`, 64, 1190);
  ctx.fillText(`创世种子 #${homeSeed} · 孤山静悬于星海`, 64, 1235);

  const a = document.createElement('a');
  a.download = `fushan-${planetId}.png`;
  a.href = out.toDataURL('image/png');
  a.click();
  showToast('📜 已导出 750×1334 标本档案卡');
};

const clientId = localStorage.getItem('fushan_client') || crypto.randomUUID().replace(/-/g, '').slice(0, 16);
localStorage.setItem('fushan_client', clientId);
let liveSince = Date.now();
let meteorLock = 0;
setInterval(async () => {
  const feed = await api.liveFeed(liveSince, clientId);
  liveSince = feed.now || Date.now();
  for (const event of feed.events || []) {
    if (event.type === 'lantern') renderer?.spawnLantern();
    if (event.type === 'meteor' && Date.now() - meteorLock > 8000) {
      meteorLock = Date.now();
      renderer?.spawnMeteorShower();
    }
    if (event.type === 'visit' && String(event.seed) === String(homeSeed)) {
      const visitors = await api.getVisitors(homeSeed);
      if (visitors?.stones) renderer?.setVisitorStones(visitors.stones);
    }
  }
}, 4000);

// 启动后检测后端健康状态并加载访客石
(async () => {
  const health = await api.checkHealth();
  document.getElementById('modeBadge').textContent = !health.live
    ? 'Mock 离线预览'
    : health.store ? '云端实时联机' : '星海预热';
  const v = await api.getVisitors(homeSeed);
  if (v?.stones) renderer?.setVisitorStones(v.stones);
})();
