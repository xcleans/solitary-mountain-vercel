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

export function encodeSnapshot(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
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
    api,
    audio,
    clientId,
    getRenderer,
    getHomeSeed,
    getPlanetId,
    getIsOnboarded,
    saveIdentity,
    refreshIdentityUI,
    syncPlacedRelicsToMountain,
    loadVisitorStonesFor,
    refreshGalaxyOverview,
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

  const stopSketch = () => { sketching = false; };
  sketchCanvas.addEventListener('pointerup', stopSketch);
  sketchCanvas.addEventListener('pointercancel', stopSketch);
  document.getElementById('clearSketchBtn').onclick = resetSketch;

  function openGenesisScreen() {
    resetSketch();
    document.getElementById('genesisPromptInput').value = '';
    genesisOverlay.classList.remove('hidden');
  }

  async function autoEnsureCloudBind() {
    try {
      const key = getOrCreateRecoveryKey();
      const ownerHash = await sha256Hex(key);
      await api.bindPlanet({
        ownerHash,
        planetId: getPlanetId(),
        seed: getHomeSeed(),
        encryptedSnapshot: encodeSnapshot({ day: state.day })
      });
    } catch {
      // 离线或未配置后端时静默跳过，保留本地星匙
    }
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
    const renderer = getRenderer();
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

  async function restoreByRecoveryKey(inputKey) {
    if (!inputKey || inputKey.length < 8) return showToast(t('toastInvalidKey'));
    try {
      const ownerHash = await sha256Hex(inputKey);
      const res = await api.bindPlanet({ ownerHash });
      if (res.planetId) {
        const seed = Number(res.seed || getHomeSeed());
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
        getRenderer()?.rebuildForSeed(seed, []);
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

  document.getElementById('leaveStoneBtn').onclick = async () => {
    if (!state.visitingTarget) return;
    audio.playChime(620);
    const res = await api.leaveVisitorStone(state.visitingTarget.seed, getPlanetId(), clientId);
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
