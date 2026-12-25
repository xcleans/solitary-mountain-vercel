import { trackFunnelEvent } from '../api/analytics.js';
import { getSeasonProfile } from '../engine/seasons.js';
import { getLang, t } from '../i18n/index.js';
import { isCollectorUnlocked } from './collector.js';
import { dissolveElementToStars } from './starDissolve.js';

const DANDELION_HOLD_MS = 800;

export function createRitualsUI(deps) {
  const {
    state,
    archive,
    saveArchive,
    api,
    audio,
    clientId,
    hudBottomEl,
    getRenderer,
    getHomeSeed,
    getPlanetId,
    getMomentSnapshot,
    getLocalizedSeasonName,
    getLocalizedWeatherLabel,
    isTestPasscode,
    setTestEntryUnlocked,
    openSettingsModal,
    hidePlanetLockDock,
    setScaleLog,
    loadVisitorStonesFor,
    exportOracleSignCard,
    exportTwinInviteCard,
    showToast,
    wakeHud
  } = deps;

  const lanternDockEl = document.getElementById('lanternDock');
  const lanternInputEl = document.getElementById('lanternInlineInput');
  const lanternReplyCard = document.getElementById('lanternReplyCard');
  const twinDockEl = document.getElementById('twinDock');
  const twinInputEl = document.getElementById('twinInlineInput');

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
  let lastReceivedLantern = null;
  let lastTwinPulseAt = Number(localStorage.getItem('fushan_last_twin_at') || 0);

  function updateInlineHoldLabel() {
    if (dandelionHolding) return;
    const hasText = dandelionInputEl.value.trim().length > 0;
    dandelionHoldText.textContent = hasText ? t('dandelionHoldText') : t('dandelionHoldSilent');
  }
  dandelionInputEl.addEventListener('input', updateInlineHoldLabel);

  function closeDandelionInline() {
    dandelionHolding = false;
    cancelAnimationFrame(dandelionHoldRaf);
    if (dandelionDockEl.style.display !== 'none') dissolveElementToStars(dandelionDockEl, { style: 'card' });
    if (dandelionReplyCard.style.display !== 'none') dissolveElementToStars(dandelionReplyCard, { style: 'card' });
    dandelionDockEl.style.display = 'none';
    dandelionListenHint.style.display = 'none';
    dandelionReplyCard.style.display = 'none';
    hudBottomEl.style.display = 'flex';
    dandelionHoldFill.style.width = '0%';
    dandelionHoldBtn.classList.remove('holding');
    getRenderer()?.setDandelionState('idle');
    dandelionLocked = false;
    wakeHud();
  }

  function closeAllInlineDocks() {
    if (lanternDockEl.style.display !== 'none') dissolveElementToStars(lanternDockEl, { style: 'card' });
    if (lanternReplyCard.style.display !== 'none') dissolveElementToStars(lanternReplyCard, { style: 'card' });
    if (twinDockEl.style.display !== 'none') dissolveElementToStars(twinDockEl, { style: 'card' });
    lanternDockEl.style.display = 'none';
    lanternReplyCard.style.display = 'none';
    twinDockEl.style.display = 'none';
    const mrb = document.getElementById('memoryRewindBanner');
    if (mrb && mrb.style.display !== 'none') {
      dissolveElementToStars(mrb, { style: 'card' });
      mrb.style.display = 'none';
      state.memoryRewindTarget = null;
      state.reverseEntropy = false;
    }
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
    dissolveElementToStars(lanternDockEl, { style: 'ascend' });
    lanternDockEl.style.display = 'none';
    audio.playChime(528);
    getRenderer()?.spawnLantern();
    const res = await api.exchangeLantern(getPlanetId(), text, clientId);
    trackFunnelEvent('send_lantern');
    await new Promise((r) => setTimeout(r, 950));
    if (res.received) {
      const entry = {
        id: res.received.id || '',
        fromPlanetId: res.received.fromPlanetId,
        text: res.received.text,
        echoed: false,
        ...getMomentSnapshot(),
        at: Date.now()
      };
      lastReceivedLantern = entry;
      archive.lanterns.unshift(entry);
      archive.lanterns = archive.lanterns.slice(0, 60);
      saveArchive();
      document.getElementById('lanternReplyFrom').textContent = t('archiveLanternFrom', { id: res.received.fromPlanetId });
      document.getElementById('lanternReplyText').textContent = getLang() === 'en' ? `“${res.received.text}”` : `「${res.received.text}」`;
      const echoBtn = document.getElementById('lanternEchoBtn');
      if (echoBtn) {
        echoBtn.disabled = false;
        echoBtn.classList.add('active');
        echoBtn.textContent = t('lanternEchoBtn');
      }
      lanternReplyCard.style.display = 'block';
      audio.playChime(659.25);
    } else {
      showToast(t('lanternReleased'));
      closeAllInlineDocks();
    }
  };

  const lanternEchoBtn = document.getElementById('lanternEchoBtn');
  if (lanternEchoBtn) {
    lanternEchoBtn.onclick = async () => {
      if (!lastReceivedLantern || lastReceivedLantern.echoed) return;
      lastReceivedLantern.echoed = true;
      lanternEchoBtn.disabled = true;
      lanternEchoBtn.textContent = t('lanternEchoedBtn');
      audio.playChime(587);
      saveArchive();
      await api.echoLantern({
        toPlanetId: lastReceivedLantern.fromPlanetId,
        fromPlanetId: getPlanetId(),
        lanternId: lastReceivedLantern.id || '',
        preview: String(lastReceivedLantern.text || '').slice(0, 28)
      });
      // 记录 24 小时星海微光共鸣连线
      try {
        const nowTs = Date.now();
        const prev = JSON.parse(localStorage.getItem('fushan_resonance_links') || '[]');
        const next = [
          { planetId: lastReceivedLantern.fromPlanetId, at: nowTs },
          ...prev.filter((x) => x && x.planetId !== lastReceivedLantern.fromPlanetId && nowTs - Number(x.at || 0) < 24 * 3600 * 1000)
        ].slice(0, 12);
        localStorage.setItem('fushan_resonance_links', JSON.stringify(next));
        getRenderer()?.setResonanceLinks(next.map((x) => x.planetId));
      } catch {}
      showToast(t('toastLanternEchoed'));
    };
  }

  let nightTalkHistory = [];

  function openDandelionInline(keepHistory = false) {
    if (!keepHistory) nightTalkHistory = [];
    if (state.targetScaleLog < -0.35) {
      state.targetPanX = 0;
      state.targetPanZ = 0;
      setScaleLog(0);
    }
    closeAllInlineDocks();
    dandelionLocked = false;
    dandelionReplyCard.style.display = 'none';
    dandelionListenHint.style.display = 'none';
    hudBottomEl.style.display = 'none';
    dandelionInputEl.value = '';
    dandelionHoldFill.style.width = '0%';
    updateInlineHoldLabel();
    dandelionDockEl.style.display = 'block';
    getRenderer()?.setDandelionState('ready');
    audio.playChime(440);
    wakeHud();
  }

  async function triggerInlineBlow() {
    if (dandelionLocked) return;
    const rawQ = dandelionInputEl.value.trim();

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

    dissolveElementToStars(dandelionDockEl, { style: 'ascend' });
    dandelionDockEl.style.display = 'none';
    dandelionListenHint.style.display = 'block';
    audio.playChime(620);
    getRenderer()?.launchDandelionSeeds();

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
        planetId: getPlanetId(),
        season: seasonName,
        weather: wLabel,
        lang: getLang(),
        history: nightTalkHistory.slice(-6),
        collector: isCollectorUnlocked()
      });
      trackFunnelEvent('ask_dandelion');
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
    nightTalkHistory.push({ role: 'user', text: displayQ }, { role: 'assistant', text: answer });
    nightTalkHistory = nightTalkHistory.slice(-6);
    archive.oracles.unshift({ question: displayQ, rawQuestion: rawQ, answer, source, ...getMomentSnapshot(), at: Date.now() });
    archive.oracles = archive.oracles.slice(0, 60);
    saveArchive();

    lastOracleExportPayload = { question: rawQ, answer, seasonName, weatherLabel: wLabel, source };

    audio.playChime(587);
    getRenderer()?.receiveDandelionReply(() => {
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
    getRenderer()?.setDandelionState('charging');
    audio.playChime(392);

    const step = (now) => {
      if (!dandelionHolding) return;
      const pct = Math.min(1, (now - dandelionHoldStart) / DANDELION_HOLD_MS);
      dandelionHoldFill.style.width = `${pct * 100}%`;
      getRenderer()?.setDandelionCharge(pct);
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
      getRenderer()?.setDandelionCharge(0);
      getRenderer()?.setDandelionState('ready');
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
  document.getElementById('dandelionDismissBtn').onclick = () => {
    nightTalkHistory = [];
    closeDandelionInline();
  };
  document.getElementById('dandelionAgainBtn').onclick = () => openDandelionInline(false);
  const dandelionContinueBtn = document.getElementById('dandelionContinueBtn');
  if (dandelionContinueBtn) {
    dandelionContinueBtn.onclick = () => {
      if (!isCollectorUnlocked()) {
        showToast(t('toastCollectorRequired'));
        openSettingsModal('key');
        return;
      }
      openDandelionInline(true);
      showToast(t('toastNightTalkMode', { turns: Math.floor(nightTalkHistory.length / 2) }));
    };
  }
  document.getElementById('dandelionExportBtn').onclick = () => {
    if (lastOracleExportPayload) exportOracleSignCard({ ...lastOracleExportPayload, theme: 'night' });
  };
  const paperExportBtn = document.getElementById('dandelionExportPaperBtn');
  if (paperExportBtn) {
    paperExportBtn.onclick = () => {
      if (lastOracleExportPayload) exportOracleSignCard({ ...lastOracleExportPayload, theme: 'paper' });
    };
  }
  document.getElementById('dandelionBtn').onclick = openDandelionInline;

  // ✨ 双生山暗号配对与双向同频共鸣
  function openTwinInline() {
    const savedCode = localStorage.getItem('fushan_twin_code') || `TWIN-${String(getHomeSeed()).slice(-4)}`;
    closeAllInlineDocks();
    hudBottomEl.style.display = 'none';
    twinInputEl.value = savedCode;
    twinDockEl.style.display = 'block';
    wakeHud();
  }

  function getInlineTwinCode() {
    const fallback = `TWIN-${String(getHomeSeed()).slice(-4)}`;
    const c = twinInputEl.value.trim() || fallback;
    localStorage.setItem('fushan_twin_code', c);
    return c;
  }

  document.getElementById('twinBtn').onclick = openTwinInline;
  document.getElementById('twinCloseBtn').onclick = closeAllInlineDocks;

  const twinNoteInputEl = document.getElementById('twinNoteInput');

  document.getElementById('twinMeteorInlineBtn').onclick = async () => {
    const code = getInlineTwinCode();
    const note = (twinNoteInputEl?.value || '').trim().slice(0, 15);
    if (twinNoteInputEl) twinNoteInputEl.value = '';
    closeAllInlineDocks();
    audio.playChime(587);
    getRenderer()?.spawnMeteorShower();
    const res = await api.sendTwinPulse({ twinSeed: code, planetId: getPlanetId(), type: 'meteor', note, clientId });
    if (res?.pulse?.at) {
      lastTwinPulseAt = res.pulse.at;
      localStorage.setItem('fushan_last_twin_at', String(lastTwinPulseAt));
    }
    showToast(t('toastTwinMeteorSent', { code }));
  };

  document.getElementById('twinGuqinInlineBtn').onclick = async () => {
    const code = getInlineTwinCode();
    const note = (twinNoteInputEl?.value || '').trim().slice(0, 15);
    if (twinNoteInputEl) twinNoteInputEl.value = '';
    closeAllInlineDocks();
    audio.playGuqinChord();
    const res = await api.sendTwinPulse({ twinSeed: code, planetId: getPlanetId(), type: 'guqin', note, clientId });
    if (res?.pulse?.at) {
      lastTwinPulseAt = res.pulse.at;
      localStorage.setItem('fushan_last_twin_at', String(lastTwinPulseAt));
    }
    showToast(t('toastTwinGuqinSent', { code }));
  };

  function buildTwinInviteUrl(code) {
    const base = `${location.origin}${location.pathname}`;
    return `${base}?twin=${encodeURIComponent(code)}&from=${encodeURIComponent(getPlanetId())}`;
  }

  const twinCopyLinkBtn = document.getElementById('twinCopyLinkBtn');
  if (twinCopyLinkBtn) {
    twinCopyLinkBtn.onclick = async () => {
      const code = getInlineTwinCode();
      const url = buildTwinInviteUrl(code);
      try {
        await navigator.clipboard.writeText(url);
        showToast(t('toastTwinLinkCopied', { code }));
      } catch {
        showToast(url);
      }
    };
  }

  const twinInviteCardBtn = document.getElementById('twinInviteCardBtn');
  if (twinInviteCardBtn) {
    twinInviteCardBtn.onclick = () => {
      const code = getInlineTwinCode();
      exportTwinInviteCard?.({
        twinCode: code,
        inviteUrl: buildTwinInviteUrl(code)
      });
    };
  }

  async function autoBindTwinFromUrl(twinCode, fromPlanetId = '') {
    const clean = String(twinCode || '').trim().slice(0, 32);
    if (!clean) return;
    localStorage.setItem('fushan_twin_code', clean);
    if (twinInputEl) twinInputEl.value = clean;
    audio.playChime(587);
    getRenderer()?.spawnMeteorShower();
    try {
      const res = await api.sendTwinPulse({ twinSeed: clean, planetId: getPlanetId(), type: 'meteor', clientId });
      if (res?.pulse?.at) {
        lastTwinPulseAt = res.pulse.at;
        localStorage.setItem('fushan_last_twin_at', String(lastTwinPulseAt));
      }
    } catch {}
    showToast(fromPlanetId
      ? t('toastTwinAutoBoundFrom', { id: fromPlanetId, code: clean })
      : t('toastTwinAutoBound', { code: clean }));
  }

  // Cloudflare Durable Objects WebSocket 实时星海（连通时自动暂停 4s/12s HTTP 轮询，大幅分担 Vercel 流量）
  let liveSince = Date.now();
  let meteorLock = 0;

  api.connectLiveSocket({
    clientId,
    planetId: getPlanetId(),
    seed: state.currentSeed,
    twinSeed: localStorage.getItem('fushan_twin_code') || '',
    onEvent: (event) => {
      if (document.hidden) return;
      if (event.type === 'lantern') {
        getRenderer()?.spawnLantern();
      } else if (event.type === 'meteor' && Date.now() - meteorLock > 8000) {
        meteorLock = Date.now();
        getRenderer()?.spawnMeteorShower();
      } else if (event.type === 'visit' && (String(event.seed) === String(state.currentSeed) || String(event.seed) === String(getHomeSeed()))) {
        loadVisitorStonesFor(Number(event.seed) || state.currentSeed);
      } else if (event.type === 'twin' && event.fromPlanetId !== getPlanetId()) {
        const noteSuffix = event.note ? ` · 「${event.note}」` : '';
        if (event.pulseType === 'guqin') {
          audio.playGuqinChord();
          showToast(t('toastTwinGuqinRecv', { id: event.fromPlanetId }) + noteSuffix);
        } else {
          audio.playChime(587);
          getRenderer()?.spawnMeteorShower();
          showToast(t('toastTwinMeteorRecv', { id: event.fromPlanetId }) + noteSuffix);
        }
      }
    }
  });

  // 双生山同频轮询 (12s，WebSocket 在线时自动跳过)
  setInterval(async () => {
    if (document.hidden || api.isSocketOpen()) return;
    const twinCode = localStorage.getItem('fushan_twin_code');
    if (!twinCode) return;
    const pulse = await api.pollTwinPulse(twinCode);
    if (pulse && pulse.at > lastTwinPulseAt && pulse.fromPlanetId !== getPlanetId()) {
      lastTwinPulseAt = pulse.at;
      localStorage.setItem('fushan_last_twin_at', String(lastTwinPulseAt));
      if (pulse.type === 'guqin') {
        audio.playGuqinChord();
        showToast(t('toastTwinGuqinRecv', { id: pulse.fromPlanetId }));
      } else {
        audio.playChime(587);
        getRenderer()?.spawnMeteorShower();
        showToast(t('toastTwinMeteorRecv', { id: pulse.fromPlanetId }));
      }
    }
  }, 12000);

  // 全服实时星海动态轮询 (4s，WebSocket 在线时自动跳过)
  setInterval(async () => {
    if (document.hidden || api.isSocketOpen()) return;
    const feed = await api.liveFeed(liveSince, clientId);
    liveSince = feed.now || Date.now();
    for (const event of feed.events || []) {
      if (event.type === 'lantern') getRenderer()?.spawnLantern();
      if (event.type === 'meteor' && Date.now() - meteorLock > 8000) {
        meteorLock = Date.now();
        getRenderer()?.spawnMeteorShower();
      }
      if (event.type === 'visit' && (String(event.seed) === String(state.currentSeed) || String(event.seed) === String(getHomeSeed()))) {
        loadVisitorStonesFor(Number(event.seed) || state.currentSeed);
      }
    }
  }, 4000);

  return {
    closeAllInlineDocks,
    openLanternInline,
    openDandelionInline,
    closeDandelionInline,
    openTwinInline,
    updateInlineHoldLabel,
    autoBindTwinFromUrl
  };
}
