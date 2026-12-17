import { getLocalizedRelicName } from '../engine/relics.js';
import { getSeasonProfile } from '../engine/seasons.js';
import { getLang, getLangMeta, t } from '../i18n/index.js';
import { isCollectorUnlocked } from './collector.js';

function getSeasonStripColors(dayVal) {
  const s = getSeasonProfile(Number(dayVal || 4));
  const c1 = '#' + s.topHex.toString(16).padStart(6, '0');
  const c2 = '#' + s.leyHex.toString(16).padStart(6, '0');
  return { c1, c2, season: s };
}

export function createArchiveUI(deps) {
  const {
    state,
    archive,
    saveArchive,
    audio,
    escapeHtml,
    hudBottomEl,
    getLocalizedSeasonName,
    updateSeasonUI,
    syncPlacedRelicsToMountain,
    setScaleLog,
    closeModal,
    closeDrawer,
    closeAllInlineDocks,
    exportLanternCard,
    exportOracleSignCard,
    exportMonthlyAlmanacCard,
    openCollectorTab,
    showToast,
    wakeHud
  } = deps;

  const memoryRewindBannerEl = document.getElementById('memoryRewindBanner');
  let preRewindSnapshot = null;

  function startMemoryRewind({ day, weather, daytime, quoteText, metaTitle }) {
    closeModal();
    closeDrawer?.();
    closeAllInlineDocks();
    if (state.targetScaleLog < -0.35) {
      state.targetPanX = 0;
      state.targetPanZ = 0;
      setScaleLog(0);
    }
    if (!preRewindSnapshot) {
      preRewindSnapshot = {
        day: state.day,
        weatherOverride: state.weatherOverride,
        timeOfDayOverride: state.timeOfDayOverride,
        reverseEntropy: state.reverseEntropy
      };
    }
    const targetDay = Number(day || state.day);
    state.reverseEntropy = true;
    if (weather) state.weatherOverride = weather;
    if (daytime) state.timeOfDayOverride = daytime;
    state.memoryRewindTarget = targetDay;
    updateSeasonUI();

    const targetSeason = getSeasonProfile(targetDay);
    document.getElementById('memoryRewindMeta').textContent = metaTitle || t('memoryRewindMeta', {
      day: Math.floor(targetDay),
      season: getLocalizedSeasonName(targetSeason)
    });
    document.getElementById('memoryRewindQuote').textContent = getLang() === 'en' ? `“${quoteText}”` : `「${quoteText}」`;
    hudBottomEl.style.display = 'none';
    memoryRewindBannerEl.style.display = 'block';

    audio.playGuqinChord();
    showToast(t('toastMemoryRewind', { day: Math.floor(targetDay) }));
    wakeHud();
  }

  function exitMemoryRewind() {
    state.memoryRewindTarget = null;
    if (memoryRewindBannerEl) memoryRewindBannerEl.style.display = 'none';
    if (hudBottomEl) hudBottomEl.style.display = 'flex';
    if (preRewindSnapshot) {
      state.day = preRewindSnapshot.day;
      state.weatherOverride = preRewindSnapshot.weatherOverride;
      state.timeOfDayOverride = preRewindSnapshot.timeOfDayOverride;
      state.reverseEntropy = preRewindSnapshot.reverseEntropy;
      preRewindSnapshot = null;
      updateSeasonUI();
    } else {
      state.reverseEntropy = false;
      updateSeasonUI();
    }
    showToast(t('toastMemoryExit'));
    wakeHud();
  }

  const exitRewindBtnEl = document.getElementById('exitMemoryRewindBtn');
  const closeRewindBtnEl = document.getElementById('memoryRewindCloseBtn');
  if (exitRewindBtnEl) exitRewindBtnEl.addEventListener('click', (e) => { e.stopPropagation(); exitMemoryRewind(); });
  if (closeRewindBtnEl) closeRewindBtnEl.addEventListener('click', (e) => { e.stopPropagation(); exitMemoryRewind(); });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && memoryRewindBannerEl && memoryRewindBannerEl.style.display !== 'none') {
      exitMemoryRewind();
    }
  });

  function deleteArchiveItem(kind, idx) {
    const i = Number(idx);
    if (!Number.isInteger(i) || i < 0) return false;
    if (kind === 'relics') {
      if (!Array.isArray(archive.relics) || i >= archive.relics.length) return false;
      const [removed] = archive.relics.splice(i, 1);
      saveArchive();
      if (removed?.placed) syncPlacedRelicsToMountain();
      return true;
    }
    if (kind === 'lanterns') {
      if (!Array.isArray(archive.lanterns) || i >= archive.lanterns.length) return false;
      archive.lanterns.splice(i, 1);
      saveArchive();
      return true;
    }
    if (kind === 'oracles') {
      if (!Array.isArray(archive.oracles) || i >= archive.oracles.length) return false;
      archive.oracles.splice(i, 1);
      saveArchive();
      return true;
    }
    if (kind === 'dewdrops') {
      if (!Array.isArray(archive.dewdrops) || i >= archive.dewdrops.length) return false;
      const [removed] = archive.dewdrops.splice(i, 1);
      if (removed?.minutes && archive.focusMinutes) {
        archive.focusMinutes = Math.max(0, Number(archive.focusMinutes) - Number(removed.minutes));
      }
      saveArchive();
      return true;
    }
    return false;
  }

  function renderArchiveInto(containerEl, activeTab = 'relics', onTabChange) {
    if (!containerEl) return;
    const locale = getLangMeta().htmlLang;
    const fmtTime = (ts) => {
      if (!ts) return '';
      return new Date(ts).toLocaleDateString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    };
    let listHtml = '';

    if (activeTab === 'relics') {
      const relics = archive.relics || [];
      listHtml = relics.length
        ? `<div class="archive-list">${relics.map((r, idx) => {
            const { c1, c2, season } = getSeasonStripColors(r.day);
            const dayNum = Math.floor(r.day || state.day);
            return `
            <article class="card-box capsule-card archive-card" style="--cap-c1:${c1};--cap-c2:${c2}">
              <div class="capsule-meta-row">
                <strong class="archive-card-title">${escapeHtml(getLocalizedRelicName(r, getLang()))}</strong>
                <span class="season-tag">D${dayNum} · ${escapeHtml(getLocalizedSeasonName(season))}</span>
              </div>
              <div class="archive-submeta">${escapeHtml(t('archiveRelicFrom', { id: r.fromPlanetId }))}${r.at ? ` · ${escapeHtml(fmtTime(r.at))}` : ''}</div>
              <div class="archive-quote">「${escapeHtml(r.note)}」</div>
              <div class="archive-card-foot">
                <div class="archive-foot-main">
                  <button class="btn small glass ${r.placed ? 'active' : ''} relic-place-btn" type="button" data-idx="${idx}">${r.placed ? t('relicPlacedBtn') : t('relicPlaceBtn')}</button>
                </div>
                <button class="btn small archive-delete-btn" type="button" data-del-kind="relics" data-del-idx="${idx}" aria-label="${escapeHtml(t('archiveDeleteBtn'))}">${escapeHtml(t('archiveDeleteBtn'))}</button>
              </div>
            </article>`;
          }).join('')}</div>`
        : `<div class="archive-empty">${t('archiveRelicsEmpty')}</div>`;
    } else if (activeTab === 'lanterns') {
      const lanterns = archive.lanterns || [];
      listHtml = lanterns.length
        ? `<div class="archive-list">${lanterns.map((l, idx) => {
            const { c1, c2, season } = getSeasonStripColors(l.day);
            const dayNum = Math.floor(l.day || state.day);
            return `
            <article class="card-box capsule-card archive-card" style="--cap-c1:${c1};--cap-c2:${c2}">
              <div class="capsule-meta-row">
                <strong class="archive-card-title">${l.echoed ? '✦ ' : ''}${escapeHtml(t('archiveLanternFrom', { id: l.fromPlanetId }))}</strong>
                <span class="season-tag">D${dayNum} · ${escapeHtml(getLocalizedSeasonName(season))}</span>
              </div>
              <div class="archive-submeta">${escapeHtml(fmtTime(l.at))}</div>
              <div class="archive-quote">「${escapeHtml(l.text)}」</div>
              <div class="archive-card-foot">
                <div class="archive-foot-main">
                  <button class="btn small glass lantern-rewind-btn" type="button" data-idx="${idx}">${t('capsuleRewindBtn')}</button>
                  <button class="btn small glass active lantern-export-btn" type="button" data-idx="${idx}">${t('capsuleExportLanternBtn')}</button>
                </div>
                <button class="btn small archive-delete-btn" type="button" data-del-kind="lanterns" data-del-idx="${idx}" aria-label="${escapeHtml(t('archiveDeleteBtn'))}">${escapeHtml(t('archiveDeleteBtn'))}</button>
              </div>
            </article>`;
          }).join('')}</div>`
        : `<div class="archive-empty">${t('archiveLanternsEmpty')}</div>`;
    } else if (activeTab === 'timeline') {
      const events = [
        ...(archive.oracles || []).map((o, i) => ({ kind: 'oracle', delKind: 'oracles', delIdx: i, at: Number(o.at || 0), day: o.day, weather: o.weather, daytime: o.daytime, text: o.answer })),
        ...(archive.lanterns || []).map((l, i) => ({ kind: 'lantern', delKind: 'lanterns', delIdx: i, at: Number(l.at || 0), day: l.day, weather: l.weather, daytime: l.daytime, text: l.text })),
        ...(archive.dewdrops || []).map((d, i) => ({ kind: 'dew', delKind: 'dewdrops', delIdx: i, at: Number(d.at || 0), day: state.day, weather: 'auto', daytime: 'auto', text: t('timelineDewItem', { mins: d.minutes || 5 }) }))
      ].sort((a, b) => b.at - a.at).slice(0, 30);

      listHtml = events.length
        ? `<div class="archive-list timeline-track">${events.map((ev, idx) => {
            const { c1, c2, season } = getSeasonStripColors(ev.day);
            const dayNum = Math.floor(ev.day || state.day);
            const icon = ev.kind === 'oracle' ? '🌬️' : (ev.kind === 'lantern' ? '🏮' : '💧');
            return `
            <article class="card-box capsule-card archive-card timeline-node" style="--cap-c1:${c1};--cap-c2:${c2}">
              <div class="capsule-meta-row">
                <span class="season-tag">${icon} D${dayNum} · ${escapeHtml(getLocalizedSeasonName(season))}</span>
                <span class="archive-submeta-inline">${escapeHtml(fmtTime(ev.at))}</span>
              </div>
              <div class="archive-quote is-gold">「${escapeHtml(ev.text)}」</div>
              <div class="archive-card-foot">
                <div class="archive-foot-main">
                  ${ev.kind !== 'dew' ? `<button class="btn small glass active timeline-rewind-btn" type="button" data-idx="${idx}">${t('capsuleRewindBtn')}</button>` : ''}
                </div>
                <button class="btn small archive-delete-btn" type="button" data-del-kind="${ev.delKind}" data-del-idx="${ev.delIdx}" aria-label="${escapeHtml(t('archiveDeleteBtn'))}">${escapeHtml(t('archiveDeleteBtn'))}</button>
              </div>
            </article>`;
          }).join('')}</div>`
        : `<div class="archive-empty">${t('timelineEmpty')}</div>`;
      containerEl._timelineEvents = events;
    } else if (activeTab === 'almanac') {
      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
      const monthLabel = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const mOracles = (archive.oracles || []).filter((o) => Number(o.at || 0) >= monthStart);
      const mLanterns = (archive.lanterns || []).filter((l) => Number(l.at || 0) >= monthStart);
      const mRelics = (archive.relics || []).filter((r) => Number(r.claimedAt || r.at || 0) >= monthStart);
      const mDew = (archive.dewdrops || []).filter((d) => Number(d.at || 0) >= monthStart);
      const mFocus = mDew.reduce((acc, d) => acc + Number(d.minutes || 0), 0) || Number(archive.focusMinutes || 0);
      const highlights = [
        ...mOracles.slice(0, 2).map((o) => o.answer),
        ...mLanterns.slice(0, 1).map((l) => l.text)
      ].filter(Boolean);
      const unlocked = isCollectorUnlocked();
      listHtml = `
        <article class="card-box archive-card">
          <div class="capsule-meta-row">
            <strong class="archive-card-title">${escapeHtml(t('almanacCardTitle', { month: monthLabel }))}</strong>
            <span class="season-tag">${unlocked ? t('almanacBadgeVip') : t('almanacBadgePreview')}</span>
          </div>
          <div class="muted" style="line-height:1.75;margin-top:4px">
            ${escapeHtml(t('almanacSummaryLine', {
              oracles: mOracles.length,
              lanterns: mLanterns.length,
              relics: mRelics.length,
              mins: mFocus
            }))}
          </div>
          ${highlights.length ? `
            <div class="archive-almanac-quotes">
              ${highlights.map((h) => `<div class="archive-quote is-gold">「${escapeHtml(h)}」</div>`).join('')}
            </div>
          ` : `<div class="muted" style="margin-top:8px">${escapeHtml(t('almanacEmptyQuote'))}</div>`}
          <div class="archive-card-foot">
            <div class="archive-foot-main">
              <button class="btn small glass active" type="button" id="exportAlmanacBtn">${t('almanacExportBtn')}</button>
            </div>
          </div>
        </article>
      `;
    } else {
      const oracles = archive.oracles || [];
      listHtml = oracles.length
        ? `<div class="archive-list">${oracles.map((o, idx) => {
            const { c1, c2, season } = getSeasonStripColors(o.day);
            const dayNum = Math.floor(o.day || state.day);
            return `
            <article class="card-box capsule-card archive-card" style="--cap-c1:${c1};--cap-c2:${c2}">
              <div class="capsule-meta-row">
                <span class="archive-question">${escapeHtml(t('archiveOracleQ', { q: o.question }))}</span>
                <span class="season-tag">D${dayNum} · ${escapeHtml(getLocalizedSeasonName(season))}</span>
              </div>
              <div class="archive-submeta">${escapeHtml(fmtTime(o.at))}</div>
              <div class="archive-quote is-highlight">「${escapeHtml(o.answer)}」</div>
              <div class="archive-card-foot">
                <div class="archive-foot-main">
                  <button class="btn small glass oracle-rewind-btn" type="button" data-idx="${idx}">${t('capsuleRewindBtn')}</button>
                  <button class="btn small glass active oracle-reexport-btn" type="button" data-idx="${idx}">${t('capsuleReexportOracleBtn')}</button>
                </div>
                <button class="btn small archive-delete-btn" type="button" data-del-kind="oracles" data-del-idx="${idx}" aria-label="${escapeHtml(t('archiveDeleteBtn'))}">${escapeHtml(t('archiveDeleteBtn'))}</button>
              </div>
            </article>`;
          }).join('')}</div>`
        : `<div class="archive-empty">${t('archiveOraclesEmpty')}</div>`;
    }

    const dewCount = Array.isArray(archive.dewdrops) ? archive.dewdrops.length : 0;
    const focusMins = Number(archive.focusMinutes || 0);
    const totalActs = (archive.oracles?.length || 0) + (archive.lanterns?.length || 0) + (archive.relics?.length || 0);
    const ageLv = (totalActs >= 16 || focusMins >= 60) ? 3 : ((totalActs >= 8 || focusMins >= 30) ? 2 : ((totalActs >= 3 || focusMins >= 15) ? 1 : 0));

    const placedRelics = (archive.relics || []).filter((r) => r.placed);
    const kinds = new Set(placedRelics.map((r) => r.kind || ''));
    const synergies = [];
    if (kinds.has('stone_lantern') || kinds.has('bonsai') || kinds.has('amber_bottle') || placedRelics.length >= 2) {
      synergies.push(t('synergyFirefly'));
    }
    if (kinds.has('hourglass') || kinds.has('chrono_watch')) synergies.push(t('synergyChrono'));
    if (kinds.has('wind_chime') || kinds.has('bell') || kinds.has('crescent')) synergies.push(t('synergyHalo'));

    const summaryChips = [];
    if (ageLv > 0) summaryChips.push(`<span class="archive-stat-chip">⛰ ${escapeHtml(t(`ageLevel_${ageLv}`))}</span>`);
    if (dewCount > 0) summaryChips.push(`<span class="archive-stat-chip">✦ ${escapeHtml(t('focusStatsLabel', { mins: focusMins, count: dewCount }))}</span>`);
    if (synergies.length > 0) summaryChips.push(`<span class="archive-stat-chip">✧ ${escapeHtml(t('synergyPrefix'))}${escapeHtml(synergies.join(' · '))}</span>`);
    const summaryHtml = summaryChips.length
      ? `<div class="archive-summary-strip">${summaryChips.join('')}</div>`
      : '';

    containerEl.innerHTML = `
      <div class="archive-shell">
        ${summaryHtml}
        <div class="archive-tab-bar" role="tablist">
          <button class="archive-subtab ${activeTab === 'relics' ? 'active' : ''}" type="button" role="tab" aria-selected="${activeTab === 'relics'}" data-tab="relics">${t('tabRelics', { n: (archive.relics || []).length })}</button>
          <button class="archive-subtab ${activeTab === 'lanterns' ? 'active' : ''}" type="button" role="tab" aria-selected="${activeTab === 'lanterns'}" data-tab="lanterns">${t('tabLanterns', { n: (archive.lanterns || []).length })}</button>
          <button class="archive-subtab ${activeTab === 'oracles' ? 'active' : ''}" type="button" role="tab" aria-selected="${activeTab === 'oracles'}" data-tab="oracles">${t('tabOracles', { n: (archive.oracles || []).length })}</button>
          <button class="archive-subtab ${activeTab === 'timeline' ? 'active' : ''}" type="button" role="tab" aria-selected="${activeTab === 'timeline'}" data-tab="timeline">${t('tabTimeline')}</button>
          <button class="archive-subtab ${activeTab === 'almanac' ? 'active' : ''}" type="button" role="tab" aria-selected="${activeTab === 'almanac'}" data-tab="almanac">${t('tabAlmanac')}</button>
        </div>
        <div class="archive-panel">${listHtml}</div>
      </div>
    `;

    // Keep active subtab scrolled nicely into view on narrow phones
    const activeTabBtn = containerEl.querySelector('.archive-subtab.active');
    if (activeTabBtn && typeof activeTabBtn.scrollIntoView === 'function') {
      activeTabBtn.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'center' });
    }

    containerEl.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.onclick = () => {
        onTabChange?.(btn.dataset.tab);
        renderArchiveInto(containerEl, btn.dataset.tab, onTabChange);
      };
    });

    // Two-tap inline delete confirmation (safe on touch screens, no ugly browser alert)
    containerEl.querySelectorAll('.archive-delete-btn').forEach((btn) => {
      btn.onclick = () => {
        if (btn.dataset.confirming === '1') {
          const ok = deleteArchiveItem(btn.dataset.delKind, btn.dataset.delIdx);
          if (ok) {
            audio.playChime(329.63);
            showToast(t('archiveDeletedToast'));
            renderArchiveInto(containerEl, activeTab, onTabChange);
          }
          return;
        }
        // Reset any other armed delete buttons
        containerEl.querySelectorAll('.archive-delete-btn[data-confirming="1"]').forEach((other) => {
          other.dataset.confirming = '0';
          other.classList.remove('confirming');
          other.textContent = t('archiveDeleteBtn');
        });
        btn.dataset.confirming = '1';
        btn.classList.add('confirming');
        btn.textContent = t('archiveDeleteConfirmBtn');
        setTimeout(() => {
          if (btn.isConnected && btn.dataset.confirming === '1') {
            btn.dataset.confirming = '0';
            btn.classList.remove('confirming');
            btn.textContent = t('archiveDeleteBtn');
          }
        }, 3200);
      };
    });

    containerEl.querySelectorAll('.relic-place-btn').forEach((btn) => {
      btn.onclick = () => {
        const r = archive.relics[Number(btn.dataset.idx)];
        if (!r) return;
        r.placed = !r.placed;
        saveArchive();
        syncPlacedRelicsToMountain();
        audio.playChime(r.placed ? 659.25 : 392);
        showToast(r.placed
          ? t('relicPlacedToast', { name: getLocalizedRelicName(r, getLang()) })
          : t('relicRemovedToast', { name: getLocalizedRelicName(r, getLang()) }));
        renderArchiveInto(containerEl, 'relics', onTabChange);
      };
    });

    containerEl.querySelectorAll('.lantern-rewind-btn').forEach((btn) => {
      btn.onclick = () => {
        const l = archive.lanterns[Number(btn.dataset.idx)];
        if (!l) return;
        startMemoryRewind({ day: l.day, weather: l.weather, daytime: l.daytime, quoteText: l.text });
      };
    });
    containerEl.querySelectorAll('.lantern-export-btn').forEach((btn) => {
      btn.onclick = () => {
        const l = archive.lanterns[Number(btn.dataset.idx)];
        if (!l) return;
        exportLanternCard({ fromPlanetId: l.fromPlanetId, text: l.text, day: l.day, weather: l.weather });
      };
    });

    containerEl.querySelectorAll('.oracle-rewind-btn').forEach((btn) => {
      btn.onclick = () => {
        const o = archive.oracles[Number(btn.dataset.idx)];
        if (!o) return;
        startMemoryRewind({ day: o.day, weather: o.weather, daytime: o.daytime, quoteText: o.answer });
      };
    });
    containerEl.querySelectorAll('.oracle-reexport-btn').forEach((btn) => {
      btn.onclick = () => {
        const o = archive.oracles[Number(btn.dataset.idx)];
        if (!o) return;
        const d = Number(o.day || state.day);
        const s = getSeasonProfile(d);
        const wLabel = (!o.weather || o.weather === 'auto') ? t(`seasonWeather_${s.id}`) : t(`weather_${o.weather}`);
        exportOracleSignCard({
          question: o.rawQuestion ?? (o.question === t('dandelionSilentLabel') ? '' : o.question),
          answer: o.answer,
          seasonName: getLocalizedSeasonName(s),
          weatherLabel: wLabel,
          source: o.source || 'fallback'
        });
      };
    });

    containerEl.querySelectorAll('.timeline-rewind-btn').forEach((btn) => {
      btn.onclick = () => {
        const ev = containerEl._timelineEvents?.[Number(btn.dataset.idx)];
        if (!ev) return;
        startMemoryRewind({ day: ev.day, weather: ev.weather, daytime: ev.daytime, quoteText: ev.text });
      };
    });

    const almanacBtn = containerEl.querySelector('#exportAlmanacBtn');
    if (almanacBtn) {
      almanacBtn.onclick = () => {
        if (!isCollectorUnlocked()) {
          showToast(t('toastCollectorRequired'));
          openCollectorTab?.();
          return;
        }
        const now = new Date();
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
        const monthLabel = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const mOracles = (archive.oracles || []).filter((o) => Number(o.at || 0) >= monthStart);
        const mLanterns = (archive.lanterns || []).filter((l) => Number(l.at || 0) >= monthStart);
        const mRelics = (archive.relics || []).filter((r) => Number(r.claimedAt || r.at || 0) >= monthStart);
        const mDew = (archive.dewdrops || []).filter((d) => Number(d.at || 0) >= monthStart);
        const mFocus = mDew.reduce((acc, d) => acc + Number(d.minutes || 0), 0) || Number(archive.focusMinutes || 0);
        exportMonthlyAlmanacCard?.({
          monthLabel,
          stats: { oracles: mOracles.length, lanterns: mLanterns.length, relics: mRelics.length, focusMinutes: mFocus },
          highlights: [...mOracles.slice(0, 2).map((o) => o.answer), ...mLanterns.slice(0, 1).map((l) => l.text)].filter(Boolean)
        });
      };
    }
  }

  return { renderArchiveInto, startMemoryRewind, exitMemoryRewind };
}
