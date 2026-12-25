import { trackFunnelEvent } from '../api/analytics.js';
import { SOUNDSCAPE_PRESETS } from '../engine/audio.js';
import { getRealCelestialInfo } from '../engine/celestial.js';
import { ART_STYLE_LIST, BIOME_LIST, COMPANION_LIST, isCompanionUnlocked, MOUNTAIN_FORM_LIST } from '../engine/core/catalogMeta.js';
import { FEATURE_FLAGS } from '../engine/core/featureFlags.js';
import { getRelicSpawnConfig, setRelicSpawnConfig } from '../engine/relics.js';
import { DAYTIME_LABELS, getSeasonProfile, WEATHER_LABELS } from '../engine/seasons.js';
import { getLang, t } from '../i18n/index.js';
import { activateCollectorCode, getCollectorStatus, isCollectorUnlocked } from './collector.js';
import { buildEncryptedSnapshot, getOrCreateRecoveryKey, sha256Hex } from './genesis.js';
import { dissolveElementToStars, materializeElementFromStars, pulseOrbitRingFX } from './starDissolve.js';

export function createSettingsUI(deps) {
  const {
    state,
    archive,
    api,
    audio,
    escapeHtml,
    getHomeSeed,
    getPlanetId,
    isTestEntryUnlocked,
    setTestEntryUnlocked,
    getLocalizedSeasonName,
    updateSeasonUI,
    refreshMuteBtn,
    refreshGalaxyOverview,
    refreshHealthStatus,
    showToast,
    renderArchiveInto,
    startFocus,
    setCompanion,
    toggleFoldRift,
    toggleReverseEntropy,
    toggleBlowMic,
    triggerCometSync,
    setBiome,
    openSculptStudio,
    openBuilderStudio,
    toggleIslandImmersion,
    isIslandImmersionActive,
    exportSpecimenCard,
    export4KPosterCard,
    exportBreathingVideo,
    exportLiveWallpaper,
    openGenesisScreen,
    openDandelionInline,
    restoreByRecoveryKey,
    checkShareReward,
    wakeHud
  } = deps;

  const drawerEl = document.getElementById('starDrawer');
  const drawerBodyEl = document.getElementById('drawerBody');
  const drawerCloseBtn = document.getElementById('drawerCloseBtn');
  const drawerTabBtns = document.querySelectorAll('[data-drawer-tab]');

  let activeTab = 'sky';
  let activeArchiveSub = 'relics';

  function normalizeTab(tab) {
    if (tab === 'atmosphere' || tab === 'sky') return 'sky';
    if (tab === 'archive') return 'archive';
    if (tab === 'studio') return 'studio';
    if (tab === 'system' || tab === 'key') return 'key';
    return 'sky';
  }

  function isDrawerOpen() {
    return Boolean(drawerEl?.classList.contains('open'));
  }

  function closeDrawer() {
    if (!drawerEl) return;
    if (drawerEl.classList.contains('open')) {
      dissolveElementToStars(drawerEl, { style: 'drawer' });
    }
    drawerEl.classList.remove('open');
    drawerEl.setAttribute('aria-hidden', 'true');
    wakeHud();
  }

  function syncTabHighlight() {
    drawerTabBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.drawerTab === activeTab);
    });
  }

  function renderDrawerBody() {
    if (!drawerBodyEl) return;
    syncTabHighlight();

    if (activeTab === 'sky') {
      const s = getSeasonProfile(state.day);
      const cel = getRealCelestialInfo(new Date(), getLang());
      const syncRealSky = localStorage.getItem('fushan_sync_real_sky') === '1';
      const curStyle = state.artStyle || 'ethereal';
      const curForm = state.mountainForm || 'stone';
      drawerBodyEl.innerHTML = `
        <div class="section-title">${t('secArtStyle')}</div>
        <div class="card-box">
          <div class="muted" style="margin-bottom:6px">${t('artStyleDesc')}</div>
          <div class="pill-row">
            ${ART_STYLE_LIST.map((st) =>
              `<button class="btn small glass art-style-btn ${curStyle === st.id ? 'active' : ''}" data-style="${st.id}">${t(`style_${st.id}`)}</button>`
            ).join('')}
          </div>
        </div>

        <div class="section-title">${t('secMountainForm')}</div>
        <div class="card-box">
          <div class="muted" style="margin-bottom:6px">${t('mountainFormDesc')}</div>
          <div class="pill-row">
            ${MOUNTAIN_FORM_LIST.map((mf) =>
              `<button class="btn small glass mountain-form-btn ${curForm === mf.id ? 'active' : ''}" data-form="${mf.id}">${t(`form_${mf.id}`)}</button>`
            ).join('')}
          </div>
        </div>

        ${(FEATURE_FLAGS.ENABLE_BIOME_UNIVERSE || FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT || FEATURE_FLAGS.ENABLE_POETIC_BUILDER || FEATURE_FLAGS.ENABLE_ISLAND_IMMERSION) ? `
        <div class="section-title">${
          FEATURE_FLAGS.ENABLE_BIOME_UNIVERSE || FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT
            ? (getLang() === 'en' ? 'Biome Universe & Creation Studio' : '地貌宇宙与造物工坊')
            : (getLang() === 'en' ? 'Poetic Builder & Island Immersion' : '诗意建造与岛心漫游')
        }</div>
        <div class="card-box">
          ${FEATURE_FLAGS.ENABLE_BIOME_UNIVERSE ? `
          <div class="pill-row">
            ${BIOME_LIST.map((b) => {
              const active = (state.biomeId || 'mountain') === b.id;
              const label = getLang() === 'en' ? b.en : (getLang() === 'ja' ? b.ja : b.zh);
              return `<button class="btn small glass biome-btn ${active ? 'active' : ''}" data-biome="${b.id}">${b.icon} ${label}</button>`;
            }).join('')}
          </div>` : ''}
          ${(FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT || FEATURE_FLAGS.ENABLE_POETIC_BUILDER || FEATURE_FLAGS.ENABLE_ISLAND_IMMERSION) ? `
          <div class="pill-row" ${FEATURE_FLAGS.ENABLE_BIOME_UNIVERSE ? 'style="margin-top:8px"' : ''}>
            ${FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT ? `<button class="btn small glass active" id="openSculptStudioBtn">✨ ${getLang() === 'en' ? 'Sculpt Terrain' : '地形塑形工坊'}</button>` : ''}
            ${FEATURE_FLAGS.ENABLE_POETIC_BUILDER ? `<button class="btn small glass active" id="openBuilderStudioBtn">🏮 ${getLang() === 'en' ? 'Poetic Builder & Bridges' : '诗意建造工坊'}</button>` : ''}
            ${FEATURE_FLAGS.ENABLE_ISLAND_IMMERSION ? `<button class="btn small glass ${isIslandImmersionActive?.() ? 'active' : ''}" id="toggleImmersionBtn">🧭 ${isIslandImmersionActive?.() ? (getLang() === 'en' ? 'Return to Orbit' : '返回全景视角') : (getLang() === 'en' ? 'Land on Island' : '降落岛心漫游')}</button>` : ''}
          </div>` : ''}
        </div>` : ''}

        <div class="section-title">${t('secCalendar')}</div>
        <div class="card-box">
          <div style="display:flex;justify-content:space-between;margin-bottom:4px">
            <span id="modalSeasonText">${t('modalSeasonDay', { day: Math.floor(state.day), season: getLocalizedSeasonName(s) })}</span>
            <span style="color:var(--ley-stroke);font-family:monospace" id="modalDayCode">D${String(Math.floor(state.day)).padStart(2, '0')} / 28</span>
          </div>
          <input id="modalDaySlider" type="range" min="1" max="28" step="0.1" value="${state.day}" />
          <div class="pill-row">
            <button class="btn small glass season-jump ${s.id === 'spring' ? 'active' : ''}" data-day="4">${t('season_spring')}</button>
            <button class="btn small glass season-jump ${s.id === 'summer' ? 'active' : ''}" data-day="11">${t('season_summer')}</button>
            <button class="btn small glass season-jump ${s.id === 'autumn' ? 'active' : ''}" data-day="18">${t('season_autumn')}</button>
            <button class="btn small glass season-jump ${s.id === 'winter' ? 'active' : ''}" data-day="25">${t('season_winter')}</button>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:8px;flex-wrap:wrap">
            <span class="muted">${cel.moonIcon} ${escapeHtml(t('celestialToday', { term: cel.termName, moon: cel.moonName }))}${cel.isMeteorSeason ? escapeHtml(t('celestialMeteorTag')) : ''}</span>
            <button class="btn small glass ${syncRealSky ? 'active' : ''}" id="syncRealSkyBtn">${syncRealSky ? t('syncRealSkyOn') : t('syncRealSkyOff')}</button>
          </div>
        </div>

        <div class="section-title">${t('secWeather')}</div>
        <div class="card-box">
          <div class="muted" style="margin-bottom:4px">${t('weatherOverrideLabel')}</div>
          <div class="pill-row">
            ${Object.keys(WEATHER_LABELS).map((k) =>
              `<button class="btn small glass weather-btn ${state.weatherOverride === k ? 'active' : ''}" data-w="${k}">${t(`weather_${k}`)}</button>`
            ).join('')}
          </div>
          <div class="muted" style="margin:8px 0 4px">${t('daytimeOverrideLabel')}</div>
          <div class="pill-row">
            ${Object.keys(DAYTIME_LABELS).map((k) =>
              `<button class="btn small glass daytime-btn ${state.timeOfDayOverride === k ? 'active' : ''}" data-t="${k}">${t(`daytime_${k}`)}</button>`
            ).join('')}
          </div>
        </div>

        <div class="section-title">${t('secCompanion')}</div>
        <div class="card-box">
          <div class="muted" style="margin-bottom:6px">${t('companionDesc')}</div>
          <div class="pill-row">
            ${COMPANION_LIST.map((c) => {
              const unlocked = isCompanionUnlocked(c, archive, isCollectorUnlocked());
              const active = (state.companionId || 'traveler') === c.id;
              return `<button class="btn small glass companion-btn ${active ? 'active' : ''}" data-cid="${c.id}">${unlocked ? '' : '🔒 '}${t(`companion_${c.id}`)}</button>`;
            }).join('')}
          </div>
        </div>

        <div class="section-title">${t('secFocusBreath')}</div>
        <div class="card-box">
          <div class="muted" style="margin-bottom:6px">${t('focusDesc')}</div>
          <div class="pill-row">
            <button class="btn small glass focus-start-btn" data-min="5">${t('focusMinBtn', { m: 5 })}</button>
            <button class="btn small glass focus-start-btn" data-min="15">${t('focusMinBtn', { m: 15 })}</button>
            <button class="btn small glass focus-start-btn" data-min="25">${t('focusMinBtn', { m: 25 })}</button>
          </div>
        </div>

        <div class="section-title">${t('secQuickHub')}</div>
        <div class="card-box">
          <div class="pill-row">
            <button class="btn small glass ${state.foldActive ? 'active' : ''}" id="setFoldBtn">${t('foldBtn')}</button>
            <button class="btn small glass ${state.reverseEntropy ? 'active' : ''}" id="setReverseBtn">${t('reverseBtn')}</button>
            <button class="btn small glass ${state.blowMicActive ? 'active' : ''}" id="blowMicBtn">${state.blowMicActive ? t('blowWindOn') : t('blowWindOff')}</button>
            <button class="btn small glass" id="cometSyncBtn">☄ ${t('cometSyncBtn')}</button>
          </div>
        </div>

        <div class="section-title">${t('secAudio')}</div>
        <div class="card-box">
          <div class="pill-row">
            <button class="btn small glass ${state.autoOrbit ? 'active' : ''}" id="autoOrbitBtn">${state.autoOrbit ? t('autoOrbitOn') : t('autoOrbitOff')}</button>
            <button class="btn small glass ${!audio.muted ? 'active' : ''}" id="modalMuteBtn">${audio.muted ? t('modalSoundOff') : t('modalSoundOn')}</button>
            <button class="btn small glass ${audio.spatialEnabled !== false ? 'active' : ''}" id="spatialAudioBtn">${audio.spatialEnabled !== false ? t('spatialAudioOn') : t('spatialAudioOff')}</button>
          </div>
          <div class="muted" style="margin:8px 0 4px">${t('soundscapeLabel')}</div>
          <div class="pill-row">
            ${SOUNDSCAPE_PRESETS.map((p) => {
              const locked = p.collector && !isCollectorUnlocked();
              return `<button class="btn small glass soundscape-btn ${audio.preset === p.id ? 'active' : ''}" data-preset="${p.id}">${locked ? '✦ ' : ''}${t(`soundscape_${p.id}`)}</button>`;
            }).join('')}
          </div>
        </div>
      `;

      const slider = document.getElementById('modalDaySlider');
      const syncSliderDisplay = (val) => {
        localStorage.setItem('fushan_sync_real_sky', '0');
        state.memoryRewindTarget = null;
        if (state.reverseEntropy) state.reverseEntropy = false;
        state.day = Number(val);
        updateSeasonUI();
        const ns = getSeasonProfile(state.day);
        const seasonTextEl = document.getElementById('modalSeasonText');
        const dayCodeEl = document.getElementById('modalDayCode');
        if (seasonTextEl) seasonTextEl.textContent = t('modalSeasonDay', { day: Math.floor(state.day), season: getLocalizedSeasonName(ns) });
        if (dayCodeEl) dayCodeEl.textContent = `D${String(Math.floor(state.day)).padStart(2, '0')} / 28`;
        const seasonDays = { spring: '4', summer: '11', autumn: '18', winter: '25' };
        drawerBodyEl.querySelectorAll('.season-jump').forEach((b) => {
          b.classList.toggle('active', b.dataset.day === seasonDays[ns.id]);
        });
      };
      slider.oninput = (e) => {
        syncSliderDisplay(e.target.value);
      };
      const syncBtn = document.getElementById('syncRealSkyBtn');
      if (syncBtn) {
        syncBtn.onclick = () => {
          const next = localStorage.getItem('fushan_sync_real_sky') !== '1';
          localStorage.setItem('fushan_sync_real_sky', next ? '1' : '0');
          if (next) {
            state.memoryRewindTarget = null;
            if (state.reverseEntropy) state.reverseEntropy = false;
            const c = getRealCelestialInfo(new Date(), getLang());
            state.day = c.mappedDay;
            updateSeasonUI();
          }
          renderDrawerBody();
        };
      }
      drawerBodyEl.querySelectorAll('.biome-btn').forEach((btn) => {
        btn.onclick = async () => {
          const bid = btn.dataset.biome || 'mountain';
          audio.unlock();
          audio.playChime(528);
          await setBiome?.(bid);
          renderDrawerBody();
        };
      });
      const sculptStudioBtn = document.getElementById('openSculptStudioBtn');
      if (sculptStudioBtn) {
        sculptStudioBtn.onclick = () => {
          audio.unlock();
          audio.playChime(587);
          closeDrawer();
          openSculptStudio?.('raise');
        };
      }
      const builderStudioBtn = document.getElementById('openBuilderStudioBtn');
      if (builderStudioBtn) {
        builderStudioBtn.onclick = () => {
          audio.unlock();
          audio.playChime(659.25);
          closeDrawer();
          openBuilderStudio?.('place:struct.teahouse_wood_v1');
        };
      }
      const immersionBtn = document.getElementById('toggleImmersionBtn');
      if (immersionBtn) {
        immersionBtn.onclick = () => {
          audio.unlock();
          audio.playGuqinChord();
          closeDrawer();
          toggleIslandImmersion?.();
        };
      }
      drawerBodyEl.querySelectorAll('.art-style-btn').forEach((btn) => {
        btn.onclick = () => {
          state.artStyle = btn.dataset.style || 'ethereal';
          localStorage.setItem('fushan_art_style', state.artStyle);
          updateSeasonUI();
          showToast(t('toastStyleSwitched', { name: t(`style_${state.artStyle}`) }));
          renderDrawerBody();
        };
      });
      drawerBodyEl.querySelectorAll('.mountain-form-btn').forEach((btn) => {
        btn.onclick = () => {
          state.mountainForm = btn.dataset.form || 'stone';
          localStorage.setItem('fushan_mountain_form', state.mountainForm);
          updateSeasonUI();
          showToast(t('toastFormSwitched', { name: t(`form_${state.mountainForm}`) }));
          renderDrawerBody();
        };
      });
      drawerBodyEl.querySelectorAll('.season-jump').forEach((btn) => {
        btn.onclick = () => {
          const targetDay = Number(btn.dataset.day);
          if (slider) slider.value = String(targetDay);
          syncSliderDisplay(targetDay);
          renderDrawerBody();
        };
      });
      drawerBodyEl.querySelectorAll('.weather-btn').forEach((btn) => {
        btn.onclick = () => {
          state.weatherOverride = btn.dataset.w;
          localStorage.setItem('fushan_weather', state.weatherOverride);
          updateSeasonUI();
          renderDrawerBody();
        };
      });
      drawerBodyEl.querySelectorAll('.daytime-btn').forEach((btn) => {
        btn.onclick = () => {
          state.timeOfDayOverride = btn.dataset.t;
          localStorage.setItem('fushan_daytime', state.timeOfDayOverride);
          updateSeasonUI();
          renderDrawerBody();
        };
      });
      drawerBodyEl.querySelectorAll('.companion-btn').forEach((btn) => {
        btn.onclick = () => {
          const cid = btn.dataset.cid;
          const meta = COMPANION_LIST.find((c) => c.id === cid);
          const unlocked = isCompanionUnlocked(meta, archive, isCollectorUnlocked());
          if (!unlocked) {
            if (meta?.unlockAct === 'lantern') {
              showToast(t('toastCompanionLockedLantern', { mins: meta.unlockMins || 5 }));
            } else if (meta?.unlockAct === 'oracle') {
              showToast(t('toastCompanionLockedOracle', { mins: meta.unlockMins || 15 }));
            } else {
              showToast(meta?.collectorOnly
                ? t('toastCollectorRequired')
                : t('toastCompanionLocked', { mins: meta?.unlockMins || 15 }));
              if (meta?.collectorOnly) openDrawer('key');
            }
            return;
          }
          setCompanion?.(cid);
          showToast(t('toastCompanionSwitched', { name: t(`companion_${cid}`) }));
          renderDrawerBody();
        };
      });
      drawerBodyEl.querySelectorAll('.focus-start-btn').forEach((btn) => {
        btn.onclick = () => startFocus?.(Number(btn.dataset.min || 5));
      });
      document.getElementById('setFoldBtn').onclick = () => {
        toggleFoldRift();
        renderDrawerBody();
      };
      document.getElementById('setReverseBtn').onclick = () => {
        toggleReverseEntropy();
        renderDrawerBody();
      };
      const blowBtn = document.getElementById('blowMicBtn');
      if (blowBtn) {
        blowBtn.onclick = async () => {
          await toggleBlowMic?.();
          renderDrawerBody();
        };
      }
      const cometBtn = document.getElementById('cometSyncBtn');
      if (cometBtn) {
        cometBtn.onclick = () => {
          triggerCometSync?.();
          closeDrawer();
        };
      }
      document.getElementById('autoOrbitBtn').onclick = () => {
        state.autoOrbit = !state.autoOrbit;
        renderDrawerBody();
      };
      document.getElementById('modalMuteBtn').onclick = () => {
        audio.setMuted(!audio.muted);
        refreshMuteBtn();
        renderDrawerBody();
      };
      const spatialBtn = document.getElementById('spatialAudioBtn');
      if (spatialBtn) {
        spatialBtn.onclick = () => {
          audio.unlock();
          const next = audio.spatialEnabled === false;
          audio.setSpatialEnabled?.(next);
          showToast(next ? t('toastSpatialOn') : t('toastSpatialOff'));
          renderDrawerBody();
        };
      }
      drawerBodyEl.querySelectorAll('.soundscape-btn').forEach((btn) => {
        btn.onclick = () => {
          const presetId = btn.dataset.preset;
          const meta = SOUNDSCAPE_PRESETS.find((p) => p.id === presetId);
          if (meta?.collector && !isCollectorUnlocked()) {
            showToast(t('toastCollectorRequired'));
            openDrawer('key');
            return;
          }
          audio.unlock();
          if (audio.muted) {
            audio.setMuted(false);
            refreshMuteBtn();
          }
          audio.setPreset(presetId);
          state.soundscapePreset = presetId;
          showToast(t('toastSoundscapeSwitched', { name: t(`soundscape_${presetId}`) }));
          renderDrawerBody();
        };
      });
      return;
    }

    if (activeTab === 'archive') {
      renderArchiveInto(drawerBodyEl, activeArchiveSub, (nextSub) => {
        activeArchiveSub = nextSub;
      });
      return;
    }

    if (activeTab === 'studio') {
      const homeSeed = getHomeSeed();
      const planetId = getPlanetId();
      const vip = isCollectorUnlocked();
      drawerBodyEl.innerHTML = `
        <div class="section-title">${t('secStudioStatic')}</div>
        <div class="card-box">
          <div class="muted" style="margin-bottom:8px">${t('seedLabel', { seed: homeSeed })}</div>
          <div class="studio-grid">
            <button class="btn small glass active" id="setCardBtn">${t('cardBtn')}</button>
            <button class="btn small glass" id="set4KPosterBtn">${vip ? '' : '✦ '}${t('poster4KBtn')}</button>
          </div>
        </div>

        <div class="section-title">${t('secStudioMotion')}</div>
        <div class="card-box">
          <div class="studio-grid">
            <button class="btn small glass active" id="setVideoBtn">${t('videoExportBtn')}</button>
            <button class="btn small glass" id="setWallpaperBtn">${vip ? '' : '✦ '}${t('wallpaper12sBtn')}</button>
          </div>
        </div>

        <div class="section-title">${t('secStudioShare')}</div>
        <div class="card-box">
          <div class="pill-row">
            <button class="btn small glass" id="shareVisitBtn">${t('shareVisitBtn')}</button>
            <button class="btn small glass" id="rerollSeedBtn">${t('rerollSeedBtn')}</button>
          </div>
        </div>
      `;

      document.getElementById('setCardBtn').onclick = () => {
        closeDrawer();
        exportSpecimenCard();
      };
      const setVideoBtn = document.getElementById('setVideoBtn');
      if (setVideoBtn) {
        setVideoBtn.onclick = () => {
          closeDrawer();
          exportBreathingVideo?.((sec, total, done) => {
            if (!setVideoBtn.isConnected) return;
            setVideoBtn.textContent = done ? t('videoExportBtn') : t('videoRecordingBtn', { sec, total });
            setVideoBtn.disabled = !done;
          });
        };
      }
      const set4KPosterBtn = document.getElementById('set4KPosterBtn');
      if (set4KPosterBtn) {
        set4KPosterBtn.onclick = () => {
          if (!isCollectorUnlocked()) {
            showToast(t('toastCollectorRequired'));
            openDrawer('key');
            return;
          }
          closeDrawer();
          export4KPosterCard?.();
        };
      }
      const setWallpaperBtn = document.getElementById('setWallpaperBtn');
      if (setWallpaperBtn) {
        setWallpaperBtn.onclick = () => {
          if (!isCollectorUnlocked()) {
            showToast(t('toastCollectorRequired'));
            openDrawer('key');
            return;
          }
          closeDrawer();
          exportLiveWallpaper?.((sec, total, done) => {
            if (!setWallpaperBtn.isConnected) return;
            setWallpaperBtn.textContent = done ? t('wallpaper12sBtn') : t('videoRecordingBtn', { sec, total });
            setWallpaperBtn.disabled = !done;
          });
        };
      }
      document.getElementById('shareVisitBtn').onclick = () => {
        const shareUrl = `${window.location.origin}${window.location.pathname}?visitSeed=${homeSeed}&visitId=${encodeURIComponent(planetId)}`;
        navigator.clipboard?.writeText(shareUrl);
        showToast(t('toastShareCopied'));
      };
      document.getElementById('rerollSeedBtn').onclick = () => {
        closeDrawer();
        openGenesisScreen();
      };
      return;
    }

    // activeTab === 'key' (灵魂星匙 + 典藏通行证 + 测试入口)
    const recoveryKey = getOrCreateRecoveryKey();
    const homeSeed = getHomeSeed();
    const planetId = getPlanetId();
    const customUrl = localStorage.getItem('fushan_custom_api_url') || '';
    const forceMock = localStorage.getItem('fushan_force_mock') === '1';
    const testUnlocked = isTestEntryUnlocked();
    const cStatus = getCollectorStatus();
    const collectorBadgeText = cStatus.mode === 'permanent'
      ? t('collectorStatusOn')
      : (cStatus.mode === 'trial'
        ? (cStatus.remainingHours <= 24
          ? t('collectorStatusTrialHours', { h: cStatus.remainingHours })
          : t('collectorStatusTrialDays', { d: cStatus.remainingDays }))
        : t('collectorStatusExpired'));

    drawerBodyEl.innerHTML = `
      <div class="section-title">${t('keyModalTitle')}</div>
      <div class="card-box">
        <div>${t('keyPlanetLabel')}<strong style="color:var(--ley-stroke);word-break:break-all">${escapeHtml(planetId)}</strong></div>
        <div style="margin-top:2px">${t('keyLocalLabel')}<strong class="allow-select" style="color:var(--cyan);user-select:text;font-family:monospace;word-break:break-all">${escapeHtml(recoveryKey)}</strong></div>
        <div class="muted" style="margin-top:6px">${t('keyPrivacyDesc')}</div>
        <div class="actions">
          <button class="btn small glass" id="copyKeyBtn">${t('keyCopyBtn')}</button>
          <button class="btn small glass active" id="bindCloudBtn">${t('keyBindBtn')}</button>
        </div>
      </div>

      <div class="section-title">${t('keyRestoreSec')}</div>
      <div class="card-box">
        <input id="restoreKeyInput" type="text" placeholder="${escapeHtml(t('keyRestorePh'))}" />
        <div class="actions">
          <button class="btn small glass active" id="restoreKeyBtn">${t('keyRestoreBtn')}</button>
        </div>
      </div>

      <div class="section-title">${t('secCollector')}</div>
      <div class="card-box">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
          <strong style="color:var(--ley-stroke)">${t('collectorTitle')}</strong>
          <span class="season-tag">${collectorBadgeText}</span>
        </div>
        <div class="muted" style="line-height:1.65;margin-bottom:8px">${t('collectorPerksDesc')}</div>
        ${cStatus.mode === 'permanent' ? `
          <div class="muted" style="line-height:1.6;color:var(--cyan)">
            ${cStatus.source === 'share'
              ? t('collectorShareGrantedNote', { code: escapeHtml(cStatus.code || 'FUSHAN-VIP') })
              : t('collectorCodeGrantedNote')}
          </div>
        ` : `
          <div class="muted" style="line-height:1.6;margin-bottom:8px;color:var(--gold)">${t('collectorTrialHint')}</div>
          <input id="collectorCodeInput" type="text" placeholder="${escapeHtml(t('collectorCodePh'))}" />
          <div class="actions">
            <button class="btn small glass active" id="activateCollectorBtn">${t('collectorActivateBtn')}</button>
            <button class="btn small glass" id="shareCollectorLinkBtn">${t('collectorShareUnlockBtn')}</button>
          </div>
        `}
      </div>

      ${testUnlocked ? `
      <div class="section-title">${t('secBackend')}</div>
      <div class="card-box">
        <label class="muted" style="display:flex;align-items:center;gap:6px;cursor:pointer">
          <input type="checkbox" id="forceMockChk" ${forceMock ? 'checked' : ''} /> ${t('forceMockLabel')}
        </label>
        <input id="customApiInput" type="text" value="${escapeHtml(customUrl)}" placeholder="${escapeHtml(t('customApiPh'))}" />
        <div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap;align-items:center">
          <span class="muted">${t('relicChanceLabel')}</span>
          <input id="relicChanceInput" type="number" min="0" max="1" step="0.05" value="${getRelicSpawnConfig().irregularChance}" style="width:70px" />
          <span class="muted">${t('relicCooldownLabel')}</span>
          <input id="relicIntervalInput" type="number" min="5" max="3600" step="5" value="${Math.round(getRelicSpawnConfig().minIntervalMs / 1000)}" style="width:76px" />
        </div>
        <div class="actions">
          <button class="btn small glass" id="lockTestBtn">${t('lockTestBtn')}</button>
          <button class="btn small glass" id="testApiBtn">${t('testApiBtn')}</button>
          <button class="btn small glass active" id="saveApiBtn">${t('saveApiBtn')}</button>
        </div>
      </div>` : ''}
    `;

    document.getElementById('copyKeyBtn').onclick = () => {
      navigator.clipboard?.writeText(recoveryKey);
      showToast(t('toastKeyCopied'));
    };
    document.getElementById('bindCloudBtn').onclick = async () => {
      try {
        const ownerHash = await sha256Hex(recoveryKey);
        const encryptedSnapshot = await buildEncryptedSnapshot(state, archive, recoveryKey);
        const res = await api.bindPlanet({ ownerHash, planetId, seed: homeSeed, encryptedSnapshot });
        trackFunnelEvent('key_bind');
        showToast(res.mock ? t('toastKeyBoundMock') : t('toastKeyBoundLive'));
      } catch (err) {
        showToast(err.message || t('toastRestoreFail'));
      }
    };
    document.getElementById('restoreKeyBtn').onclick = () => {
      restoreByRecoveryKey(document.getElementById('restoreKeyInput').value.trim());
    };
    const activateCollectorBtn = document.getElementById('activateCollectorBtn');
    if (activateCollectorBtn) {
      activateCollectorBtn.onclick = () => {
        const code = document.getElementById('collectorCodeInput')?.value || '';
        if (activateCollectorCode(code)) {
          audio.playGuqinChord();
          showToast(t('toastCollectorUnlocked'));
          renderDrawerBody();
        } else {
          showToast(t('toastCollectorCodeInvalid'));
        }
      };
    }
    const shareCollectorLinkBtn = document.getElementById('shareCollectorLinkBtn');
    if (shareCollectorLinkBtn) {
      shareCollectorLinkBtn.onclick = () => {
        const shareUrl = `${window.location.origin}${window.location.pathname}?visitSeed=${homeSeed}&visitId=${encodeURIComponent(planetId)}`;
        navigator.clipboard?.writeText(shareUrl);
        showToast(t('toastCollectorShareCopied'));
      };
    }
    if (cStatus.mode !== 'permanent') {
      checkShareReward?.().catch(() => {});
    }
    if (testUnlocked) {
      document.getElementById('lockTestBtn').onclick = () => {
        setTestEntryUnlocked(false);
        showToast(t('toastTestLocked'));
        renderDrawerBody();
      };
      document.getElementById('saveApiBtn').onclick = async () => {
        const ch = Number(document.getElementById('relicChanceInput').value);
        const iv = Number(document.getElementById('relicIntervalInput').value);
        setRelicSpawnConfig({
          irregularChance: Number.isFinite(ch) ? Math.min(1, Math.max(0, ch)) : 0.24,
          minIntervalMs: Number.isFinite(iv) ? Math.max(5000, iv * 1000) : 45000
        });
        api.setConfig({
          forceMock: document.getElementById('forceMockChk').checked,
          customUrl: document.getElementById('customApiInput').value
        });
        await refreshGalaxyOverview();
        const h = await refreshHealthStatus();
        showToast(h.live ? t('toastApiLive') : t('toastApiMock'));
      };
      document.getElementById('testApiBtn').onclick = async () => {
        api.setConfig({
          forceMock: document.getElementById('forceMockChk').checked,
          customUrl: document.getElementById('customApiInput').value
        });
        const h = await refreshHealthStatus();
        showToast(h.live ? t('toastApiTestOk', { service: h.service || 'live' }) : t('toastApiTestFail'));
      };
    }
  }

  function openSettingsModal(tab = 'sky', archiveSub = 'relics') {
    activeTab = normalizeTab(tab);
    if (archiveSub) activeArchiveSub = archiveSub;
    if (drawerEl) {
      drawerEl.classList.add('open');
      drawerEl.setAttribute('aria-hidden', 'false');
    }
    renderDrawerBody();
    wakeHud();
  }

  drawerTabBtns.forEach((btn) => {
    btn.onclick = () => {
      activeTab = btn.dataset.drawerTab;
      renderDrawerBody();
    };
  });
  if (drawerCloseBtn) drawerCloseBtn.onclick = closeDrawer;

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isDrawerOpen()) closeDrawer();
  });

  // 左上角星图铭文点击直达天象抽屉（点击 Flowupx 链接除外）
  const starPlaqueEl = document.getElementById('starPlaque');
  if (starPlaqueEl) {
    starPlaqueEl.onclick = (e) => {
      if (e.target.closest('a, button')) return;
      openSettingsModal('sky');
    };
  }

  const orbitCompassEl = document.getElementById('orbitCompass');
  const orbitCoreBtn = document.getElementById('orbitCoreBtn');
  function dissolveOrbitSats() {
    if (!orbitCompassEl?.classList.contains('open')) return;
    orbitCompassEl.querySelectorAll('.orbit-sat').forEach((sat) => dissolveElementToStars(sat, { style: 'sat' }));
  }
  if (orbitCoreBtn && orbitCompassEl) {
    orbitCoreBtn.onclick = (e) => {
      e.stopPropagation();
      const willOpen = !orbitCompassEl.classList.contains('open');
      if (!willOpen) dissolveOrbitSats();
      orbitCompassEl.classList.toggle('open', willOpen);
      if (willOpen) {
        // 按最终展开三瓣星弧计算目标矩形，让汇聚星尘准确飞向三颗卫星按钮落点
        const coreRect = orbitCoreBtn.getBoundingClientRect();
        const offsets = [[-52, 4], [-38, 38], [-4, 52]];
        orbitCompassEl.querySelectorAll('.orbit-sat').forEach((sat, idx) => {
          const [ox, oy] = offsets[idx] || [0, 0];
          const w = sat.offsetWidth || 32;
          const h = sat.offsetHeight || 32;
          const cx = coreRect.left + coreRect.width * 0.5 + ox;
          const cy = coreRect.top + coreRect.height * 0.5 + oy;
          materializeElementFromStars(sat, {
            style: 'sat',
            targetRect: { left: cx - w * 0.5, top: cy - h * 0.5, width: w, height: h }
          });
        });
      }
      pulseOrbitRingFX(orbitCoreBtn, willOpen);
      audio.playChime(willOpen ? 528 : 392);
      wakeHud();
    };
    document.addEventListener('pointerdown', (e) => {
      if (!orbitCompassEl.contains(e.target) && orbitCompassEl.classList.contains('open')) {
        pulseOrbitRingFX(orbitCoreBtn, false);
        dissolveOrbitSats();
        orbitCompassEl.classList.remove('open');
      }
    });
  }

  const quickShareBtnEl = document.getElementById('quickShareBtn');
  const quickShareCardEl = document.getElementById('quickShareCard');
  const quickShareCloseBtn = document.getElementById('quickShareCloseBtn');
  const quickShareLinkBtn = document.getElementById('quickShareLinkBtn');
  const quickSharePostcardBtn = document.getElementById('quickSharePostcardBtn');
  const quickShareHintEl = document.getElementById('quickShareHint');

  function closeQuickShareCard() {
    if (!quickShareCardEl || quickShareCardEl.style.display === 'none') return;
    dissolveElementToStars(quickShareCardEl, { style: 'card' });
    quickShareCardEl.style.display = 'none';
  }

  if (quickShareBtnEl && quickShareCardEl) {
    quickShareBtnEl.onclick = (e) => {
      e.stopPropagation();
      dissolveOrbitSats();
      orbitCompassEl?.classList.remove('open');
      if (isDrawerOpen()) closeDrawer();
      if (quickShareCardEl.style.display !== 'none') {
        closeQuickShareCard();
        return;
      }
      const cStatus = getCollectorStatus();
      if (quickShareHintEl) {
        quickShareHintEl.textContent = cStatus.permanent
          ? t('quickShareVisitedHint')
          : t('quickShareRewardHint');
      }
      quickShareCardEl.style.display = 'block';
      audio.playChime(587.33);
      wakeHud();
    };
  }
  if (quickShareCloseBtn) {
    quickShareCloseBtn.onclick = (e) => {
      e.stopPropagation();
      closeQuickShareCard();
    };
  }
  if (quickShareLinkBtn) {
    quickShareLinkBtn.onclick = async (e) => {
      e.stopPropagation();
      const homeSeed = getHomeSeed();
      const planetId = getPlanetId();
      const shareUrl = `${window.location.origin}${window.location.pathname}?visitSeed=${homeSeed}&visitId=${encodeURIComponent(planetId)}`;
      try {
        await navigator.clipboard?.writeText(shareUrl);
      } catch { /* noop */ }
      audio.playChime(659.25);
      const cStatus = getCollectorStatus();
      showToast(cStatus.permanent ? t('toastShareCopied') : t('toastCollectorShareCopied'));
      trackFunnelEvent('quick_share_link');
      checkShareReward?.().catch(() => {});
      closeQuickShareCard();
    };
  }
  if (quickSharePostcardBtn) {
    quickSharePostcardBtn.onclick = (e) => {
      e.stopPropagation();
      closeQuickShareCard();
      audio.playChime(528);
      trackFunnelEvent('quick_share_postcard');
      exportSpecimenCard?.();
    };
  }

  const settingsBtnEl = document.getElementById('settingsBtn');
  if (settingsBtnEl) {
    settingsBtnEl.onclick = (e) => {
      e.stopPropagation();
      dissolveOrbitSats();
      orbitCompassEl?.classList.remove('open');
      closeQuickShareCard();
      if (isDrawerOpen()) closeDrawer();
      else openSettingsModal('sky');
    };
  }

  return {
    openSettingsModal,
    closeDrawer,
    isDrawerOpen,
    refreshDrawerIfOpen: () => { if (isDrawerOpen()) renderDrawerBody(); }
  };
}
