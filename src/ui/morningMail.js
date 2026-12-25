import { getRealCelestialInfo } from '../engine/celestial.js';
import { getLang, t } from '../i18n/index.js';
import { dissolveElementToStars } from './starDissolve.js';

export function createMorningMailUI(deps) {
  const {
    api,
    audio,
    hudBottomEl,
    escapeHtml,
    getRenderer,
    getHomeSeed,
    getPlanetId,
    closeAllInlineDocks,
    closeDrawer,
    showToast,
    wakeHud
  } = deps;

  const pillBtn = document.getElementById('morningMailBtn');
  const cardEl = document.getElementById('morningMailCard');
  const listEl = document.getElementById('morningMailList');
  const readBtn = document.getElementById('morningMailReadBtn');
  const starPlaqueEl = document.getElementById('starPlaque');

  let pendingMail = { echoes: [], visitors: [], twinPulses: [], diary: '', now: 0 };

  function totalCount() {
    return (pendingMail.echoes?.length || 0)
      + (pendingMail.visitors?.length || 0)
      + (pendingMail.twinPulses?.length || 0)
      + (pendingMail.diary ? 1 : 0);
  }

  function updatePill() {
    const n = totalCount();
    if (pillBtn) {
      pillBtn.style.display = n > 0 ? 'inline-flex' : 'none';
      pillBtn.textContent = t('morningMailPill', { n });
    }
    starPlaqueEl?.classList.toggle('has-mail', n > 0);
  }

  function renderMailList() {
    if (!listEl) return;
    const rows = [];

    if (pendingMail.diary) {
      rows.push(`<div class="mail-row"><span class="mail-dot">☾</span><span style="color:var(--gold)">${escapeHtml(pendingMail.diary)}</span></div>`);
    }

    for (const e of pendingMail.echoes || []) {
      const snippet = e.preview ? ` · 「${escapeHtml(e.preview)}」` : '';
      rows.push(`<div class="mail-row"><span class="mail-dot">✦</span><span>${escapeHtml(t('morningMailEcho'))}${snippet}</span></div>`);
    }

    for (const v of pendingMail.visitors || []) {
      rows.push(`<div class="mail-row"><span class="mail-dot">◈</span><span>${escapeHtml(t('morningMailVisit', { id: v.fromPlanetId }))}</span></div>`);
    }

    function formatAgo(ts) {
      const diffMin = Math.max(0, Math.floor((Date.now() - Number(ts || 0)) / 60000));
      if (diffMin < 2) return t('timeAgoJustNow');
      if (diffMin < 60) return t('timeAgoMins', { n: diffMin });
      return t('timeAgoHours', { n: Math.floor(diffMin / 60) });
    }

    (pendingMail.twinPulses || []).forEach((p, idx) => {
      const msg = p.type === 'guqin'
        ? t('morningMailTwinGuqin', { id: p.fromPlanetId })
        : t('morningMailTwinMeteor', { id: p.fromPlanetId });
      const ago = p.at ? `<span class="muted">(${escapeHtml(formatAgo(p.at))})</span> ` : '';
      const noteHtml = p.note ? ` <span style="color:var(--gold)">「${escapeHtml(p.note)}」</span>` : '';
      rows.push(`
        <div class="mail-row">
          <span class="mail-dot">✧</span>
          <span style="flex:1">${ago}${escapeHtml(msg)}${noteHtml}</span>
          <button class="btn small glass mail-replay-btn" data-idx="${idx}" type="button">${escapeHtml(t('morningMailReplayBtn'))}</button>
        </div>
      `);
    });

    listEl.innerHTML = rows.join('');
    listEl.querySelectorAll('.mail-replay-btn').forEach((btn) => {
      btn.onclick = () => {
        const pulse = pendingMail.twinPulses[Number(btn.dataset.idx)];
        if (!pulse) return;
        if (pulse.type === 'guqin') {
          audio.playGuqinChord();
          showToast(t('toastTwinGuqinRecv', { id: pulse.fromPlanetId }));
        } else {
          audio.playChime(587);
          getRenderer()?.spawnMeteorShower();
          showToast(t('toastTwinMeteorRecv', { id: pulse.fromPlanetId }));
        }
      };
    });
  }

  function openMorningMail() {
    if (totalCount() === 0 || !cardEl) return;
    closeDrawer?.();
    closeAllInlineDocks?.();
    renderMailList();
    if (hudBottomEl) hudBottomEl.style.display = 'none';
    cardEl.style.display = 'block';
    audio.playChime(528);
    wakeHud();
  }

  function closeMorningMail(markRead = true) {
    if (cardEl && cardEl.style.display !== 'none') {
      dissolveElementToStars(cardEl, { style: 'card' });
    }
    if (cardEl) cardEl.style.display = 'none';
    if (hudBottomEl) hudBottomEl.style.display = 'flex';
    if (markRead) {
      const ts = Math.max(Date.now(), Number(pendingMail.now || 0));
      localStorage.setItem('fushan_last_inbox_at', String(ts));
      localStorage.setItem('fushan_diary_day', new Date().toISOString().slice(0, 10));
      pendingMail = { echoes: [], visitors: [], twinPulses: [], diary: '', now: ts };
      updatePill();
    }
    wakeHud();
  }

  async function checkMorningMail() {
    const lastAt = Number(localStorage.getItem('fushan_last_inbox_at') || 0);
    if (!lastAt) {
      localStorage.setItem('fushan_last_inbox_at', String(Date.now()));
      return;
    }
    const twinSeed = localStorage.getItem('fushan_twin_code') || '';
    const res = await api.getInbox({
      planetId: getPlanetId(),
      seed: getHomeSeed(),
      twinSeed,
      since: lastAt
    });
    if (!res?.ok) return;
    const todayKey = new Date().toISOString().slice(0, 10);
    const diarySeenDay = localStorage.getItem('fushan_diary_day') || '';
    let diary = '';
    if (diarySeenDay !== todayKey) {
      const compId = localStorage.getItem('fushan_companion') || 'traveler';
      const cel = getRealCelestialInfo(new Date(), getLang());
      diary = t(`diary_${compId}`, { term: cel.termName, moon: cel.moonName });
    }

    pendingMail = {
      echoes: Array.isArray(res.echoes) ? res.echoes : [],
      visitors: Array.isArray(res.visitors) ? res.visitors : [],
      twinPulses: Array.isArray(res.twinPulses) ? res.twinPulses : [],
      diary,
      now: Number(res.now || Date.now())
    };
    const latestTwin = pendingMail.twinPulses[0];
    if (latestTwin) {
      getRenderer()?.setPendingTwinStar(latestTwin);
    }
    updatePill();
  }

  if (pillBtn) {
    pillBtn.onclick = (e) => {
      e.stopPropagation();
      openMorningMail();
    };
  }
  if (readBtn) {
    readBtn.onclick = () => closeMorningMail(true);
  }

  return {
    checkMorningMail,
    openMorningMail,
    closeMorningMail,
    refreshLabels: () => {
      updatePill();
      if (cardEl?.style.display !== 'none') renderMailList();
    }
  };
}
