import { getLocalizedRelicName, getRelicSpawnConfig, inferRelicKind, setRelicSpawnConfig } from './engine/relics.js';
import './style.css';
import { FuShanApiClient } from './api/client.js';
import { AmbientSoundscape } from './engine/audio.js';
import { DAYTIME_LABELS, getSeasonProfile, WEATHER_LABELS } from './engine/seasons.js';
import { ThreeWebGLRenderer } from './engine/threeRenderer.js';
import { applyStaticI18n, cycleLang, getLang, getLangMeta, onLangChange, setLang, SUPPORTED_LANGS, t } from './i18n/index.js';

const api = new FuShanApiClient();
const audio = new AmbientSoundscape();
const container = document.getElementById('stage-container');

// 初始化静态多语言
applyStaticI18n();

const urlParams = new URLSearchParams(window.location.search);
const initialVisitSeed = Number(urlParams.get('visitSeed') || 0);
const initialVisitId = urlParams.get('visitId') || '';

let homeSeed = Number(localStorage.getItem('fushan_seed')) || (100000 + Math.floor(Math.random() * 899999));
let planetId = localStorage.getItem('fushan_planet_id') || `FS-26·${homeSeed.toString(16).toUpperCase().slice(0, 4)}·AURORA`;
let isOnboarded = localStorage.getItem('fushan_onboarded') === '1';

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
let lastClaimedRelic = null;
function saveArchive() {
  localStorage.setItem('fushan_archive', JSON.stringify(archive));
}

function getMomentSnapshot() {
  const s = getSeasonProfile(state.day);
  return {
    day: Number(state.day.toFixed(1)),
    seasonId: s.id,
    weather: state.weatherOverride,
    daytime: state.timeOfDayOverride
  };
}

function syncPlacedRelicsToMountain() {
  if (!renderer) return;
  if (state.expeditionTarget || state.visitingTarget) {
    renderer.setPlacedRelics([]);
  } else {
    renderer.setPlacedRelics(archive.relics.filter((r) => r.placed));
  }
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

let lastHealthState = { live: false, forcedMock: false };
let testEntryUnlocked = sessionStorage.getItem('fushan_test_unlocked') === '1';
const TEST_PASSCODES = new Set(['FUSHAN-DEV', 'FUSHAN-TEST', '浮山测试']);

function isTestPasscode(raw) {
  return TEST_PASSCODES.has(String(raw || '').trim().toUpperCase());
}

function setTestEntryUnlocked(flag) {
  testEntryUnlocked = Boolean(flag);
  if (testEntryUnlocked) sessionStorage.setItem('fushan_test_unlocked', '1');
  else sessionStorage.removeItem('fushan_test_unlocked');
  renderModeBadge();
}

function getLocalizedSeasonName(seasonObj) {
  return t(`season_${seasonObj.id}`);
}

function getLocalizedWeatherLabel(seasonObj) {
  return state.weatherOverride === 'auto'
    ? t(`seasonWeather_${seasonObj.id}`)
    : t(`weather_${state.weatherOverride}`);
}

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
  const wLabel = getLocalizedWeatherLabel(s);
  const tLabel = state.timeOfDayOverride === 'auto' ? '' : ` · ${t(`daytime_${state.timeOfDayOverride}`)}`;
  document.getElementById('seasonLabel').textContent = t('seasonHud', {
    day: d,
    season: getLocalizedSeasonName(s),
    weather: wLabel,
    daytime: tLabel
  });
  localStorage.setItem('fushan_day', String(state.day));
  audio.updateWeather(state.weatherOverride === 'auto' ? s.defaultWeather : state.weatherOverride);
}
updateSeasonUI();

function refreshLangButtons() {
  const meta = getLangMeta();
  document.getElementById('langBtn').textContent = `🌐 ${meta.label}`;
  document.querySelectorAll('.genesis-lang-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === meta.code);
  });
}

document.getElementById('langBtn').onclick = () => {
  cycleLang();
  showToast(t('toastLangSwitched'));
};

document.querySelectorAll('.genesis-lang-btn').forEach((btn) => {
  btn.onclick = () => {
    setLang(btn.dataset.lang);
    showToast(t('toastLangSwitched'));
  };
});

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
  btn.textContent = audio.muted ? t('soundMuted') : t('soundOn');
  btn.classList.toggle('active', !audio.muted);
}
refreshMuteBtn();
document.getElementById('muteBtn').onclick = () => {
  audio.setMuted(!audio.muted);
  refreshMuteBtn();
  showToast(audio.muted ? t('toastMuted') : t('toastUnmuted'));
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
let galaxyPlanetsCache = [];

async function onRelicTap(relic) {
  if (!state.expeditionTarget) return;
  audio.playChime(660);
  const res = await api.claimRelic(state.expeditionTarget.planetId, relic.id, planetId, clientId);
  const claimed = res.relic || relic;
  state.expeditionTarget.relics = (state.expeditionTarget.relics || []).filter((r) => r.id !== relic.id);
  renderer?.setRelics(state.expeditionTarget.relics);

  archive.relics.unshift({
    id: claimed.id || `rel_${Date.now().toString(36)}`,
    kind: claimed.kind || inferRelicKind(claimed),
    name: claimed.name,
    note: claimed.note,
    fromPlanetId: state.expeditionTarget.planetId,
    placed: true,
    ...getMomentSnapshot(),
    at: Date.now()
  });
  lastClaimedRelic = claimed;
  archive.relics = archive.relics.slice(0, 60);
  saveArchive();
  refreshGalaxyOverview();

  openModal(`
    <h3>${t('relicModalTitle')} <button class="btn small glass" id="closeModalBtn">${t('relicSaveBtn')}</button></h3>
    <div class="card-box">
      <strong id="relicNameLive" style="color:var(--gold)">${getLocalizedRelicName(claimed, getLang())}</strong><br/>
      <span class="muted">${t('relicFrom', { id: state.expeditionTarget.planetId })}</span><br/><br/>
      「${escapeHtml(claimed.note)}」
    </div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('setArchiveBtn').onclick = () => openArchiveModal('relics');
  document.getElementById('setFoldBtn').onclick = () => {
    toggleFoldRift();
    openSettingsModal();
  };
  document.getElementById('setReverseBtn').onclick = () => {
    toggleReverseEntropy();
    openSettingsModal();
  };
  document.getElementById('setKeyBtn').onclick = () => openSoulKeyModal();
  document.getElementById('setCardBtn').onclick = () => {
    closeModal();
    exportSpecimenCard();
  };
}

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
    syncPlacedRelicsToMountain();
    loadVisitorStonesFor(homeSeed);
    showToast(t('toastReturnedHome'));
  } else if (planet.exiled) {
    state.expeditionTarget = planet;
    state.currentSeed = planet.seed;
    renderer?.rebuildForSeed(planet.seed, planet.relics || []);
    syncPlacedRelicsToMountain();
    document.getElementById('targetPlanetLabel').textContent = planet.planetId;
    document.getElementById('expeditionBadge').style.display = 'block';
    showToast(t('toastWarpExiled', { id: planet.planetId }));
  } else {
    state.expeditionTarget = null;
    state.currentSeed = planet.seed;
    renderer?.rebuildForSeed(planet.seed, []);
    syncPlacedRelicsToMountain();
    document.getElementById('expeditionBadge').style.display = 'none';
    showToast(t('toastViewTraveler', { id: planet.planetId }));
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
      ? t('toastLockExiled', { id: planet.planetId, count: planet.relicCount })
      : (planet.isHome ? t('toastLockHome') : t('toastLockActive', { id: planet.planetId }));
    showToast(tip);
  }
}

try {
  renderer = new ThreeWebGLRenderer(container, state, {
    t,
    onRelicTap,
    onGalaxyPlanetTap,
    onBreathTick: (b) => {
      const depthAtt = state.scaleLog < -0.5 ? 0.55 : 1.0;
      audio.syncBreath(b, depthAtt);
    }
  });
  renderer.start();
} catch {
  container.innerHTML = `
    <div class="webgl-fallback">
      <div class="glass" style="padding:24px;border-radius:18px;max-width:400px">
        <h3 style="color:var(--gold);margin-top:0">${t('webglTitle')}</h3>
        <p class="muted">${t('webglDesc')}</p>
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
  syncPlacedRelicsToMountain();
  genesisOverlay.classList.add('hidden');
  audio.playGuqinChord();
  showToast(t('toastGenesisDone', { id }));
  loadVisitorStonesFor(seed);
  refreshGalaxyOverview();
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
  if (inputKey.length < 8) return showToast(t('toastInvalidKey'));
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
      showToast(t('toastRestored', { id: res.planetId }));
      loadVisitorStonesFor(seed);
      refreshGalaxyOverview();
    }
  } catch (err) {
    showToast(err.message || t('toastRestoreFail'));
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
  showToast(t('toastLeftStone'));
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
    syncPlacedRelicsToMountain();
    loadVisitorStonesFor(homeSeed);
    showToast(t('toastReturnedHome'));
  }
};

// ==========================================
// 物理与 8 级对数缩放步进 + 星海标签投影
// ==========================================
const pointers = new Map();
const keysDown = new Set();
const galaxyLabelsEl = document.getElementById('galaxyLabels');
const scaleHintEl = document.getElementById('scaleHint');
const zoomLabelEl = document.getElementById('zoomLabel');

function getScaleLayerName(sl) {
  if (sl >= 0.72) return { name: t('scale_1_name'), showHint: true, tip: t('scale_1_tip') };
  if (sl >= -0.45) return { name: t('scale_2_name'), showHint: false };
  if (sl >= -1.15) return { name: t('scale_3_name'), showHint: true, tip: t('scale_3_tip') };
  if (sl >= -1.95) return { name: t('scale_4_name'), showHint: true, tip: t('scale_4_tip') };
  if (sl >= -2.85) return { name: t('scale_5_name'), showHint: true, tip: t('scale_5_tip') };
  if (sl >= -3.85) return { name: t('scale_6_name'), showHint: true, tip: t('scale_6_tip') };
  if (sl >= -4.85) return { name: t('scale_7_name'), showHint: true, tip: t('scale_7_tip') };
  return { name: t('scale_8_name'), showHint: true, tip: t('scale_8_tip') };
}

function refreshScaleLabelUI() {
  const info = getScaleLayerName(state.targetScaleLog);
  zoomLabelEl.textContent = info.name;
  zoomLabelEl.title = t('zoomResetTitle');
  if (info.showHint) {
    scaleHintEl.textContent = info.tip;
    scaleHintEl.style.display = 'block';
  } else {
    scaleHintEl.style.display = 'none';
  }
}

function setScaleLog(nextSl) {
  const prevSl = state.targetScaleLog;
  state.targetScaleLog = Math.max(-5.85, Math.min(1.45, nextSl));

  if (state.focusedGalaxyPlanet && prevSl <= -0.55 && state.targetScaleLog > -0.55) {
    enterPlanetFromGalaxy(state.focusedGalaxyPlanet);
    return;
  }
  if (state.targetScaleLog < -1.15 && Date.now() - lastGalaxySilentSync > 60000) {
    lastGalaxySilentSync = Date.now();
    refreshGalaxyOverview().catch(() => {});
  }
  refreshScaleLabelUI();
}

zoomLabelEl.style.cursor = 'pointer';
zoomLabelEl.onclick = () => {
  state.targetPanX = 0;
  state.targetPanZ = 0;
  setScaleLog(0);
};
refreshScaleLabelUI();

// 沉浸自动弱化：静止 4.5s 后柔和隐退入口，任意触碰/移动/滚动瞬间唤醒
let hudIdleTimer = 0;
let lastGalaxySilentSync = 0;

function isAnyOverlayOpen() {
  const modalOpen = document.getElementById('modalMask').classList.contains('open');
  const genesisOpen = !genesisOverlay.classList.contains('hidden');
  const anyDockOpen = ['lanternDock', 'lanternReplyCard', 'dandelionDock', 'dandelionListenHint', 'dandelionReplyCard', 'twinDock', 'memoryRewindBanner']
    .some((id) => document.getElementById(id)?.style.display !== 'none');
  return modalOpen || genesisOpen || anyDockOpen || Boolean(state.expeditionTarget) || Boolean(state.visitingTarget);
}

function wakeHud() {
  document.body.classList.remove('hud-idle');
  clearTimeout(hudIdleTimer);
  hudIdleTimer = setTimeout(() => {
    if (!isAnyOverlayOpen()) {
      document.body.classList.add('hud-idle');
    }
  }, 4500);
}

['pointerdown', 'pointermove', 'wheel', 'keydown'].forEach((ev) => {
  window.addEventListener(ev, wakeHud, { passive: true });
});
wakeHud();

let labelFrame = 0;
let memoryRewindTarget = null;
let preRewindSnapshot = null;

setInterval(() => {
  state.time += 0.016;
  state.scaleLog += (state.targetScaleLog - state.scaleLog) * 0.11;

  // 记忆时间机平滑倒流至目标星历天数，或全景逆熵模式缓慢倒转 28 天星历
  if (memoryRewindTarget !== null) {
    const diff = memoryRewindTarget - state.day;
    if (Math.abs(diff) > 0.06) {
      state.day += diff * 0.08;
      if (labelFrame % 6 === 0) updateSeasonUI();
    } else {
      state.day = memoryRewindTarget;
      memoryRewindTarget = null;
      updateSeasonUI();
    }
  } else if (state.reverseEntropy) {
    state.day -= 0.014;
    if (state.day < 1) state.day += 28;
    if (labelFrame % 16 === 0) updateSeasonUI();
  }
  if (state.scaleLog >= -1.05 && !state.focusedGalaxyPlanet) {
    state.targetPanX *= 0.88;
    state.targetPanZ *= 0.88;
  }
  state.panX += (state.targetPanX - state.panX) * 0.12;
  state.panZ += (state.targetPanZ - state.panZ) * 0.12;

  if (keysDown.size > 0 && !isTypingInField() && !document.getElementById('modalMask').classList.contains('open') && genesisOverlay.classList.contains('hidden')) {
    if (keysDown.has('e') || keysDown.has('=')) setScaleLog(state.targetScaleLog + 0.04);
    if (keysDown.has('q') || keysDown.has('-')) setScaleLog(state.targetScaleLog - 0.04);
    const panSpeed = 0.22 * Math.exp(-Math.min(0, state.scaleLog) * 1.05);
    if (state.scaleLog < -1.15) {
      if (keysDown.has('w') || keysDown.has('arrowup')) state.targetPanZ -= panSpeed;
      if (keysDown.has('s') || keysDown.has('arrowdown')) state.targetPanZ += panSpeed;
      if (keysDown.has('a') || keysDown.has('arrowleft')) state.targetPanX -= panSpeed;
      if (keysDown.has('d') || keysDown.has('arrowright')) state.targetPanX += panSpeed;
    }
  }

  if (pointers.size === 0) {
    if (state.autoOrbit && state.scaleLog > -1.15) {
      state.yaw += state.velYaw;
      state.velYaw = state.velYaw * 0.96 + (state.reverseEntropy ? -0.0018 : 0.0015) * 0.04;
    } else {
      state.yaw += state.velYaw;
      state.velYaw *= 0.92;
    }
  }
  if (state.wormholeFlash > 0) state.wormholeFlash = Math.max(0, state.wormholeFlash - 0.025);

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
// 零按钮纯手势：单指漫游/观山自适应 + 双指捏合无级 8 级缩放 + 滚轮/键鼠
// ==========================================
let lastPinchDist = 0;
let downPos = null;
let lastTapTs = 0;
let pinchCooldownUntil = 0;

// 阻止 iOS Safari 浏览器级双指缩放与长按菜单干扰 3D 手势
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
container.addEventListener('contextmenu', (e) => e.preventDefault());

container.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  container.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) {
    downPos = { x: e.clientX, y: e.clientY };
    state.velYaw = 0;
  }
  if (pointers.size === 2) {
    downPos = null;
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
    // 双指捏合刚松开一指的 180ms 内跳过单指拖拽，避免画面跳动
    if (Date.now() < pinchCooldownUntil) return;
    const dx = curr.x - prev.x;
    const dy = curr.y - prev.y;
    if (state.scaleLog < -1.15) {
      // 宏观星海/群山层（4/8 及更远）：按相机实际右向量 (cos y, -sin y) 与前向量 (-sin y, -cos y) 精确平移
      const panFactor = 0.018 * Math.exp(-state.scaleLog * 1.08);
      const cy = Math.cos(state.yaw);
      const sy = Math.sin(state.yaw);
      state.targetPanX -= (dx * cy + dy * sy) * panFactor;
      state.targetPanZ += (dx * sy - dy * cy) * panFactor;
    } else {
      // 单体山与伴星近域（1/8 ~ 3/8）：自然跟手 360° 环绕观山（向右拖山体向右转）
      const deltaYaw = -dx * 0.0062;
      state.yaw += deltaYaw;
      state.velYaw = Math.max(-0.08, Math.min(0.08, state.velYaw * 0.45 + deltaYaw * 0.55));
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
  const wasTwo = pointers.size >= 2;
  if (pointers.size === 1 && downPos && Date.now() >= pinchCooldownUntil && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) < 10) {
    const now = Date.now();
    const isDouble = now - lastTapTs < 320;
    lastTapTs = now;
    renderer?.handleTap(e.clientX, e.clientY, isDouble);
  }
  pointers.delete(e.pointerId);
  if (wasTwo) {
    lastPinchDist = 0;
    downPos = null;
    pinchCooldownUntil = Date.now() + 180;
  } else if (pointers.size === 0) {
    downPos = null;
  }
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

function isTypingInField() {
  const tag = document.activeElement?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

let keySeq = '';
window.addEventListener('keydown', (e) => {
  if (isTypingInField() || document.getElementById('modalMask').classList.contains('open') || !genesisOverlay.classList.contains('hidden')) return;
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
  if (keySeq === 'TGBN') toggleFoldRift();
  if (keySeq === 'YUIO') {
    renderer?.spawnMeteorShower();
    audio.playChime(587);
    showToast(t('toastMeteor'));
  }
});
window.addEventListener('keyup', (e) => keysDown.delete(e.key.toLowerCase()));

function renderModeBadge() {
  const el = document.getElementById('modeBadge');
  el.style.display = testEntryUnlocked ? 'inline-block' : 'none';
  el.textContent = lastHealthState.live
    ? t('modeLive')
    : (lastHealthState.forcedMock ? t('modeForcedMock') : t('modeFallbackMock'));
}

async function refreshHealthStatus() {
  lastHealthState = await api.checkHealth();
  renderModeBadge();
  return lastHealthState;
}

async function loadVisitorStonesFor(seed) {
  const v = await api.getVisitors(seed);
  if (v?.stones) renderer?.setVisitorStones(v.stones);
}

// ==========================================
// ⚙️ 统一设置面板（多语言 + 星历 + 天气/昼夜 + 声景 + 联机 + 访客分享 + 重塑）
// ==========================================
function openSettingsModal() {
  const s = getSeasonProfile(state.day);
  const customUrl = localStorage.getItem('fushan_custom_api_url') || '';
  const forceMock = localStorage.getItem('fushan_force_mock') === '1';
  const curLang = getLang();

  openModal(`
    <h3>${t('settingsModalTitle')} <button class="btn small glass" id="closeModalBtn">${t('doneBtn')}</button></h3>

    <div class="section-title">${t('secLang')}</div>
    <div class="card-box">
      <div class="pill-row">
        ${SUPPORTED_LANGS.map((l) =>
          `<button class="btn small glass lang-opt-btn ${curLang === l.code ? 'active' : ''}" data-lang="${l.code}">${l.full}</button>`
        ).join('')}
      </div>
    </div>

    <div class="section-title">${t('secQuickHub')}</div>
    <div class="card-box">
      <div class="pill-row">
        <button class="btn small glass active" id="setArchiveBtn">${t('archiveBtn')}</button>
        <button class="btn small glass ${state.foldActive ? 'active' : ''}" id="setFoldBtn">${t('foldBtn')}</button>
        <button class="btn small glass ${state.reverseEntropy ? 'active' : ''}" id="setReverseBtn">${t('reverseBtn')}</button>
        <button class="btn small glass" id="setKeyBtn">${t('keyBtn')}</button>
        <button class="btn small glass" id="setCardBtn">${t('cardBtn')}</button>
      </div>
    </div>

    <div class="section-title">${t('secCalendar')}</div>
    <div class="card-box">
      <div style="display:flex;justify-content:space-between;margin-bottom:4px">
        <span id="modalSeasonText">${t('modalSeasonDay', { day: Math.floor(state.day), season: getLocalizedSeasonName(s) })}</span>
        <span style="color:var(--gold)" id="modalDayCode">D${String(Math.floor(state.day)).padStart(2, '0')} / 28</span>
      </div>
      <input id="modalDaySlider" type="range" min="1" max="28" step="0.1" value="${state.day}" />
      <div class="pill-row">
        <button class="btn small glass season-jump" data-day="4">🌸 ${t('season_spring')}</button>
        <button class="btn small glass season-jump" data-day="11">🌿 ${t('season_summer')}</button>
        <button class="btn small glass season-jump" data-day="18">🍁 ${t('season_autumn')}</button>
        <button class="btn small glass season-jump" data-day="25">❄️ ${t('season_winter')}</button>
      </div>
    </div>

    <div class="section-title">${t('secWeather')}</div>
    <div class="card-box">
      <div class="muted" style="margin-bottom:4px">${t('weatherOverrideLabel')}</div>
      <div class="pill-row">
        ${Object.keys(WEATHER_LABELS).map((k) =>
          `<button class="btn small glass weather-btn ${state.weatherOverride === k ? 'active' : ''}" data-w="${k}">${t(`weather_${k}`)}</button>`
        ).join('')}
      </div>
      <div class="muted" style="margin:8px 0 4px">${t('daytimeOverrideLabel')}</div>
      <div class="pill-row">
        ${Object.keys(DAYTIME_LABELS).map((k) =>
          `<button class="btn small glass daytime-btn ${state.timeOfDayOverride === k ? 'active' : ''}" data-t="${k}">${t(`daytime_${k}`)}</button>`
        ).join('')}
      </div>
    </div>

    <div class="section-title">${t('secAudio')}</div>
    <div class="card-box">
      <div class="pill-row">
        <button class="btn small glass ${state.autoOrbit ? 'active' : ''}" id="autoOrbitBtn">${state.autoOrbit ? t('autoOrbitOn') : t('autoOrbitOff')}</button>
        <button class="btn small glass ${!audio.muted ? 'active' : ''}" id="modalMuteBtn">${audio.muted ? t('modalSoundOff') : t('modalSoundOn')}</button>
      </div>
    </div>

    ${testEntryUnlocked ? `
    <div class="section-title">${t('secBackend')}</div>
    <div class="card-box">
      <label class="muted" style="display:flex;align-items:center;gap:6px;cursor:pointer">
        <input type="checkbox" id="forceMockChk" ${forceMock ? 'checked' : ''} /> ${t('forceMockLabel')}
      </label>
      <input id="customApiInput" type="text" value="${customUrl}" placeholder="${t('customApiPh')}" />
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;align-items:center">
        <span class="muted">遗珍随机增生率：</span>
        <input id="relicChanceInput" type="number" min="0" max="1" step="0.05" value="${getRelicSpawnConfig().irregularChance}" style="width:76px" />
        <span class="muted">冷却(秒)：</span>
        <input id="relicIntervalInput" type="number" min="5" max="3600" step="5" value="${Math.round(getRelicSpawnConfig().minIntervalMs / 1000)}" style="width:82px" />
      </div>
      <div class="actions" style="margin-top:6px">
        <button class="btn small glass" id="lockTestBtn">${t('lockTestBtn')}</button>
        <button class="btn small glass" id="testApiBtn">${t('testApiBtn')}</button>
        <button class="btn small glass active" id="saveApiBtn">${t('saveApiBtn')}</button>
      </div>
    </div>` : ''}

    <div class="section-title">${t('secShare')}</div>
    <div class="card-box" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <span class="muted">${t('seedLabel', { seed: homeSeed })}</span>
      <div style="display:flex;gap:6px">
        <button class="btn small glass active" id="shareVisitBtn">${t('shareVisitBtn')}</button>
        <button class="btn small glass" id="rerollSeedBtn">${t('rerollSeedBtn')}</button>
      </div>
    </div>
  `);

  document.getElementById('closeModalBtn').onclick = closeModal;

  document.querySelectorAll('.lang-opt-btn').forEach((btn) => {
    btn.onclick = () => {
      setLang(btn.dataset.lang);
      showToast(t('toastLangSwitched'));
      openSettingsModal();
    };
  });

  const slider = document.getElementById('modalDaySlider');
  const syncSliderDisplay = (val) => {
    state.day = Number(val);
    updateSeasonUI();
    const ns = getSeasonProfile(state.day);
    document.getElementById('modalSeasonText').textContent = t('modalSeasonDay', { day: Math.floor(state.day), season: getLocalizedSeasonName(ns) });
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
      openSettingsModal();
    };
  });

  document.querySelectorAll('.daytime-btn').forEach((btn) => {
    btn.onclick = () => {
      state.timeOfDayOverride = btn.dataset.t;
      localStorage.setItem('fushan_daytime', state.timeOfDayOverride);
      updateSeasonUI();
      openSettingsModal();
    };
  });

  document.getElementById('autoOrbitBtn').onclick = () => {
    state.autoOrbit = !state.autoOrbit;
    openSettingsModal();
  };
  document.getElementById('modalMuteBtn').onclick = () => {
    audio.setMuted(!audio.muted);
    refreshMuteBtn();
    openSettingsModal();
  };

  if (testEntryUnlocked) {
    document.getElementById('lockTestBtn').onclick = () => {
      setTestEntryUnlocked(false);
      showToast(t('toastTestLocked'));
      openSettingsModal();
    };
    document.getElementById('saveApiBtn').onclick = async () => {
      const ch = Number(document.getElementById('relicChanceInput').value);
      const iv = Number(document.getElementById('relicIntervalInput').value);
      setRelicSpawnConfig({
        irregularChance: Number.isFinite(ch) ? Math.min(1, Math.max(0, ch)) : 0.24,
        minIntervalMs: Number.isFinite(iv) ? Math.max(5000, iv * 1000) : 45000
      });
      api.setConfig({
        forceMock: document.getElementById('forceMockChk').checked,
        customUrl: document.getElementById('customApiInput').value
      });
      await refreshGalaxyOverview();
      const h = await refreshHealthStatus();
      showToast(h.live ? t('toastApiLive') : t('toastApiMock'));
    };
    document.getElementById('testApiBtn').onclick = async () => {
      api.setConfig({
        forceMock: document.getElementById('forceMockChk').checked,
        customUrl: document.getElementById('customApiInput').value
      });
      const h = await refreshHealthStatus();
      showToast(h.live ? t('toastApiTestOk', { service: h.service || 'live' }) : t('toastApiTestFail'));
    };
  }

  document.getElementById('shareVisitBtn').onclick = () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}?visitSeed=${homeSeed}&visitId=${encodeURIComponent(planetId)}`;
    navigator.clipboard?.writeText(shareUrl);
    showToast(t('toastShareCopied'));
  };

  document.getElementById('rerollSeedBtn').onclick = () => {
    closeModal();
    openGenesisScreen();
  };
}
document.getElementById('settingsBtn').onclick = openSettingsModal;

// ==========================================
// 📖 岁物图鉴与星海收藏（遗珍 / 回灯 / 山灵回响）
// ==========================================
const memoryRewindBannerEl = document.getElementById('memoryRewindBanner');

function startMemoryRewind({ day, weather, daytime, quoteText, metaTitle }) {
  closeModal();
  closeAllInlineDocks();
  if (state.targetScaleLog < -0.35) {
    state.targetPanX = 0;
    state.targetPanZ = 0;
    setScaleLog(0);
  }
  if (!preRewindSnapshot) {
    preRewindSnapshot = {
      day: state.day,
      weatherOverride: state.weatherOverride,
      timeOfDayOverride: state.timeOfDayOverride,
      reverseEntropy: state.reverseEntropy
    };
  }
  const targetDay = Number(day || state.day);
  state.reverseEntropy = true;
  if (weather) state.weatherOverride = weather;
  if (daytime) state.timeOfDayOverride = daytime;
  memoryRewindTarget = targetDay;
  updateSeasonUI();

  const targetSeason = getSeasonProfile(targetDay);
  document.getElementById('memoryRewindMeta').textContent = metaTitle || t('memoryRewindMeta', {
    day: Math.floor(targetDay),
    season: getLocalizedSeasonName(targetSeason)
  });
  document.getElementById('memoryRewindQuote').textContent = getLang() === 'en' ? `“${quoteText}”` : `「${quoteText}」`;
  hudBottomEl.style.display = 'none';
  memoryRewindBannerEl.style.display = 'block';

  audio.playGuqinChord();
  showToast(t('toastMemoryRewind', { day: Math.floor(targetDay) }));
  wakeHud();
}

function exitMemoryRewind() {
  memoryRewindTarget = null;
  memoryRewindBannerEl.style.display = 'none';
  hudBottomEl.style.display = 'flex';
  if (preRewindSnapshot) {
    state.day = preRewindSnapshot.day;
    state.weatherOverride = preRewindSnapshot.weatherOverride;
    state.timeOfDayOverride = preRewindSnapshot.timeOfDayOverride;
    state.reverseEntropy = preRewindSnapshot.reverseEntropy;
    preRewindSnapshot = null;
    updateSeasonUI();
  } else {
    state.reverseEntropy = false;
  }
  showToast(t('toastMemoryExit'));
  wakeHud();
}
document.getElementById('exitMemoryRewindBtn').onclick = exitMemoryRewind;

// 导出 750×1180 竖版「漂流灯笺图」
function exportLanternCard({ fromPlanetId, text, day, weather }) {
  const srcCanvas = renderer?.captureCanvas();
  const out = document.createElement('canvas');
  out.width = 750;
  out.height = 1180;
  const ctx = out.getContext('2d');
  const d = Number(day || state.day);
  const s = getSeasonProfile(d);
  const seasonName = getLocalizedSeasonName(s);
  const wLabel = (!weather || weather === 'auto') ? t(`seasonWeather_${s.id}`) : t(`weather_${weather}`);
  const fontStack = '"PingFang SC", "Hiragino Kaku Gothic ProN", "Noto Sans SC", -apple-system, sans-serif';

  const bg = ctx.createLinearGradient(0, 0, 0, 1180);
  bg.addColorStop(0, s.skyTop);
  bg.addColorStop(0.5, s.skyMid);
  bg.addColorStop(1, '#070b14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 750, 1180);

  if (srcCanvas) {
    ctx.save();
    ctx.globalAlpha = 0.85;
    const ratio = Math.max(750 / srcCanvas.width, 620 / srcCanvas.height);
    const dw = srcCanvas.width * ratio;
    const dh = srcCanvas.height * ratio;
    ctx.drawImage(srcCanvas, (750 - dw) / 2, 70 + (620 - dh) / 2, dw, dh);
    ctx.restore();
  }

  const fade = ctx.createLinearGradient(0, 480, 0, 1180);
  fade.addColorStop(0, 'rgba(7,11,20,0)');
  fade.addColorStop(0.38, 'rgba(7,11,20,0.88)');
  fade.addColorStop(1, 'rgba(7,11,20,0.98)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 480, 750, 700);

  ctx.strokeStyle = 'rgba(246, 213, 142, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, 678, 1108);

  ctx.fillStyle = '#f6d58e';
  ctx.font = `600 28px ${fontStack}`;
  ctx.fillText(t('lanternCardTitle'), 64, 98);

  ctx.fillStyle = 'rgba(123, 227, 246, 0.85)';
  ctx.font = '18px monospace';
  ctx.fillText(`LANTERN // ${fromPlanetId}`, 64, 132);

  ctx.fillStyle = 'rgba(238, 243, 251, 0.65)';
  ctx.font = `22px ${fontStack}`;
  ctx.fillText(t('lanternCardFrom', { id: fromPlanetId }), 64, 748);

  ctx.fillStyle = '#f6d58e';
  ctx.font = `600 30px ${fontStack}`;
  const quote = getLang() === 'en' ? `“${text}”` : `「${text}」`;
  const lines = wrapCanvasText(ctx, quote, 620);
  let lineY = 816;
  for (const line of lines.slice(0, 4)) {
    ctx.fillText(line, 64, lineY);
    lineY += 48;
  }

  ctx.fillStyle = 'rgba(238, 243, 251, 0.52)';
  ctx.font = `20px ${fontStack}`;
  const dateStr = new Date().toLocaleDateString(getLangMeta().htmlLang, { year: 'numeric', month: '2-digit', day: '2-digit' });
  ctx.fillText(t('oracleCardFoot1', { day: Math.floor(d), season: seasonName, weather: wLabel, date: dateStr }), 64, 1068);
  ctx.fillText(`Solitary Mountain · ${planetId}`, 64, 1104);

  const a = document.createElement('a');
  a.download = `fushan-lantern-${Date.now().toString(36)}.png`;
  a.href = out.toDataURL('image/png');
  a.click();
  showToast(t('toastLanternCardExported'));
}

function getSeasonStripColors(dayVal) {
  const s = getSeasonProfile(Number(dayVal || 4));
  const c1 = '#' + s.topHex.toString(16).padStart(6, '0');
  const c2 = '#' + s.leyHex.toString(16).padStart(6, '0');
  return { c1, c2, season: s };
}

function openArchiveModal(activeTab = 'relics') {
  const locale = getLangMeta().htmlLang;
  const fmtTime = (ts) => new Date(ts).toLocaleDateString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  let listHtml = '';

  if (activeTab === 'relics') {
    listHtml = archive.relics.length
      ? archive.relics.map((r, idx) => {
          const { c1, c2, season } = getSeasonStripColors(r.day);
          const dayNum = Math.floor(r.day || state.day);
          return `
          <div class="card-box capsule-card" style="--cap-c1:${c1};--cap-c2:${c2}">
            <div class="capsule-meta-row">
              <strong style="color:var(--gold)">✨ ${getLocalizedRelicName(r, getLang())}</strong>
              <span class="season-tag">D${dayNum} · ${getLocalizedSeasonName(season)}</span>
            </div>
            <div class="muted" style="font-size:11px;margin-bottom:4px">${t('archiveRelicFrom', { id: r.fromPlanetId })} · ${fmtTime(r.at)}</div>
            <div>「${escapeHtml(r.note)}」</div>
            <div class="capsule-actions">
              <button class="btn small glass ${r.placed ? 'active' : ''} relic-place-btn" data-idx="${idx}">${r.placed ? t('relicPlacedBtn') : t('relicPlaceBtn')}</button>
            </div>
          </div>`;
        }).join('')
      : `<p class="muted">${t('archiveRelicsEmpty')}</p>`;
  } else if (activeTab === 'lanterns') {
    listHtml = archive.lanterns.length
      ? archive.lanterns.map((l, idx) => {
          const { c1, c2, season } = getSeasonStripColors(l.day);
          const dayNum = Math.floor(l.day || state.day);
          return `
          <div class="card-box capsule-card" style="--cap-c1:${c1};--cap-c2:${c2}">
            <div class="capsule-meta-row">
              <strong style="color:var(--gold)">${t('archiveLanternFrom', { id: l.fromPlanetId })}</strong>
              <span class="season-tag">D${dayNum} · ${getLocalizedSeasonName(season)}</span>
            </div>
            <div class="muted" style="font-size:11px;margin-bottom:4px">${fmtTime(l.at)}</div>
            <div>「${l.text}」</div>
            <div class="capsule-actions">
              <button class="btn small glass lantern-rewind-btn" data-idx="${idx}">${t('capsuleRewindBtn')}</button>
              <button class="btn small glass active lantern-export-btn" data-idx="${idx}">${t('capsuleExportLanternBtn')}</button>
            </div>
          </div>`;
        }).join('')
      : `<p class="muted">${t('archiveLanternsEmpty')}</p>`;
  } else {
    listHtml = archive.oracles.length
      ? archive.oracles.map((o, idx) => {
          const { c1, c2, season } = getSeasonStripColors(o.day);
          const dayNum = Math.floor(o.day || state.day);
          return `
          <div class="card-box capsule-card" style="--cap-c1:${c1};--cap-c2:${c2}">
            <div class="capsule-meta-row">
              <span class="muted">${t('archiveOracleQ', { q: o.question })}</span>
              <span class="season-tag">D${dayNum} · ${getLocalizedSeasonName(season)}</span>
            </div>
            <div class="muted" style="font-size:11px;margin-bottom:4px">${fmtTime(o.at)}</div>
            <strong style="color:var(--gold)">「${o.answer}」</strong>
            <div class="capsule-actions">
              <button class="btn small glass oracle-rewind-btn" data-idx="${idx}">${t('capsuleRewindBtn')}</button>
              <button class="btn small glass active oracle-reexport-btn" data-idx="${idx}">${t('capsuleReexportOracleBtn')}</button>
            </div>
          </div>`;
        }).join('')
      : `<p class="muted">${t('archiveOraclesEmpty')}</p>`;
  }

  openModal(`
    <h3>${t('archiveTitle')} <button class="btn small glass" id="closeModalBtn">${t('closeBtn')}</button></h3>
    <div class="tab-bar">
      <button class="btn small glass ${activeTab === 'relics' ? 'active' : ''}" data-tab="relics">${t('tabRelics', { n: archive.relics.length })}</button>
      <button class="btn small glass ${activeTab === 'lanterns' ? 'active' : ''}" data-tab="lanterns">${t('tabLanterns', { n: archive.lanterns.length })}</button>
      <button class="btn small glass ${activeTab === 'oracles' ? 'active' : ''}" data-tab="oracles">${t('tabOracles', { n: archive.oracles.length })}</button>
    </div>
    <div>${listHtml}</div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.onclick = () => openArchiveModal(btn.dataset.tab);
  });

  // 遗珍安放/收回切换
  document.querySelectorAll('.relic-place-btn').forEach((btn) => {
    btn.onclick = () => {
      const r = archive.relics[Number(btn.dataset.idx)];
      if (!r) return;
      r.placed = !r.placed;
      saveArchive();
      syncPlacedRelicsToMountain();
      audio.playChime(r.placed ? 659.25 : 392);
      showToast(r.placed ? t('relicPlacedToast', { name: getLocalizedRelicName(r, getLang()) }) : t('relicRemovedToast', { name: getLocalizedRelicName(r, getLang()) }));
      openArchiveModal('relics');
    };
  });

  // 漂流灯胶囊：逆熵回溯 & 导出灯笺
  document.querySelectorAll('.lantern-rewind-btn').forEach((btn) => {
    btn.onclick = () => {
      const l = archive.lanterns[Number(btn.dataset.idx)];
      if (!l) return;
      startMemoryRewind({ day: l.day, weather: l.weather, daytime: l.daytime, quoteText: l.text });
    };
  });
  document.querySelectorAll('.lantern-export-btn').forEach((btn) => {
    btn.onclick = () => {
      const l = archive.lanterns[Number(btn.dataset.idx)];
      if (!l) return;
      exportLanternCard({ fromPlanetId: l.fromPlanetId, text: l.text, day: l.day, weather: l.weather });
    };
  });

  // 山灵回响胶囊：逆熵回溯 & 重导签图
  document.querySelectorAll('.oracle-rewind-btn').forEach((btn) => {
    btn.onclick = () => {
      const o = archive.oracles[Number(btn.dataset.idx)];
      if (!o) return;
      startMemoryRewind({ day: o.day, weather: o.weather, daytime: o.daytime, quoteText: o.answer });
    };
  });
  document.querySelectorAll('.oracle-reexport-btn').forEach((btn) => {
    btn.onclick = () => {
      const o = archive.oracles[Number(btn.dataset.idx)];
      if (!o) return;
      const d = Number(o.day || state.day);
      const s = getSeasonProfile(d);
      const wLabel = (!o.weather || o.weather === 'auto') ? t(`seasonWeather_${s.id}`) : t(`weather_${o.weather}`);
      exportOracleSignCard({
        question: o.rawQuestion ?? (o.question === t('dandelionSilentLabel') ? '' : o.question),
        answer: o.answer,
        seasonName: getLocalizedSeasonName(s),
        weatherLabel: wLabel,
        source: o.source || 'fallback'
      });
    };
  });
}

// ==========================================
// 时空奇观开关 & 无遮挡三互动入口统一管理
// ==========================================
function toggleFoldRift() {
  state.foldActive = !state.foldActive;
  audio.playChime(state.foldActive ? 440 : 392);
  showToast(state.foldActive ? t('toastFoldOn') : t('toastFoldOff'));
}

function toggleReverseEntropy() {
  state.reverseEntropy = !state.reverseEntropy;
  showToast(state.reverseEntropy ? t('toastRevOn') : t('toastRevOff'));
}

document.getElementById('returnHomeBtn').onclick = () => {
  state.expeditionTarget = null;
  state.currentSeed = homeSeed;
  state.wormholeFlash = 0.85;
  renderer?.rebuildForSeed(homeSeed, []);
  document.getElementById('expeditionBadge').style.display = 'none';
  loadVisitorStonesFor(homeSeed);
  showToast(t('toastWarpBack'));
};

async function refreshGalaxyOverview() {
  const data = await api.getGalaxyOverview(getRelicSpawnConfig());
  galaxyPlanetsCache = data?.planets || [];
  renderer?.setGalaxyPlanets(galaxyPlanetsCache, homeSeed, planetId);
}

const lanternDockEl = document.getElementById('lanternDock');
const lanternInputEl = document.getElementById('lanternInlineInput');
const lanternReplyCard = document.getElementById('lanternReplyCard');
const twinDockEl = document.getElementById('twinDock');
const twinInputEl = document.getElementById('twinInlineInput');

function closeAllInlineDocks() {
  lanternDockEl.style.display = 'none';
  lanternReplyCard.style.display = 'none';
  twinDockEl.style.display = 'none';
  closeDandelionInline();
  wakeHud();
}

function openLanternInline() {
  if (state.targetScaleLog < -0.35) {
    state.targetPanX = 0;
    state.targetPanZ = 0;
    setScaleLog(0);
  }
  closeAllInlineDocks();
  hudBottomEl.style.display = 'none';
  lanternInputEl.value = '';
  lanternDockEl.style.display = 'block';
  wakeHud();
}

document.getElementById('lanternBtn').onclick = openLanternInline;
document.getElementById('lanternCloseBtn').onclick = closeAllInlineDocks;
document.getElementById('lanternDismissBtn').onclick = closeAllInlineDocks;
document.getElementById('lanternAgainBtn').onclick = openLanternInline;

document.getElementById('lanternSendInlineBtn').onclick = async () => {
  const text = lanternInputEl.value.trim();
  if (!text) return showToast(t('toastLanternEmpty'));
  lanternDockEl.style.display = 'none';
  audio.playChime(528);
  renderer?.spawnLantern();
  const res = await api.exchangeLantern(planetId, text, clientId);
  await new Promise((r) => setTimeout(r, 950));
  if (res.received) {
    archive.lanterns.unshift({ fromPlanetId: res.received.fromPlanetId, text: res.received.text, ...getMomentSnapshot(), at: Date.now() });
    archive.lanterns = archive.lanterns.slice(0, 60);
    saveArchive();
    document.getElementById('lanternReplyFrom').textContent = t('archiveLanternFrom', { id: res.received.fromPlanetId });
    document.getElementById('lanternReplyText').textContent = getLang() === 'en' ? `“${res.received.text}”` : `「${res.received.text}」`;
    lanternReplyCard.style.display = 'block';
    audio.playChime(659.25);
  } else {
    showToast(t('lanternReleased'));
    closeAllInlineDocks();
  }
};

// 兼容中/日/英的 Canvas 文本自动换行
function wrapCanvasText(ctx, text, maxWidth) {
  const lines = [];
  const hasSpaces = /\s/.test(text) && !/[\u4e00-\u9fff\u3040-\u30ff]/.test(text);
  const tokens = hasSpaces ? text.split(' ') : [...text];
  let current = '';
  for (const tok of tokens) {
    const candidate = current ? (hasSpaces ? `${current} ${tok}` : `${current}${tok}`) : tok;
    if (ctx.measureText(candidate).width > maxWidth && current) {
      lines.push(current);
      current = tok;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

// 导出 750×1180 竖版「山灵回响签图」
function exportOracleSignCard({ question, answer, seasonName, weatherLabel, source }) {
  const srcCanvas = renderer?.captureCanvas();
  const out = document.createElement('canvas');
  out.width = 750;
  out.height = 1180;
  const ctx = out.getContext('2d');
  const s = getSeasonProfile(state.day);
  const fontStack = '"PingFang SC", "Hiragino Kaku Gothic ProN", "Noto Sans SC", -apple-system, sans-serif';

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

  const fade = ctx.createLinearGradient(0, 480, 0, 1180);
  fade.addColorStop(0, 'rgba(7,11,20,0)');
  fade.addColorStop(0.38, 'rgba(7,11,20,0.88)');
  fade.addColorStop(1, 'rgba(7,11,20,0.98)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 480, 750, 700);

  ctx.strokeStyle = 'rgba(246, 213, 142, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, 678, 1108);

  ctx.fillStyle = '#f6d58e';
  ctx.font = `600 28px ${fontStack}`;
  ctx.fillText(t('oracleCardTitle'), 64, 98);

  ctx.fillStyle = 'rgba(123, 227, 246, 0.85)';
  ctx.font = '18px monospace';
  ctx.fillText(`ORACLE // ${planetId}`, 64, 132);

  ctx.fillStyle = 'rgba(238, 243, 251, 0.65)';
  ctx.font = `22px ${fontStack}`;
  const shortQ = question ? `${question.slice(0, 28)}${question.length > 28 ? '…' : ''}` : '';
  ctx.fillText(question ? t('oracleCardQ', { q: shortQ }) : t('oracleCardSilentQ'), 64, 748);

  ctx.fillStyle = '#f6d58e';
  ctx.font = `600 30px ${fontStack}`;
  const quote = getLang() === 'en' ? `“${answer}”` : `「${answer}」`;
  const lines = wrapCanvasText(ctx, quote, 620);
  let lineY = 816;
  for (const line of lines.slice(0, 4)) {
    ctx.fillText(line, 64, lineY);
    lineY += 48;
  }

  ctx.fillStyle = 'rgba(238, 243, 251, 0.52)';
  ctx.font = `20px ${fontStack}`;
  const dateStr = new Date().toLocaleDateString(getLangMeta().htmlLang, { year: 'numeric', month: '2-digit', day: '2-digit' });
  ctx.fillText(t('oracleCardFoot1', { day: Math.floor(state.day), season: seasonName, weather: weatherLabel, date: dateStr }), 64, 1068);
  ctx.fillText(t('oracleCardFoot2', { source: source || 'fallback' }), 64, 1104);

  const a = document.createElement('a');
  a.download = `fushan-oracle-${Date.now().toString(36)}.png`;
  a.href = out.toDataURL('image/png');
  a.click();
  showToast(t('toastOracleExported'));
}

// 🌬️ 无弹窗答案蒲公英：山顶凝结 → 页面直出问风条 → 长按 0.8s 蓄力吹散 → 金色光籽落回山顶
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
  dandelionHoldText.textContent = hasText ? t('dandelionHoldText') : t('dandelionHoldSilent');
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
  const rawQ = dandelionInputEl.value.trim();

  // 特定密码在蒲公英入口静默解锁开发者测试入口（不发送至 AI 后端）
  if (isTestPasscode(rawQ)) {
    setTestEntryUnlocked(true);
    closeDandelionInline();
    audio.playChime(659.25);
    showToast(t('toastTestUnlocked'));
    openSettingsModal();
    return;
  }

  dandelionLocked = true;
  const isSilent = rawQ.length === 0;
  const displayQ = isSilent ? t('dandelionSilentLabel') : rawQ;

  dandelionDockEl.style.display = 'none';
  dandelionListenHint.style.display = 'block';
  audio.playChime(620);
  renderer?.launchDandelionSeeds();

  const s = getSeasonProfile(state.day);
  const seasonName = getLocalizedSeasonName(s);
  const wLabel = getLocalizedWeatherLabel(s);
  const startTs = Date.now();

  let res;
  let rateLimited = false;
  try {
    res = await api.askDandelion({
      question: rawQ,
      silent: isSilent,
      planetId,
      season: seasonName,
      weather: wLabel,
      lang: getLang()
    });
  } catch (err) {
    if (String(err?.message || '').includes('429') || String(err?.message || '').includes('Too many')) {
      rateLimited = true;
    } else {
      res = { ok: true, source: 'fallback', answer: t('fallbackOracle') };
    }
  }

  const elapsed = Date.now() - startTs;
  if (elapsed < 1500) await new Promise((r) => setTimeout(r, 1500 - elapsed));

  dandelionListenHint.style.display = 'none';

  if (rateLimited) {
    document.getElementById('dandelionReplyQuestion').textContent = t('dandelionRateTitle');
    document.getElementById('dandelionReplyQuote').textContent = t('dandelionRateQuote');
    document.getElementById('dandelionReplySource').textContent = t('dandelionRateSub');
    lastOracleExportPayload = null;
    document.getElementById('dandelionExportBtn').style.display = 'none';
    dandelionReplyCard.style.display = 'block';
    dandelionLocked = false;
    return;
  }

  const answer = res.answer || t('fallbackOracle');
  const source = res.source || 'fallback';
  archive.oracles.unshift({ question: displayQ, rawQuestion: rawQ, answer, source, ...getMomentSnapshot(), at: Date.now() });
  archive.oracles = archive.oracles.slice(0, 60);
  saveArchive();

  lastOracleExportPayload = { question: rawQ, answer, seasonName, weatherLabel: wLabel, source };

  audio.playChime(587);
  renderer?.receiveDandelionReply(() => {
    audio.playChime(528);
    const shortQ = `${rawQ.slice(0, 26)}${rawQ.length > 26 ? '…' : ''}`;
    document.getElementById('dandelionReplyQuestion').textContent = isSilent
      ? t('dandelionSilentMeta')
      : t('dandelionAskMeta', { q: shortQ });
    document.getElementById('dandelionReplyQuote').textContent = getLang() === 'en' ? `“${answer}”` : `「${answer}」`;
    document.getElementById('dandelionReplySource').textContent = t('dandelionSourceMeta', { source });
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
      dandelionHoldText.textContent = t('dandelionRelease');
    } else {
      dandelionHoldText.textContent = t('dandelionCharging', { pct: Math.round(pct * 100) });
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
    showToast(t('dandelionHoldTip'));
  }
}

dandelionInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && isTestPasscode(dandelionInputEl.value)) {
    e.preventDefault();
    triggerInlineBlow();
  }
});
dandelionHoldBtn.addEventListener('contextmenu', (e) => e.preventDefault());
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

function openTwinInline() {
  const savedCode = localStorage.getItem('fushan_twin_code') || `TWIN-${String(homeSeed).slice(-4)}`;
  closeAllInlineDocks();
  hudBottomEl.style.display = 'none';
  twinInputEl.value = savedCode;
  twinDockEl.style.display = 'block';
  wakeHud();
}

function getInlineTwinCode() {
  const fallback = `TWIN-${String(homeSeed).slice(-4)}`;
  const c = twinInputEl.value.trim() || fallback;
  localStorage.setItem('fushan_twin_code', c);
  return c;
}

document.getElementById('twinBtn').onclick = openTwinInline;
document.getElementById('twinCloseBtn').onclick = closeAllInlineDocks;

document.getElementById('twinMeteorInlineBtn').onclick = async () => {
  const code = getInlineTwinCode();
  closeAllInlineDocks();
  audio.playChime(587);
  renderer?.spawnMeteorShower();
  const res = await api.sendTwinPulse({ twinSeed: code, planetId, type: 'meteor', clientId });
  if (res?.pulse?.at) {
    lastTwinPulseAt = res.pulse.at;
    localStorage.setItem('fushan_last_twin_at', String(lastTwinPulseAt));
  }
  showToast(t('toastTwinMeteorSent', { code }));
};

document.getElementById('twinGuqinInlineBtn').onclick = async () => {
  const code = getInlineTwinCode();
  closeAllInlineDocks();
  audio.playGuqinChord();
  const res = await api.sendTwinPulse({ twinSeed: code, planetId, type: 'guqin', clientId });
  if (res?.pulse?.at) {
    lastTwinPulseAt = res.pulse.at;
    localStorage.setItem('fushan_last_twin_at', String(lastTwinPulseAt));
  }
  showToast(t('toastTwinGuqinSent', { code }));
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
      showToast(t('toastTwinGuqinRecv', { id: pulse.fromPlanetId }));
    } else {
      audio.playChime(587);
      renderer?.spawnMeteorShower();
      showToast(t('toastTwinMeteorRecv', { id: pulse.fromPlanetId }));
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
function openSoulKeyModal() {
  let recoveryKey = localStorage.getItem('fushan_recovery_key');
  if (!recoveryKey) {
    recoveryKey = 'FSK-' + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    localStorage.setItem('fushan_recovery_key', recoveryKey);
  }
  openModal(`
    <h3>${t('keyModalTitle')} <button class="btn small glass" id="closeModalBtn">${t('closeBtn')}</button></h3>
    <div class="card-box">
      ${t('keyPlanetLabel')}<strong>${planetId}</strong><br/>
      ${t('keyLocalLabel')}<strong style="color:var(--cyan);user-select:text">${recoveryKey}</strong><br/>
      <span class="muted">${t('keyPrivacyDesc')}</span>
    </div>
    <div class="actions" style="margin-top:6px">
      <button class="btn small glass" id="copyKeyBtn">${t('keyCopyBtn')}</button>
      <button class="btn small glass active" id="bindCloudBtn">${t('keyBindBtn')}</button>
    </div>

    <div class="section-title">${t('keyRestoreSec')}</div>
    <div class="card-box">
      <input id="restoreKeyInput" type="text" placeholder="${t('keyRestorePh')}" />
      <div class="actions" style="margin-top:6px">
        <button class="btn small glass active" id="restoreKeyBtn">${t('keyRestoreBtn')}</button>
      </div>
    </div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('copyKeyBtn').onclick = () => {
    navigator.clipboard?.writeText(recoveryKey);
    showToast(t('toastKeyCopied'));
  };
  document.getElementById('bindCloudBtn').onclick = async () => {
    const ownerHash = await sha256Hex(recoveryKey);
    const res = await api.bindPlanet({ ownerHash, planetId, seed: homeSeed, encryptedSnapshot: btoa(JSON.stringify({ day: state.day })) });
    showToast(res.mock ? t('toastKeyBoundMock') : t('toastKeyBoundLive'));
    closeModal();
  };
  document.getElementById('restoreKeyBtn').onclick = () => {
    restoreByRecoveryKey(document.getElementById('restoreKeyInput').value.trim());
  };
};

// 📜 导出 750×1334 竖版标本档案卡
function exportSpecimenCard() {
  const srcCanvas = renderer?.captureCanvas();
  if (!srcCanvas) return showToast(t('toastCanvasNotReady'));
  const out = document.createElement('canvas');
  out.width = 750;
  out.height = 1334;
  const ctx = out.getContext('2d');
  const s = getSeasonProfile(state.day);
  const wLabel = getLocalizedWeatherLabel(s);
  const fontStack = '"PingFang SC", "Hiragino Kaku Gothic ProN", "Noto Sans SC", -apple-system, sans-serif';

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
  ctx.font = `600 32px ${fontStack}`;
  ctx.fillText(t('cardTitle'), 64, 108);

  const labelId = state.visitingTarget ? state.visitingTarget.planetId : planetId;
  ctx.fillStyle = 'rgba(238, 243, 251, 0.85)';
  ctx.font = '24px monospace';
  ctx.fillText(`SPECIMEN // ${labelId}`, 64, 1140);
  ctx.fillStyle = 'rgba(238, 243, 251, 0.65)';
  ctx.font = `22px ${fontStack}`;
  ctx.fillText(t('cardMetaLine', { day: Math.floor(state.day), season: getLocalizedSeasonName(s), weather: wLabel }), 64, 1190);
  ctx.fillText(t('cardSubLine', { seed: state.currentSeed }), 64, 1235);

  const a = document.createElement('a');
  a.download = `fushan-${labelId}.png`;
  a.href = out.toDataURL('image/png');
  a.click();
  showToast(t('toastCardExported'));
};

// 切换语言时实时刷新所有动态 UI
onLangChange(() => {
  refreshLangButtons();
  refreshMuteBtn();
  updateSeasonUI();
  refreshScaleLabelUI();
  renderModeBadge();
  updateInlineHoldLabel();
  const relicNameEl = document.getElementById('relicNameLive');
  if (relicNameEl && lastClaimedRelic) relicNameEl.textContent = getLocalizedRelicName(lastClaimedRelic, getLang());
  if (document.getElementById('modalMask').classList.contains('open') && document.querySelector('[data-tab]')) {
    const activeBtn = document.querySelector('[data-tab].active');
    openArchiveModal(activeBtn ? activeBtn.dataset.tab : 'relics');
  }
});
refreshLangButtons();

// 启动检测 + 静默 90 天保活心跳 + 加载访客石与星海总图
(async () => {
  const health = await refreshHealthStatus();
  if (health.live && api.sessionToken) {
    api.syncPlanet(btoa(JSON.stringify({ day: state.day }))).catch(() => {});
  }
  syncPlacedRelicsToMountain();
  await loadVisitorStonesFor(state.currentSeed);
  await refreshGalaxyOverview();
  if (isOnboarded && !localStorage.getItem('fushan_zoom_hint_seen')) {
    setTimeout(() => {
      if (!isAnyOverlayOpen()) {
        showToast(t('toastZoomDiscover'));
        localStorage.setItem('fushan_zoom_hint_seen', '1');
      }
    }, 3200);
  }
})();
