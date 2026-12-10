import { t } from '../i18n/index.js';

const BREATH_PERIOD = 12;
const RING_CIRCUMFERENCE = 2 * Math.PI * 16; // r = 16

export function createFocusBreathUI(deps) {
  const {
    state,
    archive,
    saveArchive,
    audio,
    hudBottomEl,
    getRenderer,
    setScaleLog,
    closeDrawer,
    closeAllInlineDocks,
    showToast,
    wakeHud
  } = deps;

  const barEl = document.getElementById('focusBreathBar');
  const phaseEl = document.getElementById('focusBreathPhase');
  const timerEl = document.getElementById('focusBreathTimer');
  const ringEl = document.getElementById('focusRingProgress');
  const stopBtn = document.getElementById('focusStopBtn');

  let active = false;
  let totalSec = 0;
  let endAt = 0;
  let durationMin = 0;
  let ticker = 0;

  function formatMMSS(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  function getBreathPhaseKey(timeSec) {
    const phase = ((timeSec % BREATH_PERIOD) + BREATH_PERIOD) % BREATH_PERIOD;
    if (phase < 4) return 'breathInhale';
    if (phase < 5) return 'breathHold';
    if (phase < 11) return 'breathExhale';
    return 'breathRest';
  }

  function updateDisplay() {
    if (!active) return;
    const remSec = Math.max(0, (endAt - Date.now()) / 1000);
    const pct = totalSec > 0 ? Math.min(1, Math.max(0, 1 - remSec / totalSec)) : 1;
    if (timerEl) timerEl.textContent = formatMMSS(remSec);
    if (phaseEl) phaseEl.textContent = t(getBreathPhaseKey(state.time));
    if (ringEl) {
      ringEl.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
      ringEl.style.strokeDashoffset = `${RING_CIRCUMFERENCE * (1 - pct)}`;
    }
    if (remSec <= 0) {
      stopFocus(true);
    }
  }

  function stopFocus(completed = false) {
    if (!active) return;
    active = false;
    state.focusActive = false;
    clearInterval(ticker);
    ticker = 0;
    document.body.classList.remove('focus-mode');
    if (barEl) barEl.style.display = 'none';
    if (hudBottomEl) hudBottomEl.style.display = 'flex';

    if (completed) {
      audio.playGuqinChord();
      getRenderer()?.spawnMeteorShower();
      if (!Array.isArray(archive.dewdrops)) archive.dewdrops = [];
      archive.dewdrops.unshift({ minutes: durationMin, at: Date.now() });
      archive.dewdrops = archive.dewdrops.slice(0, 120);
      archive.focusMinutes = Number(archive.focusMinutes || 0) + durationMin;
      saveArchive();
      showToast(t('toastFocusDone'));
    }
    wakeHud();
  }

  function startFocus(minutes = 5) {
    const mins = Math.max(1, Math.min(60, Number(minutes) || 5));
    if (state.targetScaleLog < -0.35) {
      state.targetPanX = 0;
      state.targetPanZ = 0;
      setScaleLog(0);
    }
    closeDrawer?.();
    closeAllInlineDocks?.();
    active = true;
    state.focusActive = true;
    durationMin = mins;
    totalSec = mins * 60;
    endAt = Date.now() + totalSec * 1000;

    document.body.classList.add('focus-mode');
    if (hudBottomEl) hudBottomEl.style.display = 'none';
    if (barEl) barEl.style.display = 'flex';
    audio.unlock();
    audio.playChime(440);
    showToast(t('toastFocusStart', { m: mins }));

    updateDisplay();
    clearInterval(ticker);
    ticker = setInterval(updateDisplay, 250);
  }

  if (stopBtn) {
    stopBtn.onclick = () => stopFocus(false);
  }

  return {
    startFocus,
    stopFocus,
    isFocusActive: () => active,
    refreshLabels: () => { if (active) updateDisplay(); }
  };
}
