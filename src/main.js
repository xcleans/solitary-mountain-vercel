import './style.css';
import { trackFunnelEvent } from './api/analytics.js';
import { FuShanApiClient } from './api/client.js';
import { createGalaxyNav } from './controls/galaxyNav.js';
import { createGestureController } from './controls/gestures.js';
import { AmbientSoundscape } from './engine/audio.js';
import { createBreathMicController } from './engine/breathMic.js';
import { getRealCelestialInfo } from './engine/celestial.js';
import { FEATURE_FLAGS } from './engine/core/featureFlags.js';
import { FLOWUPX_GIFT_RELICS, getLocalizedRelicName } from './engine/relics.js';
import { getSeasonProfile } from './engine/seasons.js';
import { ThreeWebGLRenderer } from './engine/threeRenderer.js';
import { applyStaticI18n, getLang, onLangChange, t } from './i18n/index.js';
import { createArchiveUI } from './ui/archiveModal.js';
import { claimCollectorFromShare, ensureCollectorTrialStarted, isPermanentCollector } from './ui/collector.js';
import {
  export4KPosterCard as export4KPosterCardImg,
  exportLanternCard as exportLanternCardImg,
  exportMonthlyAlmanacCard as exportMonthlyAlmanacCardImg,
  exportOracleSignCard as exportOracleSignCardImg,
  exportSpecimenCard as exportSpecimenCardImg,
  exportTwinInviteCard as exportTwinInviteCardImg
} from './ui/cardExport.js';
import { exportBreathingVideo as exportBreathingVideoClip } from './ui/videoExport.js';
import { createBuilderToolbar } from './ui/builderToolbar.js';
import { createFocusBreathUI } from './ui/focusBreath.js';
import { buildEncryptedSnapshot, getOrCreateRecoveryKey, initGenesisUI } from './ui/genesis.js';
import { createMorningMailUI } from './ui/morningMail.js';
import { createRitualsUI } from './ui/rituals.js';
import { createSculptToolbar } from './ui/sculptToolbar.js';
import { createSettingsUI } from './ui/settingsModal.js';
import { dissolveElementToStars, pulseOrbitRingFX, setStarDissolveContextProvider, watchStarMaterialize } from './ui/starDissolve.js';

const api = new FuShanApiClient();
const audio = new AmbientSoundscape();
const container = document.getElementById('stage-container');
const hudBottomEl = document.getElementById('starlightDock') || document.querySelector('.hud-bottom');
const orbitCompassEl = document.getElementById('orbitCompass');

applyStaticI18n();
ensureCollectorTrialStarted();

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
  biomeId: FEATURE_FLAGS.ENABLE_BIOME_UNIVERSE ? (localStorage.getItem('fushan_biome') || 'mountain') : 'mountain',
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

function syncAgeAndResonance({ announce = false } = {}) {
  const nextAge = computeAgeLevel();
  renderer?.setAgeLevel(nextAge);
  try {
    const rawSeen = localStorage.getItem('fushan_seen_age_lv');
    if (rawSeen === null) {
      localStorage.setItem('fushan_seen_age_lv', String(nextAge));
    } else {
      const prevSeen = Number(rawSeen || 0);
      if (nextAge > prevSeen) {
        localStorage.setItem('fushan_seen_age_lv', String(nextAge));
        if (announce && nextAge >= 1) {
          showToast(`✦ ${t(`ageLevel_${nextAge}`)}`);
        }
      }
    }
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
  syncAgeAndResonance({ announce: true });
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
  const mask = document.getElementById('modalMask');
  if (mask?.classList.contains('open')) {
    const card = mask.querySelector('.modal') || mask;
    dissolveElementToStars(card, { style: 'card', count: 70 });
  }
  mask?.classList.remove('open');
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

function tryClaimShareReward(stones = []) {
  if (isPermanentCollector() || !Array.isArray(stones) || !stones.length) return false;
  for (const s of stones) {
    const res = claimCollectorFromShare(s?.fromPlanetId, homeSeed, planetId);
    if (res.granted) {
      audio.playGuqinChord();
      showToast(t('toastCollectorShareGranted', { code: res.code }));
      settingsUI?.refreshDrawerIfOpen?.();
      return true;
    }
  }
  return false;
}

async function checkShareReward() {
  if (isPermanentCollector()) return false;
  const v = await api.getVisitors(homeSeed);
  if (v && !v.mock && v.source !== 'bot' && Array.isArray(v.stones)) {
    return tryClaimShareReward(v.stones);
  }
  return false;
}

async function loadVisitorStonesFor(seed) {
  const v = await api.getVisitors(seed);
  if (v?.stones) renderer?.setVisitorStones(v.stones);
  if (Number(seed) === Number(homeSeed) && v && !v.mock && v.source !== 'bot' && Array.isArray(v.stones)) {
    tryClaimShareReward(v.stones);
  }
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
  const compassOpen = Boolean(orbitCompassEl?.classList.contains('open'));
  const anyDockOpen = ['lanternDock', 'lanternReplyCard', 'dandelionDock', 'dandelionListenHint', 'dandelionReplyCard', 'twinDock', 'companionReplyCard', 'memoryRewindBanner', 'relicSlipCard', 'morningMailCard', 'focusBreathBar', 'starInfoCard', 'quickShareCard']
    .some((id) => {
      const el = document.getElementById(id);
      return Boolean(el && el.style.display !== 'none');
    });
  return modalOpen || drawerOpen || genesisOpen || compassOpen || anyDockOpen;
}

// 首次 3 步极简微光引导（无遮罩、不挡山、自动感知真实交互推进，完成或关闭后永不打扰）
const GUIDE_DONE_KEY = 'fushan_guide_v1_done';
const GUIDE_KEYS = ['guideStep1', 'guideStep2', 'guideStep3'];
let guideStepIdx = 0;
let guideActive = false;
let guideAutoHideTimer = 0;

function finishFirstVisitGuide() {
  guideActive = false;
  clearTimeout(guideAutoHideTimer);
  localStorage.setItem(GUIDE_DONE_KEY, '1');
  const el = document.getElementById('firstVisitGuide');
  if (el) el.style.display = 'none';
}

function renderFirstVisitGuide() {
  const el = document.getElementById('firstVisitGuide');
  if (!el) return;
  if (!guideActive || localStorage.getItem(GUIDE_DONE_KEY) === '1' || isAnyOverlayOpen() || state.scaleLog > 0.35) {
    el.style.display = 'none';
    return;
  }
  const textEl = document.getElementById('firstVisitGuideText');
  const stepEl = document.getElementById('firstVisitGuideStep');
  const nextEl = document.getElementById('firstVisitGuideNext');
  if (textEl) textEl.textContent = t(GUIDE_KEYS[guideStepIdx] || GUIDE_KEYS[0]);
  if (stepEl) stepEl.textContent = `${guideStepIdx + 1}/${GUIDE_KEYS.length}`;
  if (nextEl) nextEl.textContent = guideStepIdx >= GUIDE_KEYS.length - 1 ? t('guideDone') : t('guideNext');
  el.style.display = 'flex';
}

function syncFirstVisitGuide() {
  if (guideActive && guideStepIdx === 2 && state.scaleLog > 0.35) {
    finishFirstVisitGuide();
    return;
  }
  renderFirstVisitGuide();
}

function advanceFirstVisitGuide(fromStep = null) {
  if (!guideActive || localStorage.getItem(GUIDE_DONE_KEY) === '1') return;
  if (fromStep !== null && guideStepIdx !== fromStep) return;
  if (guideStepIdx >= GUIDE_KEYS.length - 1) {
    finishFirstVisitGuide();
    return;
  }
  guideStepIdx++;
  clearTimeout(guideAutoHideTimer);
  if (guideStepIdx === GUIDE_KEYS.length - 1) {
    guideAutoHideTimer = setTimeout(() => finishFirstVisitGuide(), 14000);
  }
  renderFirstVisitGuide();
}

function startFirstVisitGuide(delayMs = 1500) {
  if (localStorage.getItem(GUIDE_DONE_KEY) === '1' || state.visitingTarget) return;
  setTimeout(() => {
    if (localStorage.getItem(GUIDE_DONE_KEY) === '1' || state.visitingTarget) return;
    guideActive = true;
    guideStepIdx = 0;
    renderFirstVisitGuide();
  }, delayMs);
}

document.getElementById('firstVisitGuideNext')?.addEventListener('click', () => {
  audio.unlock();
  audio.playChime(587);
  advanceFirstVisitGuide();
});
document.getElementById('firstVisitGuideSkip')?.addEventListener('click', () => {
  finishFirstVisitGuide();
});
document.getElementById('orbitCoreBtn')?.addEventListener('click', () => {
  advanceFirstVisitGuide(1);
});
onLangChange(() => renderFirstVisitGuide());

function wakeHud() {
  document.body.classList.remove('hud-idle');
  syncFirstVisitGuide();
  clearTimeout(hudIdleTimer);
  hudIdleTimer = setTimeout(() => {
    if (!isAnyOverlayOpen()) {
      document.body.classList.add('hud-idle');
      orbitCompassEl?.classList.remove('open');
    }
  }, 3000);
}
['pointerdown', 'pointermove', 'touchstart', 'wheel', 'keydown'].forEach((ev) => {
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
  refreshMuteBtn,
  onGenesisComplete: () => startFirstVisitGuide(1600),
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
    // 在幕布消融的同一帧启动 2.35s 穿越星河抵达母星运镜 + 极轻星光微闪，实现一镜到底丝滑衔接
    renderer?.triggerEntryGlide?.();
    state.wormholeFlash = Math.max(state.wormholeFlash || 0, 0.16);
    const veil = document.getElementById('cosmicBootVeil');
    if (veil) {
      veil.classList.add('dissolved');
      setTimeout(() => veil.remove(), 1250);
    }
  };
  setTimeout(dissolveBootVeil, 1400);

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
    'twinDock', 'companionReplyCard', 'morningMailCard', 'relicSlipCard', 'quickShareCard'
  ];

  setStarDissolveContextProvider(() => ({
    seasonId: getSeasonProfile(state.day).id,
    isStargaze: Boolean(renderer?.isStargazeActive?.()),
    artStyle: state.artStyle || 'natural'
  }));

  // 所有二级浮卡 / 底栏 / 抽屉 / 弹窗：由隐藏变为可见时自动「星尘合成」
  {
    const isShown = (el) => el.style.display !== 'none' && getComputedStyle(el).display !== 'none';
    FLOATING_DISMISS_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el) watchStarMaterialize(el, isShown, { style: 'card' });
    });
    const drawer = document.getElementById('starDrawer');
    if (drawer) watchStarMaterialize(drawer, (el) => el.classList.contains('open'), { style: 'drawer' });
    const modalMaskEl = document.getElementById('modalMask');
    if (modalMaskEl) {
      watchStarMaterialize(modalMaskEl, (el) => el.classList.contains('open'), {
        style: 'card',
        target: () => modalMaskEl.querySelector('.modal')
      });
    }
  }

  const EXCLUSIVE_BOTTOM_DOCK_IDS = [
    'lanternDock', 'lanternReplyCard', 'dandelionDock', 'dandelionListenHint',
    'dandelionReplyCard', 'twinDock', 'morningMailCard', 'focusBreathBar'
  ];

  function ensureBottomDockVisible() {
    if (!hudBottomEl) return;
    const anyExclusiveOpen = EXCLUSIVE_BOTTOM_DOCK_IDS.some((id) => {
      const el = document.getElementById(id);
      return el && el.style.display !== 'none';
    });
    if (!anyExclusiveOpen && hudBottomEl.style.display === 'none') {
      hudBottomEl.style.display = 'flex';
      wakeHud();
    }
  }

  function dismissFloatingCards(exceptId = null) {
    let hidDock = false;
    FLOATING_DISMISS_IDS.forEach((id) => {
      if (id === exceptId) return;
      const el = document.getElementById(id);
      if (el && el.style.display !== 'none') {
        dissolveElementToStars(el, { style: 'card' });
        el.style.display = 'none';
        if (id !== 'companionReplyCard' && id !== 'relicSlipCard' && id !== 'quickShareCard') hidDock = true;
      }
    });
    // 底栏输入面板被空白处收起后，必须复位仪式状态并把底部入口重新唤回
    if (hidDock && !exceptId) {
      ritualsUI?.closeAllInlineDocks?.();
      ensureBottomDockVisible();
    } else if (!exceptId) {
      ensureBottomDockVisible();
    }
  }

  // 点击非菜单空白画布区域时，自动将打开的抽屉、星环菜单与底部浮条化星消散，避免重叠遮挡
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
      pulseOrbitRingFX(document.getElementById('orbitCoreBtn'), false);
      orbitCompassEl.querySelectorAll('.orbit-sat').forEach((sat) => dissolveElementToStars(sat, { style: 'sat' }));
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
        promptHealing: '老朋友刚刚轻轻拍了拍你打招呼。请以「斗篷小旅人」身份回头直接对「你」温柔回应一句话（12~26字），像“嗯，我在呢，累了就歇会儿”这种自然温暖的搭话感，不要写风景描写、不要引号。',
        promptZen: '旅伴刚刚轻轻拍了拍你。请以「高冷斗篷客」身份淡淡回头对「你」回一句简短禅意的话（10~22字），像“嗯，我在，坐下听风便是”这种克制留白的回应，不要写风景描写、不要引号、不用感叹号。',
        fallbackHealing: ['嗯，我在呢。走累了就先停一停，陪你站会儿。', '被你叫住啦，正好我也想在石阶上歇一口气。', '我在听呢，慢慢来就好，什么都还来得及。'],
        fallbackZen: ['嗯？无事更好，坐下听会儿风便是。', '轻点，惊散了阶上的雾。既停下了，便歇一息。', '在。风没急，你也不用急。']
      },
      en: {
        name: '🧥 Cloaked Traveler',
        promptHealing: 'A dear friend just gently tapped your shoulder to say hi. Turn warmly as the cloaked traveler and reply directly to "you" in one comforting spoken line (8-16 words), no quotes.',
        promptZen: 'Someone gently tapped your shoulder to say hi. Glance back calmly as an aloof Zen wanderer and reply directly to "you" in one spare, cool spoken line (8-15 words), no quotes, no exclamation marks.',
        fallbackHealing: ['Hey, I’m right here. Take a breather with me for a minute.', 'You caught me—let’s sit on this step and watch the sky.', 'I’m listening. No hurry today, we’ve got plenty of time.'],
        fallbackZen: ['Hmm? Nothing urgent, I hope. Sit and listen to the wind.', 'Easy there, you startled the mist. Rest a moment since you stopped.', 'Still here. Neither the ridge nor I are in a rush.']
      }
    },
    cat: {
      zh: {
        name: '🐱 云端小猫',
        promptHealing: '主人刚刚温柔摸了摸你的头打招呼。请以「软萌开心云猫」身份直接对「你」撒娇回应一句话（12~26字），像“喵～我在呢，过来蹭蹭你的手”这种软萌暖心的口语回应，不要抱怨、不要引号。',
        promptZen: '主人刚刚轻轻摸了摸你打招呼。请以「高冷傲娇山猫」身份淡淡抬眼对「你」回一句带禅意的话（10~22字），像“喵，正看云呢，准你坐旁边”这种酷酷的回应，不要引号、不用感叹号。',
        fallbackHealing: ['喵～摸到我耳朵啦，那把你的手借我蹭蹭。', '嗯？刚想打盹就被你叫醒了，好吧陪你待一会儿。', '喵，看你有点累，我把暖暖的石阶让一半给你。'],
        fallbackZen: ['别急，正数云呢。……行吧，只准摸一下。', '吵醒我了。既然来了，就安静陪我坐会儿。', '喵。天大的事，等我伸完这个懒腰再说。']
      },
      en: {
        name: '🐱 Cloud Cat',
        promptHealing: 'Your favorite human just gently petted your head to say hi. Purr happily as a sweet cloud cat and reply directly to "you" in one warm, affectionate spoken line (8-16 words), no quotes.',
        promptZen: 'Your human just lightly petted you to say hi. Look up as an aloof, deadpan Zen cat and reply directly to "you" in one cool, minimal spoken line (8-15 words), no quotes, no exclamation marks.',
        fallbackHealing: ['Meow~ hey, you found my favorite spot! Come sit here, the stone is warm.', 'Ooh, you woke me up—good thing I saved a cozy spot for you.', 'Purr… you look tired. Stay right here and do nothing with me.'],
        fallbackZen: ['Easy, I was counting clouds. Fine, one pat only.', 'You woke me. Since you’re here, sit quietly.', 'Meow. Whatever is rushing you can wait until after my nap.']
      }
    },
    dog: {
      zh: {
        name: '🐶 摇尾小狗',
        promptHealing: '主人刚刚开心拍了拍你打招呼。请以「元气摇尾小狗」身份直接对「你」热情温暖回应一句话（12~26字），像“汪！你来啦，今天我也一直陪着你！”这种开心治愈的口语回应，不要引号。',
        promptZen: '主人刚刚轻轻拍了拍你。请以「沉静淡然的守山犬」身份回头看「你」说一句克制稳重带禅意的回应（10~22字），像“在，风未停，我不走”这种安神短句，不要引号、不用感叹号。',
        fallbackHealing: ['汪！你终于理我啦！今天不管去哪我都跟着你！', '诶嘿，被你叫到啦！快深呼吸一口，今天会很顺的！', '汪汪！我在石桥口等你半天啦，辛苦了先歇会儿吧！'],
        fallbackZen: ['在。风未停，我不走，你且安心。', '听见了。坐下歇一歇，山路不会跑。', '嗯，我在石桥边守着，你慢些无妨。']
      },
      en: {
        name: '🐶 Happy Puppy',
        promptHealing: 'Your human just happily patted you to say hi. React directly to "you" as a joyful, loyal little dog in one warm, cheering spoken line (8-16 words), no quotes.',
        promptZen: 'Your human gently patted you. Look back calmly as a stoic, Zen guardian dog and answer "you" in one steady, minimal spoken line (8-15 words), no quotes, no exclamation marks.',
        fallbackHealing: ['Woof! You tapped me! I’m sticking right by your side today!', 'Hey! Glad you’re here—take a deep breath, you’re doing great!', 'Arf! Been waiting at the bridge for you, come rest a bit!'],
        fallbackZen: ['Here. The wind moves on, I stay. Rest easy.', 'Heard you. Sit for a breath; the path isn’t going anywhere.', 'Still keeping watch beside you. No need to hurry.']
      }
    },
    panda: {
      zh: {
        name: '🐼 啃竹熊猫',
        promptHealing: '好朋友刚刚笑眯眯拍了拍你打招呼。请以「软糯友善的啃竹熊猫」身份回头直接对「你」说一句松弛温暖的口语回应（12~26字），像“嘿嘿我在呢，分你半根竹子慢慢歇会儿”这种可爱暖心的话，不要抱怨、不要引号。',
        promptZen: '朋友刚刚轻轻拍了拍你。请以「淡泊从容的竹林隐士熊猫」身份淡淡对「你」回一句极简禅语（10~22字），像“嗯，别急，吃完这节竹子再说”这种松弛高冷回应，不要引号、不用感叹号。',
        fallbackHealing: ['嘿嘿我在呢，这根嫩竹分你一半，先坐下来慢慢歇会儿。', '咔嚓……嗯？叫我呀，先别想那些烦心事，陪我发会儿呆。', '来啦来啦，别急，连云都飘得比你慢呢。'],
        fallbackZen: ['嗯，吃完这节竹子前，万事皆可慢半拍。', '急者自乱，不如坐下啃半刻清闲。', '别催，山尚不动，心何必先忙。']
      },
      en: {
        name: '🐼 Bamboo Panda',
        promptHealing: 'Your friend just smiled and gently patted you to say hi. React happily as a cozy, friendly bamboo-munching panda and reply directly to "you" in one warm, relaxed spoken line (8-16 words), no quotes.',
        promptZen: 'Someone gently tapped you. Answer directly to "you" as a calm hermit panda in one cool, minimal Zen line (8-15 words), no quotes, no exclamation marks.',
        fallbackHealing: ['Hey there! Here, split this bamboo shoot with me and take five.', 'Crunch… oh, hi! Sit down on the moss before worrying about anything.', 'I’m right here—slow down, even the clouds are taking it easy.'],
        fallbackZen: ['Everything can wait until this bamboo stalk is done.', 'Haste muddies the mind. Sit still a while.', 'The mountain doesn’t hurry; neither should you.']
      }
    },
    deer: {
      zh: {
        name: '🦌 林间白鹿',
        promptHealing: '旅人刚刚温柔轻抚了你一下打招呼。请以「温柔白鹿」身份转头直接对「你」说一句轻柔暖心的口语回应（12~26字），像“你来啦，别说话也没关系，我陪你站会儿”，不要引号。',
        promptZen: '旅人刚刚轻轻碰了你一下。请以「清冷空灵白鹿」身份回头对「你」说一句简短清绝的高冷禅意回应（10~22字），像“我在，放下心念静立片刻即可”，不要引号、不用感叹号。',
        fallbackHealing: ['你来啦。不用说什么也没关系，我安静陪你站一会儿。', '嗯，我在呢。把心放轻一点，今晚我会守着你。', '别紧绷着啦，靠过来听听风，一切都会慢慢好起来。'],
        fallbackZen: ['嘘，轻些。你一伸手，连雾都停住了。', '既来之，便放下心念，静立片刻。', '我在。尘事过耳如风，不必回头。']
      },
      en: {
        name: '🦌 White Forest Deer',
        promptHealing: 'The traveler just gently stroked you to say hi. Turn toward "you" as a tender white deer and reply directly in one soft, comforting spoken line (8-16 words), no quotes.',
        promptZen: 'The traveler just lightly touched you. Look back serenely as an aloof, ethereal white deer and answer "you" in one spare, cool Zen line (8-15 words), no quotes, no exclamation marks.',
        fallbackHealing: ['Oh, you’re here. You don’t have to say anything—I’ll just stay beside you.', 'Hey there. Let your shoulders drop; I’ll keep watch with you tonight.', 'I’m right here. Breathe slow with me, everything will soften in time.'],
        fallbackZen: ['Hush, gently. Even the mist paused when you reached out.', 'Since you are here, set the noise down for a breath.', 'I’m listening. Let passing thoughts drift by untouched.']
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
    // 随机切换回应风格，不在界面显示风格标签。
    const tone = Math.random() < 0.5 ? 'zen' : 'healing';
    lastCompanionTone = tone;
    const fallbackPool = tone === 'zen' ? persona.fallbackZen : persona.fallbackHealing;
    const pickFallback = () => fallbackPool[Math.floor(Math.random() * fallbackPool.length)];

    try {
      const seasonObj = getSeasonProfile(state.day);
      const seasonName = getLocalizedSeasonName(seasonObj);
      const weatherLabel = getLocalizedWeatherLabel(seasonObj);
      const formLabel = t(`form_${state.mountainForm || 'stone'}`);

      companionReplyTitle.textContent = persona.name;
      companionReplyQuote.textContent = lang === 'en' ? 'Turning around to answer you…' : '正回头看你，想说一句…';
      companionReplySource.textContent = lang === 'en' ? 'Mountain Companion' : '山中伴侣';
      if (companionAgainBtn) companionAgainBtn.textContent = lang === 'en' ? '✦ Poke again' : '✦ 再戳一下';
      dismissFloatingCards('companionReplyCard');
      settingsUI?.closeDrawer?.();
      orbitCompassEl?.classList.remove('open');
      companionReplyCard.style.display = 'block';
      advanceFirstVisitGuide(0);
      wakeHud();

      const personaPrompt = tone === 'zen' ? persona.promptZen : persona.promptHealing;
      const promptText = lang === 'en'
        ? `${personaPrompt} (Subtle mood only: ${seasonName}, ${weatherLabel} — do not list these words mechanically.)`
        : `${personaPrompt}（仅作氛围参考：${seasonName}、${weatherLabel}，切勿生硬报地名或天气词。）`;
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
      companionReplySource.textContent = lang === 'en' ? 'Mountain Companion' : '山中伴侣';
      audio.playChime(tone === 'zen' ? 528 : 659.25);
    } catch {
      companionReplyCard.style.display = 'block';
      companionReplyQuote.textContent = pickFallback();
      companionReplySource.textContent = lang === 'en' ? 'Mountain Companion' : '山中伴侣';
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
      if (companionReplyCard && companionReplyCard.style.display !== 'none') {
        dissolveElementToStars(companionReplyCard, { style: 'card' });
        companionReplyCard.style.display = 'none';
      }
    };
  }

  renderer = new ThreeWebGLRenderer(container, state, {
    api,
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
      audio.syncSpatialListener?.(state.yaw, state.pitch, state.scaleLog, dt);
      syncStargazeDynamicHud?.();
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
    },
    onSculptStateChange: (st) => sculptToolbar?.syncState(st),
    onBuilderStateChange: (st) => builderToolbar?.syncState(st),
    onBuildEffect: (kind, info) => {
      audio.unlock();
      if (kind === 'place') {
        audio.playChime(587.33);
      } else if (kind === 'path') {
        audio.playChime(info?.bridgeCount > 0 ? 783.99 : 523.25);
        if (info?.bridgeCount > 0) {
          showToast(getLang() === 'en' ? `Path laid with ${info.bridgeCount} auto-bridge(s)` : `一笔成路完成 · 自动生出 ${info.bridgeCount} 座诗意桥梁`);
        }
      } else if (kind === 'erase') {
        audio.playChime(392);
      }
    },
    onTravelerCommand: () => {
      audio.unlock();
      audio.playChime(659.25);
    },
    onImmersionChange: (active) => syncImmersionPill(active),
    onStargazeChange: (active) => syncStargazeModeUI?.(active),
    onStargazeFovChange: (fov) => syncStargazeFovBadge?.(fov),
    onStarPicked: (star) => renderStarInfoCard?.(star),
    onRangeVisibilityChange: (visible) => setRangeHudVisible(visible),
    onRangeStateChange: (stats) => syncRangeHudPill(stats),
    onRangeChunkUnlocked: (info) => {
      audio.unlock();
      audio.playGuqinChord();
      syncRangeHudPill(info?.stats);
      const count = info?.stats?.unlockedCount || 2;
      showToast(getLang() === 'en'
        ? `Cloud veil parted · Peak #${count} emerged`
        : `云海退散 · 第 ${count} 座灵峰现世`);
    }
  });
  renderer.start();
  renderer.hydrateWorldBlueprint({ planetId, seed: state.currentSeed }).catch(() => {});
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

// 《千里浮山》云海退散式无限山脉预览 HUD（仅 ?preview=range 激活，主站零污染）
let rangeHudPillEl = null;
function setRangeHudVisible(visible) {
  if (!rangeHudPillEl) return;
  rangeHudPillEl.style.display = visible ? 'inline-flex' : 'none';
}
function syncRangeHudPill(stats = null) {
  if (!FEATURE_FLAGS.ENABLE_INFINITE_RANGE) return;
  if (!rangeHudPillEl) {
    rangeHudPillEl = document.createElement('div');
    rangeHudPillEl.id = 'rangeHudPill';
    rangeHudPillEl.className = 'range-hud-pill glass';
    rangeHudPillEl.innerHTML = `
      <span class="range-hud-status" id="rangeHudStatus">☁️ 千里浮山 · 1/7 峰</span>
      <button type="button" class="range-hud-btn primary" id="rangeUnlockBtn">✨ 退散一峰</button>
      <button type="button" class="range-hud-btn" id="rangeOverviewBtn">🔭 俯瞰群峰</button>
    `;
    document.body.appendChild(rangeHudPillEl);
    const unlockBtn = rangeHudPillEl.querySelector('#rangeUnlockBtn');
    const overviewBtn = rangeHudPillEl.querySelector('#rangeOverviewBtn');
    unlockBtn?.addEventListener('click', async () => {
      audio.unlock();
      unlockBtn.disabled = true;
      try {
        const ok = await renderer?.unlockNextRangePeak?.();
        if (!ok) {
          showToast(getLang() === 'en' ? 'All nearby cloud gates parted' : '近环云海已尽数退散');
        }
      } finally {
        unlockBtn.disabled = false;
      }
    });
    overviewBtn?.addEventListener('click', () => {
      audio.unlock();
      const on = renderer?.toggleRangeOverview?.();
      overviewBtn.classList.toggle('active', Boolean(on));
      overviewBtn.textContent = on
        ? (getLang() === 'en' ? '⛰️ Focus Origin' : '⛰️ 回归主峰')
        : (getLang() === 'en' ? '🔭 Range View' : '🔭 俯瞰群峰');
      audio.playChime(on ? 528 : 440);
    });
  }
  const statusEl = rangeHudPillEl.querySelector('#rangeHudStatus');
  if (statusEl && stats) {
    const unlocked = stats.unlockedCount || 1;
    const bridges = stats.bridgeCount || 0;
    statusEl.textContent = getLang() === 'en'
      ? `☁️ Range · ${unlocked}/7 Peaks${bridges ? ` · ${bridges} Bridge` : ''}`
      : `☁️ 千里浮山 · ${unlocked}/7 峰${bridges ? ` · ${bridges} 桥` : ''}`;
  }
}
if (FEATURE_FLAGS.ENABLE_INFINITE_RANGE) {
  syncRangeHudPill({ unlockedCount: 1, bridgeCount: 0 });
  const initVisible = isOnboarded && !state.visitingTarget && !state.expeditionTarget && !state.gazingTarget;
  setRangeHudVisible(initVisible);
}

// 真实星空双姿势观星体验（已统一并入底部 #starlightDock 星轨多态坞，随场景自动变态）
let syncStargazeModeUI = null;
let syncStargazeFovBadge = null;
let renderStarInfoCard = null;
let syncStargazeDynamicHud = null;

const stargazeDockBtn = document.getElementById('stargazeBtn');
if (!FEATURE_FLAGS.ENABLE_REAL_STARFIELD && stargazeDockBtn) {
  stargazeDockBtn.style.display = 'none';
}

if (FEATURE_FLAGS.ENABLE_REAL_STARFIELD) {
  const isEn = () => getLang() === 'en';
  const skyReturnBtn = document.getElementById('skyReturnBtn');
  const skyModeBtns = [...document.querySelectorAll('#starlightDock .star-beacon[data-cmode]')];

  // 1) 缩小山体时的极淡「浮山在此」锚点标签
  const homeAnchorEl = document.createElement('button');
  homeAnchorEl.id = 'homeAnchorTag';
  homeAnchorEl.type = 'button';
  homeAnchorEl.className = 'home-anchor-tag';
  homeAnchorEl.style.display = 'none';
  document.body.appendChild(homeAnchorEl);

  // 2) 点击亮星浮现的诗意天文签卡片（轻悬于底部星轨坞上方）
  const starCardEl = document.createElement('div');
  starCardEl.id = 'starInfoCard';
  starCardEl.className = 'star-info-card glass';
  starCardEl.style.display = 'none';
  document.body.appendChild(starCardEl);
  watchStarMaterialize(starCardEl, (el) => el.style.display !== 'none', { style: 'card' });

  let lastPickedStar = null;

  function refreshStargazeTexts() {
    const en = isEn();
    homeAnchorEl.innerHTML = `<span class="anchor-dot"></span><span>${en ? 'Solitary Mountain' : '浮山在此'}</span>`;
    if (lastPickedStar) renderStarInfoCard(lastPickedStar);
  }
  refreshStargazeTexts();
  onLangChange(refreshStargazeTexts);

  if (stargazeDockBtn) {
    stargazeDockBtn.onclick = () => {
      audio.unlock();
      audio.playChime(587.33);
      settingsUI?.closeDrawer?.();
      ritualsUI?.closeAllInlineDocks?.();
      renderer?.enterStargazeMode?.();
    };
  }

  if (skyReturnBtn) {
    skyReturnBtn.onclick = () => {
      audio.unlock();
      audio.playChime(440);
      if (renderer?.isStargazeActive?.()) {
        renderer.exitStargazeMode();
      } else {
        state.focusedGalaxyPlanet = null;
        state.targetPanX = 0;
        state.targetPanY = 0;
        state.targetPanZ = 0;
        galaxyNav.setScaleLog(0);
      }
    };
  }

  homeAnchorEl.onclick = () => {
    audio.unlock();
    audio.playChime(528);
    state.focusedGalaxyPlanet = null;
    state.targetPanX = 0;
    state.targetPanY = 0;
    state.targetPanZ = 0;
    galaxyNav.setScaleLog(0);
  };

  skyModeBtns.forEach((btn) => {
    btn.onclick = () => {
      const mode = btn.dataset.cmode || 'none';
      audio.unlock();
      audio.playChime(mode === 'eastern' ? 659.25 : (mode === 'modern' ? 587.33 : 440));
      renderer?.setConstellationMode?.(mode);
      skyModeBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
    };
  });

  syncStargazeFovBadge = (fov) => {
    if (!renderer?.isStargazeTargetOn?.()) return;
    const subEl = document.getElementById('lockDockSub');
    if (subEl && Number.isFinite(fov)) {
      subEl.textContent = t('stargazeWhisperSub', { fov: Math.round(fov) });
    }
  };

  syncStargazeModeUI = (active) => {
    const on = Boolean(active);
    document.body.classList.toggle('in-stargaze', on);
    audio.setStargazeMode?.(on);
    galaxyNav.syncDockMode();
    if (on) {
      syncStargazeFovBadge(renderer?.getStargazeFov?.() || 54);
    }
    wakeHud();
  };

  renderStarInfoCard = (star) => {
    lastPickedStar = star || null;
    if (!star) {
      if (starCardEl.style.display !== 'none') {
        dissolveElementToStars(starCardEl, { style: 'card' });
      }
      starCardEl.style.display = 'none';
      return;
    }
    audio.unlock();
    audio.playChime(659.25);
    const en = isEn();
    const title = en
      ? `${escapeHtml(star.en)}${star.zh && star.zh !== star.en ? ` · ${escapeHtml(star.zh)}` : ''}`
      : `${escapeHtml(star.zh)}${star.en && star.en !== star.zh ? ` · ${escapeHtml(star.en)}` : ''}`;
    const conLabel = en ? (star.conEn || star.con || '') : (star.conZh || star.con || '');
    const astLabel = en ? (star.astEn || star.astZh || '') : (star.astZh || '');
    const tags = [conLabel, astLabel].filter(Boolean).map((x) => `<span class="star-tag">${escapeHtml(x)}</span>`).join('');
    const yr = Number(star.departedYear);
    const departureLine = en
      ? (yr > 0
        ? `The starlight reaching your eyes left in ${yr}.`
        : `The starlight reaching your eyes left in ${Math.abs(yr) + 1} BCE.`)
      : (yr > 0
        ? `你此刻看到的星光，出发于公元 ${yr} 年。`
        : `你此刻看到的星光，出发于公元前 ${Math.abs(yr) + 1} 年。`);

    starCardEl.innerHTML = `
      <div class="star-card-head">
        <strong class="star-card-name">${title}</strong>
        <button type="button" class="star-card-close" id="starCardCloseBtn" aria-label="Close">✕</button>
      </div>
      ${tags ? `<div class="star-card-tags">${tags}</div>` : ''}
      <div class="star-card-metrics">
        <span>${en ? 'Distance' : '距离'} <b>${escapeHtml(star.distLy)} ${en ? 'ly' : '光年'}</b></span>
        <span>${en ? 'Temp' : '表面温度'} <b>${Number(star.tempK || 5800).toLocaleString()} K</b></span>
        <span>${en ? 'Mag' : '星等'} <b>${escapeHtml(star.mag)}</b></span>
      </div>
      <div class="star-card-poem">${departureLine}</div>
    `;
    starCardEl.style.display = 'block';
    const closeBtn = starCardEl.querySelector('#starCardCloseBtn');
    if (closeBtn) {
      closeBtn.onclick = (e) => {
        e.stopPropagation();
        renderer?.clearSelectedStar?.();
        renderStarInfoCard(null);
      };
    }
  };

  let anchorFrame = 0;
  syncStargazeDynamicHud = () => {
    if (++anchorFrame % 2 === 0) {
      const pos = renderer?.getHomeAnchorScreenPos?.();
      if (pos && pos.x > 24 && pos.x < window.innerWidth - 24 && pos.y > 40 && pos.y < window.innerHeight - 40) {
        homeAnchorEl.style.display = 'inline-flex';
        homeAnchorEl.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      } else {
        homeAnchorEl.style.display = 'none';
      }
    }
  };
}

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

const sculptToolbar = createSculptToolbar({
  getRenderer: () => renderer,
  getLang,
  showToast
});

const builderToolbar = createBuilderToolbar({
  getRenderer: () => renderer,
  getLang,
  showToast
});

let immersionPillEl = document.getElementById('immersionExitPill');
if (!immersionPillEl) {
  immersionPillEl = document.createElement('div');
  immersionPillEl.id = 'immersionExitPill';
  immersionPillEl.className = 'immersion-exit-pill glass';
  immersionPillEl.style.display = 'none';
  document.body.appendChild(immersionPillEl);
}
function syncImmersionPill(active) {
  const on = FEATURE_FLAGS.ENABLE_ISLAND_IMMERSION && Boolean(active);
  document.body.classList.toggle('in-immersion-mode', on);
  immersionPillEl.style.display = on ? 'flex' : 'none';
  if (!on) return;
  const isEn = getLang() === 'en';
  immersionPillEl.innerHTML = `
    <span class="immersion-hint">🧭 ${isEn ? 'On Island · drag to gaze' : '漫步岛心 · 拖动仰望星空'}</span>
    <button type="button" class="btn small glass active" id="immersionExitBtn" style="white-space:nowrap;flex-shrink:0">${isEn ? 'Orbit View' : '返回全景'}</button>
  `;
  const exitBtn = immersionPillEl.querySelector('#immersionExitBtn');
  if (exitBtn) {
    exitBtn.onclick = () => {
      audio.unlock();
      audio.playChime(523.25);
      renderer?.exitIslandImmersion?.();
    };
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
  setBiome: async (bid) => {
    if (!FEATURE_FLAGS.ENABLE_BIOME_UNIVERSE) return;
    state.biomeId = bid;
    await renderer?.setBiome?.(bid);
  },
  openSculptStudio: (mode) => {
    if (!FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT) return;
    sculptToolbar.open(mode);
  },
  openBuilderStudio: (mode) => {
    if (!FEATURE_FLAGS.ENABLE_POETIC_BUILDER) return;
    builderToolbar.open(mode);
  },
  toggleIslandImmersion: () => {
    if (!FEATURE_FLAGS.ENABLE_ISLAND_IMMERSION) return;
    const active = renderer?.toggleIslandImmersion?.();
    if (active) {
      showToast(getLang() === 'en' ? 'Landed on island · drag to gaze around, double-tap ground to stroll' : '已降落岛心 · 拖动环顾星空，双击地面漫步');
    }
  },
  isIslandImmersionActive: () => FEATURE_FLAGS.ENABLE_ISLAND_IMMERSION && Boolean(renderer?.isIslandImmersionActive?.()),
  exportSpecimenCard,
  export4KPosterCard,
  exportBreathingVideo,
  exportLiveWallpaper,
  openGenesisScreen: genesisUI.openGenesisScreen,
  openDandelionInline: () => ritualsUI?.openDandelionInline(),
  restoreByRecoveryKey: genesisUI.restoreByRecoveryKey,
  checkShareReward,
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
  // 当好友打开分享链接（?visitSeed=...）访问他山时，自动登记一次真实访问，触发分享者自动获取永久典藏通行证
  if (initialVisitSeed && Number(initialVisitSeed) !== Number(homeSeed)) {
    const pingKey = `fushan_visit_ping_${initialVisitSeed}`;
    if (!sessionStorage.getItem(pingKey)) {
      sessionStorage.setItem(pingKey, '1');
      api.leaveVisitorStone(initialVisitSeed, planetId, clientId, 'stardust')
        .then((res) => { if (res?.stones) renderer?.setVisitorStones(res.stones); })
        .catch(() => {});
    }
  }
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
  if (isOnboarded && !state.visitingTarget) {
    startFirstVisitGuide(1800);
  }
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
