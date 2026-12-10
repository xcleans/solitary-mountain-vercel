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
    memoryRewindBannerEl.style.display = 'none';
    hudBottomEl.style.display = 'flex';
    if (preRewindSnapshot) {
      state.day = preRewindSnapshot.day;
      state.weatherOverride = preRewindSnapshot.weatherOverride;
      state.timeOfDayOverride = preRewindSnapshot.timeOfDayOverride;
      state.reverseEntropy = preRewindSnapshot.reverseEntropy;
      preRewindSnapshot = null;
      updateSeasonUI();
    } else if (activeTab === 'timeline') {
      const events = [
        ...(archive.oracles || []).map((o) => ({ kind: 'oracle', at: Number(o.at || 0), day: o.day, weather: o.weather, daytime: o.daytime, text: o.answer })),
        ...(archive.lanterns || []).map((l) => ({ kind: 'lantern', at: Number(l.at || 0), day: l.day, weather: l.weather, daytime: l.daytime, text: l.text })),
        ...(archive.dewdrops || []).map((d) => ({ kind: 'dew', at: Number(d.at || 0), day: state.day, weather: 'auto', daytime: 'auto', text: t('timelineDewItem', { mins: d.minutes || 5 }) }))
      ].sort((a, b) => b.at - a.at).slice(0, 30);

      listHtml = events.length
        ? `<div class="timeline-track">${events.map((ev, idx) => {
            const { c1, c2, season } = getSeasonStripColors(ev.day);
            const dayNum = Math.floor(ev.day || state.day);
            const icon = ev.kind === 'oracle' ? '🌬️' : (ev.kind === 'lantern' ? '🏮' : '💧');
            return `
            <div class="card-box capsule-card timeline-node" style="--cap-c1:${c1};--cap-c2:${c2}">
              <div class="capsule-meta-row">
                <span class="season-tag">${icon} D${dayNum} · ${escapeHtml(getLocalizedSeasonName(season))}</span>
                <span class="muted">${ev.at ? escapeHtml(fmtTime(ev.at)) : ''}</span>
              </div>
              <div style="margin:6px 0;color:var(--gold);font-size:12.5px">「${escapeHtml(ev.text)}」</div>
              ${ev.kind !== 'dew' ? `<div class="actions"><button class="btn small glass active timeline-rewind-btn" data-idx="${idx}">${t('rewindBtn')}</button></div>` : ''}
            </div>`;
          }).join('')}</div>`
        : `<div class="muted">${t('timelineEmpty')}</div>`;
      containerEl._timelineEvents = events;
    } else if (activeTab === 'almanac') {
      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
      const monthLabel = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const mOracles = (archive.oracles || []).filter((o) => Number(o.at || 0) >= monthStart);
      const mLanterns = (archive.lanterns || []).filter((l) => Number(l.at || 0) >= monthStart);
      const mRelics = (archive.relics || []).filter((r) => Number(r.claimedAt || 0) >= monthStart);
      const mDew = (archive.dewdrops || []).filter((d) => Number(d.at || 0) >= monthStart);
      const mFocus = mDew.reduce((acc, d) => acc + Number(d.minutes || 0), 0) || Number(archive.focusMinutes || 0);
      const highlights = [
        ...mOracles.slice(0, 2).map((o) => o.answer),
        ...mLanterns.slice(0, 1).map((l) => l.text)
      ].filter(Boolean);
      const unlocked = isCollectorUnlocked();
      listHtml = `
        <div class="card-box">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <strong style="color:var(--ley-stroke)">${escapeHtml(t('almanacCardTitle', { month: monthLabel }))}</strong>
            <span class="season-tag">${unlocked ? t('almanacBadgeVip') : t('almanacBadgePreview')}</span>
          </div>
          <div class="muted" style="line-height:1.8">
            ${escapeHtml(t('almanacSummaryLine', {
              oracles: mOracles.length,
              lanterns: mLanterns.length,
              relics: mRelics.length,
              mins: mFocus
            }))}
          </div>
          ${highlights.length ? `
            <div style="margin-top:8px;display:flex;flex-direction:column;gap:6px">
              ${highlights.map((h) => `<div style="color:var(--gold);font-size:12px">「${escapeHtml(h)}」</div>`).join('')}
            </div>
          ` : `<div class="muted" style="margin-top:8px">${escapeHtml(t('almanacEmptyQuote'))}</div>`}
          <div class="actions" style="margin-top:10px">
            <button class="btn small glass active" id="exportAlmanacBtn">${t('almanacExportBtn')}</button>
          </div>
        </div>
      `;
    } else {
      state.reverseEntropy = false;
    }
    showToast(t('toastMemoryExit'));
    wakeHud();
  }

  document.getElementById('exitMemoryRewindBtn').onclick = exitMemoryRewind;

  function renderArchiveInto(containerEl, activeTab = 'relics', onTabChange) {
    if (!containerEl) return;
    const locale = getLangMeta().htmlLang;
    const fmtTime = (ts) => new Date(ts).toLocaleDateString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    let listHtml = '';

    if (activeTab === 'relics') {
      listHtml = archive.relics.length
        ? archive.relics.map((r, idx) => {
            const { c1, c2, season } = getSeasonStripColors(r.day);
            const dayNum = Math.floor(r.day || state.day);
            return `
            <div class="card-box capsule-card" style="--cap-c1:${c1};--cap-c2:${c2}">
              <div class="capsule-meta-row">
                <strong style="color:var(--ley-stroke)">${escapeHtml(getLocalizedRelicName(r, getLang()))}</strong>
                <span class="season-tag">D${dayNum} · ${escapeHtml(getLocalizedSeasonName(season))}</span>
              </div>
              <div class="muted" style="font-size:11px;margin-bottom:4px">${escapeHtml(t('archiveRelicFrom', { id: r.fromPlanetId }))} · ${escapeHtml(fmtTime(r.at))}</div>
              <div>「${escapeHtml(r.note)}」</div>
              <div class="capsule-actions">
                <button class="btn small glass ${r.placed ? 'active' : ''} relic-place-btn" data-idx="${idx}">${r.placed ? t('relicPlacedBtn') : t('relicPlaceBtn')}</button>
              </div>
            </div>`;
          }).join('')
        : `<p class="muted">${t('archiveRelicsEmpty')}</p>`;
    } else if (activeTab === 'lanterns') {
      listHtml = archive.lanterns.length
        ? archive.lanterns.map((l, idx) => {
            const { c1, c2, season } = getSeasonStripColors(l.day);
            const dayNum = Math.floor(l.day || state.day);
            return `
            <div class="card-box capsule-card" style="--cap-c1:${c1};--cap-c2:${c2}">
              <div class="capsule-meta-row">
                <strong style="color:var(--ley-stroke)">${l.echoed ? '✦ ' : ''}${escapeHtml(t('archiveLanternFrom', { id: l.fromPlanetId }))}</strong>
                <span class="season-tag">D${dayNum} · ${escapeHtml(getLocalizedSeasonName(season))}</span>
              </div>
              <div class="muted" style="font-size:11px;margin-bottom:4px">${escapeHtml(fmtTime(l.at))}</div>
              <div>「${escapeHtml(l.text)}」</div>
              <div class="capsule-actions">
                <button class="btn small glass lantern-rewind-btn" data-idx="${idx}">${t('capsuleRewindBtn')}</button>
                <button class="btn small glass active lantern-export-btn" data-idx="${idx}">${t('capsuleExportLanternBtn')}</button>
              </div>
            </div>`;
          }).join('')
        : `<p class="muted">${t('archiveLanternsEmpty')}</p>`;
    } else if (activeTab === 'timeline') {
      const events = [
        ...(archive.oracles || []).map((o) => ({ kind: 'oracle', at: Number(o.at || 0), day: o.day, weather: o.weather, daytime: o.daytime, text: o.answer })),
        ...(archive.lanterns || []).map((l) => ({ kind: 'lantern', at: Number(l.at || 0), day: l.day, weather: l.weather, daytime: l.daytime, text: l.text })),
        ...(archive.dewdrops || []).map((d) => ({ kind: 'dew', at: Number(d.at || 0), day: state.day, weather: 'auto', daytime: 'auto', text: t('timelineDewItem', { mins: d.minutes || 5 }) }))
      ].sort((a, b) => b.at - a.at).slice(0, 30);

      listHtml = events.length
        ? `<div class="timeline-track">${events.map((ev, idx) => {
            const { c1, c2, season } = getSeasonStripColors(ev.day);
            const dayNum = Math.floor(ev.day || state.day);
            const icon = ev.kind === 'oracle' ? '🌬️' : (ev.kind === 'lantern' ? '🏮' : '💧');
            return `
            <div class="card-box capsule-card timeline-node" style="--cap-c1:${c1};--cap-c2:${c2}">
              <div class="capsule-meta-row">
                <span class="season-tag">${icon} D${dayNum} · ${escapeHtml(getLocalizedSeasonName(season))}</span>
                <span class="muted">${ev.at ? escapeHtml(fmtTime(ev.at)) : ''}</span>
              </div>
              <div style="margin:6px 0;color:var(--gold);font-size:12.5px">「${escapeHtml(ev.text)}」</div>
              ${ev.kind !== 'dew' ? `<div class="actions"><button class="btn small glass active timeline-rewind-btn" data-idx="${idx}">${t('rewindBtn')}</button></div>` : ''}
            </div>`;
          }).join('')}</div>`
        : `<div class="muted">${t('timelineEmpty')}</div>`;
      containerEl._timelineEvents = events;
    } else if (activeTab === 'almanac') {
      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
      const monthLabel = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const mOracles = (archive.oracles || []).filter((o) => Number(o.at || 0) >= monthStart);
      const mLanterns = (archive.lanterns || []).filter((l) => Number(l.at || 0) >= monthStart);
      const mRelics = (archive.relics || []).filter((r) => Number(r.claimedAt || 0) >= monthStart);
      const mDew = (archive.dewdrops || []).filter((d) => Number(d.at || 0) >= monthStart);
      const mFocus = mDew.reduce((acc, d) => acc + Number(d.minutes || 0), 0) || Number(archive.focusMinutes || 0);
      const highlights = [
        ...mOracles.slice(0, 2).map((o) => o.answer),
        ...mLanterns.slice(0, 1).map((l) => l.text)
      ].filter(Boolean);
      const unlocked = isCollectorUnlocked();
      listHtml = `
        <div class="card-box">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <strong style="color:var(--ley-stroke)">${escapeHtml(t('almanacCardTitle', { month: monthLabel }))}</strong>
            <span class="season-tag">${unlocked ? t('almanacBadgeVip') : t('almanacBadgePreview')}</span>
          </div>
          <div class="muted" style="line-height:1.8">
            ${escapeHtml(t('almanacSummaryLine', {
              oracles: mOracles.length,
              lanterns: mLanterns.length,
              relics: mRelics.length,
              mins: mFocus
            }))}
          </div>
          ${highlights.length ? `
            <div style="margin-top:8px;display:flex;flex-direction:column;gap:6px">
              ${highlights.map((h) => `<div style="color:var(--gold);font-size:12px">「${escapeHtml(h)}」</div>`).join('')}
            </div>
          ` : `<div class="muted" style="margin-top:8px">${escapeHtml(t('almanacEmptyQuote'))}</div>`}
          <div class="actions" style="margin-top:10px">
            <button class="btn small glass active" id="exportAlmanacBtn">${t('almanacExportBtn')}</button>
          </div>
        </div>
      `;
    } else {
      listHtml = archive.oracles.length
        ? archive.oracles.map((o, idx) => {
            const { c1, c2, season } = getSeasonStripColors(o.day);
            const dayNum = Math.floor(o.day || state.day);
            return `
            <div class="card-box capsule-card" style="--cap-c1:${c1};--cap-c2:${c2}">
              <div class="capsule-meta-row">
                <span class="muted">${escapeHtml(t('archiveOracleQ', { q: o.question }))}</span>
                <span class="season-tag">D${dayNum} · ${escapeHtml(getLocalizedSeasonName(season))}</span>
              </div>
              <div class="muted" style="font-size:11px;margin-bottom:4px">${escapeHtml(fmtTime(o.at))}</div>
              <strong style="color:var(--ley-stroke)">「${escapeHtml(o.answer)}」</strong>
              <div class="capsule-actions">
                <button class="btn small glass oracle-rewind-btn" data-idx="${idx}">${t('capsuleRewindBtn')}</button>
                <button class="btn small glass active oracle-reexport-btn" data-idx="${idx}">${t('capsuleReexportOracleBtn')}</button>
              </div>
            </div>`;
          }).join('')
        : `<p class="muted">${t('archiveOraclesEmpty')}</p>`;
    }

    const dewCount = Array.isArray(archive.dewdrops) ? archive.dewdrops.length : 0;
    const focusMins = Number(archive.focusMinutes || 0);
    const totalActs = (archive.oracles?.length || 0) + (archive.lanterns?.length || 0) + (archive.relics?.length || 0);
    const ageLv = (totalActs >= 16 || focusMins >= 60) ? 3 : ((totalActs >= 8 || focusMins >= 30) ? 2 : ((totalActs >= 3 || focusMins >= 15) ? 1 : 0));
    const ageHtml = ageLv > 0
      ? `<div class="focus-stats-bar">⛰ ${escapeHtml(t(`ageLevel_${ageLv}`))}</div>`
      : '';
    const focusHtml = dewCount > 0
      ? `<div class="focus-stats-bar">✦ ${escapeHtml(t('focusStatsLabel', { mins: focusMins, count: dewCount }))}</div>`
      : '';

    const placedRelics = (archive.relics || []).filter((r) => r.placed);
    const kinds = new Set(placedRelics.map((r) => r.kind || ''));
    const synergies = [];
    if (kinds.has('stone_lantern') || kinds.has('bonsai') || kinds.has('amber_bottle') || placedRelics.length >= 2) {
      synergies.push(t('synergyFirefly'));
    }
    if (kinds.has('hourglass') || kinds.has('chrono_watch')) synergies.push(t('synergyChrono'));
    if (kinds.has('wind_chime') || kinds.has('bell') || kinds.has('crescent')) synergies.push(t('synergyHalo'));
    const synergyHtml = synergies.length > 0
      ? `<div class="focus-stats-bar">✧ ${escapeHtml(t('synergyPrefix'))}${escapeHtml(synergies.join(' · '))}</div>`
      : '';

    containerEl.innerHTML = `
      ${ageHtml}
      ${focusHtml}
      ${synergyHtml}
      <div class="tab-bar">
        <button class="btn small glass ${activeTab === 'relics' ? 'active' : ''}" data-tab="relics">${t('tabRelics', { n: archive.relics.length })}</button>
        <button class="btn small glass ${activeTab === 'lanterns' ? 'active' : ''}" data-tab="lanterns">${t('tabLanterns', { n: archive.lanterns.length })}</button>
        <button class="btn small glass ${activeTab === 'oracles' ? 'active' : ''}" data-tab="oracles">${t('tabOracles', { n: archive.oracles.length })}</button>
        <button class="btn small glass ${activeTab === 'timeline' ? 'active' : ''}" data-tab="timeline">${t('tabTimeline')}</button>
        <button class="btn small glass ${activeTab === 'almanac' ? 'active' : ''}" data-tab="almanac">${t('tabAlmanac')}</button>
      </div>
      <div>${listHtml}</div>
    `;

    containerEl.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.onclick = () => {
        onTabChange?.(btn.dataset.tab);
        renderArchiveInto(containerEl, btn.dataset.tab, onTabChange);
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
        const mRelics = (archive.relics || []).filter((r) => Number(r.claimedAt || 0) >= monthStart);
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
