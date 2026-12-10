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
  const skySketchCanvas = document.getElementById('genesisSkySketch');
  const skySketchCtx = skySketchCanvas?.getContext('2d') || null;
  const skyWhisperEl = document.getElementById('skySketchWhisper');
  const clearSketchBtn = document.getElementById('clearSketchBtn');

  let sketchPoints = [];
  let sketching = false;
  let activeRidgeProfile = null;
  let drawnPeak = null;
  let skySparks = [];
  let skyTrail = [];
  let skyDissolve = 0;
  let skyAnimRaf = 0;

  function resizeSkySketch() {
    if (!skySketchCanvas) return;
    const rect = skySketchCanvas.getBoundingClientRect();
    const w = Math.max(300, Math.round(rect.width || window.innerWidth));
    const h = Math.max(160, Math.round(rect.height || 260));
    if (skySketchCanvas.width !== w || skySketchCanvas.height !== h) {
      skySketchCanvas.width = w;
      skySketchCanvas.height = h;
    }
  }
  resizeSkySketch();
  window.addEventListener('resize', resizeSkySketch);

  // 将任意画板笔迹归一化为 16 点连续山脊高度曲线 [0.08..1.0]
  function extractRidgeProfile(pts, width, height) {
    if (!pts || pts.length < 4 || width <= 0 || height <= 0) return null;
    const bins = 16;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const spanX = Math.max(24, maxX - minX);
    const spanY = Math.max(18, maxY - minY);
    const sum = new Array(bins).fill(0);
    const cnt = new Array(bins).fill(0);
    for (const p of pts) {
      const nx = Math.max(0, Math.min(0.999, (p.x - minX) / spanX));
      const bi = Math.floor(nx * bins);
      // 垂直落差主要看相对笔迹最高点与最低点
      const ny = 1 - Math.max(0, Math.min(1, (p.y - minY) / spanY));
      sum[bi] += 0.18 + ny * 0.82;
      cnt[bi] += 1;
    }
    // 线性插值空缺格子
    const raw = new Array(bins).fill(null);
    for (let i = 0; i < bins; i++) {
      if (cnt[i] > 0) raw[i] = sum[i] / cnt[i];
    }
    let lastVal = 0.35;
    for (let i = 0; i < bins; i++) {
      if (raw[i] === null) {
        let nextIdx = i + 1;
        while (nextIdx < bins && raw[nextIdx] === null) nextIdx++;
        if (nextIdx < bins) {
          const frac = 1 / (nextIdx - i + 1);
          raw[i] = lastVal * (1 - frac) + raw[nextIdx] * frac;
        } else {
          raw[i] = lastVal;
        }
      }
      lastVal = raw[i];
    }
    // 轻度三点平滑 + 两端自然收势
    return raw.map((v, idx) => {
      const prev = raw[Math.max(0, idx - 1)];
      const next = raw[Math.min(bins - 1, idx + 1)];
      const edgeTaper = idx === 0 || idx === bins - 1 ? 0.72 : 1;
      return Number(Math.max(0.08, Math.min(1, ((prev + v * 2 + next) / 4) * edgeTaper)).toFixed(3));
    });
  }

  function stepSkyInk() {
    if (!skySketchCtx || !skySketchCanvas) return;
    skySketchCtx.clearRect(0, 0, skySketchCanvas.width, skySketchCanvas.height);

    if (skyTrail.length > 1 && skyDissolve > 0.02) {
      skySketchCtx.save();
      skySketchCtx.globalAlpha = skyDissolve;
      skySketchCtx.strokeStyle = '#f6d58e';
      skySketchCtx.lineWidth = 3.2;
      skySketchCtx.lineCap = 'round';
      skySketchCtx.lineJoin = 'round';
      skySketchCtx.shadowColor = '#7be3f6';
      skySketchCtx.shadowBlur = 14;
      skySketchCtx.beginPath();
      skyTrail.forEach((p, i) => (i === 0 ? skySketchCtx.moveTo(p.x, p.y) : skySketchCtx.lineTo(p.x, p.y)));
      skySketchCtx.stroke();
      skySketchCtx.restore();
      if (!sketching) skyDissolve *= 0.94;
    }

    for (let i = skySparks.length - 1; i >= 0; i--) {
      const sp = skySparks[i];
      sp.x += sp.vx;
      sp.y += sp.vy;
      sp.vy -= 0.025;
      sp.life -= 0.024;
      if (sp.life <= 0) {
        skySparks.splice(i, 1);
        continue;
      }
      skySketchCtx.fillStyle = sp.color;
      skySketchCtx.globalAlpha = sp.life;
      skySketchCtx.beginPath();
      skySketchCtx.arc(sp.x, sp.y, sp.r * sp.life, 0, Math.PI * 2);
      skySketchCtx.fill();
    }
    skySketchCtx.globalAlpha = 1;

    if (sketching || skyDissolve > 0.03 || skySparks.length > 0) {
      skyAnimRaf = requestAnimationFrame(stepSkyInk);
    } else {
      skyAnimRaf = 0;
    }
  }

  function ensureSkyInkLoop() {
    if (!skyAnimRaf) skyAnimRaf = requestAnimationFrame(stepSkyInk);
  }

  function spawnInkSparks(x, y, count = 3) {
    for (let i = 0; i < count; i++) {
      skySparks.push({
        x: x + (Math.random() - 0.5) * 8,
        y: y + (Math.random() - 0.5) * 8,
        vx: (Math.random() - 0.5) * 1.1,
        vy: -0.3 - Math.random() * 0.9,
        r: 1.5 + Math.random() * 2.1,
        life: 1,
        color: i % 2 ? '#7be3f6' : '#f6d58e'
      });
    }
  }

  function resetSketch() {
    sketchPoints = [];
    activeRidgeProfile = null;
    drawnPeak = null;
    skyTrail = [];
    skySparks = [];
    skyDissolve = 0;
    if (state.mountainTraits) delete state.mountainTraits.ridgeProfile;
    if (skySketchCtx && skySketchCanvas) skySketchCtx.clearRect(0, 0, skySketchCanvas.width, skySketchCanvas.height);
    if (clearSketchBtn) clearSketchBtn.style.display = 'none';
    if (skyWhisperEl) {
      skyWhisperEl.textContent = t('skySketchWhisper');
      skyWhisperEl.style.opacity = '1';
    }
  }

  function getCanvasXY(canvasEl, e) {
    const rect = canvasEl.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvasEl.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvasEl.height
    };
  }

  if (skySketchCanvas) {
    skySketchCanvas.addEventListener('pointerdown', (e) => {
      if (genesisOverlay.classList.contains('hidden')) return;
      resizeSkySketch();
      sketching = true;
      sketchPoints = [];
      skyTrail = [];
      skyDissolve = 1;
      skySketchCanvas.setPointerCapture(e.pointerId);
      const pt = getCanvasXY(skySketchCanvas, e);
      sketchPoints.push(pt);
      skyTrail.push(pt);
      spawnInkSparks(pt.x, pt.y, 6);
      ensureSkyInkLoop();
      audio.unlock();
      audio.playChime(440);
      if (skyWhisperEl) skyWhisperEl.style.opacity = '0.35';
    });

    skySketchCanvas.addEventListener('pointermove', (e) => {
      if (!sketching) return;
      const pt = getCanvasXY(skySketchCanvas, e);
      sketchPoints.push(pt);
      skyTrail.push(pt);
      if (sketchPoints.length % 2 === 0) spawnInkSparks(pt.x, pt.y, 2);
      ensureSkyInkLoop();
    });
  }

  function previewGenesisMountain(customSeed = null) {
    const sketchSig = sketchPoints.filter((_, i) => i % 4 === 0).map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join('|');
    const seed = customSeed || (sketchSig ? hashStringToSeed(sketchSig) : getHomeSeed());
    const previewEl = document.getElementById('genesisSeedPreview');
    if (previewEl) previewEl.textContent = makePlanetId(seed);
    const prevTraits = state.mountainTraits || { peak: 0.5, forest: 0.5, islets: 0.5 };
    state.mountainTraits = {
      peak: drawnPeak ?? prevTraits.peak ?? 0.5,
      forest: prevTraits.forest ?? 0.5,
      islets: prevTraits.islets ?? 0.5,
      ...(activeRidgeProfile ? { ridgeProfile: activeRidgeProfile } : {})
    };
    state.currentSeed = seed;
    getRenderer()?.rebuildForSeed(seed, []);
  }

  const stopSketch = () => {
    if (!sketching) return;
    sketching = false;
    if (sketchPoints.length > 3 && skySketchCanvas) {
      activeRidgeProfile = extractRidgeProfile(sketchPoints, skySketchCanvas.width, skySketchCanvas.height);
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of sketchPoints) {
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const spanY = Math.max(0, maxY - minY);
      drawnPeak = Number(Math.max(0.18, Math.min(0.95, spanY / Math.max(120, skySketchCanvas.height * 0.65))).toFixed(2));
      for (let i = 0; i < skyTrail.length; i += 4) {
        spawnInkSparks(skyTrail[i].x, skyTrail[i].y, 2);
      }
      ensureSkyInkLoop();
      if (clearSketchBtn) clearSketchBtn.style.display = 'inline-block';
      if (skyWhisperEl) {
        skyWhisperEl.textContent = t('sketchAppliedBadge');
        skyWhisperEl.style.opacity = '0.9';
      }
      previewGenesisMountain();
      audio.playChime(659.25);
      getRenderer()?.spawnPeakRipple(0xf6d58e, null, 0.85);
    }
  };
  skySketchCanvas?.addEventListener('pointerup', stopSketch);
  skySketchCanvas?.addEventListener('pointercancel', stopSketch);
  if (clearSketchBtn) {
    clearSketchBtn.onclick = () => {
      resetSketch();
      previewGenesisMountain();
    };
  }

  let preGenesisBackup = null;

  function closeGenesisScreen() {
    if (!getIsOnboarded()) return;
    if (preGenesisBackup) {
      state.currentSeed = preGenesisBackup.currentSeed;
      state.mountainTraits = preGenesisBackup.mountainTraits;
      state.companionId = preGenesisBackup.companionId;
      state.expeditionTarget = preGenesisBackup.expeditionTarget;
      state.gazingTarget = preGenesisBackup.gazingTarget;
      state.scaleLog = preGenesisBackup.scaleLog;
      state.targetScaleLog = preGenesisBackup.targetScaleLog;
      state.panX = preGenesisBackup.panX;
      state.panY = preGenesisBackup.panY;
      state.panZ = preGenesisBackup.panZ;
      state.targetPanX = preGenesisBackup.targetPanX;
      state.targetPanY = preGenesisBackup.targetPanY;
      state.targetPanZ = preGenesisBackup.targetPanZ;
      localStorage.setItem('fushan_companion', state.companionId || 'traveler');
      getRenderer()?.setCompanion(state.companionId || 'traveler');
      getRenderer()?.rebuildForSeed(state.currentSeed, state.expeditionTarget?.relics || []);
      syncPlacedRelicsToMountain();
      refreshIdentityUI();
      updateSeasonUI?.();
      syncDockMode?.();
      preGenesisBackup = null;
    }
    document.getElementById('genesisRestoreBox').style.display = 'none';
    document.body.classList.remove('in-genesis');
    genesisOverlay.classList.add('hidden');
    showToast(t('toastGenesisCancelled'));
  }

  function openGenesisScreen() {
    if (getIsOnboarded()) {
      preGenesisBackup = {
        currentSeed: state.currentSeed,
        mountainTraits: state.mountainTraits ? JSON.parse(JSON.stringify(state.mountainTraits)) : { peak: 0.5, forest: 0.5, islets: 0.5 },
        companionId: state.companionId || 'traveler',
        expeditionTarget: state.expeditionTarget,
        gazingTarget: state.gazingTarget,
        scaleLog: state.scaleLog,
        targetScaleLog: state.targetScaleLog,
        panX: state.panX,
        panY: state.panY,
        panZ: state.panZ,
        targetPanX: state.targetPanX,
        targetPanY: state.targetPanY,
        targetPanZ: state.targetPanZ
      };
      // 从星海或他星点击重铸时，平滑切回母星中心视角以便实时预览
      state.expeditionTarget = null;
      state.gazingTarget = null;
      state.currentSeed = getHomeSeed();
      state.scaleLog = 0;
      state.targetScaleLog = 0;
      state.panX = 0; state.panY = 0; state.panZ = 0;
      state.targetPanX = 0; state.targetPanY = 0; state.targetPanZ = 0;
      getRenderer()?.rebuildForSeed(state.currentSeed, []);
    } else {
      preGenesisBackup = null;
    }

    const savedProfile = Array.isArray(state.mountainTraits?.ridgeProfile) && state.mountainTraits.ridgeProfile.length >= 4
      ? [...state.mountainTraits.ridgeProfile]
      : null;
    const savedPeak = state.mountainTraits?.peak;
    resetSketch();
    if (savedProfile) {
      activeRidgeProfile = savedProfile;
      drawnPeak = typeof savedPeak === 'number' ? savedPeak : null;
      if (!state.mountainTraits) state.mountainTraits = { peak: 0.5, forest: 0.5, islets: 0.5 };
      state.mountainTraits.ridgeProfile = savedProfile;
      if (clearSketchBtn) clearSketchBtn.style.display = 'inline-block';
      if (skyWhisperEl) skyWhisperEl.textContent = t('sketchAppliedBadge');
      getRenderer()?.rebuildForSeed(state.currentSeed, []);
    }

    const restoreBox = document.getElementById('genesisRestoreBox');
    if (restoreBox) restoreBox.style.display = 'none';
    const onboardedNow = getIsOnboarded();
    genesisOverlay.classList.toggle('recast-mode', onboardedNow);
    const cancelBtn = document.getElementById('genesisCancelBtn');
    if (cancelBtn) cancelBtn.style.display = onboardedNow ? 'inline-block' : 'none';

    const previewEl = document.getElementById('genesisSeedPreview');
    if (previewEl) previewEl.textContent = getPlanetId();

    document.body.classList.add('in-genesis');
    genesisOverlay.classList.remove('hidden');
    requestAnimationFrame(resizeSkySketch);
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
    const prevTraits = state.mountainTraits || { peak: 0.5, forest: 0.5, islets: 0.5 };
    state.mountainTraits = {
      peak: drawnPeak ?? prevTraits.peak ?? 0.5,
      forest: prevTraits.forest ?? 0.5,
      islets: prevTraits.islets ?? 0.5,
      ...(activeRidgeProfile ? { ridgeProfile: activeRidgeProfile } : {})
    };
    localStorage.setItem('fushan_traits', JSON.stringify(state.mountainTraits));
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
    renderer?.spawnPeakRipple(0xf6d58e, null, 0.95);
    if (activeRidgeProfile) renderer?.spawnMeteorShower();
    syncPlacedRelicsToMountain();
    preGenesisBackup = null;
    document.body.classList.remove('in-genesis');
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
    showToast(activeRidgeProfile ? t('toastGenesisSketchDone', { id }) : t('toastGenesisDone', { id }));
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
              islets: Number(snap.mountainTraits.islets ?? 0.5),
              ...(Array.isArray(snap.mountainTraits.ridgeProfile) && snap.mountainTraits.ridgeProfile.length >= 4
                ? { ridgeProfile: snap.mountainTraits.ridgeProfile.slice(0, 24).map((v) => Number(v) || 0) }
                : {})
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
        preGenesisBackup = null;
        document.body.classList.remove('in-genesis');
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
    const sketchSig = sketchPoints.slice(0, 60).map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(';');
    const raw = sketchSig ? `${sketchSig}|${Date.now() % 97}` : `RAND|${Math.random()}|${Date.now()}`;
    completeGenesis(hashStringToSeed(raw));
  };

  document.getElementById('genesisRandomBtn').onclick = () => {
    resetSketch();
    completeGenesis(100000 + Math.floor(Math.random() * 899999));
  };

  document.getElementById('genesisCancelBtn')?.addEventListener('click', closeGenesisScreen);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !genesisOverlay.classList.contains('hidden') && getIsOnboarded()) {
      closeGenesisScreen();
    }
  });

  document.getElementById('genesisRestoreToggle').onclick = () => {
    const box = document.getElementById('genesisRestoreBox');
    box.style.display = box.style.display === 'none' ? 'flex' : 'none';
  };

  document.getElementById('genesisRestoreSubmit').onclick = () => {
    restoreByRecoveryKey(document.getElementById('genesisKeyInput').value.trim());
  };

  if (getIsOnboarded() || state.visitingTarget) {
    document.body.classList.remove('in-genesis');
    genesisOverlay.classList.add('hidden');
  } else {
    document.body.classList.add('in-genesis');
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
