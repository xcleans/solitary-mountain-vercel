import { trackFunnelEvent } from '../api/analytics.js';
import { FEATURE_FLAGS } from '../engine/core/featureFlags.js';
import { getLocalizedRelicName, getRelicSpawnConfig, inferRelicKind } from '../engine/relics.js';
import { getLang, t } from '../i18n/index.js';

export function createGalaxyNav(deps) {
  const {
    state,
    archive,
    saveArchive,
    api,
    audio,
    clientId,
    hudBottomEl,
    escapeHtml,
    getRenderer,
    getHomeSeed,
    getPlanetId,
    getMomentSnapshot,
    setLastClaimedRelic,
    refreshIdentityUI,
    updateSeasonUI,
    syncPlacedRelicsToMountain,
    loadVisitorStonesFor,
    openArchiveDrawer,
    showToast,
    wakeHud
  } = deps;

  let galaxyPlanetsCache = [];
  let pendingWarpTimer = 0;
  let lastGalaxySilentSync = 0;

  const galaxyLabelsEl = document.getElementById('galaxyLabels');
  const viewPresetBarEl = document.getElementById('viewPresetBar');
  const relicSlipCardEl = document.getElementById('relicSlipCard');
  const lockTitleEl = document.getElementById('lockDockTitle');
  const lockSubEl = document.getElementById('lockDockSub');
  const lockWarpLabelEl = document.getElementById('lockDockWarpLabel');
  const lockHomeBtnEl = document.getElementById('lockDockHomeBtn');
  const galaxyLabelPool = new Map();

  let lastLabelTapTs = 0;
  let lastLabelTapSeed = null;
  let labelDownInfo = null;

  function cancelPendingWarp() {
    if (pendingWarpTimer) {
      clearTimeout(pendingWarpTimer);
      pendingWarpTimer = 0;
    }
  }

  function syncDockMode() {
    if (!hudBottomEl) return;
    const stargazing = Boolean(getRenderer()?.isStargazeTargetOn?.());
    const inGalaxy = state.targetScaleLog < -1.15;
    const skyReturnLabelEl = document.getElementById('skyReturnLabel');

    if (stargazing) {
      hudBottomEl.dataset.mode = 'stargaze';
      const fov = Math.round(getRenderer()?.getStargazeFov?.() || 54);
      if (lockTitleEl) lockTitleEl.textContent = t('stargazeWhisperTitle');
      if (lockSubEl) lockSubEl.textContent = t('stargazeWhisperSub', { fov });
      if (skyReturnLabelEl) skyReturnLabelEl.textContent = t('beaconBackMountain');
    } else if (state.focusedGalaxyPlanet) {
      const planet = state.focusedGalaxyPlanet;
      hudBottomEl.dataset.mode = 'lock';
      if (lockTitleEl) {
        lockTitleEl.textContent = planet.isHome
          ? t('homePlanetTag', { id: planet.planetId })
          : (planet.exiled ? t('exiledPlanetTag', { id: planet.planetId, count: planet.relicCount }) : t('activePlanetTag', { id: planet.planetId }));
      }
      if (lockSubEl) {
        lockSubEl.textContent = planet.isHome
          ? t('lockSubHome')
          : (planet.exiled ? t('lockSubExiled', { days: planet.daysAdrift || 95, count: planet.relicCount }) : t('lockSubTraveler'));
      }
      if (lockWarpLabelEl) lockWarpLabelEl.textContent = planet.isHome ? t('lockHomeBtn') : t('lockWarpBtn');
      if (lockHomeBtnEl) lockHomeBtnEl.style.display = planet.isHome ? 'none' : 'inline-flex';
    } else if (state.expeditionTarget) {
      const p = state.expeditionTarget;
      const leftCount = Array.isArray(p.relics) ? p.relics.length : (p.relicCount || 0);
      hudBottomEl.dataset.mode = 'remote';
      if (lockTitleEl) lockTitleEl.textContent = t('exiledPlanetTag', { id: p.planetId, count: leftCount });
      if (lockSubEl) lockSubEl.textContent = t('expeditionSub');
    } else if (state.gazingTarget) {
      const p = state.gazingTarget;
      hudBottomEl.dataset.mode = 'remote';
      if (lockTitleEl) lockTitleEl.textContent = t('activePlanetTag', { id: p.planetId });
      if (lockSubEl) lockSubEl.textContent = t('gazingSub');
    } else if (inGalaxy && FEATURE_FLAGS.ENABLE_REAL_STARFIELD) {
      hudBottomEl.dataset.mode = 'galaxy_stars';
      if (lockTitleEl) lockTitleEl.textContent = '';
      if (lockSubEl) lockSubEl.textContent = '';
      if (skyReturnLabelEl) skyReturnLabelEl.textContent = t('beaconReturnHomeSky');
    } else {
      hudBottomEl.dataset.mode = 'home';
      if (lockTitleEl) lockTitleEl.textContent = '';
      if (lockSubEl) lockSubEl.textContent = '';
    }
    refreshScaleLabelUI();
  }

  function hidePlanetLockDock() {
    state.focusedGalaxyPlanet = null;
    syncDockMode();
  }

  function showPlanetLockDock(planet) {
    if (!planet || !hudBottomEl) return;
    state.focusedGalaxyPlanet = planet;
    hudBottomEl.style.display = 'flex';
    syncDockMode();
    wakeHud();
  }

  function dismissRelicSlip(restoreDock = true) {
    if (relicSlipCardEl) relicSlipCardEl.style.display = 'none';
    if (restoreDock && hudBottomEl) hudBottomEl.style.display = 'flex';
  }

  let _lastInGalaxy = null;
  function refreshScaleLabelUI() {
    const inGalaxy = state.targetScaleLog < -1.15;
    document.body.classList.toggle('in-galaxy', inGalaxy);
    const purePreview = inGalaxy && !state.focusedGalaxyPlanet && !state.expeditionTarget && !state.gazingTarget;
    document.body.classList.toggle('galaxy-pure-preview', purePreview);
    if (viewPresetBarEl) {
      viewPresetBarEl.style.display = purePreview ? 'flex' : 'none';
    }
    if (_lastInGalaxy !== null && _lastInGalaxy !== inGalaxy) {
      _lastInGalaxy = inGalaxy;
      syncDockMode();
    } else {
      _lastInGalaxy = inGalaxy;
    }
  }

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
    const renderer = getRenderer();
    renderer?.setGalaxyPlanets(incoming, getHomeSeed(), getPlanetId());
    galaxyPlanetsCache = (renderer?.galaxyNodes || []).map((n) => n.planet);
    if (state.focusedGalaxyPlanet) {
      const matched = galaxyPlanetsCache.find((p) => Number(p.seed) === Number(state.focusedGalaxyPlanet.seed));
      if (matched) state.focusedGalaxyPlanet = matched;
    }
  }

  async function onRelicTap(relic) {
    if (!state.expeditionTarget) return;
    audio.playChime(660);
    const res = await api.claimRelic(state.expeditionTarget.planetId, relic.id, getPlanetId(), clientId);
    const claimed = res.relic || relic;
    state.expeditionTarget.relics = (state.expeditionTarget.relics || []).filter((r) => r.id !== relic.id);
    getRenderer()?.setRelics(state.expeditionTarget.relics);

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
    setLastClaimedRelic(claimed);
    archive.relics = archive.relics.slice(0, 60);
    saveArchive();
    syncDockMode();
    refreshGalaxyOverview();

    if (relicSlipCardEl) {
      document.getElementById('relicNameLive').textContent = getLocalizedRelicName(claimed, getLang());
      document.getElementById('relicSlipFrom').textContent = t('relicFrom', { id: state.expeditionTarget.planetId });
      document.getElementById('relicSlipNote').textContent = getLang() === 'en' ? `“${claimed.note}”` : `「${claimed.note}」`;
      if (hudBottomEl) hudBottomEl.style.display = 'none';
      relicSlipCardEl.style.display = 'block';
      trackFunnelEvent('claim_relic');
      wakeHud();
    }
  }

  function returnToHomeMountain(withToastKey = 'toastWarpBack') {
    cancelPendingWarp();
    dismissRelicSlip(false);
    const homeSeed = getHomeSeed();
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
    refreshIdentityUI();
    updateSeasonUI();
    refreshScaleLabelUI();
    syncDockMode();
    const renderer = getRenderer();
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
    dismissRelicSlip(false);
    const homeSeed = getHomeSeed();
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

    const renderer = getRenderer();
    if (planet.isHome || targetSeed === Number(homeSeed)) {
      state.expeditionTarget = null;
      state.gazingTarget = null;
      state.currentSeed = homeSeed;
      refreshIdentityUI();
      updateSeasonUI();
      syncDockMode();
      renderer?.rebuildForSeed(homeSeed, []);
      renderer?.triggerEntryGlide();
      syncPlacedRelicsToMountain();
      loadVisitorStonesFor(homeSeed);
      showToast(t('toastReturnedHome'));
    } else if (planet.exiled) {
      state.expeditionTarget = planet;
      state.gazingTarget = null;
      state.currentSeed = targetSeed;
      const relicsToShow = (planet.relics && planet.relics.length)
        ? planet.relics
        : [{ id: `relic_fallback_${targetSeed}`, kind: 'amber_bottle', name: '琥珀星尘瓶', note: '若有人穿过光缝来到这里，请替我听一场秋风。' }];
      planet.relics = relicsToShow;
      refreshIdentityUI();
      updateSeasonUI();
      syncDockMode();
      renderer?.rebuildForSeed(targetSeed, relicsToShow);
      renderer?.triggerEntryGlide();
      syncPlacedRelicsToMountain();
      loadVisitorStonesFor(targetSeed);
      recordConstellationVisit(planet.planetId);
      trackFunnelEvent('warp_planet');
      showToast(t('toastWarpExiled', { id: planet.planetId }));
    } else {
      state.expeditionTarget = null;
      state.gazingTarget = planet;
      state.currentSeed = targetSeed;
      refreshIdentityUI();
      updateSeasonUI();
      syncDockMode();
      renderer?.rebuildForSeed(targetSeed, []);
      renderer?.triggerEntryGlide();
      syncPlacedRelicsToMountain();
      loadVisitorStonesFor(targetSeed);
      recordConstellationVisit(planet.planetId);
      showToast(t('toastViewTraveler', { id: planet.planetId }));
    }
  }

  function recordConstellationVisit(pid) {
    if (!pid) return;
    try {
      const prev = JSON.parse(localStorage.getItem('fushan_constellation_trail') || '[]');
      const next = [pid, ...prev.filter((id) => id !== pid)].slice(0, 16);
      localStorage.setItem('fushan_constellation_trail', JSON.stringify(next));
      const vis = localStorage.getItem('fushan_constellation_vis') !== '0';
      getRenderer()?.setConstellationTrail(next, vis);
    } catch {}
  }

  function enterPlanetFromGalaxy(planet, targetScale = 0.0) {
    if (!planet) return;
    const targetSeed = Number(planet.seed || 0);
    if (!targetSeed) return;
    cancelPendingWarp();
    audio.playWarpWhoosh();
    hidePlanetLockDock();
    if (hudBottomEl) hudBottomEl.style.display = 'flex';

    // 保持在星海层（panBlend=1, mountainVis=0）笔直冲向目标星球并开启虫洞，320ms 虫洞峰值处无缝落地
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
    if (Math.abs(clamped - prevSl) > 0.05) {
      localStorage.setItem('fushan_zoom_guide_done', '1');
      document.getElementById('zoomGuideHalo')?.classList.remove('active');
    }
    if (clamped < -1.45) trackFunnelEvent('enter_galaxy');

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

    // 3) 大幅拉远离开星海层（< -3.65）时自动收起单星锁定条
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

  function syncGalaxyLabels() {
    const renderer = getRenderer();
    if (!renderer) return;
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

  // 星海标签点击监听（在 window pointerup 结算，防止标签漂移丢点击）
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

  function returnToGalaxyFromRemote() {
    cancelPendingWarp();
    dismissRelicSlip(false);
    const curPlanet = state.expeditionTarget || state.gazingTarget;
    const node = curPlanet
      ? galaxyPlanetsCache.find((p) => Number(p.seed) === Number(curPlanet.seed))
      : null;
    state.expeditionTarget = null;
    state.gazingTarget = null;
    state.focusedGalaxyPlanet = null;
    if (node) {
      state.panX = node.x || 0;
      state.panY = node.y || 0;
      state.panZ = node.z || 0;
      state.targetPanX = node.x || 0;
      state.targetPanY = node.y || 0;
      state.targetPanZ = node.z || 0;
    }
    state.targetScaleLog = -2.25;
    state.targetPitch = 0.54;
    audio.playChime(480);
    refreshIdentityUI();
    updateSeasonUI();
    refreshScaleLabelUI();
    syncDockMode();
  }

  // 锁定条 & 返程按钮 & 星海视角预设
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
  document.getElementById('returnHomeBtn').onclick = () => returnToHomeMountain('toastWarpBack');
  const returnGalaxyBtn = document.getElementById('returnGalaxyBtn');
  if (returnGalaxyBtn) returnGalaxyBtn.onclick = returnToGalaxyFromRemote;

  const relicSlipCloseBtn = document.getElementById('relicSlipCloseBtn');
  if (relicSlipCloseBtn) relicSlipCloseBtn.onclick = () => { dismissRelicSlip(true); wakeHud(); };
  const relicSlipArchiveBtn = document.getElementById('relicSlipArchiveBtn');
  if (relicSlipArchiveBtn) {
    relicSlipArchiveBtn.onclick = () => {
      dismissRelicSlip(true);
      openArchiveDrawer?.();
    };
  }

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('[data-preset]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const p = btn.dataset.preset;
      if (p === 'top') state.targetPitch = 1.42;
      else if (p === 'edge') state.targetPitch = 0.04;
      else state.targetPitch = 0.54;
      audio.playChime(480);
    };
  });

  const galaxySpinBtnEl = document.getElementById('galaxySpinBtn');
  if (galaxySpinBtnEl) {
    galaxySpinBtnEl.onclick = (e) => {
      state.galaxyAutoSpin = !state.galaxyAutoSpin;
      e.currentTarget.classList.toggle('active', state.galaxyAutoSpin);
    };
  }

  refreshScaleLabelUI();

  return {
    onRelicTap,
    onGalaxyPlanetTap,
    cancelPendingWarp,
    returnToHomeMountain,
    landOnPlanet,
    enterPlanetFromGalaxy,
    hidePlanetLockDock,
    setScaleLog,
    refreshScaleLabelUI,
    syncDockMode,
    dismissRelicSlip,
    refreshGalaxyOverview,
    syncGalaxyLabels,
    hasPendingWarp: () => Boolean(pendingWarpTimer)
  };
}
