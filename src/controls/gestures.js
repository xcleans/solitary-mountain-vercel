import { t } from '../i18n/index.js';

export function createGestureController(deps) {
  const {
    container,
    state,
    audio,
    hudBottomEl,
    getRenderer,
    isGenesisOpen,
    updateSeasonUI,
    hasPendingWarp,
    syncGalaxyLabels,
    hidePlanetLockDock,
    setScaleLog,
    enterPlanetFromGalaxy,
    returnToHomeMountain,
    toggleFoldRift,
    showToast
  } = deps;

  const pointers = new Map();
  const keysDown = new Set();
  let labelFrame = 0;

  let lastPinchDist = 0;
  let lastPinchCenter = null;
  let downPos = null;
  let isRightPanning = false;
  let isSculpting = false;
  let isBuilding = false;
  let lastTapTs = 0;
  let pinchCooldownUntil = 0;
  let keySeq = '';

  function isTypingInField() {
    const tag = document.activeElement?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  function stepSimulation(dt = 0.016) {
    const step = Math.min(2.5, Math.max(0.25, dt / 0.016));
    const pendingWarp = hasPendingWarp();
    state.time += dt;
    state.scaleLog += (state.targetScaleLog - state.scaleLog) * Math.min(1, 0.11 * step);

    // 记忆时间机平滑倒流至目标星历天数，或全景逆熵模式缓慢倒转 28 天星历
    if (state.memoryRewindTarget !== null) {
      const diff = state.memoryRewindTarget - state.day;
      if (Math.abs(diff) > 0.06) {
        state.day += diff * Math.min(1, 0.08 * step);
        if (labelFrame % 6 === 0) updateSeasonUI();
      } else {
        state.day = state.memoryRewindTarget;
        state.memoryRewindTarget = null;
        updateSeasonUI();
      }
    } else if (state.reverseEntropy) {
      state.day -= 0.014 * step;
      if (state.day < 1) state.day += 28;
      if (labelFrame % 16 === 0) updateSeasonUI();
    }

    if (state.scaleLog >= -1.05 && !state.focusedGalaxyPlanet && !pendingWarp) {
      const decay = Math.pow(0.88, step);
      state.targetPanX *= decay;
      state.targetPanY *= decay;
      state.targetPanZ *= decay;
    }
    const panLerp = Math.min(1, (pendingWarp ? 0.24 : 0.14) * step);
    state.panX += (state.targetPanX - state.panX) * panLerp;
    state.panY += (state.targetPanY - state.panY) * panLerp;
    state.panZ += (state.targetPanZ - state.panZ) * panLerp;

    if (state.targetYaw !== null) {
      state.yaw += (state.targetYaw - state.yaw) * Math.min(1, 0.1 * step);
      if (Math.abs(state.targetYaw - state.yaw) < 0.002) state.targetYaw = null;
    }
    if (state.targetPitch !== null) {
      state.pitch += (state.targetPitch - state.pitch) * Math.min(1, 0.1 * step);
      if (Math.abs(state.targetPitch - state.pitch) < 0.002) state.targetPitch = null;
    }

    if (keysDown.size > 0 && !isTypingInField() && !document.getElementById('modalMask').classList.contains('open') && !isGenesisOpen()) {
      if (keysDown.has('e') || keysDown.has('=')) setScaleLog(state.targetScaleLog + 0.028 * step);
      if (keysDown.has('q') || keysDown.has('-')) setScaleLog(state.targetScaleLog - 0.028 * step);
      if (state.scaleLog < -1.35) {
        const panSpeed = 0.24 * Math.exp(-Math.min(0, state.scaleLog) * 0.94) * step;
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
        if (keysDown.has('a') || keysDown.has('arrowleft')) state.yaw -= 0.025 * step;
        if (keysDown.has('d') || keysDown.has('arrowright')) state.yaw += 0.025 * step;
        if (keysDown.has('w') || keysDown.has('arrowup')) state.pitch = Math.min(1.42, state.pitch + 0.02 * step);
        if (keysDown.has('s') || keysDown.has('arrowdown')) state.pitch = Math.max(-0.5, state.pitch - 0.02 * step);
      }
    }

    if (pointers.size === 0) {
      const canSpin = state.scaleLog > -1.15 ? state.autoOrbit : state.galaxyAutoSpin;
      if (canSpin) {
        const baseSpin = state.scaleLog > -1.15
          ? (state.reverseEntropy ? -0.0018 : 0.0015)
          : (state.reverseEntropy ? -0.0011 : 0.0009);
        state.yaw += state.velYaw * step;
        state.velYaw = state.velYaw * Math.pow(0.95, step) + baseSpin * (1 - Math.pow(0.95, step));
      } else {
        state.yaw += state.velYaw * step;
        state.velYaw *= Math.pow(0.9, step);
      }
    }
    if (state.wormholeFlash > 0) state.wormholeFlash = Math.max(0, state.wormholeFlash - 0.025 * step);

    if (++labelFrame % 2 === 0) {
      syncGalaxyLabels();
    }
  }

  // 阻止 iOS Safari / 移动端浏览器级双指缩放、长按复制与系统菜单干扰 3D 与 HUD 手势
  const isAllowNativeSelect = (target) => Boolean(
    target instanceof Element &&
    target.closest('input, textarea, [contenteditable="true"], .allow-select, .card-preview-stage img')
  );
  document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('contextmenu', (e) => {
    if (!isAllowNativeSelect(e.target)) e.preventDefault();
  });
  document.addEventListener('selectstart', (e) => {
    if (!isAllowNativeSelect(e.target)) e.preventDefault();
  });
  document.addEventListener('dragstart', (e) => {
    if (!isAllowNativeSelect(e.target)) e.preventDefault();
  });
  container.addEventListener('contextmenu', (e) => e.preventDefault());

  function applyScreenAlignedPan(dx, dy) {
    const panFactor = 0.018 * Math.exp(-state.scaleLog * 0.94);
    const cy = Math.cos(state.yaw);
    const sy = Math.sin(state.yaw);
    const tiltFactor = Math.max(0.45, Math.min(1.35, Math.sin(Math.max(0.35, state.pitch)) * 1.15));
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
      const r = getRenderer();
      if (!isRightPanning && r?.getSculptMode?.() !== 'off' && state.scaleLog > -0.75) {
        if (r.handleSculptPointerDown?.(e.clientX, e.clientY)) {
          isSculpting = true;
          isBuilding = false;
          downPos = null;
          state.velYaw = 0;
          return;
        }
      }
      if (!isRightPanning && r?.getBuilderMode?.() !== 'off' && state.scaleLog > -0.75) {
        if (r.handleBuilderPointerDown?.(e.clientX, e.clientY)) {
          isBuilding = true;
          isSculpting = false;
          downPos = null;
          state.velYaw = 0;
          return;
        }
      }
      isSculpting = false;
      isBuilding = false;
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
    // 悬停或轻划底部垂落地脉光丝 → 抚弦成音（五声音阶古琴）
    if (pointers.size <= 1) {
      getRenderer()?.handlePointerHover?.(e.clientX, e.clientY);
    }
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    const curr = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, curr);

    if (pointers.size === 1) {
      if (isSculpting) {
        getRenderer()?.handleSculptPointerMove?.(e.clientX, e.clientY);
        return;
      }
      if (isBuilding) {
        getRenderer()?.handleBuilderPointerMove?.(e.clientX, e.clientY);
        return;
      }
      if (Date.now() < pinchCooldownUntil) return;
      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      const rImm = getRenderer();
      if (rImm?.isStargazeActive?.()) {
        rImm.panStargaze(-dx * 0.0046, dy * 0.0042);
        return;
      }
      if (rImm?.isIslandImmersionActive?.()) {
        rImm.panIslandImmersion(-dx * 0.0055, -dy * 0.0046);
        return;
      }
      if ((isRightPanning || e.shiftKey) && state.scaleLog < -1.15) {
        applyScreenAlignedPan(dx, dy);
      } else {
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
        const deltaLog = Math.log(ratio) * 0.85;
        if (getRenderer()?.isStargazeActive?.()) {
          getRenderer().zoomStargazeFov((1 - ratio) * 44);
        } else if (getRenderer()?.isIslandImmersionActive?.() && deltaLog < -0.06) {
          getRenderer()?.exitIslandImmersion?.();
        } else {
          setScaleLog(state.targetScaleLog + deltaLog);
        }
      }
      if (lastPinchCenter && state.scaleLog < -1.15) {
        applyScreenAlignedPan(center.x - lastPinchCenter.x, center.y - lastPinchCenter.y);
      }
      lastPinchDist = dist;
      lastPinchCenter = center;
    }
  });

  function endPointer(e) {
    if (isSculpting) {
      isSculpting = false;
      getRenderer()?.handleSculptPointerUp?.();
      pointers.delete(e.pointerId);
      downPos = null;
      return;
    }
    if (isBuilding) {
      isBuilding = false;
      getRenderer()?.handleBuilderPointerUp?.();
      pointers.delete(e.pointerId);
      downPos = null;
      return;
    }
    const wasTwo = pointers.size >= 2;
    if (pointers.size === 1 && downPos && Date.now() >= pinchCooldownUntil && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) < 10) {
      const now = Date.now();
      const isDouble = now - lastTapTs < 320;
      lastTapTs = now;
      const hit = getRenderer()?.handleTap(e.clientX, e.clientY, isDouble);
      if (!hit && state.scaleLog <= -0.75 && state.focusedGalaxyPlanet) {
        hidePlanetLockDock();
      }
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
  container.addEventListener('pointerleave', () => {
    getRenderer()?.clearPointerHover?.();
  });

  window.addEventListener('wheel', (e) => {
    if (document.getElementById('modalMask').classList.contains('open') || isGenesisOpen() || e.target?.closest?.('#starDrawer')) return;
    e.preventDefault();
    if (getRenderer()?.isStargazeActive?.()) {
      const fovDelta = e.ctrlKey ? e.deltaY * 0.09 : Math.sign(e.deltaY) * 3.2;
      getRenderer().zoomStargazeFov(fovDelta);
      return;
    }
    const delta = e.ctrlKey ? -e.deltaY * 0.009 : -Math.sign(e.deltaY) * 0.11;
    if (getRenderer()?.isIslandImmersionActive?.() && delta < -0.08) {
      getRenderer()?.exitIslandImmersion?.();
      return;
    }
    setScaleLog(state.targetScaleLog + delta);
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    if (isTypingInField() || document.getElementById('modalMask').classList.contains('open') || isGenesisOpen()) return;
    const k = e.key.toLowerCase();
    keysDown.add(k);
    if (e.key === '+' || e.key === '=') setScaleLog(state.targetScaleLog + 0.22);
    else if (e.key === '-') setScaleLog(state.targetScaleLog - 0.22);
    else if (e.key === 'Enter' && state.focusedGalaxyPlanet) {
      const target = state.focusedGalaxyPlanet;
      hidePlanetLockDock();
      hudBottomEl.style.display = 'flex';
      enterPlanetFromGalaxy(target, 0.0);
    } else if (e.key === 'Escape' && getRenderer()?.isStargazeActive?.()) {
      getRenderer()?.exitStargazeMode?.();
    } else if (e.key === 'Escape' && getRenderer()?.isIslandImmersionActive?.()) {
      getRenderer()?.exitIslandImmersion?.();
    } else if (e.key === '0') {
      if (getRenderer()?.isStargazeActive?.()) {
        getRenderer()?.exitStargazeMode?.();
      } else if (getRenderer()?.isIslandImmersionActive?.()) {
        getRenderer()?.exitIslandImmersion?.();
      } else if (state.expeditionTarget || state.gazingTarget) {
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
      getRenderer()?.spawnMeteorShower();
      audio.playChime(587);
      showToast(t('toastMeteor'));
    }
  });
  window.addEventListener('keyup', (e) => keysDown.delete(e.key.toLowerCase()));

  return { stepSimulation };
}
