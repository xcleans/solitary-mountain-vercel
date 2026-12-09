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
  if (state.expeditionTarget || state.gazingTarget || state.visitingTarget) {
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
  gazingTarget: null,
  visitingTarget: initialVisitSeed ? { seed: initialVisitSeed, planetId: initialVisitId || `FS-GUEST·${initialVisitSeed}` } : null,
  wormholeFlash: 0,
  yaw: 0.45,
  targetYaw: null,
  pitch: 0.32,
  targetPitch: null,
  galaxyAutoSpin: true,
  velYaw: 0.0018,
  scaleLog: 0.0,
  targetScaleLog: 0.0,
  panX: 0,
  panY: 0,
  panZ: 0,
  targetPanX: 0,
  targetPanY: 0,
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
  const activeId = state.visitingTarget?.planetId
    || state.expeditionTarget?.planetId
    || state.gazingTarget?.planetId
    || planetId;
  document.getElementById('planetIdLabel').textContent = activeId;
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
  const effectiveDay = (state.expeditionTarget || state.gazingTarget)
    ? ((Math.abs(Number(state.currentSeed) || 1) % 28) + 1)
    : state.day;
  const s = getSeasonProfile(effectiveDay);
  const d = Math.floor(effectiveDay);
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
  const langBtn = document.getElementById('langBtn');
  if (langBtn) {
    langBtn.textContent = meta.code === 'zh' ? '中' : (meta.code === 'ja' ? '日' : 'EN');
    langBtn.title = `${t('langTitle')} (${meta.full})`;
  }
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
  btn.textContent = audio.muted ? '🔇' : '🔊';
  btn.title = audio.muted ? t('soundMuted') : t('soundOn');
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
      <strong id="relicNameLive" style="color:var(--gold)">${escapeHtml(getLocalizedRelicName(claimed, getLang()))}</strong><br/>
      <span class="muted">${escapeHtml(t('relicFrom', { id: state.expeditionTarget.planetId }))}</span><br/><br/>
      「${escapeHtml(claimed.note)}」
    </div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
}

let pendingWarpTimer = 0;

function cancelPendingWarp() {
  if (pendingWarpTimer) {
    clearTimeout(pendingWarpTimer);
    pendingWarpTimer = 0;
  }
}

function returnToHomeMountain(withToastKey = 'toastWarpBack') {
  cancelPendingWarp();
  state.expeditionTarget = null;
  state.gazingTarget = null;
  hidePlanetLockDock();
  if (hudBottomEl) hudBottomEl.style.display = 'flex';
  state.currentSeed = homeSeed;
  state.panX = 0;
  state.panY = 0;
  state.panZ = 0;
  state.targetPanX = 0;
  state.targetPanY = 0;
  state.targetPanZ = 0;
  state.scaleLog = 0.0;
  state.targetScaleLog = 0.0;
  state.targetPitch = 0.26;
  state.velYaw = 0;
  state.wormholeFlash = 1.0;
  document.getElementById('expeditionBadge').style.display = 'none';
  document.getElementById('gazingBadge').style.display = 'none';
  refreshIdentityUI();
  updateSeasonUI();
  refreshScaleLabelUI();
  renderer?.rebuildForSeed(homeSeed, []);
  renderer?.triggerEntryGlide();
  syncPlacedRelicsToMountain();
  loadVisitorStonesFor(homeSeed);
  if (withToastKey) showToast(t(withToastKey));
}

function landOnPlanet(planet, targetScale = 0.0) {
  if (!planet) return;
  const targetSeed = Number(planet.seed || 0);
  if (!targetSeed) return;
  state.wormholeFlash = 1.0;
  hidePlanetLockDock();
  if (hudBottomEl) hudBottomEl.style.display = 'flex';
  const clampedScale = Math.max(-0.45, Math.min(1.8, targetScale));
  state.panX = 0;
  state.panY = 0;
  state.panZ = 0;
  state.targetPanX = 0;
  state.targetPanY = 0;
  state.targetPanZ = 0;
  state.scaleLog = clampedScale;
  state.targetScaleLog = clampedScale;
  state.targetPitch = 0.28;
  state.velYaw = 0;
  refreshScaleLabelUI();

  if (planet.isHome || targetSeed === Number(homeSeed)) {
    state.expeditionTarget = null;
    state.gazingTarget = null;
    state.currentSeed = homeSeed;
    document.getElementById('expeditionBadge').style.display = 'none';
    document.getElementById('gazingBadge').style.display = 'none';
    refreshIdentityUI();
    updateSeasonUI();
    renderer?.rebuildForSeed(homeSeed, []);
    renderer?.triggerEntryGlide();
    syncPlacedRelicsToMountain();
    loadVisitorStonesFor(homeSeed);
    showToast(t('toastReturnedHome'));
  } else if (planet.exiled) {
    state.expeditionTarget = planet;
    state.gazingTarget = null;
    state.currentSeed = targetSeed;
    document.getElementById('gazingBadge').style.display = 'none';
    document.getElementById('targetPlanetLabel').textContent = planet.planetId;
    document.getElementById('expeditionBadge').style.display = 'block';
    refreshIdentityUI();
    updateSeasonUI();
    const relicsToShow = (planet.relics && planet.relics.length)
      ? planet.relics
      : [{ id: `relic_fallback_${targetSeed}`, kind: 'amber_bottle', name: '琥珀星尘瓶', note: '若有人穿过光缝来到这里，请替我听一场秋风。' }];
    renderer?.rebuildForSeed(targetSeed, relicsToShow);
    renderer?.triggerEntryGlide();
    syncPlacedRelicsToMountain();
    loadVisitorStonesFor(targetSeed);
    showToast(t('toastWarpExiled', { id: planet.planetId }));
  } else {
    state.expeditionTarget = null;
    state.gazingTarget = planet;
    state.currentSeed = targetSeed;
    document.getElementById('expeditionBadge').style.display = 'none';
    document.getElementById('gazingPlanetLabel').textContent = planet.planetId;
    document.getElementById('gazingBadge').style.display = 'block';
    refreshIdentityUI();
    updateSeasonUI();
    renderer?.rebuildForSeed(targetSeed, []);
    renderer?.triggerEntryGlide();
    syncPlacedRelicsToMountain();
    loadVisitorStonesFor(targetSeed);
    showToast(t('toastViewTraveler', { id: planet.planetId }));
  }
}

function enterPlanetFromGalaxy(planet, targetScale = 0.0) {
  if (!planet) return;
  const targetSeed = Number(planet.seed || 0);
  if (!targetSeed) return;
  cancelPendingWarp();
  audio.playWarpWhoosh();
  hidePlanetLockDock();
  if (hudBottomEl) hudBottomEl.style.display = 'flex';

  // 若正处于星海视图且目标星球有 3D 坐标：保持在星海层（panBlend=1, mountainVis=0）笔直冲向目标星球并开启虫洞，绝不回拉原点，320ms 虫洞峰值处无缝落地到对应浮山
  if (state.scaleLog < -1.35 && Number.isFinite(planet.x) && Number.isFinite(planet.z)) {
    state.targetPanX = planet.x;
    state.targetPanY = planet.y || 0;
    state.targetPanZ = planet.z;
    state.targetScaleLog = -1.62;
    state.wormholeFlash = 0.96;
    pendingWarpTimer = setTimeout(() => {
      pendingWarpTimer = 0;
      landOnPlanet(planet, targetScale);
    }, 320);
    return;
  }

  landOnPlanet(planet, targetScale);
}

const planetLockDockEl = document.getElementById('planetLockDock');

function hidePlanetLockDock() {
  state.focusedGalaxyPlanet = null;
  if (planetLockDockEl) planetLockDockEl.style.display = 'none';
}

function showPlanetLockDock(planet) {
  if (!planet || !planetLockDockEl) return;
  state.focusedGalaxyPlanet = planet;
  document.getElementById('lockDockTitle').textContent = planet.isHome
    ? t('homePlanetTag', { id: planet.planetId })
    : (planet.exiled ? t('exiledPlanetTag', { id: planet.planetId, count: planet.relicCount }) : t('activePlanetTag', { id: planet.planetId }));
  document.getElementById('lockDockSub').textContent = planet.isHome
    ? t('lockSubHome')
    : (planet.exiled ? t('lockSubExiled', { days: planet.daysAdrift || 95, count: planet.relicCount }) : t('lockSubTraveler'));
  document.getElementById('lockDockWarpBtn').textContent = planet.isHome ? t('lockHomeBtn') : t('lockWarpBtn');
  document.getElementById('lockDockHomeBtn').style.display = planet.isHome ? 'none' : 'inline-block';
  hudBottomEl.style.display = 'none';
  planetLockDockEl.style.display = 'block';
  wakeHud();
}

document.getElementById('lockDockWarpBtn').onclick = () => {
  const target = state.focusedGalaxyPlanet;
  hidePlanetLockDock();
  hudBottomEl.style.display = 'flex';
  if (target) enterPlanetFromGalaxy(target, 0.0);
};
document.getElementById('lockDockHomeBtn').onclick = () => {
  hidePlanetLockDock();
  hudBottomEl.style.display = 'flex';
  returnToHomeMountain('toastReturnedHomeSmooth');
};
document.getElementById('lockDockCloseBtn').onclick = () => {
  hidePlanetLockDock();
  hudBottomEl.style.display = 'flex';
  wakeHud();
};

function onGalaxyPlanetTap(planet, isDouble) {
  if (!planet) return;
  const alreadyFocused = state.focusedGalaxyPlanet && Number(state.focusedGalaxyPlanet.seed) === Number(planet.seed);
  state.focusedGalaxyPlanet = planet;
  state.targetPanX = planet.x;
  state.targetPanY = planet.y || 0;
  state.targetPanZ = planet.z;
  audio.playChime(planet.exiled ? 587 : 440);

  if (isDouble || alreadyFocused) {
    enterPlanetFromGalaxy(planet, 0.0);
  } else {
    if (state.targetScaleLog < -2.65) {
      state.targetScaleLog = -2.1;
    }
    refreshScaleLabelUI();
    showPlanetLockDock(planet);
  }
}

try {
  let bootVeilDissolved = false;
  const dissolveBootVeil = () => {
    if (bootVeilDissolved) return;
    bootVeilDissolved = true;
    container.classList.add('ready');
    const veil = document.getElementById('cosmicBootVeil');
    if (veil) {
      veil.classList.add('dissolved');
      setTimeout(() => veil.remove(), 950);
    }
  };
  setTimeout(dissolveBootVeil, 1200);

  renderer = new ThreeWebGLRenderer(container, state, {
    t,
    onRelicTap,
    onGalaxyPlanetTap,
    onFirstFrame: () => requestAnimationFrame(dissolveBootVeil),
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
  state.gazingTarget = null;
  state.visitingTarget = null;
  state.wormholeFlash = 0.85;
  document.getElementById('expeditionBadge').style.display = 'none';
  document.getElementById('gazingBadge').style.display = 'none';
  document.getElementById('visitorBadge').style.display = 'none';
  renderer?.rebuildForSeed(seed, []);
  renderer?.triggerEntryGlide();
  syncPlacedRelicsToMountain();
  genesisOverlay.classList.add('hidden');
  audio.playGuqinChord();
  showToast(t('toastGenesisDone', { id }));
  loadVisitorStonesFor(seed);
  refreshGalaxyOverview();
  autoEnsureCloudBind();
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

function encodeSnapshot(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function getOrCreateRecoveryKey() {
  let recoveryKey = localStorage.getItem('fushan_recovery_key');
  if (!recoveryKey) {
    recoveryKey = 'FSK-' + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    localStorage.setItem('fushan_recovery_key', recoveryKey);
  }
  return recoveryKey;
}

async function autoEnsureCloudBind() {
  try {
    const key = getOrCreateRecoveryKey();
    const ownerHash = await sha256Hex(key);
    await api.bindPlanet({
      ownerHash,
      planetId,
      seed: homeSeed,
      encryptedSnapshot: encodeSnapshot({ day: state.day })
    });
  } catch {
    // 离线或未配置后端时静默跳过，保留本地星匙
  }
}

async function restoreByRecoveryKey(inputKey) {
  if (!inputKey || inputKey.length < 8) return showToast(t('toastInvalidKey'));
  try {
    const ownerHash = await sha256Hex(inputKey);
    const res = await api.bindPlanet({ ownerHash });
    if (res.planetId) {
      const seed = Number(res.seed || homeSeed);
      localStorage.setItem('fushan_recovery_key', inputKey);
      saveIdentity(seed, res.planetId);
      state.currentSeed = seed;
      state.expeditionTarget = null;
      state.gazingTarget = null;
      state.visitingTarget = null;
      state.wormholeFlash = 0.7;
      document.getElementById('expeditionBadge').style.display = 'none';
      document.getElementById('gazingBadge').style.display = 'none';
      document.getElementById('visitorBadge').style.display = 'none';
      refreshIdentityUI();
      genesisOverlay.classList.add('hidden');
      renderer?.rebuildForSeed(seed, []);
      syncPlacedRelicsToMountain();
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
const galaxyLabelPool = new Map();
let lastLabelTapTs = 0;
let lastLabelTapSeed = null;
let labelDownInfo = null;
galaxyLabelsEl.addEventListener('pointerdown', (e) => {
  const tag = e.target.closest('.g-label[data-seed]');
  if (!tag || !tag.dataset.seed) return;
  labelDownInfo = { x: e.clientX, y: e.clientY, seed: Number(tag.dataset.seed) };
  e.stopPropagation();
});
window.addEventListener('pointerup', (e) => {
  if (!labelDownInfo) return;
  const info = labelDownInfo;
  labelDownInfo = null;
  const moved = Math.hypot(e.clientX - info.x, e.clientY - info.y);
  if (moved > 18) return;
  const planet = galaxyPlanetsCache.find((p) => Number(p.seed) === info.seed);
  if (!planet) return;
  const now = Date.now();
  const isDouble = lastLabelTapSeed === info.seed && (now - lastLabelTapTs < 380);
  lastLabelTapTs = now;
  lastLabelTapSeed = info.seed;
  onGalaxyPlanetTap(planet, isDouble);
});
window.addEventListener('pointercancel', () => { labelDownInfo = null; });
const viewPresetBarEl = document.getElementById('viewPresetBar');

function refreshScaleLabelUI() {
  if (viewPresetBarEl) {
    viewPresetBarEl.style.display = state.targetScaleLog < -1.35 ? 'flex' : 'none';
  }
}

document.querySelectorAll('[data-preset]').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('[data-preset]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const p = btn.dataset.preset;
    if (p === 'top') {
      state.targetPitch = 1.42;
    } else if (p === 'edge') {
      state.targetPitch = 0.04;
    } else {
      state.targetPitch = 0.54;
    }
    audio.playChime(480);
  };
});

document.getElementById('galaxySpinBtn').onclick = (e) => {
  state.galaxyAutoSpin = !state.galaxyAutoSpin;
  e.currentTarget.classList.toggle('active', state.galaxyAutoSpin);
};

function findNearestGalaxyPlanet(x, z, maxRadius = 11) {
  let best = null;
  let bestDist = maxRadius;
  for (const p of galaxyPlanetsCache) {
    const d = Math.hypot((p.x || 0) - x, (p.z || 0) - z);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

function setScaleLog(nextSl) {
  const prevSl = state.targetScaleLog;
  const clamped = Math.max(-7.6, Math.min(1.8, nextSl));
  state.targetScaleLog = clamped;

  // 1) 从星海层向前推近（越过 -1.15）：优先进入已锁定星球或准星下最近的星球
  if (prevSl <= -1.15 && clamped > -1.15 && !pendingWarpTimer) {
    const candidate = state.focusedGalaxyPlanet || findNearestGalaxyPlanet(state.targetPanX, state.targetPanZ, 24);
    if (candidate && Number(candidate.seed) !== Number(state.currentSeed)) {
      landOnPlanet(candidate, Math.max(0.0, clamped));
      return;
    }
  }

  // 2) 正在远征/遥望其他星球时向外拉远回到星海：将星海视角定位于该星球坐标
  if (prevSl >= -1.45 && clamped < -1.45 && (state.expeditionTarget || state.gazingTarget)) {
    const curPlanet = state.expeditionTarget || state.gazingTarget;
    const node = galaxyPlanetsCache.find((p) => Number(p.seed) === Number(curPlanet.seed));
    if (node) {
      state.panX = node.x || 0;
      state.panY = node.y || 0;
      state.panZ = node.z || 0;
      state.targetPanX = node.x || 0;
      state.targetPanY = node.y || 0;
      state.targetPanZ = node.z || 0;
    }
  }

  // 3) 仅在大幅拉远离开星海层（< -3.65，进入深空星云/超星系团）时自动收起单星锁定条
  if (clamped < -3.65 && state.focusedGalaxyPlanet) {
    hidePlanetLockDock();
    if (hudBottomEl) hudBottomEl.style.display = 'flex';
  }

  if (clamped < -1.35 && Date.now() - lastGalaxySilentSync > 60000) {
    lastGalaxySilentSync = Date.now();
    refreshGalaxyOverview().catch(() => {});
  }
  refreshScaleLabelUI();
}

refreshScaleLabelUI();

// 沉浸自动弱化：静止 3.2s 后柔和隐退入口，任意触碰/移动/滚动瞬间唤醒
let hudIdleTimer = 0;
let lastGalaxySilentSync = 0;
const orbitCompassEl = document.getElementById('orbitCompass');

function isAnyOverlayOpen() {
  const modalOpen = document.getElementById('modalMask').classList.contains('open');
  const genesisOpen = !genesisOverlay.classList.contains('hidden');
  const anyDockOpen = ['lanternDock', 'lanternReplyCard', 'dandelionDock', 'dandelionListenHint', 'dandelionReplyCard', 'twinDock', 'memoryRewindBanner', 'planetLockDock']
    .some((id) => document.getElementById(id)?.style.display !== 'none');
  return modalOpen || genesisOpen || anyDockOpen || Boolean(state.expeditionTarget) || Boolean(state.gazingTarget) || Boolean(state.visitingTarget);
}

function wakeHud() {
  document.body.classList.remove('hud-idle');
  clearTimeout(hudIdleTimer);
  hudIdleTimer = setTimeout(() => {
    if (!isAnyOverlayOpen()) {
      document.body.classList.add('hud-idle');
      orbitCompassEl?.classList.remove('open');
    }
  }, 3200);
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
  if (state.scaleLog >= -1.05 && !state.focusedGalaxyPlanet && !pendingWarpTimer) {
    state.targetPanX *= 0.88;
    state.targetPanY *= 0.88;
    state.targetPanZ *= 0.88;
  }
  const panLerp = pendingWarpTimer ? 0.24 : 0.14;
  state.panX += (state.targetPanX - state.panX) * panLerp;
  state.panY += (state.targetPanY - state.panY) * panLerp;
  state.panZ += (state.targetPanZ - state.panZ) * panLerp;

  if (state.targetYaw !== null) {
    state.yaw += (state.targetYaw - state.yaw) * 0.1;
    if (Math.abs(state.targetYaw - state.yaw) < 0.002) state.targetYaw = null;
  }
  if (state.targetPitch !== null) {
    state.pitch += (state.targetPitch - state.pitch) * 0.1;
    if (Math.abs(state.targetPitch - state.pitch) < 0.002) state.targetPitch = null;
  }

  if (keysDown.size > 0 && !isTypingInField() && !document.getElementById('modalMask').classList.contains('open') && genesisOverlay.classList.contains('hidden')) {
    if (keysDown.has('e') || keysDown.has('=')) setScaleLog(state.targetScaleLog + 0.028);
    if (keysDown.has('q') || keysDown.has('-')) setScaleLog(state.targetScaleLog - 0.028);
    if (state.scaleLog < -1.35) {
      const panSpeed = 0.24 * Math.exp(-Math.min(0, state.scaleLog) * 0.94);
      const cy = Math.cos(state.yaw);
      const sy = Math.sin(state.yaw);
      let forward = 0;
      let right = 0;
      if (keysDown.has('w') || keysDown.has('arrowup')) forward += 1;
      if (keysDown.has('s') || keysDown.has('arrowdown')) forward -= 1;
      if (keysDown.has('d') || keysDown.has('arrowright')) right += 1;
      if (keysDown.has('a') || keysDown.has('arrowleft')) right -= 1;
      if (forward !== 0 || right !== 0) {
        state.targetPanX += (right * cy - forward * sy) * panSpeed;
        state.targetPanZ += (-right * sy - forward * cy) * panSpeed;
      }
    } else {
      if (keysDown.has('a') || keysDown.has('arrowleft')) state.yaw -= 0.025;
      if (keysDown.has('d') || keysDown.has('arrowright')) state.yaw += 0.025;
      if (keysDown.has('w') || keysDown.has('arrowup')) state.pitch = Math.min(1.42, state.pitch + 0.02);
      if (keysDown.has('s') || keysDown.has('arrowdown')) state.pitch = Math.max(-0.5, state.pitch - 0.02);
    }
  }

  if (pointers.size === 0) {
    const canSpin = state.scaleLog > -1.15 ? state.autoOrbit : state.galaxyAutoSpin;
    if (canSpin) {
      const baseSpin = state.scaleLog > -1.15
        ? (state.reverseEntropy ? -0.0018 : 0.0015)
        : (state.reverseEntropy ? -0.0011 : 0.0009);
      state.yaw += state.velYaw;
      state.velYaw = state.velYaw * 0.95 + baseSpin * 0.05;
    } else {
      state.yaw += state.velYaw;
      state.velYaw *= 0.9;
    }
  }
  if (state.wormholeFlash > 0) state.wormholeFlash = Math.max(0, state.wormholeFlash - 0.025);

  if (++labelFrame % 2 === 0 && renderer) {
    const labels = state.scaleLog > -0.75 ? [] : renderer.getProjectedLabels();
    const activeKeys = new Set();
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i];
      const key = l.seed ? `s:${l.seed}` : `n:${l.kind}:${l.text}`;
      activeKeys.add(key);
      let el = galaxyLabelPool.get(key);
      if (!el) {
        el = document.createElement('div');
        galaxyLabelPool.set(key, el);
        galaxyLabelsEl.appendChild(el);
      }
      const nextCls = `g-label ${l.kind}${l.focused ? ' focused' : ''}`;
      if (el.className !== nextCls) el.className = nextCls;
      const seedStr = l.seed ? String(l.seed) : '';
      if ((el.dataset.seed || '') !== seedStr) {
        if (seedStr) el.dataset.seed = seedStr;
        else delete el.dataset.seed;
      }
      if (el.textContent !== l.text) el.textContent = l.text;
      el.style.left = `${Number(l.x).toFixed(1)}px`;
      el.style.top = `${Number(l.y).toFixed(1)}px`;
      el.style.opacity = Number(l.alpha).toFixed(2);
    }
    for (const [key, el] of galaxyLabelPool.entries()) {
      if (!activeKeys.has(key)) {
        el.remove();
        galaxyLabelPool.delete(key);
      }
    }
  }
}, 16);

// ==========================================
// 零按钮纯手势：单指漫游/观山自适应 + 双指捏合无级 8 级缩放 + 滚轮/键鼠
// ==========================================
let lastPinchDist = 0;
let lastPinchCenter = null;
let downPos = null;
let isRightPanning = false;
let lastTapTs = 0;
let pinchCooldownUntil = 0;

// 阻止 iOS Safari 浏览器级双指缩放与长按菜单干扰 3D 手势
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
container.addEventListener('contextmenu', (e) => e.preventDefault());

function applyScreenAlignedPan(dx, dy) {
  // 相机位于 (lookX + sin(yaw)*cos(pitch)*dist, ..., lookZ + cos(yaw)*cos(pitch)*dist) 朝向 lookAt(lookX, lookY, lookZ)
  // 屏幕向右 (+dx) 对应相机焦点沿右向量 (cos yaw, 0, -sin yaw) 移动；
  // 屏幕向下 (+dy) 在俯视星盘时对应相机焦点沿前下向量 (-sin yaw, 0, -cos yaw) 移动（随 pitch 平滑过渡）
  const panFactor = 0.018 * Math.exp(-state.scaleLog * 0.94);
  const cy = Math.cos(state.yaw);
  const sy = Math.sin(state.yaw);
  const tiltFactor = Math.max(0.45, Math.min(1.35, Math.sin(Math.max(0.35, state.pitch)) * 1.15));
  // 相机焦点向 (-right * dx + forward * dy) 方向移动时，画面中的星体与山体随手指/光标同向跟手移动
  const moveRight = -dx;
  const moveFwd = -dy * tiltFactor;
  state.targetPanX += (moveRight * cy - moveFwd * sy) * panFactor;
  state.targetPanZ += (-moveRight * sy - moveFwd * cy) * panFactor;
  if (state.focusedGalaxyPlanet) {
    const dFocus = Math.hypot(state.targetPanX - state.focusedGalaxyPlanet.x, state.targetPanZ - state.focusedGalaxyPlanet.z);
    if (dFocus > 10) hidePlanetLockDock();
  }
}

container.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
  container.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) {
    isRightPanning = e.pointerType === 'mouse' && (e.button === 2 || e.shiftKey);
    downPos = isRightPanning ? null : { x: e.clientX, y: e.clientY };
    state.velYaw = 0;
    state.targetYaw = null;
    state.targetPitch = null;
  }
  if (pointers.size === 2) {
    downPos = null;
    const [a, b] = [...pointers.values()];
    lastPinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    lastPinchCenter = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
  }
});

container.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  const prev = pointers.get(e.pointerId);
  const curr = { x: e.clientX, y: e.clientY };
  pointers.set(e.pointerId, curr);

  if (pointers.size === 1) {
    if (Date.now() < pinchCooldownUntil) return;
    const dx = curr.x - prev.x;
    const dy = curr.y - prev.y;
    if ((isRightPanning || e.shiftKey) && state.scaleLog < -1.15) {
      applyScreenAlignedPan(dx, dy);
    } else {
      // 全尺度 360° 自由环绕与俯仰观察（向右拖右转、向下拖俯看星盘，同向自然跟手）
      const deltaYaw = -dx * 0.0062;
      state.yaw += deltaYaw;
      state.velYaw = Math.max(-0.08, Math.min(0.08, state.velYaw * 0.45 + deltaYaw * 0.55));
      state.pitch = Math.max(-0.5, Math.min(1.44, state.pitch + dy * 0.0052));
    }
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const center = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
    if (lastPinchDist > 0) {
      const ratio = dist / lastPinchDist;
      setScaleLog(state.targetScaleLog + Math.log(ratio) * 0.85);
    }
    if (lastPinchCenter && state.scaleLog < -1.15) {
      applyScreenAlignedPan(center.x - lastPinchCenter.x, center.y - lastPinchCenter.y);
    }
    lastPinchDist = dist;
    lastPinchCenter = center;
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
    lastPinchCenter = null;
    downPos = null;
    pinchCooldownUntil = Date.now() + 180;
  } else if (pointers.size === 0) {
    downPos = null;
    isRightPanning = false;
  }
}
container.addEventListener('pointerup', endPointer);
container.addEventListener('pointercancel', endPointer);

window.addEventListener('wheel', (e) => {
  if (document.getElementById('modalMask').classList.contains('open') || !genesisOverlay.classList.contains('hidden')) return;
  e.preventDefault();
  const delta = e.ctrlKey ? -e.deltaY * 0.009 : -Math.sign(e.deltaY) * 0.11;
  setScaleLog(state.targetScaleLog + delta);
}, { passive: false });


function isTypingInField() {
  const tag = document.activeElement?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

let keySeq = '';
window.addEventListener('keydown', (e) => {
  if (isTypingInField() || document.getElementById('modalMask').classList.contains('open') || !genesisOverlay.classList.contains('hidden')) return;
  const k = e.key.toLowerCase();
  keysDown.add(k);
  if (e.key === '+' || e.key === '=') setScaleLog(state.targetScaleLog + 0.22);
  else if (e.key === '-') setScaleLog(state.targetScaleLog - 0.22);
  else if (e.key === 'Enter' && state.focusedGalaxyPlanet) {
    const target = state.focusedGalaxyPlanet;
    hidePlanetLockDock();
    hudBottomEl.style.display = 'flex';
    enterPlanetFromGalaxy(target, 0.0);
  } else if (e.key === '0') {
    if (state.expeditionTarget || state.gazingTarget) {
      returnToHomeMountain('toastReturnedHomeSmooth');
    } else {
      state.focusedGalaxyPlanet = null;
      state.targetPanX = 0;
      state.targetPanZ = 0;
      setScaleLog(0);
    }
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
function openSettingsModal(activeSubTab = 'atmosphere') {
  const s = getSeasonProfile(state.day);
  const customUrl = localStorage.getItem('fushan_custom_api_url') || '';
  const forceMock = localStorage.getItem('fushan_force_mock') === '1';
  const curLang = getLang();

  const segHtml = `
    <div class="settings-seg-bar">
      <button class="btn small glass settings-seg-btn ${activeSubTab === 'atmosphere' ? 'active' : ''}" data-subtab="atmosphere">${t('subTabAtmosphere')}</button>
      <button class="btn small glass settings-seg-btn ${activeSubTab === 'archive' ? 'active' : ''}" data-subtab="archive">${t('subTabArchive')}</button>
      <button class="btn small glass settings-seg-btn ${activeSubTab === 'system' ? 'active' : ''}" data-subtab="system">${t('subTabSystem')}</button>
    </div>
  `;

  let bodyHtml = '';

  if (activeSubTab === 'atmosphere') {
    bodyHtml = `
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
    `;
  } else if (activeSubTab === 'archive') {
    bodyHtml = `
      <div class="section-title">${t('secQuickHub')}</div>
      <div class="settings-quick-grid">
        <button class="btn glass settings-quick-card active" id="setArchiveBtn">
          <span class="q-title">${t('archiveBtn')}</span>
          <span class="q-desc">${t('qDescArchive')}</span>
        </button>
        <button class="btn glass settings-quick-card ${state.foldActive ? 'active' : ''}" id="setFoldBtn">
          <span class="q-title">${t('foldBtn')}</span>
          <span class="q-desc">${t('qDescFold')}</span>
        </button>
        <button class="btn glass settings-quick-card ${state.reverseEntropy ? 'active' : ''}" id="setReverseBtn">
          <span class="q-title">${t('reverseBtn')}</span>
          <span class="q-desc">${t('qDescReverse')}</span>
        </button>
        <button class="btn glass settings-quick-card" id="setKeyBtn">
          <span class="q-title">${t('keyBtn')}</span>
          <span class="q-desc">${t('qDescKey')}</span>
        </button>
        <button class="btn glass settings-quick-card" id="setCardBtn" style="grid-column:span 2">
          <span class="q-title">${t('cardBtn')}</span>
          <span class="q-desc">${t('qDescCard')}</span>
        </button>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="section-title">${t('secLang')}</div>
      <div class="card-box">
        <div class="pill-row">
          ${SUPPORTED_LANGS.map((l) =>
            `<button class="btn small glass lang-opt-btn ${curLang === l.code ? 'active' : ''}" data-lang="${l.code}">${l.full}</button>`
          ).join('')}
        </div>
      </div>

      <div class="section-title">${t('secShare')}</div>
      <div class="card-box" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="muted">${t('seedLabel', { seed: homeSeed })}</span>
        <div style="display:flex;gap:6px">
          <button class="btn small glass active" id="shareVisitBtn">${t('shareVisitBtn')}</button>
          <button class="btn small glass" id="rerollSeedBtn">${t('rerollSeedBtn')}</button>
        </div>
      </div>

      ${testEntryUnlocked ? `
      <div class="section-title">${t('secBackend')}</div>
      <div class="card-box">
        <label class="muted" style="display:flex;align-items:center;gap:6px;cursor:pointer">
          <input type="checkbox" id="forceMockChk" ${forceMock ? 'checked' : ''} /> ${t('forceMockLabel')}
        </label>
        <input id="customApiInput" type="text" value="${escapeHtml(customUrl)}" placeholder="${escapeHtml(t('customApiPh'))}" />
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
      </div>` : `<div class="settings-footer-note" id="openCipherFromSettings">${t('devHintBar')}</div>`}
    `;
  }

  openModal(`
    <h3>${t('settingsModalTitle')} <button class="btn small glass" id="closeModalBtn">${t('doneBtn')}</button></h3>
    ${segHtml}
    ${bodyHtml}
  `);

  document.getElementById('closeModalBtn').onclick = closeModal;
  document.querySelectorAll('[data-subtab]').forEach((btn) => {
    btn.onclick = () => openSettingsModal(btn.dataset.subtab);
  });

  if (activeSubTab === 'atmosphere') {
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
        openSettingsModal('atmosphere');
      };
    });
    document.querySelectorAll('.daytime-btn').forEach((btn) => {
      btn.onclick = () => {
        state.timeOfDayOverride = btn.dataset.t;
        localStorage.setItem('fushan_daytime', state.timeOfDayOverride);
        updateSeasonUI();
        openSettingsModal('atmosphere');
      };
    });
    document.getElementById('autoOrbitBtn').onclick = () => {
      state.autoOrbit = !state.autoOrbit;
      openSettingsModal('atmosphere');
    };
    document.getElementById('modalMuteBtn').onclick = () => {
      audio.setMuted(!audio.muted);
      refreshMuteBtn();
      openSettingsModal('atmosphere');
    };
  } else if (activeSubTab === 'archive') {
    document.getElementById('setArchiveBtn').onclick = () => openArchiveModal('relics');
    document.getElementById('setFoldBtn').onclick = () => {
      toggleFoldRift();
      openSettingsModal('archive');
    };
    document.getElementById('setReverseBtn').onclick = () => {
      toggleReverseEntropy();
      openSettingsModal('archive');
    };
    document.getElementById('setKeyBtn').onclick = () => openSoulKeyModal();
    document.getElementById('setCardBtn').onclick = () => {
      closeModal();
      exportSpecimenCard();
    };
  } else {
    document.querySelectorAll('.lang-opt-btn').forEach((btn) => {
      btn.onclick = () => {
        setLang(btn.dataset.lang);
        showToast(t('toastLangSwitched'));
        openSettingsModal('system');
      };
    });
    document.getElementById('shareVisitBtn').onclick = () => {
      const shareUrl = `${window.location.origin}${window.location.pathname}?visitSeed=${homeSeed}&visitId=${encodeURIComponent(planetId)}`;
      navigator.clipboard?.writeText(shareUrl);
      showToast(t('toastShareCopied'));
    };
    document.getElementById('rerollSeedBtn').onclick = () => {
      closeModal();
      openGenesisScreen();
    };
    if (testEntryUnlocked) {
      document.getElementById('lockTestBtn').onclick = () => {
        setTestEntryUnlocked(false);
        showToast(t('toastTestLocked'));
        openSettingsModal('system');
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
    } else {
      document.getElementById('openCipherFromSettings').onclick = () => {
        closeModal();
        openDandelionInline();
      };
    }
  }
}

const orbitCoreBtn = document.getElementById('orbitCoreBtn');
if (orbitCoreBtn && orbitCompassEl) {
  orbitCoreBtn.onclick = (e) => {
    e.stopPropagation();
    orbitCompassEl.classList.toggle('open');
    audio.playChime(orbitCompassEl.classList.contains('open') ? 528 : 392);
    wakeHud();
  };
  document.addEventListener('pointerdown', (e) => {
    if (!orbitCompassEl.contains(e.target)) {
      orbitCompassEl.classList.remove('open');
    }
  });
}
const settingsBtnEl = document.getElementById('settingsBtn');
if (settingsBtnEl) {
  settingsBtnEl.onclick = (e) => {
    e.stopPropagation();
    orbitCompassEl?.classList.remove('open');
    openSettingsModal();
  };
}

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
              <strong style="color:var(--gold)">✨ ${escapeHtml(getLocalizedRelicName(r, getLang()))}</strong>
              <span class="season-tag">D${dayNum} · ${escapeHtml(getLocalizedSeasonName(season))}</span>
            </div>
            <div class="muted" style="font-size:11px;margin-bottom:4px">${escapeHtml(t('archiveRelicFrom', { id: r.fromPlanetId }))} · ${escapeHtml(fmtTime(r.at))}</div>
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
              <strong style="color:var(--gold)">${escapeHtml(t('archiveLanternFrom', { id: l.fromPlanetId }))}</strong>
              <span class="season-tag">D${dayNum} · ${escapeHtml(getLocalizedSeasonName(season))}</span>
            </div>
            <div class="muted" style="font-size:11px;margin-bottom:4px">${escapeHtml(fmtTime(l.at))}</div>
            <div>「${escapeHtml(l.text)}」</div>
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
              <span class="muted">${escapeHtml(t('archiveOracleQ', { q: o.question }))}</span>
              <span class="season-tag">D${dayNum} · ${escapeHtml(getLocalizedSeasonName(season))}</span>
            </div>
            <div class="muted" style="font-size:11px;margin-bottom:4px">${escapeHtml(fmtTime(o.at))}</div>
            <strong style="color:var(--gold)">「${escapeHtml(o.answer)}」</strong>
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

document.getElementById('returnHomeBtn').onclick = () => returnToHomeMountain('toastWarpBack');
document.getElementById('gazingReturnHomeBtn').onclick = () => returnToHomeMountain('toastWarpBack');

async function refreshGalaxyOverview() {
  const data = await api.getGalaxyOverview(getRelicSpawnConfig());
  const incoming = Array.isArray(data?.planets) ? data.planets.slice() : [];
  const seen = new Set(incoming.map((p) => Number(p.seed || 0)));
  for (const active of [state.focusedGalaxyPlanet, state.expeditionTarget, state.gazingTarget]) {
    if (active && !active.isHome && active.seed && !seen.has(Number(active.seed))) {
      seen.add(Number(active.seed));
      incoming.push(active);
    }
  }
  renderer?.setGalaxyPlanets(incoming, homeSeed, planetId);
  galaxyPlanetsCache = (renderer?.galaxyNodes || []).map((n) => n.planet);
  if (state.focusedGalaxyPlanet) {
    const matched = galaxyPlanetsCache.find((p) => Number(p.seed) === Number(state.focusedGalaxyPlanet.seed));
    if (matched) state.focusedGalaxyPlanet = matched;
  }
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
  hidePlanetLockDock();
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
const hudBottomEl = document.getElementById('starlightDock') || document.querySelector('.hud-bottom');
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
  const recoveryKey = getOrCreateRecoveryKey();
  openModal(`
    <h3>${t('keyModalTitle')} <button class="btn small glass" id="closeModalBtn">${t('closeBtn')}</button></h3>
    <div class="card-box">
      ${t('keyPlanetLabel')}<strong>${escapeHtml(planetId)}</strong><br/>
      ${t('keyLocalLabel')}<strong style="color:var(--cyan);user-select:text">${escapeHtml(recoveryKey)}</strong><br/>
      <span class="muted">${t('keyPrivacyDesc')}</span>
    </div>
    <div class="actions" style="margin-top:6px">
      <button class="btn small glass" id="copyKeyBtn">${t('keyCopyBtn')}</button>
      <button class="btn small glass active" id="bindCloudBtn">${t('keyBindBtn')}</button>
    </div>

    <div class="section-title">${t('keyRestoreSec')}</div>
    <div class="card-box">
      <input id="restoreKeyInput" type="text" placeholder="${escapeHtml(t('keyRestorePh'))}" />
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
    try {
      const ownerHash = await sha256Hex(recoveryKey);
      const res = await api.bindPlanet({
        ownerHash,
        planetId,
        seed: homeSeed,
        encryptedSnapshot: encodeSnapshot({ day: state.day })
      });
      showToast(res.mock ? t('toastKeyBoundMock') : t('toastKeyBoundLive'));
      closeModal();
    } catch (err) {
      showToast(err.message || t('toastRestoreFail'));
    }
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
  if (document.getElementById('modalMask').classList.contains('open')) {
    if (document.querySelector('[data-tab]')) {
      const activeBtn = document.querySelector('[data-tab].active');
      openArchiveModal(activeBtn ? activeBtn.dataset.tab : 'relics');
    } else if (document.querySelector('[data-subtab]')) {
      const activeSub = document.querySelector('[data-subtab].active');
      openSettingsModal(activeSub ? activeSub.dataset.subtab : 'atmosphere');
    }
  }
});
refreshLangButtons();

// 启动瞬间先行呈现山体与遗珍，再非阻塞同步联机状态与星海总图，保证首屏秒开、过渡丝滑
(async () => {
  syncPlacedRelicsToMountain();
  loadVisitorStonesFor(state.currentSeed).catch(() => {});
  refreshGalaxyOverview().catch(() => {});
  const health = await refreshHealthStatus();
  if (health.live) {
    if (api.sessionToken) {
      api.syncPlanet(encodeSnapshot({ day: state.day })).catch(() => {});
    } else if (isOnboarded) {
      autoEnsureCloudBind();
    }
  }
  if (isOnboarded && !localStorage.getItem('fushan_zoom_hint_seen')) {
    setTimeout(() => {
      if (!isAnyOverlayOpen()) {
        showToast(t('toastZoomDiscover'));
        localStorage.setItem('fushan_zoom_hint_seen', '1');
      }
    }, 3600);
  }
})();
