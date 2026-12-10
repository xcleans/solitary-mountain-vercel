import { trackFunnelEvent } from '../api/analytics.js';
import { t } from '../i18n/index.js';

export async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function hashStringToSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 100000 + (Math.abs(h) % 899999);
}

const SUFFIXES = ['AURORA', 'MIST', 'ZENITH', 'SOL', 'ECHO', 'VALE', 'DRIFT', 'NOVA'];
export function makePlanetId(seed) {
  const hex = seed.toString(16).toUpperCase().padStart(4, '0').slice(0, 4);
  return `FS-26·${hex}·${SUFFIXES[seed % SUFFIXES.length]}`;
}

function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function encodeSnapshot(data) {
  return bytesToBase64(new TextEncoder().encode(JSON.stringify(data)));
}

async function deriveAesKey(recoveryKey, salt) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(recoveryKey || '')),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptSnapshot(data, recoveryKey) {
  const plainBytes = new TextEncoder().encode(JSON.stringify(data));
  if (!crypto?.subtle || !recoveryKey) return encodeSnapshot(data);
  const salt = crypto.getRandomValues(new Uint8Array(12));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await deriveAesKey(recoveryKey, salt);
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plainBytes);
  return `v2:${bytesToHex(salt)}.${bytesToHex(iv)}.${bytesToBase64(new Uint8Array(cipherBuf))}`;
}

export async function decryptSnapshot(payload, recoveryKey) {
  if (!payload || typeof payload !== 'string') return null;
  try {
    if (payload.startsWith('v2:')) {
      const [saltHex, ivHex, cipherB64] = payload.slice(3).split('.');
      if (!saltHex || !ivHex || !cipherB64 || !crypto?.subtle || !recoveryKey) return null;
      const aesKey = await deriveAesKey(recoveryKey, hexToBytes(saltHex));
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: hexToBytes(ivHex) },
        aesKey,
        base64ToBytes(cipherB64)
      );
      return JSON.parse(new TextDecoder().decode(plainBuf));
    }
    return JSON.parse(new TextDecoder().decode(base64ToBytes(payload)));
  } catch {
    return null;
  }
}

export async function buildEncryptedSnapshot(state, archive, recoveryKey) {
  const payload = {
    v: 2,
    day: Number(Number(state.day || 4).toFixed(2)),
    weatherOverride: state.weatherOverride || 'auto',
    timeOfDayOverride: state.timeOfDayOverride || 'auto',
    mountainTraits: state.mountainTraits || { peak: 0.5, forest: 0.5, islets: 0.5 },
    archive: {
      relics: Array.isArray(archive?.relics) ? archive.relics.slice(0, 60) : [],
      lanterns: Array.isArray(archive?.lanterns) ? archive.lanterns.slice(0, 60) : [],
      oracles: Array.isArray(archive?.oracles) ? archive.oracles.slice(0, 60) : [],
      dewdrops: Array.isArray(archive?.dewdrops) ? archive.dewdrops.slice(0, 120) : [],
      focusMinutes: Number(archive?.focusMinutes || 0)
    }
  };
  return encryptSnapshot(payload, recoveryKey);
}

export function getOrCreateRecoveryKey() {
  let recoveryKey = localStorage.getItem('fushan_recovery_key');
  if (!recoveryKey) {
    recoveryKey = 'FSK-' + [...crypto.getRandomValues(new Uint8Array(8))]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    localStorage.setItem('fushan_recovery_key', recoveryKey);
  }
  return recoveryKey;
}

export function initGenesisUI(deps) {
  const {
    state,
    archive,
    saveArchive,
    api,
    audio,
    clientId,
    getRenderer,
    getHomeSeed,
    getPlanetId,
    getIsOnboarded,
    saveIdentity,
    refreshIdentityUI,
    updateSeasonUI,
    syncPlacedRelicsToMountain,
    loadVisitorStonesFor,
    refreshGalaxyOverview,
    syncDockMode,
    closeModal,
    showToast
  } = deps;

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

  let previewDebounce = 0;
  function previewGenesisMountain(customSeed = null) {
    const promptVal = document.getElementById('genesisPromptInput')?.value.trim() || '';
    const sketchSig = sketchPoints.filter((_, i) => i % 4 === 0).map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join('|');
    const seed = customSeed || ((promptVal || sketchSig) ? hashStringToSeed(`${promptVal}::${sketchSig}`) : getHomeSeed());
    const previewEl = document.getElementById('genesisSeedPreview');
    if (previewEl) previewEl.textContent = makePlanetId(seed);
    const peakEl = document.getElementById('traitPeak');
    const forestEl = document.getElementById('traitForest');
    const isletsEl = document.getElementById('traitIslets');
    if (peakEl && forestEl && isletsEl) {
      state.mountainTraits = {
        peak: Number(peakEl.value),
        forest: Number(forestEl.value),
        islets: Number(isletsEl.value)
      };
    }
    state.currentSeed = seed;
    getRenderer()?.rebuildForSeed(seed, []);
  }

  const stopSketch = () => {
    if (!sketching) return;
    sketching = false;
    if (sketchPoints.length > 3) previewGenesisMountain();
  };
  sketchCanvas.addEventListener('pointerup', stopSketch);
  sketchCanvas.addEventListener('pointercancel', stopSketch);
  document.getElementById('clearSketchBtn').onclick = () => {
    resetSketch();
    previewGenesisMountain();
  };

  // 顶部与底部创世台交互：心境输入、微雕滑块、按需展开胶囊、初始伴侣实时预览
  document.getElementById('genesisPromptInput')?.addEventListener('input', () => {
    clearTimeout(previewDebounce);
    previewDebounce = setTimeout(() => previewGenesisMountain(), 180);
  });
  ['traitPeak', 'traitForest', 'traitIslets'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', () => {
      clearTimeout(previewDebounce);
      previewDebounce = setTimeout(() => previewGenesisMountain(), 90);
    });
  });

  document.querySelectorAll('.genesis-tool-chip[data-gpanel]').forEach((btn) => {
    btn.onclick = () => {
      const target = document.getElementById(btn.dataset.gpanel);
      if (!target) return;
      const wasOpen = target.classList.contains('open');
      document.querySelectorAll('.genesis-tool-panel').forEach((p) => p.classList.remove('open'));
      document.querySelectorAll('.genesis-tool-chip[data-gpanel]').forEach((b) => b.classList.remove('active'));
      if (!wasOpen) {
        target.classList.add('open');
        btn.classList.add('active');
      }
    };
  });

  document.querySelectorAll('.genesis-comp-btn').forEach((btn) => {
    btn.onclick = () => {
      const cid = btn.dataset.gcomp || 'traveler';
      state.companionId = cid;
      localStorage.setItem('fushan_companion', cid);
      getRenderer()?.setCompanion(cid);
      document.querySelectorAll('.genesis-comp-btn').forEach((b) => b.classList.toggle('active', b === btn));
      audio.playChime(587);
    };
  });

  function openGenesisScreen() {
    resetSketch();
    document.getElementById('genesisPromptInput').value = '';
    const previewEl = document.getElementById('genesisSeedPreview');
    if (previewEl) previewEl.textContent = getPlanetId();
    const curComp = state.companionId || 'traveler';
    document.querySelectorAll('.genesis-comp-btn').forEach((b) => b.classList.toggle('active', b.dataset.gcomp === curComp));
    document.querySelectorAll('.genesis-tool-panel').forEach((p) => p.classList.remove('open'));
    document.querySelectorAll('.genesis-tool-chip[data-gpanel]').forEach((b) => b.classList.remove('active'));
    genesisOverlay.classList.remove('hidden');
  }

  async function autoEnsureCloudBind() {
    try {
      const key = getOrCreateRecoveryKey();
      const ownerHash = await sha256Hex(key);
      const encryptedSnapshot = await buildEncryptedSnapshot(state, archive, key);
      await api.bindPlanet({
        ownerHash,
        planetId: getPlanetId(),
        seed: getHomeSeed(),
        encryptedSnapshot
      });
    } catch {
      // 离线或未配置后端时静默跳过，保留本地星匙
    }
  }

  function completeGenesis(seed) {
    const id = makePlanetId(seed);
    const peakEl = document.getElementById('traitPeak');
    const forestEl = document.getElementById('traitForest');
    const isletsEl = document.getElementById('traitIslets');
    if (peakEl && forestEl && isletsEl) {
      state.mountainTraits = {
        peak: Number(peakEl.value),
        forest: Number(forestEl.value),
        islets: Number(isletsEl.value)
      };
      localStorage.setItem('fushan_traits', JSON.stringify(state.mountainTraits));
    }
    saveIdentity(seed, id);
    state.currentSeed = seed;
    state.expeditionTarget = null;
    state.gazingTarget = null;
    state.visitingTarget = null;
    state.wormholeFlash = 0.85;
    document.getElementById('visitorBadge').style.display = 'none';
    syncDockMode?.();
    const renderer = getRenderer();
    renderer?.rebuildForSeed(seed, []);
    renderer?.triggerEntryGlide();
    syncPlacedRelicsToMountain();
    genesisOverlay.classList.add('hidden');
    audio.playGuqinChord();
    trackFunnelEvent('genesis_complete');
    if (!localStorage.getItem('fushan_zoom_guide_done')) {
      const guideEl = document.getElementById('zoomGuideHalo');
      if (guideEl) {
        guideEl.classList.add('active');
        setTimeout(() => guideEl.classList.remove('active'), 4000);
      }
    }
    showToast(t('toastGenesisDone', { id }));
    loadVisitorStonesFor(seed);
    refreshGalaxyOverview();
    autoEnsureCloudBind();
  }

  async function restoreByRecoveryKey(inputKey) {
    if (!inputKey || inputKey.length < 8) return showToast(t('toastInvalidKey'));
    try {
      const ownerHash = await sha256Hex(inputKey);
      const res = await api.bindPlanet({ ownerHash });
      if (res.planetId) {
        const seed = Number(res.seed || getHomeSeed());
        localStorage.setItem('fushan_recovery_key', inputKey);
        saveIdentity(seed, res.planetId);

        const snap = await decryptSnapshot(res.encryptedSnapshot, inputKey);
        if (snap && typeof snap === 'object') {
          if (Number.isFinite(Number(snap.day))) {
            state.day = Math.max(1, Math.min(28, Number(snap.day)));
            localStorage.setItem('fushan_day', String(state.day));
          }
          if (typeof snap.weatherOverride === 'string') {
            state.weatherOverride = snap.weatherOverride;
            localStorage.setItem('fushan_weather', state.weatherOverride);
          }
          if (typeof snap.timeOfDayOverride === 'string') {
            state.timeOfDayOverride = snap.timeOfDayOverride;
            localStorage.setItem('fushan_daytime', state.timeOfDayOverride);
          }
          if (snap.mountainTraits && typeof snap.mountainTraits === 'object') {
            state.mountainTraits = {
              peak: Number(snap.mountainTraits.peak ?? 0.5),
              forest: Number(snap.mountainTraits.forest ?? 0.5),
              islets: Number(snap.mountainTraits.islets ?? 0.5)
            };
            localStorage.setItem('fushan_traits', JSON.stringify(state.mountainTraits));
          }
          if (snap.archive && archive) {
            if (Array.isArray(snap.archive.relics)) archive.relics = snap.archive.relics.slice(0, 60);
            if (Array.isArray(snap.archive.lanterns)) archive.lanterns = snap.archive.lanterns.slice(0, 60);
            if (Array.isArray(snap.archive.oracles)) archive.oracles = snap.archive.oracles.slice(0, 60);
            if (Array.isArray(snap.archive.dewdrops)) archive.dewdrops = snap.archive.dewdrops.slice(0, 120);
            if (Number.isFinite(Number(snap.archive.focusMinutes))) archive.focusMinutes = Number(snap.archive.focusMinutes);
            saveArchive?.(false);
          }
        }

        state.currentSeed = seed;
        state.expeditionTarget = null;
        state.gazingTarget = null;
        state.visitingTarget = null;
        state.wormholeFlash = 0.7;
        document.getElementById('visitorBadge').style.display = 'none';
        refreshIdentityUI();
        updateSeasonUI?.();
        syncDockMode?.();
        genesisOverlay.classList.add('hidden');
        getRenderer()?.rebuildForSeed(seed, []);
        syncPlacedRelicsToMountain();
        closeModal();
        audio.playGuqinChord();
        trackFunnelEvent('key_restore');
        showToast(t('toastRestored', { id: res.planetId }));
        loadVisitorStonesFor(seed);
        refreshGalaxyOverview();
      }
    } catch (err) {
      showToast(err.message || t('toastRestoreFail'));
    }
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

  document.getElementById('genesisRestoreSubmit').onclick = () => {
    restoreByRecoveryKey(document.getElementById('genesisKeyInput').value.trim());
  };

  if (getIsOnboarded() || state.visitingTarget) {
    genesisOverlay.classList.add('hidden');
  }

  if (state.visitingTarget) {
    document.getElementById('visitorTargetLabel').textContent = state.visitingTarget.planetId;
    document.getElementById('visitorBadge').style.display = 'block';
  }

  let selectedStoneMaterial = 'frost';
  document.querySelectorAll('.stone-mat-btn').forEach((btn) => {
    btn.onclick = () => {
      selectedStoneMaterial = btn.dataset.mat || 'frost';
      document.querySelectorAll('.stone-mat-btn').forEach((b) => b.classList.toggle('active', b === btn));
    };
  });

  document.getElementById('leaveStoneBtn').onclick = async () => {
    if (!state.visitingTarget) return;
    audio.playChime(620);
    const res = await api.leaveVisitorStone(state.visitingTarget.seed, getPlanetId(), clientId, selectedStoneMaterial);
    if (res?.stones) getRenderer()?.setVisitorStones(res.stones);
    showToast(t('toastLeftStone'));
  };

  document.getElementById('exitVisitorBtn').onclick = () => {
    state.visitingTarget = null;
    document.getElementById('visitorBadge').style.display = 'none';
    history.replaceState(null, '', window.location.pathname);
    if (!getIsOnboarded()) {
      openGenesisScreen();
    } else {
      const homeSeed = getHomeSeed();
      state.currentSeed = homeSeed;
      state.wormholeFlash = 0.7;
      refreshIdentityUI();
      getRenderer()?.rebuildForSeed(homeSeed, []);
      syncPlacedRelicsToMountain();
      loadVisitorStonesFor(homeSeed);
      showToast(t('toastReturnedHome'));
    }
  };

  return {
    openGenesisScreen,
    completeGenesis,
    autoEnsureCloudBind,
    restoreByRecoveryKey,
    isGenesisOpen: () => !genesisOverlay.classList.contains('hidden')
  };
}
