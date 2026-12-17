import './style.css';
import { trackFunnelEvent } from './api/analytics.js';
import { FuShanApiClient } from './api/client.js';
import { createGalaxyNav } from './controls/galaxyNav.js';
import { createGestureController } from './controls/gestures.js';
import { AmbientSoundscape } from './engine/audio.js';
import { createBreathMicController } from './engine/breathMic.js';
import { getRealCelestialInfo } from './engine/celestial.js';
import { FLOWUPX_GIFT_RELICS, getLocalizedRelicName } from './engine/relics.js';
import { getSeasonProfile } from './engine/seasons.js';
import { ThreeWebGLRenderer } from './engine/threeRenderer.js';
import { applyStaticI18n, getLang, onLangChange, t } from './i18n/index.js';
import { createArchiveUI } from './ui/archiveModal.js';
import {
  export4KPosterCard as export4KPosterCardImg,
  exportLanternCard as exportLanternCardImg,
  exportMonthlyAlmanacCard as exportMonthlyAlmanacCardImg,
  exportOracleSignCard as exportOracleSignCardImg,
  exportSpecimenCard as exportSpecimenCardImg,
  exportTwinInviteCard as exportTwinInviteCardImg
} from './ui/cardExport.js';
import { exportBreathingVideo as exportBreathingVideoClip } from './ui/videoExport.js';
import { createFocusBreathUI } from './ui/focusBreath.js';
import { buildEncryptedSnapshot, getOrCreateRecoveryKey, initGenesisUI } from './ui/genesis.js';
import { createMorningMailUI } from './ui/morningMail.js';
import { createRitualsUI } from './ui/rituals.js';
import { createSettingsUI } from './ui/settingsModal.js';

const api = new FuShanApiClient();
const audio = new AmbientSoundscape();
const container = document.getElementById('stage-container');
const hudBottomEl = document.getElementById('starlightDock') || document.querySelector('.hud-bottom');
const orbitCompassEl = document.getElementById('orbitCompass');

applyStaticI18n();

const urlParams = new URLSearchParams(window.location.search);
const initialVisitSeed = Number(urlParams.get('visitSeed') || 0);
const initialVisitId = urlParams.get('visitId') || '';
const initialTwinCode = (urlParams.get('twin') || '').trim().slice(0, 32);
const initialTwinFrom = (urlParams.get('from') || '').trim().slice(0, 48);
const initialGiftKey = (urlParams.get('gift') || '').trim().slice(0, 32);
const initialGiftNote = (urlParams.get('note') || '').trim().slice(0, 80);

let homeSeed = Number(localStorage.getItem('fushan_seed')) || (100000 + Math.floor(Math.random() * 899999));
let planetId = localStorage.getItem('fushan_planet_id') || `FS-26·${homeSeed.toString(16).toUpperCase().slice(0, 4)}·AURORA`;
let isOnboarded = localStorage.getItem('fushan_onboarded') === '1';

const clientId = localStorage.getItem('fushan_client') || crypto.randomUUID().replace(/-/g, '').slice(0, 16);
localStorage.setItem('fushan_client', clientId);

function loadArchive() {
  try {
    const parsed = JSON.parse(localStorage.getItem('fushan_archive') || '{}');
    return {
      relics: Array.isArray(parsed.relics) ? parsed.relics : [],
      lanterns: Array.isArray(parsed.lanterns) ? parsed.lanterns : [],
      oracles: Array.isArray(parsed.oracles) ? parsed.oracles : [],
      dewdrops: Array.isArray(parsed.dewdrops) ? parsed.dewdrops : [],
      focusMinutes: Number(parsed.focusMinutes || 0)
    };
  } catch {
    return { relics: [], lanterns: [], oracles: [], dewdrops: [], focusMinutes: 0 };
  }
}

const archive = loadArchive();
let lastClaimedRelic = null;
let renderer = null;
let lastHealthState = { live: false, forcedMock: false };
let testEntryUnlocked = sessionStorage.getItem('fushan_test_unlocked') === '1';
const TEST_PASSCODES = new Set(['FUSHAN-DEV', 'FUSHAN-TEST', '浮山测试']);

function loadMountainTraits() {
  try {
    const raw = JSON.parse(localStorage.getItem('fushan_traits') || '{}');
    const ridge = Array.isArray(raw.ridgeProfile) && raw.ridgeProfile.length >= 4
      ? raw.ridgeProfile.slice(0, 24).map((v) => Math.max(0, Math.min(1, Number(v) || 0)))
      : null;
    return {
      peak: Math.max(0, Math.min(1, Number(raw.peak ?? 0.5))),
      forest: Math.max(0, Math.min(1, Number(raw.forest ?? 0.5))),
      islets: Math.max(0, Math.min(1, Number(raw.islets ?? 0.5))),
      ...(ridge ? { ridgeProfile: ridge } : {})
    };
  } catch {
    return { peak: 0.5, forest: 0.5, islets: 0.5 };
  }
}

const initialDay = localStorage.getItem('fushan_sync_real_sky') === '1'
  ? getRealCelestialInfo().mappedDay
  : (Number(localStorage.getItem('fushan_day')) || 4);

const state = {
  currentSeed: initialVisitSeed || homeSeed,
  day: initialDay,
  mountainTraits: loadMountainTraits(),
  soundscapePreset: audio.preset || 'wind',
  companionId: localStorage.getItem('fushan_companion') || 'traveler',
  focusActive: false,
  artStyle: localStorage.getItem('fushan_art_style') || 'natural',
  mountainForm: localStorage.getItem('fushan_mountain_form') || 'stone',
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
  memoryRewindTarget: null,
  windBoost: 0,
  blowMicActive: false,
  time: 0
};

let cloudSyncTimer = 0;
function scheduleCloudSync() {
  if (!api.sessionToken || state.memoryRewindTarget !== null) return;
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(async () => {
    try {
      const snap = await buildEncryptedSnapshot(state, archive, getOrCreateRecoveryKey());
      await api.syncPlanet(snap);
    } catch {
      // 离线静默跳过
    }
  }, 2500);
}

function computeAgeLevel() {
  const focusMins = Number(archive.focusMinutes || 0);
  const totalActs = (archive.oracles?.length || 0) + (archive.lanterns?.length || 0) + (archive.relics?.length || 0);
  if (totalActs >= 16 || focusMins >= 60) return 3;
  if (totalActs >= 8 || focusMins >= 30) return 2;
  if (totalActs >= 3 || focusMins >= 15) return 1;
  return 0;
}

function syncAgeAndResonance() {
  renderer?.setAgeLevel(computeAgeLevel());
  try {
    const nowTs = Date.now();
    const links = JSON.parse(localStorage.getItem('fushan_resonance_links') || '[]')
      .filter((x) => x && nowTs - Number(x.at || 0) < 24 * 3600 * 1000);
    renderer?.setResonanceLinks(links.map((x) => x.planetId));
    const trail = JSON.parse(localStorage.getItem('fushan_constellation_trail') || '[]');
    const vis = localStorage.getItem('fushan_constellation_vis') !== '0';
    renderer?.setConstellationTrail(trail, vis);
    const cBtn = document.getElementById('constellationToggleBtn');
    if (cBtn) cBtn.classList.toggle('active', vis);
  } catch {}
}

const constellationToggleBtn = document.getElementById('constellationToggleBtn');
if (constellationToggleBtn) {
  constellationToggleBtn.onclick = () => {
    const nextVis = localStorage.getItem('fushan_constellation_vis') === '0';
    localStorage.setItem('fushan_constellation_vis', nextVis ? '1' : '0');
    constellationToggleBtn.classList.toggle('active', nextVis);
    syncAgeAndResonance();
    audio.playChime(nextVis ? 587 : 440);
    showToast(nextVis ? t('toastConstellationOn') : t('toastConstellationOff'));
  };
}

function saveArchive(syncCloud = true) {
  localStorage.setItem('fushan_archive', JSON.stringify(archive));
  syncAgeAndResonance();
  if (syncCloud) scheduleCloudSync();
}

function getMomentSnapshot() {
  const s = getSeasonProfile(state.day);
  return {
    day: Number(state.day.toFixed(1)),
    seasonId: s.id,
    weather: state.weatherOverride,
    daytime: state.timeOfDayOverride,
    artStyle: state.artStyle || 'ethereal'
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

function closeModal() {
  document.getElementById('modalMask').classList.remove('open');
}
document.getElementById('modalMask').addEventListener('click', (e) => { if (e.target.id === 'modalMask') closeModal(); });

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

function saveIdentity(seed, id) {
  homeSeed = seed;
  planetId = id;
  isOnboarded = true;
  localStorage.setItem('fushan_seed', String(homeSeed));
  localStorage.setItem('fushan_planet_id', planetId);
  localStorage.setItem('fushan_onboarded', '1');
  refreshIdentityUI();
}

function isTestPasscode(raw) {
  return TEST_PASSCODES.has(String(raw || '').trim().toUpperCase());
}

function renderModeBadge() {
  const el = document.getElementById('modeBadge');
  el.style.display = testEntryUnlocked ? 'inline-block' : 'none';
  el.textContent = lastHealthState.live
    ? t('modeLive')
    : (lastHealthState.forcedMock ? t('modeForcedMock') : t('modeFallbackMock'));
}

function setTestEntryUnlocked(flag) {
  testEntryUnlocked = Boolean(flag);
  if (testEntryUnlocked) sessionStorage.setItem('fushan_test_unlocked', '1');
  else sessionStorage.removeItem('fushan_test_unlocked');
  renderModeBadge();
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
  const hex = s.leyHex ?? 0xf6d58e;
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--ley-stroke', `#${hex.toString(16).padStart(6, '0')}`);
  rootStyle.setProperty('--ley-glow', `rgba(${r}, ${g}, ${b}, 0.38)`);
  rootStyle.setProperty('--ley-core', `rgba(${r}, ${g}, ${b}, 0.30)`);
  document.body.classList.toggle('on-exiled', Boolean(state.expeditionTarget));
  localStorage.setItem('fushan_day', String(state.day));
  audio.updateWeather(state.weatherOverride === 'auto' ? s.defaultWeather : state.weatherOverride);
  if (!state.expeditionTarget && !state.gazingTarget && state.memoryRewindTarget === null) {
    scheduleCloudSync();
  }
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

const SOUND_ON_SVG = `<svg class="sat-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9.5h4l5-4.5v14l-5-4.5H5z"/><path d="M17.5 8.5a5 5 0 0 1 0 7"/><path d="M19.8 6a8.5 8.5 0 0 1 0 12"/></svg>`;
const SOUND_OFF_SVG = `<svg class="sat-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9.5h4l5-4.5v14l-5-4.5H5z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>`;

function refreshMuteBtn() {
  const btn = document.getElementById('muteBtn');
  btn.innerHTML = audio.muted ? SOUND_OFF_SVG : SOUND_ON_SVG;
  btn.title = audio.muted ? t('soundMuted') : t('soundOn');
  btn.classList.toggle('active', !audio.muted);
  btn.classList.toggle('muted', audio.muted);
}
refreshMuteBtn();
document.getElementById('muteBtn').onclick = () => {
  audio.setMuted(!audio.muted);
  refreshMuteBtn();
  showToast(audio.muted ? t('toastMuted') : t('toastUnmuted'));
};

function toggleFoldRift() {
  state.foldActive = !state.foldActive;
  audio.playChime(state.foldActive ? 440 : 392);
  showToast(state.foldActive ? t('toastFoldOn') : t('toastFoldOff'));
}

function toggleReverseEntropy() {
  state.reverseEntropy = !state.reverseEntropy;
  showToast(state.reverseEntropy ? t('toastRevOn') : t('toastRevOff'));
}

// 沉浸自动弱化：静止 3.2s 后柔和隐退入口，任意交互瞬间唤醒
let hudIdleTimer = 0;
let genesisUI = null;
let settingsUI = null;

function isAnyOverlayOpen() {
  const modalOpen = document.getElementById('modalMask').classList.contains('open');
  const drawerOpen = Boolean(settingsUI?.isDrawerOpen());
  const genesisOpen = Boolean(genesisUI?.isGenesisOpen());
  const lockOpen = hudBottomEl?.dataset.mode === 'lock';
  const anyDockOpen = ['lanternDock', 'lanternReplyCard', 'dandelionDock', 'dandelionListenHint', 'dandelionReplyCard', 'twinDock', 'companionReplyCard', 'memoryRewindBanner', 'relicSlipCard', 'morningMailCard', 'focusBreathBar']
    .some((id) => document.getElementById(id)?.style.display !== 'none');
  return modalOpen || drawerOpen || genesisOpen || lockOpen || anyDockOpen || Boolean(state.expeditionTarget) || Boolean(state.gazingTarget) || Boolean(state.visitingTarget);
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

// 卡片导出封装
function exportLanternCard({ fromPlanetId, text, day, weather }) {
  exportLanternCardImg({
    srcCanvas: renderer?.captureCanvas(),
    planetId,
    fromPlanetId,
    text,
    day,
    weather,
    fallbackDay: state.day,
    getLocalizedSeasonName,
    showToast
  });
}

function exportOracleSignCard({ question, answer, seasonName, weatherLabel, source, theme = 'night' }) {
  exportOracleSignCardImg({
    srcCanvas: renderer?.captureCanvas(),
    planetId,
    day: state.day,
    question,
    answer,
    seasonName,
    weatherLabel,
    source,
    theme,
    showToast
  });
}

function exportSpecimenCard() {
  trackFunnelEvent('export_card');
  exportSpecimenCardImg({
    srcCanvas: renderer?.captureCanvas(),
    day: state.day,
    labelId: state.visitingTarget ? state.visitingTarget.planetId : planetId,
    currentSeed: state.currentSeed,
    getLocalizedSeasonName,
    getLocalizedWeatherLabel,
    showToast
  });
}

function exportTwinInviteCard({ twinCode, inviteUrl }) {
  exportTwinInviteCardImg({
    srcCanvas: renderer?.captureCanvas(),
    planetId,
    twinCode,
    inviteUrl,
    day: state.day,
    getLocalizedSeasonName,
    showToast
  });
}

const recordingBarEl = document.getElementById('recordingProgressBar');
const recordingFillEl = document.getElementById('recordingProgressFill');

function updateRecordingBar(sec, total, done) {
  if (!recordingBarEl || !recordingFillEl) return;
  if (done) {
    recordingBarEl.classList.remove('active');
    recordingFillEl.style.width = '0%';
  } else {
    recordingBarEl.classList.add('active');
    const pct = Math.min(100, Math.max(4, Math.round((sec / Math.max(1, total)) * 100)));
    recordingFillEl.style.width = `${pct}%`;
  }
}

function exportBreathingVideo(onProgress) {
  trackFunnelEvent('export_video');
  const latestQuote = archive.oracles?.[0]?.answer || archive.lanterns?.[0]?.text || '';
  return exportBreathingVideoClip({
    srcCanvas: renderer?.captureCanvas(),
    audio,
    day: state.day,
    planetId: state.visitingTarget ? state.visitingTarget.planetId : planetId,
    quote: latestQuote,
    durationSec: 8,
    getLocalizedSeasonName,
    getLocalizedWeatherLabel,
    onProgress: (sec, total, done) => {
      updateRecordingBar(sec, total, done);
      onProgress?.(sec, total, done);
    },
    showToast
  });
}

function export4KPosterCard() {
  trackFunnelEvent('export_card');
  export4KPosterCardImg({
    srcCanvas: renderer?.captureCanvas(),
    day: state.day,
    labelId: state.visitingTarget ? state.visitingTarget.planetId : planetId,
    showToast
  });
}

function exportLiveWallpaper(onProgress) {
  trackFunnelEvent('export_video');
  return exportBreathingVideoClip({
    srcCanvas: renderer?.captureCanvas(),
    audio,
    day: state.day,
    planetId: state.visitingTarget ? state.visitingTarget.planetId : planetId,
    durationSec: 12,
    wallpaperMode: true,
    getLocalizedSeasonName,
    getLocalizedWeatherLabel,
    onProgress: (sec, total, done) => {
      updateRecordingBar(sec, total, done);
      onProgress?.(sec, total, done);
    },
    showToast
  });
}

function exportMonthlyAlmanacCard({ monthLabel, stats, highlights }) {
  trackFunnelEvent('export_card');
  exportMonthlyAlmanacCardImg({
    srcCanvas: renderer?.captureCanvas(),
    planetId,
    day: state.day,
    monthLabel,
    stats,
    highlights,
    getLocalizedSeasonName,
    showToast
  });
}

// ==========================================
// 装配模块：星海导航 / 创世 / 手势物理 / 3D 渲染器 / 图鉴 / 设置 / 仪式
// ==========================================
const galaxyNav = createGalaxyNav({
  state,
  archive,
  saveArchive,
  api,
  audio,
  clientId,
  hudBottomEl,
  escapeHtml,
  getRenderer: () => renderer,
  getHomeSeed: () => homeSeed,
  getPlanetId: () => planetId,
  getMomentSnapshot,
  setLastClaimedRelic: (claimed) => { lastClaimedRelic = claimed; },
  refreshIdentityUI,
  updateSeasonUI,
  syncPlacedRelicsToMountain,
  loadVisitorStonesFor,
  openArchiveDrawer: () => settingsUI?.openSettingsModal('archive', 'relics'),
  showToast,
  wakeHud
});

genesisUI = initGenesisUI({
  state,
  archive,
  saveArchive,
  api,
  audio,
  clientId,
  getRenderer: () => renderer,
  getHomeSeed: () => homeSeed,
  getPlanetId: () => planetId,
  getIsOnboarded: () => isOnboarded,
  saveIdentity,
  refreshIdentityUI,
  updateSeasonUI,
  syncPlacedRelicsToMountain,
  loadVisitorStonesFor,
  refreshGalaxyOverview: galaxyNav.refreshGalaxyOverview,
  syncDockMode: galaxyNav.syncDockMode,
  closeModal: () => {
    closeModal();
    settingsUI?.closeDrawer();
  },
  showToast
});

const gestures = createGestureController({
  container,
  state,
  audio,
  hudBottomEl,
  getRenderer: () => renderer,
  isGenesisOpen: genesisUI.isGenesisOpen,
  updateSeasonUI,
  hasPendingWarp: galaxyNav.hasPendingWarp,
  syncGalaxyLabels: galaxyNav.syncGalaxyLabels,
  hidePlanetLockDock: galaxyNav.hidePlanetLockDock,
  setScaleLog: galaxyNav.setScaleLog,
  enterPlanetFromGalaxy: galaxyNav.enterPlanetFromGalaxy,
  returnToHomeMountain: galaxyNav.returnToHomeMountain,
  toggleFoldRift,
  showToast
});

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

  const galaxyOriginPillEl = document.getElementById('galaxyOriginPill');
  if (galaxyOriginPillEl) {
    galaxyOriginPillEl.onclick = () => {
      state.focusedGalaxyPlanet = null;
      state.targetPanX = 0;
      state.targetPanY = 0;
      state.targetPanZ = 0;
      audio.playChime(528);
      showToast(t('toastOriginReturned'));
    };
  }

  const FLOATING_DISMISS_IDS = [
    'lanternDock', 'lanternReplyCard', 'dandelionDock', 'dandelionReplyCard',
    'twinDock', 'companionReplyCard', 'morningMailCard', 'relicSlipCard'
  ];

  function dismissFloatingCards(exceptId = null) {
    FLOATING_DISMISS_IDS.forEach((id) => {
      if (id === exceptId) return;
      const el = document.getElementById(id);
      if (el && el.style.display !== 'none') el.style.display = 'none';
    });
  }

  // 点击非菜单空白画布区域时，自动收起打开的抽屉、星环菜单与底部浮条，避免重叠遮挡
  document.addEventListener('pointerdown', (e) => {
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;
    const inDrawer = target.closest('#starDrawer');
    const inCompass = target.closest('#orbitCompass');
    const inStarDock = target.closest('#starlightDock');
    const inModal = target.closest('#modalMask');
    const inGenesis = target.closest('#genesisOverlay');
    const inFloating = FLOATING_DISMISS_IDS.some((id) => target.closest(`#${id}`));
    const inMorningBtn = target.closest('#morningMailBtn');

    if (inModal || inGenesis) return;
    if (!inDrawer && !inCompass && settingsUI?.isDrawerOpen?.()) {
      settingsUI.closeDrawer();
    }
    if (!inCompass && orbitCompassEl?.classList.contains('open')) {
      orbitCompassEl.classList.remove('open');
    }
    if (!inFloating && !inStarDock && !inMorningBtn && !inDrawer && !inCompass) {
      dismissFloatingCards();
    }
  }, { capture: true });

  // 监听星幕抽屉打开时自动收起底部浮卡，杜绝内容重叠
  const starDrawerObserverEl = document.getElementById('starDrawer');
  if (starDrawerObserverEl && typeof MutationObserver !== 'undefined') {
    new MutationObserver(() => {
      if (starDrawerObserverEl.classList.contains('open')) {
        dismissFloatingCards();
        orbitCompassEl?.classList.remove('open');
      }
    }).observe(starDrawerObserverEl, { attributes: true, attributeFilter: ['class'] });
  }

  const companionReplyCard = document.getElementById('companionReplyCard');
  const companionReplyTitle = document.getElementById('companionReplyTitle');
  const companionReplyQuote = document.getElementById('companionReplyQuote');
  const companionReplySource = document.getElementById('companionReplySource');
  const companionAgainBtn = document.getElementById('companionAgainBtn');
  const companionDismissBtn = document.getElementById('companionDismissBtn');

  const COMPANION_PERSONAS = {
    traveler: {
      zh: {
        name: '🧥 斗篷小旅人',
        promptHealing: '请以「浮山上的斗篷小旅人」口吻，用温暖治愈、贴心陪伴的语气，结合此刻山景写一句 28 字以内安慰人的短语，不要引号。',
        promptZen: '请以「浮山上的独行斗篷客」口吻，用高冷清绝、极简禅意的语气，结合此刻山景写一句 26 字以内留白诗语，不要引号，不用感叹号。',
        fallbackHealing: ['山道弯弯绕绕，但每一步都算作风景，我陪你慢慢走。', '我替你把灯提在山腰，走累了就来古亭歇一口气。', '风吹过松针的声音，像在说一切都还来得及。'],
        fallbackZen: ['云去山不留，人来风不问。', '灯火只照三尺石阶，远处的雾自有它的归期。', '万壑皆寂时，脚步声便是最轻的回答。']
      },
      en: {
        name: '🧥 Cloaked Traveler',
        promptHealing: 'Speak as a warm, comforting cloaked traveler on a floating mountain. Write one tender healing line under 18 words, no quotes.',
        promptZen: 'Speak as an aloof, minimalist mountain wanderer. Write one cool, poetic Zen aphorism under 16 words, no quotes, no exclamation marks.',
        fallbackHealing: ['Every winding stone step is already part of the view—no need to hurry.', 'I left my lantern glowing on the ridge whenever you need a warm pause.', 'The pines whisper that you are right on time.'],
        fallbackZen: ['Clouds pass without permission; the ridge keeps its silence.', 'A lantern lights one stone; the mist keeps the rest.', 'When the valley stills, the wind needs no answer.']
      }
    },
    cat: {
      zh: {
        name: '🐱 云端小猫',
        promptHealing: '请以「浮山上的软萌云猫」口吻，用温暖治愈、撒娇陪伴的语气，结合此刻天气写一句 26 字以内的话，可带一声轻轻的喵，不要引号。',
        promptZen: '请以「浮山上的高冷山猫」口吻，用漫不经心、略带傲娇又清冷禅意的语气，写一句 24 字以内的短语，不要引号，不用感叹号。',
        fallbackHealing: ['喵～石阶晒得暖暖的，不如先伸个懒腰再想心事。', '喵，我帮你把刚才那朵发愁的云拍散啦。', '山风软软的，今天也允许自己什么都不做一会儿。'],
        fallbackZen: ['看云百年，不如石上小憩片刻。', '人类总爱追风，风其实从不回头。', '喵。星河自转，不必替明天操心。']
      },
      en: {
        name: '🐱 Cloud Cat',
        promptHealing: 'Speak as a cozy, affectionate cloud cat on a floating mountain. Write one soft healing line under 18 words, no quotes.',
        promptZen: 'Speak as an aloof, Zen mountain cat observing the cosmos. Write one cool, detached poetic line under 16 words, no quotes, no exclamation marks.',
        fallbackHealing: ['Meow~ the sun-warmed stone step says it is time for a slow stretch.', 'I batted away that heavy little cloud for you. Rest easy.', 'Even a mountain takes a nap between breezes.'],
        fallbackZen: ['A hundred drifting clouds are worth less than one quiet nap.', 'Mortals chase the wind; the wind never looks back.', 'Stars turn on their own schedule. Sit still.']
      }
    },
    dog: {
      zh: {
        name: '🐶 摇尾小狗',
        promptHealing: '请以「浮山上的元气摇尾小狗」口吻，用温暖治愈、热情忠诚的语气写一句 26 字以内让人会心一笑的鼓励短语，不要引号。',
        promptZen: '请以「浮山上静坐观云的守山犬」口吻，用沉静淡然、略带禅意与克制的语气写一句 24 字以内短语，不要引号，不用感叹号。',
        fallbackHealing: ['汪！你一回来整座山的松果都跟着开心起来了！', '不管今天走了多远，我都在石桥口等你一起看云！', '汪汪！刚才追了一片落叶，送给你当今日幸运签！'],
        fallbackZen: ['守石桥者不问归期，风至便知有人来。', '落叶归泥，山色如旧，静坐即安。', '群山无言，唯有足音与星辉相认。']
      },
      en: {
        name: '🐶 Happy Puppy',
        promptHealing: 'Speak as a joyful, loyal little dog on a floating mountain. Write one warm, healing cheerful line under 18 words, no quotes.',
        promptZen: 'Speak as a calm, stoic guardian hound sitting on a mountain ridge. Write one serene Zen line under 16 words, no quotes, no exclamation marks.',
        fallbackHealing: ['Woof! The whole ridge brightened the moment you came back!', 'I chased a drifting leaf across the bridge just to bring it to you!', 'Whatever today held, I am glad we are watching the sky together!'],
        fallbackZen: ['A quiet watchman never hurries the tide of clouds.', 'Leaves settle where they must; stillness outlasts the storm.', 'The ridge remembers footsteps long after the noise fades.']
      }
    },
    panda: {
      zh: {
        name: '🐼 啃竹熊猫',
        promptHealing: '请以「浮山上的软糯啃竹熊猫」口吻，用松弛温暖、治愈慢生活的语气写一句 26 字以内短语，不要引号。',
        promptZen: '请以「浮山竹林里的清冷隐士熊猫」口吻，用淡泊出尘、极简禅意的语气写一句 24 字以内短语，不要引号，不用感叹号。',
        fallbackHealing: ['咔嚓咔嚓……天大的事，也得先吃完这根嫩竹再说。', '滚圆一点挺好的，顺着山坡慢慢滚也能到想去的地方。', '别着急，云都飘得比你慢呢，先坐下来歇会儿吧。'],
        fallbackZen: ['竹露滴石，急者自乱，缓者自明。', '一节青竹足以度日，万丈红尘不过浮烟。', '云尚不争先，何必催促脚下苔痕。']
      },
      en: {
        name: '🐼 Bamboo Panda',
        promptHealing: 'Speak as a gentle, cozy panda munching bamboo on a floating mountain. Write one warm, comforting line under 18 words, no quotes.',
        promptZen: 'Speak as a serene hermit panda in a misty bamboo grove. Write one cool, minimal Zen line under 16 words, no quotes, no exclamation marks.',
        fallbackHealing: ['Crunch, crunch… big worries can wait until after this bamboo shoot.', 'Even the clouds drift slower than you think—no rush today.', 'Take a slow seat on the moss; the mountain is not going anywhere.'],
        fallbackZen: ['Dew falls on bamboo without haste; clarity comes the same way.', 'One green stalk suffices; the rest is passing mist.', 'Even moss takes years to claim a stone.']
      }
    },
    deer: {
      zh: {
        name: '🦌 林间白鹿',
        promptHealing: '请以「浮山上的温柔白鹿」口吻，用轻柔抚慰、温暖治愈的语气结合星海写一句 28 字以内短语，不要引号。',
        promptZen: '请以「浮山上的高冷空灵白鹿」口吻，用清冷孤高、超然禅意的语气结合星海写一句 26 字以内诗句，不要引号，不用感叹号。',
        fallbackHealing: ['鹿角沾过今夜星霜，愿你心里始终留有一片温暖柔软的苔原。', '累了就靠在松影下听听风，今夜的星光会轻轻照着你。', '不必追赶远方的光，你停驻的地方自有微风来拥抱你。'],
        fallbackZen: ['静水不迎月，月自落澄潭。', '霜华满角，尘念如烟，过山便散。', '群星冷照千峰，独行者自成山海。']
      },
      en: {
        name: '🦌 White Forest Deer',
        promptHealing: 'Speak as a tender, comforting white deer on a floating mountain. Write one warm, soothing poetic line under 18 words, no quotes.',
        promptZen: 'Speak as an ethereal, aloof white deer under a cold star-sea. Write one spare, transcendent Zen line under 16 words, no quotes, no exclamation marks.',
        fallbackHealing: ['My antlers caught tonight’s starlight—may gentle warmth walk beside you.', 'Rest beneath the pines; the softest breeze always finds you here.', 'You never have to chase distant light; calm is already resting beside you.'],
        fallbackZen: ['Still water never summons the moon, yet the moon descends.', 'Frost gathers on antler and stone; noise dissolves in thin air.', 'Cold stars witness a thousand peaks without a single word.']
      }
    }
  };

  let companionTalkBusy = false;
  let lastCompanionId = state.companionId || 'traveler';
  let lastCompanionTone = '';

  async function triggerCompanionTalk(cid) {
    const id = COMPANION_PERSONAS[cid] ? cid : 'traveler';
    lastCompanionId = id;
    if (!companionReplyCard) {
      showToast(t(`companionGreet_${id}`));
      return;
    }
    if (companionTalkBusy) return;
    companionTalkBusy = true;

    const lang = getLang() === 'en' ? 'en' : 'zh';
    const persona = COMPANION_PERSONAS[id][lang] || COMPANION_PERSONAS.traveler.zh;
    // 随机在「高冷禅语 (zen)」与「温暖治愈 (healing)」之间切换
    const tone = Math.random() < 0.5 ? 'zen' : 'healing';
    lastCompanionTone = tone;
    const toneLabel = lang === 'en'
      ? (tone === 'zen' ? 'Zen Whisper' : 'Warm Healing')
      : (tone === 'zen' ? '高冷禅语' : '温暖治愈');
    const fallbackPool = tone === 'zen' ? persona.fallbackZen : persona.fallbackHealing;
    const pickFallback = () => fallbackPool[Math.floor(Math.random() * fallbackPool.length)];

    try {
      const seasonObj = getSeasonProfile(state.day);
      const seasonName = getLocalizedSeasonName(seasonObj);
      const weatherLabel = getLocalizedWeatherLabel(seasonObj);
      const formLabel = t(`form_${state.mountainForm || 'stone'}`);

      companionReplyTitle.textContent = `${persona.name} · ${toneLabel} · ${seasonName}`;
      companionReplyQuote.textContent = lang === 'en' ? 'Listening to the mountain breeze…' : '正倾听山风，为你写下一句回音…';
      companionReplySource.textContent = lang === 'en' ? `AI Companion · ${toneLabel}` : `AI 山中伴侣 · ${toneLabel}`;
      if (companionAgainBtn) companionAgainBtn.textContent = lang === 'en' ? '✦ Hear another' : '✦ 再听一句';
      dismissFloatingCards('companionReplyCard');
      settingsUI?.closeDrawer?.();
      orbitCompassEl?.classList.remove('open');
      companionReplyCard.style.display = 'block';
      wakeHud();

      const personaPrompt = tone === 'zen' ? persona.promptZen : persona.promptHealing;
      const promptText = lang === 'en'
        ? `${personaPrompt} Context: season=${seasonName}, weather=${weatherLabel}, mountain=${formLabel}.`
        : `${personaPrompt} 当前情境：季节=${seasonName}，天气=${weatherLabel}，山体=${formLabel}。`;
      const res = await api.askDandelion({
        question: promptText,
        season: seasonName,
        weather: weatherLabel,
        lang: getLang(),
        mode: 'companion',
        companion: id,
        tone,
        mountainForm: formLabel,
        seed: state.currentSeed
      });
      const ans = (res?.answer || '').trim();
      const useFallback = !ans || res?.source === 'fallback';
      companionReplyQuote.textContent = useFallback ? pickFallback() : ans;
      companionReplySource.textContent = useFallback
        ? (lang === 'en' ? `${toneLabel} · Local Whisper` : `${toneLabel} · 灵犀寄语`)
        : (lang === 'en' ? `AI Companion · ${toneLabel}` : `AI 伴侣实时生成 · ${toneLabel}`);
      audio.playChime(tone === 'zen' ? 528 : 659.25);
    } catch {
      companionReplyCard.style.display = 'block';
      companionReplyQuote.textContent = pickFallback();
      companionReplySource.textContent = lang === 'en' ? `${toneLabel} · Local Whisper` : `${toneLabel} · 灵犀寄语`;
    } finally {
      companionTalkBusy = false;
    }
  }

  if (companionAgainBtn) {
    companionAgainBtn.onclick = () => {
      audio.unlock();
      audio.playChime(587);
      triggerCompanionTalk(lastCompanionId);
    };
  }
  if (companionDismissBtn) {
    companionDismissBtn.onclick = () => {
      if (companionReplyCard) companionReplyCard.style.display = 'none';
    };
  }

  renderer = new ThreeWebGLRenderer(container, state, {
    t,
    onRelicTap: galaxyNav.onRelicTap,
    onGalaxyPlanetTap: galaxyNav.onGalaxyPlanetTap,
    onMountainTouch: (kind) => {
      audio.unlock();
      if (kind === 'pine') audio.playChime(440);
      else if (kind === 'islet') audio.playChime(659.25);
      else if (kind === 'summit') audio.playChime(528);
    },
    onMicroTap: (type, payload) => {
      audio.unlock();
      if (type === 'companion') {
        audio.playChime(587);
        triggerCompanionTalk(payload || state.companionId || 'traveler');
      } else if (type === 'ants') {
        audio.playChime(784);
        showToast(t('toastMicroAnts'));
      } else if (type === 'dewdrop') {
        audio.playChime(659.25);
        const latestDew = archive.dewdrops?.[Number(payload || 0)] || archive.dewdrops?.[0];
        showToast(latestDew
          ? t('toastMicroDewMemory', { mins: latestDew.minutes || 5 })
          : t('toastMicroDewDefault'));
      }
    },
    onTwinStarOpen: (pulse) => {
      audio.unlock();
      audio.playGuqinChord();
      if (pulse?.at) localStorage.setItem('fushan_last_twin_at', String(pulse.at));
      showToast(pulse?.note
        ? t('toastTwinStarOpenedNote', { id: pulse.fromPlanetId, note: pulse.note })
        : t('toastTwinStarOpened', { id: pulse?.fromPlanetId || '' }));
    },
    onFirstFrame: () => requestAnimationFrame(dissolveBootVeil),
    onFrameTick: (dt) => {
      gestures.stepSimulation(dt);
      if (galaxyOriginPillEl) {
        const driftedFar = state.scaleLog < -1.35 && Math.hypot(state.panX, state.panZ) > 42 && !state.focusedGalaxyPlanet;
        galaxyOriginPillEl.style.display = driftedFar ? 'block' : 'none';
      }
    },
    onBreathTick: (b) => {
      const depthAtt = state.scaleLog < -0.5 ? 0.55 : 1.0;
      audio.syncBreath(Math.min(1, b + (state.windBoost || 0) * 0.65), depthAtt);
    },
    onLeyPluck: (leyIdx) => {
      audio.unlock();
      audio.playLeyString(leyIdx);
      if (!localStorage.getItem('fushan_ley_plucked_hint')) {
        localStorage.setItem('fushan_ley_plucked_hint', '1');
        showToast(t('toastLeyPluck'));
      }
    },
    onCometSyncStart: () => {
      audio.playCometSyncChord();
      showToast(t('toastCometSync'));
    }
  });
  renderer.start();
  audio.setOnPluck(() => {
    if (state.scaleLog > -0.65) renderer?.spawnPeakRipple(0xf6d58e, null, 0.36);
  });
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

let ritualsUI = null;

const archiveUI = createArchiveUI({
  state,
  archive,
  saveArchive,
  audio,
  escapeHtml,
  hudBottomEl,
  getLocalizedSeasonName,
  updateSeasonUI,
  syncPlacedRelicsToMountain,
  setScaleLog: galaxyNav.setScaleLog,
  closeModal,
  closeDrawer: () => settingsUI?.closeDrawer(),
  closeAllInlineDocks: () => ritualsUI?.closeAllInlineDocks(),
  exportLanternCard,
  exportOracleSignCard,
  exportMonthlyAlmanacCard,
  openCollectorTab: () => settingsUI?.openDrawer('key'),
  showToast,
  wakeHud
});

const focusBreathUI = createFocusBreathUI({
  state,
  archive,
  saveArchive,
  audio,
  hudBottomEl,
  getRenderer: () => renderer,
  setScaleLog: galaxyNav.setScaleLog,
  closeDrawer: () => settingsUI?.closeDrawer(),
  closeAllInlineDocks: () => ritualsUI?.closeAllInlineDocks(),
  showToast,
  wakeHud
});

const morningMailUI = createMorningMailUI({
  api,
  audio,
  hudBottomEl,
  escapeHtml,
  getRenderer: () => renderer,
  getHomeSeed: () => homeSeed,
  getPlanetId: () => planetId,
  closeAllInlineDocks: () => ritualsUI?.closeAllInlineDocks(),
  closeDrawer: () => settingsUI?.closeDrawer(),
  showToast,
  wakeHud
});

const breathMic = createBreathMicController({
  onLevel: (lvl) => {
    state.windBoost = lvl;
  },
  onBlowTrigger: () => {
    audio.unlock();
    audio.playChime(523.25);
    renderer?.launchDandelionSeeds();
    showToast(t('toastBlowDandelion'));
  },
  onStateChange: (active) => {
    state.blowMicActive = active;
  }
});

async function toggleBlowMic() {
  audio.unlock();
  const res = await breathMic.toggle();
  if (!res.ok) {
    showToast(t('toastBlowDenied'));
  } else if (res.active) {
    showToast(t('toastBlowEnabled'));
  } else {
    showToast(t('toastBlowDisabled'));
  }
}

settingsUI = createSettingsUI({
  state,
  archive,
  api,
  audio,
  escapeHtml,
  getHomeSeed: () => homeSeed,
  getPlanetId: () => planetId,
  isTestEntryUnlocked: () => testEntryUnlocked,
  setTestEntryUnlocked,
  getLocalizedSeasonName,
  updateSeasonUI,
  refreshMuteBtn,
  refreshGalaxyOverview: galaxyNav.refreshGalaxyOverview,
  refreshHealthStatus,
  showToast,
  renderArchiveInto: archiveUI.renderArchiveInto,
  startFocus: (mins) => focusBreathUI?.startFocus(mins),
  setCompanion: (cid) => {
    state.companionId = cid;
    localStorage.setItem('fushan_companion', cid);
    renderer?.setCompanion(cid);
  },
  toggleFoldRift,
  toggleReverseEntropy,
  toggleBlowMic,
  triggerCometSync: () => renderer?.triggerCometSync(15),
  exportSpecimenCard,
  export4KPosterCard,
  exportBreathingVideo,
  exportLiveWallpaper,
  openGenesisScreen: genesisUI.openGenesisScreen,
  openDandelionInline: () => ritualsUI?.openDandelionInline(),
  restoreByRecoveryKey: genesisUI.restoreByRecoveryKey,
  wakeHud
});

ritualsUI = createRitualsUI({
  state,
  archive,
  saveArchive,
  api,
  audio,
  clientId,
  hudBottomEl,
  getRenderer: () => renderer,
  getHomeSeed: () => homeSeed,
  getPlanetId: () => planetId,
  getMomentSnapshot,
  getLocalizedSeasonName,
  getLocalizedWeatherLabel,
  isTestPasscode,
  setTestEntryUnlocked,
  openSettingsModal: settingsUI.openSettingsModal,
  hidePlanetLockDock: galaxyNav.hidePlanetLockDock,
  setScaleLog: galaxyNav.setScaleLog,
  loadVisitorStonesFor,
  exportOracleSignCard,
  exportTwinInviteCard,
  showToast,
  wakeHud
});

// 系统语言变化时实时刷新动态 UI
onLangChange(() => {
  refreshMuteBtn();
  updateSeasonUI();
  galaxyNav.refreshScaleLabelUI();
  galaxyNav.syncDockMode();
  renderModeBadge();
  ritualsUI.updateInlineHoldLabel();
  const relicNameEl = document.getElementById('relicNameLive');
  if (relicNameEl && lastClaimedRelic) relicNameEl.textContent = getLocalizedRelicName(lastClaimedRelic, getLang());
  settingsUI.refreshDrawerIfOpen();
  morningMailUI.refreshLabels();
  focusBreathUI.refreshLabels();
});

// 启动瞬间先行呈现山体与遗珍，再非阻塞同步联机状态与星海总图
(async () => {
  // Flowupx 矩阵跨站信物彩蛋（如 leaves.flowupx.io 携带 ?gift=autumn_leaf）
  if (initialGiftKey && FLOWUPX_GIFT_RELICS[initialGiftKey]) {
    const tpl = FLOWUPX_GIFT_RELICS[initialGiftKey];
    const exists = archive.relics.some((r) => r.id === tpl.id);
    if (!exists) {
      archive.relics.unshift({
        id: tpl.id,
        kind: tpl.kind,
        name: tpl.names.zh,
        note: initialGiftNote || tpl.note,
        fromPlanetId: initialTwinFrom || tpl.fromSite,
        claimedAt: Date.now(),
        placed: true
      });
      saveArchive();
    }
    setTimeout(() => {
      audio.playChime(523.25);
      showToast(t('toastGiftReceived', { name: getLocalizedRelicName(tpl, getLang()) }));
    }, 1100);
  }

  // 双生山直达邀请链接（?twin=CODE）
  if (initialTwinCode) {
    setTimeout(() => {
      ritualsUI?.autoBindTwinFromUrl(initialTwinCode, initialTwinFrom);
    }, 1300);
  }

  if (initialTwinCode || initialGiftKey) {
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('twin');
    cleanUrl.searchParams.delete('from');
    cleanUrl.searchParams.delete('gift');
    cleanUrl.searchParams.delete('note');
    window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
  }

  syncPlacedRelicsToMountain();
  syncAgeAndResonance();
  loadVisitorStonesFor(state.currentSeed).catch(() => {});
  galaxyNav.refreshGalaxyOverview().catch((err) => console.warn('[galaxy] overview failed', err));
  const health = await refreshHealthStatus();
  if (health.live) {
    if (api.sessionToken) {
      buildEncryptedSnapshot(state, archive, getOrCreateRecoveryKey())
        .then((snap) => api.syncPlanet(snap))
        .catch(() => {});
    } else if (isOnboarded) {
      genesisUI.autoEnsureCloudBind();
    }
    if (isOnboarded && !state.visitingTarget) {
      morningMailUI.checkMorningMail().catch(() => {});
    }
  }
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  trackFunnelEvent('visit');
  if (isOnboarded && !localStorage.getItem('fushan_zoom_guide_done')) {
    setTimeout(() => {
      if (!isAnyOverlayOpen() && !localStorage.getItem('fushan_zoom_guide_done')) {
        const guideEl = document.getElementById('zoomGuideHalo');
        if (guideEl) {
          guideEl.classList.add('active');
          setTimeout(() => guideEl.classList.remove('active'), 4000);
        }
      }
    }, 1800);
  }
})();
