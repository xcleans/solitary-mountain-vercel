import './style.css';
import { FuShanApiClient } from './api/client.js';
import { AmbientSoundscape } from './engine/audio.js';
import { DAYTIME_LABELS, getSeasonProfile, WEATHER_LABELS } from './engine/seasons.js';
import { ThreeWebGLRenderer } from './engine/threeRenderer.js';

const api = new FuShanApiClient();
const audio = new AmbientSoundscape();
const container = document.getElementById('stage-container');

// 解析 URL 访客登岛参数 (?visitSeed=xxx&visitId=xxx)
const urlParams = new URLSearchParams(window.location.search);
const initialVisitSeed = Number(urlParams.get('visitSeed') || 0);
const initialVisitId = urlParams.get('visitId') || '';

let homeSeed = Number(localStorage.getItem('fushan_seed')) || (100000 + Math.floor(Math.random() * 899999));
let planetId = localStorage.getItem('fushan_planet_id') || `FS-26·${homeSeed.toString(16).toUpperCase().slice(0, 4)}·AURORA`;
let isOnboarded = localStorage.getItem('fushan_onboarded') === '1';

// 本地岁物图鉴收藏仓库（遗珍、回灯、山灵回响）
function loadArchive() {
  try {
    const parsed = JSON.parse(localStorage.getItem('fushan_archive') || '{}');
    return {
      relics: Array.isArray(parsed.relics) ? parsed.relics : [],
      lanterns: Array.isArray(parsed.lanterns) ? parsed.lanterns : [],
      oracles: Array.isArray(parsed.oracles) ? parsed.oracles : []
    };
  } catch {
    return { relics: [], lanterns: [], oracles: [] };
  }
}
let archive = loadArchive();
function saveArchive() {
  localStorage.setItem('fushan_archive', JSON.stringify(archive));
}

function saveIdentity(seed, id) {
  homeSeed = seed;
  planetId = id;
  isOnboarded = true;
  localStorage.setItem('fushan_seed', String(homeSeed));
  localStorage.setItem('fushan_planet_id', planetId);
  localStorage.setItem('fushan_onboarded', '1');
  refreshIdentityUI();
}

const state = {
  currentSeed: initialVisitSeed || homeSeed,
  day: Number(localStorage.getItem('fushan_day')) || 4,
  weatherOverride: localStorage.getItem('fushan_weather') || 'auto',
  timeOfDayOverride: localStorage.getItem('fushan_daytime') || 'auto',
  autoOrbit: true,
  foldActive: false,
  reverseEntropy: false,
  expeditionTarget: null,
  visitingTarget: initialVisitSeed ? { seed: initialVisitSeed, planetId: initialVisitId || `FS-GUEST·${initialVisitSeed}` } : null,
  wormholeFlash: 0,
  yaw: 0.45,
  pitch: 0.28,
  velYaw: 0.0018,
  scaleLog: 0.0,
  targetScaleLog: 0.0,
  panX: 0,
  panZ: 0,
  targetPanX: 0,
  targetPanZ: 0,
  focusedGalaxyPlanet: null,
  time: 0
};

function refreshIdentityUI() {
  document.getElementById('planetIdLabel').textContent = state.visitingTarget ? state.visitingTarget.planetId : planetId;
}
refreshIdentityUI();

const clientId = localStorage.getItem('fushan_client') || crypto.randomUUID().replace(/-/g, '').slice(0, 16);
localStorage.setItem('fushan_client', clientId);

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
  el._t = setTimeout(() => el.classList.remove('show'), 2900);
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
  const wLabel = state.weatherOverride === 'auto' ? s.weatherLabel : WEATHER_LABELS[state.weatherOverride];
  const tLabel = state.timeOfDayOverride === 'auto' ? '' : ` · ${DAYTIME_LABELS[state.timeOfDayOverride]}`;
  document.getElementById('seasonLabel').textContent = `第 ${d} 天 · ${s.name} · ${wLabel}${tLabel}`;
  localStorage.setItem('fushan_day', String(state.day));
  audio.updateWeather(state.weatherOverride === 'auto' ? s.defaultWeather : state.weatherOverride);
}
updateSeasonUI();

// 全局首次交互解锁环境声景
const unlockAudioOnce = () => {
  audio.unlock();
  const s = getSeasonProfile(state.day);
  audio.updateWeather(state.weatherOverride === 'auto' ? s.defaultWeather : state.weatherOverride);
  window.removeEventListener('pointerdown', unlockAudioOnce);
};
window.addEventListener('pointerdown', unlockAudioOnce);

function refreshMuteBtn() {
  const btn = document.getElementById('muteBtn');
  btn.textContent = audio.muted ? '🔇 静音' : '🔊 声景';
  btn.classList.toggle('active', !audio.muted);
}
refreshMuteBtn();
document.getElementById('muteBtn').onclick = () => {
  audio.setMuted(!audio.muted);
  refreshMuteBtn();
  showToast(audio.muted ? '已静音环境山风与音效' : '已开启松涛山风与古琴声景');
};

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function hashStringToSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 100000 + (Math.abs(h) % 899999);
}

const SUFFIXES = ['AURORA', 'MIST', 'ZENITH', 'SOL', 'ECHO', 'VALE', 'DRIFT', 'NOVA'];
function makePlanetId(seed) {
  const hex = seed.toString(16).toUpperCase().padStart(4, '0').slice(0, 4);
  return `FS-26·${hex}·${SUFFIXES[seed % SUFFIXES.length]}`;
}

// ==========================================
// 纯 Three.js WebGL 3D 渲染器启动
// ==========================================
let renderer = null;

async function onRelicTap(relic) {
  if (!state.expeditionTarget) return;
  audio.playChime(660);
  const res = await api.claimRelic(state.expeditionTarget.planetId, relic.id, planetId, clientId);
  const claimed = res.relic || relic;
  state.expeditionTarget.relics = (state.expeditionTarget.relics || []).filter((r) => r.id !== relic.id);
  renderer?.setRelics(state.expeditionTarget.relics);

  // 收入本地岁物图鉴
  archive.relics.unshift({
    name: claimed.name,
    note: claimed.note,
    fromPlanetId: state.expeditionTarget.planetId,
    at: Date.now()
  });
  archive.relics = archive.relics.slice(0, 60);
  saveArchive();
  refreshGalaxyOverview();

  openModal(`
    <h3>✨ 拾得星海遗珍 <button class="btn small glass" id="closeModalBtn">收入图鉴</button></h3>
    <div class="card-box">
      <strong style="color:var(--gold)">${escapeHtml(claimed.name)}</strong><br/>
      <span class="muted">来自荒芜星球：${escapeHtml(state.expeditionTarget.planetId)}</span><br/><br/>
      「${escapeHtml(claimed.note)}」
    </div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
}

let galaxyPlanetsCache = [];

function enterPlanetFromGalaxy(planet) {
  if (!planet) return;
  audio.playWarpWhoosh();
  state.wormholeFlash = 1.0;
  state.focusedGalaxyPlanet = null;
  state.targetPanX = 0;
  state.targetPanZ = 0;
  state.targetScaleLog = 0.0;

  if (planet.isHome) {
    state.expeditionTarget = null;
    state.currentSeed = homeSeed;
    document.getElementById('expeditionBadge').style.display = 'none';
    renderer?.rebuildForSeed(homeSeed, []);
    loadVisitorStonesFor(homeSeed);
    showToast('已返回母星浮山');
  } else if (planet.exiled) {
    state.expeditionTarget = planet;
    state.currentSeed = planet.seed;
    renderer?.rebuildForSeed(planet.seed, planet.relics || []);
    document.getElementById('targetPlanetLabel').textContent = planet.planetId;
    document.getElementById('expeditionBadge').style.display = 'block';
    showToast(`🌌 已穿越虫洞抵达 ${planet.planetId}，轻点金色棱晶拾珍`);
  } else {
    state.expeditionTarget = null;
    state.currentSeed = planet.seed;
    renderer?.rebuildForSeed(planet.seed, []);
    document.getElementById('expeditionBadge').style.display = 'none';
    showToast(`🪐 正在静默遥望旅人浮山 ${planet.planetId}`);
  }
}

function onGalaxyPlanetTap(planet, isDouble) {
  state.focusedGalaxyPlanet = planet;
  state.targetPanX = planet.x;
  state.targetPanZ = planet.z;
  audio.playChime(planet.exiled ? 587 : 440);

  if (isDouble || state.targetScaleLog > -0.78) {
    enterPlanetFromGalaxy(planet);
  } else {
    state.targetScaleLog = Math.max(state.targetScaleLog, -0.95);
    const tip = planet.exiled
      ? `已锁定荒芜星 ${planet.planetId}（含 ${planet.relicCount} 件遗珍），继续推近或双击穿越虫洞`
      : (planet.isHome ? '已对焦母星，继续推近即可入山' : `已对焦 ${planet.planetId}，继续推近可静默遥望`);
    showToast(tip);
  }
}

try {
  renderer = new ThreeWebGLRenderer(container, state, {
    onRelicTap,
    onGalaxyPlanetTap,
    onBreathTick: (b) => {
      const depthAtt = state.scaleLog < -0.5 ? 0.55 : 1.0;
      audio.syncBreath(b, depthAtt);
    }
  });
  renderer.start();
} catch (err) {
  container.innerHTML = `
    <div class="webgl-fallback">
      <div class="glass" style="padding:24px;border-radius:18px;max-width:400px">
        <h3 style="color:var(--gold);margin-top:0">当前浏览器未启用 WebGL 3D</h3>
        <p class="muted">《浮山》完整版需要 WebGL 硬件加速以渲染 3D 浮山与光缝着色器。请使用 Chrome、Safari 或 Edge 开启硬件加速后重试。</p>
      </div>
    </div>
  `;
}

// ==========================================
// 初始创世生成界面
// ==========================================
const genesisOverlay = document.getElementById('genesisOverlay');
const sketchCanvas = document.getElementById('genesisSketch');
const sketchCtx = sketchCanvas.getContext('2d');
let sketchPoints = [];
let sketching = false;

function resetSketch() {
  sketchPoints = [];
  sketchCtx.clearRect(0, 0, sketchCanvas.width, sketchCanvas.height);
  document.getElementById('sketchHint').style.display = 'flex';
}

function getSketchXY(e) {
  const rect = sketchCanvas.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * sketchCanvas.width,
    y: ((e.clientY - rect.top) / rect.height) * sketchCanvas.height
  };
}

sketchCanvas.addEventListener('pointerdown', (e) => {
  sketching = true;
  sketchCanvas.setPointerCapture(e.pointerId);
  document.getElementById('sketchHint').style.display = 'none';
  const pt = getSketchXY(e);
  sketchPoints.push(pt);
  sketchCtx.beginPath();
  sketchCtx.moveTo(pt.x, pt.y);
  sketchCtx.strokeStyle = '#f6d58e';
  sketchCtx.lineWidth = 2.5;
  sketchCtx.lineCap = 'round';
  sketchCtx.shadowColor = '#f6d58e';
  sketchCtx.shadowBlur = 10;
});

sketchCanvas.addEventListener('pointermove', (e) => {
  if (!sketching) return;
  const pt = getSketchXY(e);
  sketchPoints.push(pt);
  sketchCtx.lineTo(pt.x, pt.y);
  sketchCtx.stroke();
});

const stopSketch = () => { sketching = false; };
sketchCanvas.addEventListener('pointerup', stopSketch);
sketchCanvas.addEventListener('pointercancel', stopSketch);
document.getElementById('clearSketchBtn').onclick = resetSketch;

function openGenesisScreen() {
  resetSketch();
  document.getElementById('genesisPromptInput').value = '';
  genesisOverlay.classList.remove('hidden');
}

function completeGenesis(seed) {
  const id = makePlanetId(seed);
  saveIdentity(seed, id);
  state.currentSeed = seed;
  state.expeditionTarget = null;
  state.visitingTarget = null;
  state.wormholeFlash = 0.85;
  document.getElementById('expeditionBadge').style.display = 'none';
  document.getElementById('visitorBadge').style.display = 'none';
  renderer?.rebuildForSeed(seed, []);
  genesisOverlay.classList.add('hidden');
  audio.playGuqinChord();
  showToast(`✨ 浮山已凝结：${id}`);
  loadVisitorStonesFor(seed);
}

document.getElementById('genesisCreateBtn').onclick = () => {
  const mood = document.getElementById('genesisPromptInput').value.trim();
  const sketchSig = sketchPoints.slice(0, 60).map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(';');
  const raw = mood || sketchSig ? `${mood}|${sketchSig}|${Date.now() % 97}` : `RAND|${Math.random()}|${Date.now()}`;
  completeGenesis(hashStringToSeed(raw));
};

document.getElementById('genesisRandomBtn').onclick = () => {
  completeGenesis(100000 + Math.floor(Math.random() * 899999));
};

document.getElementById('genesisRestoreToggle').onclick = () => {
  const box = document.getElementById('genesisRestoreBox');
  box.style.display = box.style.display === 'none' ? 'flex' : 'none';
};

async function restoreByRecoveryKey(inputKey) {
  if (inputKey.length < 8) return showToast('请输入有效的灵魂星匙');
  try {
    const ownerHash = await sha256Hex(inputKey);
    const res = await api.bindPlanet({ ownerHash });
    if (res.planetId) {
      const seed = Number(res.seed || homeSeed);
      localStorage.setItem('fushan_recovery_key', inputKey);
      saveIdentity(seed, res.planetId);
      state.currentSeed = seed;
      state.expeditionTarget = null;
      state.visitingTarget = null;
      state.wormholeFlash = 0.7;
      document.getElementById('expeditionBadge').style.display = 'none';
      document.getElementById('visitorBadge').style.display = 'none';
      genesisOverlay.classList.add('hidden');
      renderer?.rebuildForSeed(seed, []);
      closeModal();
      audio.playGuqinChord();
      showToast(`🔑 已跨设备唤醒浮山 ${res.planetId}`);
      loadVisitorStonesFor(seed);
    }
  } catch (err) {
    showToast(err.message || '未找到该星匙对应的浮山');
  }
}

document.getElementById('genesisRestoreSubmit').onclick = () => {
  restoreByRecoveryKey(document.getElementById('genesisKeyInput').value.trim());
};

if (isOnboarded || state.visitingTarget) {
  genesisOverlay.classList.add('hidden');
}

if (state.visitingTarget) {
  document.getElementById('visitorTargetLabel').textContent = state.visitingTarget.planetId;
  document.getElementById('visitorBadge').style.display = 'block';
}

document.getElementById('leaveStoneBtn').onclick = async () => {
  if (!state.visitingTarget) return;
  audio.playChime(620);
  const res = await api.leaveVisitorStone(state.visitingTarget.seed, planetId, clientId);
  if (res?.stones) renderer?.setVisitorStones(res.stones);
  showToast('🪨 已在这座浮山留下一颗微光访客石');
};

document.getElementById('exitVisitorBtn').onclick = () => {
  state.visitingTarget = null;
  document.getElementById('visitorBadge').style.display = 'none';
  history.replaceState(null, '', window.location.pathname);
  if (!isOnboarded) {
    openGenesisScreen();
  } else {
    state.currentSeed = homeSeed;
    state.wormholeFlash = 0.7;
    refreshIdentityUI();
    renderer?.rebuildForSeed(homeSeed, []);
    loadVisitorStonesFor(homeSeed);
    showToast('已返回你的母星');
  }
};

// 物理与四层对数缩放步进 + 星海标签投影
const pointers = new Map();
const keysDown = new Set();
const galaxyLabelsEl = document.getElementById('galaxyLabels');
const scaleHintEl = document.getElementById('scaleHint');

function getScaleLayerName(sl) {
  if (sl >= 0.72) return { name: '1/8 峰顶微境', showHint: true, tip: '峰顶微境 · 近观松柏、微光孢子与山顶蒲公英' };
  if (sl >= -0.45) return { name: '2/8 孤山全貌', showHint: false };
  if (sl >= -1.15) return { name: '3/8 伴星近域', showHint: true, tip: '伴星近域 · 伴生浮屿与访客微光石随呼吸环绕' };
  if (sl >= -1.95) return { name: '4/8 群山聚合', showHint: true, tip: '群山聚合 · 轻点锁定浮山，继续推近无缝入山' };
  if (sl >= -2.85) return { name: '5/8 浮山星海', showHint: true, tip: '浮山星海 · 拖拽或 WASD 漫游，琥珀光环为荒芜星' };
  if (sl >= -3.85) return { name: '6/8 多星云域', showHint: true, tip: '多星云域 · 浮山星云只是深空六大星云中的一隅' };
  if (sl >= -4.85) return { name: '7/8 超星系团', showHint: true, tip: '超星系团 · 跨越光年遥望十四座远方星系团与引力桥' };
  return { name: '8/8 宇宙丝网', showHint: true, tip: '宇宙丝网 · 鸿蒙尺度下，万千星系团织成呼吸的宇宙之网' };
}

function setScaleLog(nextSl) {
  const prevSl = state.targetScaleLog;
  state.targetScaleLog = Math.max(-5.85, Math.min(1.45, nextSl));

  // 当已锁定某颗星海浮山并继续向前推近越过阈值时，无缝触发虫洞登岛
  if (state.focusedGalaxyPlanet && prevSl <= -0.55 && state.targetScaleLog > -0.55) {
    enterPlanetFromGalaxy(state.focusedGalaxyPlanet);
    return;
  }

  const info = getScaleLayerName(state.targetScaleLog);
  document.getElementById('zoomLabel').textContent = info.name;
  if (info.showHint) {
    scaleHintEl.textContent = info.tip;
    scaleHintEl.style.display = 'block';
  } else {
    scaleHintEl.style.display = 'none';
  }
}
const zoomLabelEl = document.getElementById('zoomLabel');
zoomLabelEl.textContent = '2/8 孤山全貌';
zoomLabelEl.style.cursor = 'pointer';
zoomLabelEl.title = '点击平滑回到孤山全貌 (快捷键 0)';
zoomLabelEl.onclick = () => {
  state.targetPanX = 0;
  state.targetPanZ = 0;
  setScaleLog(0);
};

let labelFrame = 0;
setInterval(() => {
  state.time += 0.016;
  state.scaleLog += (state.targetScaleLog - state.scaleLog) * 0.11;
  state.panX += (state.targetPanX - state.panX) * 0.1;
  state.panZ += (state.targetPanZ - state.panZ) * 0.1;

  // 键盘平滑缩放（Q/E）与星海漫游（WASD / 方向键）
  if (keysDown.size > 0 && !document.getElementById('modalMask').classList.contains('open') && genesisOverlay.classList.contains('hidden')) {
    if (keysDown.has('e') || keysDown.has('=')) setScaleLog(state.targetScaleLog + 0.04);
    if (keysDown.has('q') || keysDown.has('-')) setScaleLog(state.targetScaleLog - 0.04);
    const panSpeed = 0.22 * Math.exp(-Math.min(0, state.scaleLog) * 1.05);
    if (state.scaleLog < -0.35) {
      if (keysDown.has('w') || keysDown.has('arrowup')) state.targetPanZ -= panSpeed;
      if (keysDown.has('s') || keysDown.has('arrowdown')) state.targetPanZ += panSpeed;
      if (keysDown.has('a') || keysDown.has('arrowleft')) state.targetPanX -= panSpeed;
      if (keysDown.has('d') || keysDown.has('arrowright')) state.targetPanX += panSpeed;
    }
  }

  if (pointers.size === 0) {
    if (state.autoOrbit && state.scaleLog > -0.8) {
      state.yaw += state.velYaw;
      state.velYaw = state.velYaw * 0.96 + (state.reverseEntropy ? -0.0018 : 0.0015) * 0.04;
    } else {
      state.yaw += state.velYaw;
      state.velYaw *= 0.92;
    }
  }
  if (state.wormholeFlash > 0) state.wormholeFlash = Math.max(0, state.wormholeFlash - 0.025);

  // 每 3 帧更新一次星海轻量投影标签（低开销）
  if (++labelFrame % 3 === 0 && renderer) {
    const labels = renderer.getProjectedLabels();
    if (!labels.length) {
      if (galaxyLabelsEl.childElementCount) galaxyLabelsEl.innerHTML = '';
    } else {
      galaxyLabelsEl.innerHTML = labels
        .map((l) => `<div class="g-label ${escapeHtml(l.kind)}" style="left:${Number(l.x).toFixed(1)}px;top:${Number(l.y).toFixed(1)}px;opacity:${Number(l.alpha).toFixed(2)}">${escapeHtml(l.text)}</div>`)
        .join('');
    }
  }
}, 16);

// ==========================================
// 零按钮纯手势：单指漫游/观山自适应 + 双指捏合无级四层缩放 + 滚轮/键鼠
// ==========================================
let lastPinchDist = 0;
let downPos = null;
let lastTapTs = 0;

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
    const dx = curr.x - prev.x;
    const dy = curr.y - prev.y;
    if (state.scaleLog < -0.55) {
      // 宏观星海/群山层：单指平滑平移宇宙
      const panFactor = 0.018 * Math.exp(-state.scaleLog * 1.08);
      const cy = Math.cos(state.yaw);
      const sy = Math.sin(state.yaw);
      state.targetPanX -= (dx * cy - dy * sy) * panFactor;
      state.targetPanZ -= (dx * sy + dy * cy) * panFactor;
    } else {
      // 单体山层：360° 环绕观山
      state.velYaw = dx * 0.0062;
      state.yaw += state.velYaw;
      state.pitch = Math.max(-0.5, Math.min(0.88, state.pitch + dy * 0.005));
    }
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    if (lastPinchDist > 0) {
      const ratio = dist / lastPinchDist;
      setScaleLog(state.targetScaleLog + Math.log(ratio) * 1.15);
    }
    lastPinchDist = dist;
  }
});

function endPointer(e) {
  if (pointers.size === 1 && downPos && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) < 8) {
    const now = Date.now();
    const isDouble = now - lastTapTs < 320;
    lastTapTs = now;
    renderer?.handleTap(e.clientX, e.clientY, isDouble);
  }
  pointers.delete(e.pointerId);
  if (pointers.size < 2) lastPinchDist = 0;
}
container.addEventListener('pointerup', endPointer);
container.addEventListener('pointercancel', endPointer);

window.addEventListener('wheel', (e) => {
  if (document.getElementById('modalMask').classList.contains('open') || !genesisOverlay.classList.contains('hidden')) return;
  e.preventDefault();
  const delta = e.ctrlKey ? -e.deltaY * 0.014 : -Math.sign(e.deltaY) * 0.18;
  setScaleLog(state.targetScaleLog + delta);
}, { passive: false });

document.getElementById('zoomInBtn').onclick = () => setScaleLog(state.targetScaleLog + 0.65);
document.getElementById('zoomOutBtn').onclick = () => setScaleLog(state.targetScaleLog - 0.65);

let keySeq = '';
window.addEventListener('keydown', (e) => {
  if (document.getElementById('modalMask').classList.contains('open') || !genesisOverlay.classList.contains('hidden')) return;
  const k = e.key.toLowerCase();
  keysDown.add(k);
  if (e.key === '+' || e.key === '=') setScaleLog(state.targetScaleLog + 0.35);
  else if (e.key === '-') setScaleLog(state.targetScaleLog - 0.35);
  else if (e.key === '0') {
    state.targetPanX = 0;
    state.targetPanZ = 0;
    setScaleLog(0);
  }
  keySeq = (keySeq + e.key.toUpperCase()).slice(-4);
  if (keySeq === 'TGBN') document.getElementById('foldBtn').click();
  if (keySeq === 'YUIO') {
    renderer?.spawnMeteorShower();
    audio.playChime(587);
    showToast('✨ 触发双生同频流星雨');
  }
});
window.addEventListener('keyup', (e) => keysDown.delete(e.key.toLowerCase()));

async function refreshHealthStatus() {
  const health = await api.checkHealth();
  document.getElementById('modeBadge').textContent = !health.live
    ? (health.forcedMock ? 'Mock 预览模式' : 'Mock 离线兜底')
    : health.store ? '云端实时联机' : '星海预热';
  return health;
}

async function loadVisitorStonesFor(seed) {
  const v = await api.getVisitors(seed);
  if (v?.stones) renderer?.setVisitorStones(v.stones);
}

// ==========================================
// ⚙️ 统一设置面板（星历 + 独立天气/昼夜 + 声景 + 联机 + 访客分享 + 重塑）
// ==========================================
document.getElementById('settingsBtn').onclick = () => {
  const s = getSeasonProfile(state.day);
  const customUrl = localStorage.getItem('fushan_custom_api_url') || '';
  const forceMock = localStorage.getItem('fushan_force_mock') === '1';

  openModal(`
    <h3>⚙️ 星历、天象与系统设置 <button class="btn small glass" id="closeModalBtn">完成</button></h3>

    <div class="section-title">1. 二十八日四季星历演化</div>
    <div class="card-box">
      <div style="display:flex;justify-content:space-between;margin-bottom:4px">
        <span id="modalSeasonText">第 ${Math.floor(state.day)} 天 · ${s.name}</span>
        <span style="color:var(--gold)" id="modalDayCode">D${String(Math.floor(state.day)).padStart(2, '0')} / 28</span>
      </div>
      <input id="modalDaySlider" type="range" min="1" max="28" step="0.1" value="${state.day}" />
      <div class="pill-row">
        <button class="btn small glass season-jump" data-day="4">🌸 春 · 苏醒</button>
        <button class="btn small glass season-jump" data-day="11">🌿 夏 · 繁茂</button>
        <button class="btn small glass season-jump" data-day="18">🍁 秋 · 沉淀</button>
        <button class="btn small glass season-jump" data-day="25">❄️ 冬 · 澄明</button>
      </div>
    </div>

    <div class="section-title">2. 独立天气与昼夜天象</div>
    <div class="card-box">
      <div class="muted" style="margin-bottom:4px">天气覆盖：</div>
      <div class="pill-row">
        ${Object.entries(WEATHER_LABELS).map(([k, label]) =>
          `<button class="btn small glass weather-btn ${state.weatherOverride === k ? 'active' : ''}" data-w="${k}">${label}</button>`
        ).join('')}
      </div>
      <div class="muted" style="margin:8px 0 4px">昼夜光影：</div>
      <div class="pill-row">
        ${Object.entries(DAYTIME_LABELS).map(([k, label]) =>
          `<button class="btn small glass daytime-btn ${state.timeOfDayOverride === k ? 'active' : ''}" data-t="${k}">${label}</button>`
        ).join('')}
      </div>
    </div>

    <div class="section-title">3. 视角与环境声景</div>
    <div class="card-box">
      <div class="pill-row">
        <button class="btn small glass ${state.autoOrbit ? 'active' : ''}" id="autoOrbitBtn">${state.autoOrbit ? '🔄 自动缓转：开' : '⏸ 自动缓转：关'}</button>
        <button class="btn small glass ${!audio.muted ? 'active' : ''}" id="modalMuteBtn">${audio.muted ? '🔇 声景已静音' : '🔊 松涛山风声景：开'}</button>
      </div>
    </div>

    <div class="section-title">4. 后端联机与 Mock 切换</div>
    <div class="card-box">
      <label class="muted" style="display:flex;align-items:center;gap:6px;cursor:pointer">
        <input type="checkbox" id="forceMockChk" ${forceMock ? 'checked' : ''} /> 强制使用内置 Mock 预览数据
      </label>
      <input id="customApiInput" type="text" value="${customUrl}" placeholder="留空默认走当前 Vercel 同域 /api/*，或填 https://你的后端域名" />
      <div class="actions" style="margin-top:6px">
        <button class="btn small glass" id="testApiBtn">测试连通性</button>
        <button class="btn small glass active" id="saveApiBtn">保存联机设置</button>
      </div>
    </div>

    <div class="section-title">5. 访客登岛分享 & 创世重塑</div>
    <div class="card-box" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <span class="muted">创世种子：#${homeSeed}</span>
      <div style="display:flex;gap:6px">
        <button class="btn small glass active" id="shareVisitBtn">🔗 复制登岛邀请链接</button>
        <button class="btn small glass" id="rerollSeedBtn">🌱 重回创世界面</button>
      </div>
    </div>
  `);

  document.getElementById('closeModalBtn').onclick = closeModal;

  const slider = document.getElementById('modalDaySlider');
  const syncSliderDisplay = (val) => {
    state.day = Number(val);
    updateSeasonUI();
    const ns = getSeasonProfile(state.day);
    document.getElementById('modalSeasonText').textContent = `第 ${Math.floor(state.day)} 天 · ${ns.name}`;
    document.getElementById('modalDayCode').textContent = `D${String(Math.floor(state.day)).padStart(2, '0')} / 28`;
  };
  slider.oninput = (e) => syncSliderDisplay(e.target.value);
  document.querySelectorAll('.season-jump').forEach((btn) => {
    btn.onclick = () => {
      slider.value = btn.dataset.day;
      syncSliderDisplay(btn.dataset.day);
    };
  });

  document.querySelectorAll('.weather-btn').forEach((btn) => {
    btn.onclick = () => {
      state.weatherOverride = btn.dataset.w;
      localStorage.setItem('fushan_weather', state.weatherOverride);
      updateSeasonUI();
      document.getElementById('settingsBtn').click();
    };
  });

  document.querySelectorAll('.daytime-btn').forEach((btn) => {
    btn.onclick = () => {
      state.timeOfDayOverride = btn.dataset.t;
      localStorage.setItem('fushan_daytime', state.timeOfDayOverride);
      updateSeasonUI();
      document.getElementById('settingsBtn').click();
    };
  });

  document.getElementById('autoOrbitBtn').onclick = () => {
    state.autoOrbit = !state.autoOrbit;
    document.getElementById('settingsBtn').click();
  };
  document.getElementById('modalMuteBtn').onclick = () => {
    audio.setMuted(!audio.muted);
    refreshMuteBtn();
    document.getElementById('settingsBtn').click();
  };

  document.getElementById('saveApiBtn').onclick = async () => {
    api.setConfig({
      forceMock: document.getElementById('forceMockChk').checked,
      customUrl: document.getElementById('customApiInput').value
    });
    const h = await refreshHealthStatus();
    showToast(h.live ? '已连接云端后端' : '已切换为 Mock 预览模式');
  };
  document.getElementById('testApiBtn').onclick = async () => {
    api.setConfig({
      forceMock: document.getElementById('forceMockChk').checked,
      customUrl: document.getElementById('customApiInput').value
    });
    const h = await refreshHealthStatus();
    showToast(h.live ? `连通成功 (${h.service || 'live'})` : '未连上云端，当前走 Mock 兜底');
  };

  document.getElementById('shareVisitBtn').onclick = () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}?visitSeed=${homeSeed}&visitId=${encodeURIComponent(planetId)}`;
    navigator.clipboard?.writeText(shareUrl);
    showToast('🔗 已复制访客登岛链接，好友打开可为你留下微光访客石');
  };

  document.getElementById('rerollSeedBtn').onclick = () => {
    closeModal();
    openGenesisScreen();
  };
};

// ==========================================
// 📖 岁物图鉴与星海收藏（遗珍 / 回灯 / 山灵回响）
// ==========================================
function openArchiveModal(activeTab = 'relics') {
  const fmtTime = (ts) => new Date(ts).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  let listHtml = '';

  if (activeTab === 'relics') {
    listHtml = archive.relics.length
      ? archive.relics.map((r) => `
          <div class="card-box">
            <strong style="color:var(--gold)">✨ ${r.name}</strong>
            <span class="muted" style="float:right">${fmtTime(r.at)}</span><br/>
            <span class="muted">来源：${r.fromPlanetId}</span><br/>
            「${r.note}」
          </div>
        `).join('')
      : '<p class="muted">暂未拾得荒芜遗珍，点击底部「🌌 虫洞寻宝」前往探索吧。</p>';
  } else if (activeTab === 'lanterns') {
    listHtml = archive.lanterns.length
      ? archive.lanterns.map((l) => `
          <div class="card-box">
            <strong style="color:var(--gold)">🏮 来自 ${l.fromPlanetId}</strong>
            <span class="muted" style="float:right">${fmtTime(l.at)}</span><br/>
            「${l.text}」
          </div>
        `).join('')
      : '<p class="muted">暂未收到远方灯笺，点击「🏮 放灯换灯」放出一盏灯吧。</p>';
  } else {
    listHtml = archive.oracles.length
      ? archive.oracles.map((o) => `
          <div class="card-box">
            <span class="muted">问：${o.question}</span>
            <span class="muted" style="float:right">${fmtTime(o.at)}</span><br/>
            <strong style="color:var(--gold)">「${o.answer}」</strong>
          </div>
        `).join('')
      : '<p class="muted">暂未记录山灵回响，点击「🌬️ 答案蒲公英」轻声提问吧。</p>';
  }

  openModal(`
    <h3>📖 岁物图鉴与星海记忆 <button class="btn small glass" id="closeModalBtn">关闭</button></h3>
    <div class="tab-bar">
      <button class="btn small glass ${activeTab === 'relics' ? 'active' : ''}" data-tab="relics">✨ 遗珍 (${archive.relics.length})</button>
      <button class="btn small glass ${activeTab === 'lanterns' ? 'active' : ''}" data-tab="lanterns">🏮 回灯 (${archive.lanterns.length})</button>
      <button class="btn small glass ${activeTab === 'oracles' ? 'active' : ''}" data-tab="oracles">🌬️ 回响 (${archive.oracles.length})</button>
    </div>
    <div>${listHtml}</div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.onclick = () => openArchiveModal(btn.dataset.tab);
  });
}
document.getElementById('archiveBtn').onclick = () => openArchiveModal('relics');

// ==========================================
// 底部完整功能栏交互
// ==========================================
document.getElementById('foldBtn').onclick = (e) => {
  state.foldActive = !state.foldActive;
  e.currentTarget.classList.toggle('active', state.foldActive);
  audio.playChime(state.foldActive ? 440 : 392);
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
  state.wormholeFlash = 0.85;
  renderer?.rebuildForSeed(homeSeed, []);
  document.getElementById('expeditionBadge').style.display = 'none';
  loadVisitorStonesFor(homeSeed);
  showToast('已跃迁返回母星');
};

async function refreshGalaxyOverview() {
  const data = await api.getGalaxyOverview();
  galaxyPlanetsCache = data?.planets || [];
  renderer?.setGalaxyPlanets(galaxyPlanetsCache, homeSeed, planetId);
}

document.getElementById('wormholeBtn').onclick = async () => {
  await refreshGalaxyOverview();
  const exiled = galaxyPlanetsCache.filter((p) => p.exiled && p.relicCount > 0);
  if (state.targetScaleLog > -1.35) {
    // 丝滑拉远进入星海总图，直接仰望包含荒芜星在内的整片浮山星云
    state.targetPanX = 0;
    state.targetPanZ = 0;
    setScaleLog(-2.25);
    audio.playChime(440);
    showToast(
      exiled.length
        ? `🌌 已展开浮山星海（探测到 ${exiled.length} 颗琥珀光环荒芜星），点选并推近即可穿越虫洞`
        : '🌌 已展开浮山星海，继续拉远可观多星云宇宙'
    );
  } else {
    // 若已在星海总图，则回焦母星单体山
    state.targetPanX = 0;
    state.targetPanZ = 0;
    setScaleLog(0);
    showToast('已平滑返回母星浮山');
  }
};

document.getElementById('lanternBtn').onclick = () => {
  openModal(`
    <h3>🏮 匿名漂流灯河 <button class="btn small glass" id="closeModalBtn">关闭</button></h3>
    <p class="muted">仅附带星图编号（${planetId}），零地理位置采集。放出一盏灯，换回星海另一端的微光并自动收录进岁物图鉴。</p>
    <textarea id="lanternInput" rows="3" maxlength="140" placeholder="写下一句低熵心事…"></textarea>
    <div id="lanternReply" class="muted"></div>
    <div class="actions"><button class="btn glass active" id="sendLanternBtn">放灯换灯</button></div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('sendLanternBtn').onclick = async () => {
    const text = document.getElementById('lanternInput').value.trim();
    if (!text) return showToast('请先写下灯笺内容');
    audio.playChime(528);
    renderer?.spawnLantern();
    const res = await api.exchangeLantern(planetId, text, clientId);
    if (res.received) {
      archive.lanterns.unshift({ fromPlanetId: res.received.fromPlanetId, text: res.received.text, at: Date.now() });
      archive.lanterns = archive.lanterns.slice(0, 60);
      saveArchive();
      document.getElementById('lanternReply').innerHTML =
        `<div class="card-box"><strong style="color:var(--gold)">收到来自 ${escapeHtml(res.received.fromPlanetId)} 的回灯（已存入图鉴）：</strong><br/>「${escapeHtml(res.received.text)}」</div>`;
    } else {
      document.getElementById('lanternReply').textContent = '灯已升入星河。';
    }
  };
};

// 导出 750×1180 竖版「山灵回响签图」
function exportOracleSignCard({ question, answer, seasonName, weatherLabel, source }) {
  const srcCanvas = renderer?.captureCanvas();
  const out = document.createElement('canvas');
  out.width = 750;
  out.height = 1180;
  const ctx = out.getContext('2d');
  const s = getSeasonProfile(state.day);

  const bg = ctx.createLinearGradient(0, 0, 0, 1180);
  bg.addColorStop(0, s.skyTop);
  bg.addColorStop(0.5, s.skyMid);
  bg.addColorStop(1, '#070b14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 750, 1180);

  if (srcCanvas) {
    ctx.save();
    ctx.globalAlpha = 0.86;
    const ratio = Math.max(750 / srcCanvas.width, 620 / srcCanvas.height);
    const dw = srcCanvas.width * ratio;
    const dh = srcCanvas.height * ratio;
    ctx.drawImage(srcCanvas, (750 - dw) / 2, 70 + (620 - dh) / 2, dw, dh);
    ctx.restore();
  }

  // 下半部暗色渐变托底
  const fade = ctx.createLinearGradient(0, 480, 0, 1180);
  fade.addColorStop(0, 'rgba(7,11,20,0)');
  fade.addColorStop(0.38, 'rgba(7,11,20,0.88)');
  fade.addColorStop(1, 'rgba(7,11,20,0.98)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 480, 750, 700);

  // 金色细边框
  ctx.strokeStyle = 'rgba(246, 213, 142, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, 678, 1108);

  ctx.fillStyle = '#f6d58e';
  ctx.font = '600 28px "PingFang SC", sans-serif';
  ctx.fillText('浮山 · 山灵回响签', 64, 98);

  ctx.fillStyle = 'rgba(123, 227, 246, 0.85)';
  ctx.font = '18px monospace';
  ctx.fillText(`ORACLE // ${planetId}`, 64, 132);

  // 提问（或无字问风）
  ctx.fillStyle = 'rgba(238, 243, 251, 0.65)';
  ctx.font = '22px "PingFang SC", sans-serif';
  const qLine = question ? `问：「${question.slice(0, 26)}${question.length > 26 ? '…' : ''}」` : '问：「无字问风 · 默念于心」';
  ctx.fillText(qLine, 64, 748);

  // 自动换行绘制山灵回响
  ctx.fillStyle = '#f6d58e';
  ctx.font = '600 32px "PingFang SC", sans-serif';
  const quote = `「${answer}」`;
  const maxChars = 16;
  let lineY = 820;
  for (let i = 0; i < quote.length; i += maxChars) {
    ctx.fillText(quote.slice(i, i + maxChars), 64, lineY);
    lineY += 50;
  }

  ctx.fillStyle = 'rgba(238, 243, 251, 0.52)';
  ctx.font = '20px "PingFang SC", sans-serif';
  const dateStr = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
  ctx.fillText(`第 ${Math.floor(state.day)} 天 · ${seasonName} · ${weatherLabel} · ${dateStr}`, 64, 1068);
  ctx.fillText(`通道：${source || 'fallback'}  ·  Solitary Mountain`, 64, 1104);

  const a = document.createElement('a');
  a.download = `fushan-oracle-${Date.now().toString(36)}.png`;
  a.href = out.toDataURL('image/png');
  a.click();
  showToast('📜 已导出高清山灵回响签图');
}

// 🌬️ 无弹窗答案蒲公英：山顶凝结 → 页面直出问风条 → 长按 0.8s 蓄力吹散（亲眼看发出去）→ 金色光籽落回山顶（亲眼看收到回复）
const hudBottomEl = document.querySelector('.hud-bottom');
const dandelionDockEl = document.getElementById('dandelionDock');
const dandelionInputEl = document.getElementById('dandelionInlineInput');
const dandelionHoldBtn = document.getElementById('dandelionHoldBtn');
const dandelionHoldFill = document.getElementById('dandelionHoldFill');
const dandelionHoldText = document.getElementById('dandelionHoldText');
const dandelionListenHint = document.getElementById('dandelionListenHint');
const dandelionReplyCard = document.getElementById('dandelionReplyCard');

let dandelionLocked = false;
let dandelionHolding = false;
let dandelionHoldStart = 0;
let dandelionHoldRaf = 0;
let dandelionReady = false;
let lastOracleExportPayload = null;
const DANDELION_HOLD_MS = 800;

function updateInlineHoldLabel() {
  if (dandelionHolding) return;
  const hasText = dandelionInputEl.value.trim().length > 0;
  dandelionHoldText.textContent = hasText ? '🌬️ 长按吹散蒲公英' : '🌬️ 长按无字问风';
}
dandelionInputEl.addEventListener('input', updateInlineHoldLabel);

function closeDandelionInline() {
  dandelionHolding = false;
  cancelAnimationFrame(dandelionHoldRaf);
  dandelionDockEl.style.display = 'none';
  dandelionListenHint.style.display = 'none';
  dandelionReplyCard.style.display = 'none';
  hudBottomEl.style.display = 'flex';
  dandelionHoldFill.style.width = '0%';
  dandelionHoldBtn.classList.remove('holding');
  renderer?.setDandelionState('idle');
  dandelionLocked = false;
}

function openDandelionInline() {
  // 若当前在星海宏观层，平滑拉回单体山视角以便亲眼看山顶蒲公英
  if (state.targetScaleLog < -0.35) {
    state.targetPanX = 0;
    state.targetPanZ = 0;
    setScaleLog(0);
  }
  dandelionLocked = false;
  dandelionReplyCard.style.display = 'none';
  dandelionListenHint.style.display = 'none';
  hudBottomEl.style.display = 'none';
  dandelionInputEl.value = '';
  dandelionHoldFill.style.width = '0%';
  updateInlineHoldLabel();
  dandelionDockEl.style.display = 'block';
  renderer?.setDandelionState('ready');
  audio.playChime(440);
}

async function triggerInlineBlow() {
  if (dandelionLocked) return;
  dandelionLocked = true;

  const rawQ = dandelionInputEl.value.trim();
  const isSilent = rawQ.length === 0;
  const displayQ = isSilent ? '无字问风（默念于心）' : rawQ;

  // 立即收起输入条，全屏毫无遮挡地观看蒲公英种子从山顶炸开飞向星海
  dandelionDockEl.style.display = 'none';
  dandelionListenHint.style.display = 'block';
  audio.playChime(620);
  renderer?.launchDandelionSeeds();

  const s = getSeasonProfile(state.day);
  const wLabel = state.weatherOverride === 'auto' ? s.weatherLabel : WEATHER_LABELS[state.weatherOverride];
  const startTs = Date.now();

  let res;
  let rateLimited = false;
  try {
    res = await api.askDandelion({
      question: rawQ,
      silent: isSilent,
      planetId,
      season: s.name,
      weather: wLabel
    });
  } catch (err) {
    if (String(err?.message || '').includes('429') || String(err?.message || '').includes('Too many')) {
      rateLimited = true;
    } else {
      res = { ok: true, source: 'fallback', answer: '山风不问归期，云散时答案自会落在石阶上。' };
    }
  }

  // 至少保持 1.5s 让发出去的种子充分飞向星海，再触发回复降落
  const elapsed = Date.now() - startTs;
  if (elapsed < 1500) await new Promise((r) => setTimeout(r, 1500 - elapsed));

  dandelionListenHint.style.display = 'none';

  if (rateLimited) {
    document.getElementById('dandelionReplyQuestion').textContent = '山风暂歇 · 温润提示';
    document.getElementById('dandelionReplyQuote').textContent = '「山风暂歇，听会儿松涛再来问吧。」';
    document.getElementById('dandelionReplySource').textContent = '每分钟最多问风 20 次';
    lastOracleExportPayload = null;
    document.getElementById('dandelionExportBtn').style.display = 'none';
    dandelionReplyCard.style.display = 'block';
    dandelionLocked = false;
    return;
  }

  const answer = res.answer || '山风不问归期，云散时答案自会落在石阶上。';
  const source = res.source || 'fallback';
  archive.oracles.unshift({ question: displayQ, answer, source, at: Date.now() });
  archive.oracles = archive.oracles.slice(0, 60);
  saveArchive();

  lastOracleExportPayload = { question: rawQ, answer, seasonName: s.name, weatherLabel: wLabel, source };

  // 收到回复动效：金色光籽从星海缓缓盘旋降落回山顶，落定绽开涟漪后展开轻浮回响签
  audio.playChime(587);
  renderer?.receiveDandelionReply(() => {
    audio.playChime(528);
    document.getElementById('dandelionReplyQuestion').textContent = isSilent
      ? '无字问风 · 山灵回响签'
      : `问：「${rawQ.slice(0, 26)}${rawQ.length > 26 ? '…' : ''}」`;
    document.getElementById('dandelionReplyQuote').textContent = `「${answer}」`;
    document.getElementById('dandelionReplySource').textContent = `通道：${source} · 已存入岁物图鉴`;
    document.getElementById('dandelionExportBtn').style.display = 'inline-block';
    dandelionReplyCard.style.display = 'block';
    dandelionLocked = false;
  });
}

function startInlineHold(e) {
  if (dandelionLocked) return;
  e.preventDefault();
  dandelionHolding = true;
  dandelionReady = false;
  dandelionHoldStart = performance.now();
  dandelionHoldBtn.classList.add('holding');
  renderer?.setDandelionState('charging');
  audio.playChime(392);

  const step = (now) => {
    if (!dandelionHolding) return;
    const pct = Math.min(1, (now - dandelionHoldStart) / DANDELION_HOLD_MS);
    dandelionHoldFill.style.width = `${pct * 100}%`;
    renderer?.setDandelionCharge(pct);
    if (pct >= 1) {
      dandelionReady = true;
      dandelionHoldText.textContent = '✨ 松手吹散';
    } else {
      dandelionHoldText.textContent = `蓄力中 ${Math.round(pct * 100)}%`;
      dandelionHoldRaf = requestAnimationFrame(step);
    }
  };
  dandelionHoldRaf = requestAnimationFrame(step);
}

function endInlineHold() {
  if (!dandelionHolding) return;
  dandelionHolding = false;
  cancelAnimationFrame(dandelionHoldRaf);
  dandelionHoldBtn.classList.remove('holding');
  if (dandelionReady) {
    triggerInlineBlow();
  } else {
    dandelionHoldFill.style.width = '0%';
    renderer?.setDandelionCharge(0);
    renderer?.setDandelionState('ready');
    updateInlineHoldLabel();
    showToast('长按满 0.8 秒松手即可吹散蒲公英');
  }
}

dandelionHoldBtn.addEventListener('pointerdown', startInlineHold);
dandelionHoldBtn.addEventListener('pointerup', endInlineHold);
dandelionHoldBtn.addEventListener('pointercancel', endInlineHold);
dandelionHoldBtn.addEventListener('pointerleave', () => {
  if (dandelionHolding && !dandelionReady) endInlineHold();
});

document.getElementById('dandelionCloseBtn').onclick = closeDandelionInline;
document.getElementById('dandelionDismissBtn').onclick = closeDandelionInline;
document.getElementById('dandelionAgainBtn').onclick = openDandelionInline;
document.getElementById('dandelionExportBtn').onclick = () => {
  if (lastOracleExportPayload) exportOracleSignCard(lastOracleExportPayload);
};

document.getElementById('dandelionBtn').onclick = openDandelionInline;

// ✨ 双生山暗号配对与双向同频共鸣
let lastTwinPulseAt = Number(localStorage.getItem('fushan_last_twin_at') || 0);

document.getElementById('twinBtn').onclick = () => {
  const savedCode = localStorage.getItem('fushan_twin_code') || `TWIN-${String(homeSeed).slice(-4)}`;
  openModal(`
    <h3>✨ 同频双生山共鸣 <button class="btn small glass" id="closeModalBtn">关闭</button></h3>
    <p class="muted">与另一位旅人约定相同的「双生暗号」，系统每 12 秒静默感知对方传来的流星雨与古琴回响（快捷键 Y-U-I-O）。</p>
    <input id="twinCodeInput" type="text" maxlength="32" value="${savedCode}" placeholder="输入双生暗号（如：STAR-2026）" />
    <div class="actions">
      <button class="btn glass" id="saveTwinBtn">绑定暗号</button>
      <button class="btn glass active" id="sendMeteorBtn">🌠 发送流星共鸣</button>
      <button class="btn glass active" id="sendGuqinBtn">🎵 拨动古琴回响</button>
    </div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  const getCode = () => {
    const c = document.getElementById('twinCodeInput').value.trim() || savedCode;
    localStorage.setItem('fushan_twin_code', c);
    return c;
  };
  document.getElementById('saveTwinBtn').onclick = () => {
    const c = getCode();
    showToast(`已绑定双生暗号：${c}（已开启双向感知）`);
  };
  document.getElementById('sendMeteorBtn').onclick = async () => {
    const code = getCode();
    closeModal();
    audio.playChime(587);
    renderer?.spawnMeteorShower();
    const res = await api.sendTwinPulse({ twinSeed: code, planetId, type: 'meteor', clientId });
    if (res?.pulse?.at) {
      lastTwinPulseAt = res.pulse.at;
      localStorage.setItem('fushan_last_twin_at', String(lastTwinPulseAt));
    }
    showToast(`🌠 已向同频暗号 [${code}] 唤起流星雨`);
  };
  document.getElementById('sendGuqinBtn').onclick = async () => {
    const code = getCode();
    closeModal();
    audio.playGuqinChord();
    const res = await api.sendTwinPulse({ twinSeed: code, planetId, type: 'guqin', clientId });
    if (res?.pulse?.at) {
      lastTwinPulseAt = res.pulse.at;
      localStorage.setItem('fushan_last_twin_at', String(lastTwinPulseAt));
    }
    showToast(`🎵 已向同频暗号 [${code}] 传去古琴清音`);
  };
};

setInterval(async () => {
  if (document.hidden) return;
  const twinCode = localStorage.getItem('fushan_twin_code');
  if (!twinCode) return;
  const pulse = await api.pollTwinPulse(twinCode);
  if (pulse && pulse.at > lastTwinPulseAt && pulse.fromPlanetId !== planetId) {
    lastTwinPulseAt = pulse.at;
    localStorage.setItem('fushan_last_twin_at', String(lastTwinPulseAt));
    if (pulse.type === 'guqin') {
      audio.playGuqinChord();
      showToast(`🎵 收到来自 ${pulse.fromPlanetId} 的双生古琴回响`);
    } else {
      audio.playChime(587);
      renderer?.spawnMeteorShower();
      showToast(`🌠 收到来自 ${pulse.fromPlanetId} 的双生同频流星雨`);
    }
  }
}, 12000);

let liveSince = Date.now();
let meteorLock = 0;
setInterval(async () => {
  if (document.hidden) return;
  const feed = await api.liveFeed(liveSince, clientId);
  liveSince = feed.now || Date.now();
  for (const event of feed.events || []) {
    if (event.type === 'lantern') renderer?.spawnLantern();
    if (event.type === 'meteor' && Date.now() - meteorLock > 8000) {
      meteorLock = Date.now();
      renderer?.spawnMeteorShower();
    }
    if (event.type === 'visit' && String(event.seed) === String(state.currentSeed)) {
      loadVisitorStonesFor(state.currentSeed);
    }
  }
}, 4000);

// 🔑 灵魂星匙
document.getElementById('keyBtn').onclick = () => {
  let recoveryKey = localStorage.getItem('fushan_recovery_key');
  if (!recoveryKey) {
    recoveryKey = 'FSK-' + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    localStorage.setItem('fushan_recovery_key', recoveryKey);
  }
  openModal(`
    <h3>🔑 灵魂星匙（零明文） <button class="btn small glass" id="closeModalBtn">关闭</button></h3>
    <div class="card-box">
      星图编号：<strong>${planetId}</strong><br/>
      本机星匙：<strong style="color:var(--cyan);user-select:text">${recoveryKey}</strong><br/>
      <span class="muted">仅上传 SHA-256 哈希与 AES-256-GCM 密文快照；绑定后每次打开页面将自动静默保活，超过 90 天未归来将流放至荒芜星海。</span>
    </div>
    <div class="actions" style="margin-top:6px">
      <button class="btn small glass" id="copyKeyBtn">复制星匙</button>
      <button class="btn small glass active" id="bindCloudBtn">同步保活至云端</button>
    </div>

    <div class="section-title">跨设备恢复浮山</div>
    <div class="card-box">
      <input id="restoreKeyInput" type="text" placeholder="输入其他设备保存的灵魂星匙（如 FSK-XXXX...）" />
      <div class="actions" style="margin-top:6px">
        <button class="btn small glass active" id="restoreKeyBtn">唤醒我的浮山</button>
      </div>
    </div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('copyKeyBtn').onclick = () => {
    navigator.clipboard?.writeText(recoveryKey);
    showToast('已复制灵魂星匙，请妥善保存在本地');
  };
  document.getElementById('bindCloudBtn').onclick = async () => {
    const ownerHash = await sha256Hex(recoveryKey);
    const res = await api.bindPlanet({ ownerHash, planetId, seed: homeSeed, encryptedSnapshot: btoa(JSON.stringify({ day: state.day })) });
    showToast(res.mock ? 'Mock 模式下已本地保存星匙' : '已安全绑定云端并开启自动保活');
    closeModal();
  };
  document.getElementById('restoreKeyBtn').onclick = () => {
    restoreByRecoveryKey(document.getElementById('restoreKeyInput').value.trim());
  };
};

// 📜 导出 750×1334 竖版标本档案卡
document.getElementById('cardBtn').onclick = () => {
  const srcCanvas = renderer?.captureCanvas();
  if (!srcCanvas) return showToast('渲染画布未就绪');
  const out = document.createElement('canvas');
  out.width = 750;
  out.height = 1334;
  const ctx = out.getContext('2d');
  const s = getSeasonProfile(state.day);
  const wLabel = state.weatherOverride === 'auto' ? s.weatherLabel : WEATHER_LABELS[state.weatherOverride];

  const bg = ctx.createLinearGradient(0, 0, 0, 1334);
  bg.addColorStop(0, s.skyTop);
  bg.addColorStop(0.55, s.skyMid);
  bg.addColorStop(1, '#070b14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 750, 1334);

  const ratio = Math.max(750 / srcCanvas.width, 900 / srcCanvas.height);
  const dw = srcCanvas.width * ratio;
  const dh = srcCanvas.height * ratio;
  ctx.drawImage(srcCanvas, (750 - dw) / 2, 120 + (900 - dh) / 2, dw, dh);

  ctx.strokeStyle = 'rgba(246, 213, 142, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, 678, 1262);

  ctx.fillStyle = '#f6d58e';
  ctx.font = '600 34px "PingFang SC", sans-serif';
  ctx.fillText('浮山 · SOLITARY MOUNTAIN', 64, 108);

  const labelId = state.visitingTarget ? state.visitingTarget.planetId : planetId;
  ctx.fillStyle = 'rgba(238, 243, 251, 0.85)';
  ctx.font = '24px monospace';
  ctx.fillText(`SPECIMEN // ${labelId}`, 64, 1140);
  ctx.fillStyle = 'rgba(238, 243, 251, 0.65)';
  ctx.font = '22px "PingFang SC", sans-serif';
  ctx.fillText(`第 ${Math.floor(state.day)} 天 · ${s.name} · ${wLabel}`, 64, 1190);
  ctx.fillText(`创世种子 #${state.currentSeed} · 孤山静悬于星海`, 64, 1235);

  const a = document.createElement('a');
  a.download = `fushan-${labelId}.png`;
  a.href = out.toDataURL('image/png');
  a.click();
  showToast('📜 已导出 750×1334 标本档案卡');
};

// 启动检测 + 静默 90 天保活心跳 + 加载访客石
(async () => {
  const health = await refreshHealthStatus();
  if (health.live && api.sessionToken) {
    api.syncPlanet(btoa(JSON.stringify({ day: state.day }))).catch(() => {});
  }
  await loadVisitorStonesFor(state.currentSeed);
  await refreshGalaxyOverview();
})();
