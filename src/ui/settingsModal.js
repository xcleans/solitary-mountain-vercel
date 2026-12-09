import { getRelicSpawnConfig, setRelicSpawnConfig } from '../engine/relics.js';
import { DAYTIME_LABELS, getSeasonProfile, WEATHER_LABELS } from '../engine/seasons.js';
import { getLang, setLang, SUPPORTED_LANGS, t } from '../i18n/index.js';
import { buildEncryptedSnapshot, getOrCreateRecoveryKey, sha256Hex } from './genesis.js';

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
    openModal,
    closeModal,
    showToast,
    openArchiveModal,
    toggleFoldRift,
    toggleReverseEntropy,
    exportSpecimenCard,
    openGenesisScreen,
    openDandelionInline,
    restoreByRecoveryKey,
    wakeHud
  } = deps;

  function openSoulKeyModal() {
    const recoveryKey = getOrCreateRecoveryKey();
    const planetId = getPlanetId();
    const homeSeed = getHomeSeed();
    openModal(`
      <h3>${t('keyModalTitle')} <button class="btn small glass" id="closeModalBtn">${t('closeBtn')}</button></h3>
      <div class="card-box">
        ${t('keyPlanetLabel')}<strong>${escapeHtml(planetId)}</strong><br/>
        ${t('keyLocalLabel')}<strong style="color:var(--cyan);user-select:text">${escapeHtml(recoveryKey)}</strong><br/>
        <span class="muted">${t('keyPrivacyDesc')}</span>
      </div>
      <div class="actions" style="margin-top:6px">
        <button class="btn small glass" id="copyKeyBtn">${t('keyCopyBtn')}</button>
        <button class="btn small glass active" id="bindCloudBtn">${t('keyBindBtn')}</button>
      </div>

      <div class="section-title">${t('keyRestoreSec')}</div>
      <div class="card-box">
        <input id="restoreKeyInput" type="text" placeholder="${escapeHtml(t('keyRestorePh'))}" />
        <div class="actions" style="margin-top:6px">
          <button class="btn small glass active" id="restoreKeyBtn">${t('keyRestoreBtn')}</button>
        </div>
      </div>
    `);
    document.getElementById('closeModalBtn').onclick = closeModal;
    document.getElementById('copyKeyBtn').onclick = () => {
      navigator.clipboard?.writeText(recoveryKey);
      showToast(t('toastKeyCopied'));
    };
    document.getElementById('bindCloudBtn').onclick = async () => {
      try {
        const ownerHash = await sha256Hex(recoveryKey);
        const encryptedSnapshot = await buildEncryptedSnapshot(state, archive, recoveryKey);
        const res = await api.bindPlanet({
          ownerHash,
          planetId,
          seed: homeSeed,
          encryptedSnapshot
        });
        showToast(res.mock ? t('toastKeyBoundMock') : t('toastKeyBoundLive'));
        closeModal();
      } catch (err) {
        showToast(err.message || t('toastRestoreFail'));
      }
    };
    document.getElementById('restoreKeyBtn').onclick = () => {
      restoreByRecoveryKey(document.getElementById('restoreKeyInput').value.trim());
    };
  }

  function openSettingsModal(activeSubTab = 'atmosphere') {
    const s = getSeasonProfile(state.day);
    const customUrl = localStorage.getItem('fushan_custom_api_url') || '';
    const forceMock = localStorage.getItem('fushan_force_mock') === '1';
    const curLang = getLang();
    const homeSeed = getHomeSeed();
    const planetId = getPlanetId();
    const testUnlocked = isTestEntryUnlocked();

    const segHtml = `
      <div class="settings-seg-bar">
        <button class="btn small glass settings-seg-btn ${activeSubTab === 'atmosphere' ? 'active' : ''}" data-subtab="atmosphere">${t('subTabAtmosphere')}</button>
        <button class="btn small glass settings-seg-btn ${activeSubTab === 'archive' ? 'active' : ''}" data-subtab="archive">${t('subTabArchive')}</button>
        <button class="btn small glass settings-seg-btn ${activeSubTab === 'system' ? 'active' : ''}" data-subtab="system">${t('subTabSystem')}</button>
      </div>
    `;

    let bodyHtml = '';

    if (activeSubTab === 'atmosphere') {
      bodyHtml = `
        <div class="section-title">${t('secCalendar')}</div>
        <div class="card-box">
          <div style="display:flex;justify-content:space-between;margin-bottom:4px">
            <span id="modalSeasonText">${t('modalSeasonDay', { day: Math.floor(state.day), season: getLocalizedSeasonName(s) })}</span>
            <span style="color:var(--gold)" id="modalDayCode">D${String(Math.floor(state.day)).padStart(2, '0')} / 28</span>
          </div>
          <input id="modalDaySlider" type="range" min="1" max="28" step="0.1" value="${state.day}" />
          <div class="pill-row">
            <button class="btn small glass season-jump" data-day="4">🌸 ${t('season_spring')}</button>
            <button class="btn small glass season-jump" data-day="11">🌿 ${t('season_summer')}</button>
            <button class="btn small glass season-jump" data-day="18">🍁 ${t('season_autumn')}</button>
            <button class="btn small glass season-jump" data-day="25">❄️ ${t('season_winter')}</button>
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

        <div class="section-title">${t('secAudio')}</div>
        <div class="card-box">
          <div class="pill-row">
            <button class="btn small glass ${state.autoOrbit ? 'active' : ''}" id="autoOrbitBtn">${state.autoOrbit ? t('autoOrbitOn') : t('autoOrbitOff')}</button>
            <button class="btn small glass ${!audio.muted ? 'active' : ''}" id="modalMuteBtn">${audio.muted ? t('modalSoundOff') : t('modalSoundOn')}</button>
          </div>
        </div>
      `;
    } else if (activeSubTab === 'archive') {
      bodyHtml = `
        <div class="section-title">${t('secQuickHub')}</div>
        <div class="settings-quick-grid">
          <button class="btn glass settings-quick-card active" id="setArchiveBtn">
            <span class="q-title">${t('archiveBtn')}</span>
            <span class="q-desc">${t('qDescArchive')}</span>
          </button>
          <button class="btn glass settings-quick-card ${state.foldActive ? 'active' : ''}" id="setFoldBtn">
            <span class="q-title">${t('foldBtn')}</span>
            <span class="q-desc">${t('qDescFold')}</span>
          </button>
          <button class="btn glass settings-quick-card ${state.reverseEntropy ? 'active' : ''}" id="setReverseBtn">
            <span class="q-title">${t('reverseBtn')}</span>
            <span class="q-desc">${t('qDescReverse')}</span>
          </button>
          <button class="btn glass settings-quick-card" id="setKeyBtn">
            <span class="q-title">${t('keyBtn')}</span>
            <span class="q-desc">${t('qDescKey')}</span>
          </button>
          <button class="btn glass settings-quick-card" id="setCardBtn" style="grid-column:span 2">
            <span class="q-title">${t('cardBtn')}</span>
            <span class="q-desc">${t('qDescCard')}</span>
          </button>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="section-title">${t('secLang')}</div>
        <div class="card-box">
          <div class="pill-row">
            ${SUPPORTED_LANGS.map((l) =>
              `<button class="btn small glass lang-opt-btn ${curLang === l.code ? 'active' : ''}" data-lang="${l.code}">${l.full}</button>`
            ).join('')}
          </div>
        </div>

        <div class="section-title">${t('secShare')}</div>
        <div class="card-box" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="muted">${t('seedLabel', { seed: homeSeed })}</span>
          <div style="display:flex;gap:6px">
            <button class="btn small glass active" id="shareVisitBtn">${t('shareVisitBtn')}</button>
            <button class="btn small glass" id="rerollSeedBtn">${t('rerollSeedBtn')}</button>
          </div>
        </div>

        ${testUnlocked ? `
        <div class="section-title">${t('secBackend')}</div>
        <div class="card-box">
          <label class="muted" style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="forceMockChk" ${forceMock ? 'checked' : ''} /> ${t('forceMockLabel')}
          </label>
          <input id="customApiInput" type="text" value="${escapeHtml(customUrl)}" placeholder="${escapeHtml(t('customApiPh'))}" />
          <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;align-items:center">
            <span class="muted">遗珍随机增生率：</span>
            <input id="relicChanceInput" type="number" min="0" max="1" step="0.05" value="${getRelicSpawnConfig().irregularChance}" style="width:76px" />
            <span class="muted">冷却(秒)：</span>
            <input id="relicIntervalInput" type="number" min="5" max="3600" step="5" value="${Math.round(getRelicSpawnConfig().minIntervalMs / 1000)}" style="width:82px" />
          </div>
          <div class="actions" style="margin-top:6px">
            <button class="btn small glass" id="lockTestBtn">${t('lockTestBtn')}</button>
            <button class="btn small glass" id="testApiBtn">${t('testApiBtn')}</button>
            <button class="btn small glass active" id="saveApiBtn">${t('saveApiBtn')}</button>
          </div>
        </div>` : `<div class="settings-footer-note" id="openCipherFromSettings">${t('devHintBar')}</div>`}
      `;
    }

    openModal(`
      <h3>${t('settingsModalTitle')} <button class="btn small glass" id="closeModalBtn">${t('doneBtn')}</button></h3>
      ${segHtml}
      ${bodyHtml}
    `);

    document.getElementById('closeModalBtn').onclick = closeModal;
    document.querySelectorAll('[data-subtab]').forEach((btn) => {
      btn.onclick = () => openSettingsModal(btn.dataset.subtab);
    });

    if (activeSubTab === 'atmosphere') {
      const slider = document.getElementById('modalDaySlider');
      const syncSliderDisplay = (val) => {
        state.day = Number(val);
        updateSeasonUI();
        const ns = getSeasonProfile(state.day);
        document.getElementById('modalSeasonText').textContent = t('modalSeasonDay', { day: Math.floor(state.day), season: getLocalizedSeasonName(ns) });
        document.getElementById('modalDayCode').textContent = `D${String(Math.floor(state.day)).padStart(2, '0')} / 28`;
      };
      slider.oninput = (e) => syncSliderDisplay(e.target.value);
      document.querySelectorAll('.season-jump').forEach((btn) => {
        btn.onclick = () => {
          slider.value = btn.dataset.day;
          syncSliderDisplay(btn.dataset.day);
        };
      });
      document.querySelectorAll('.weather-btn').forEach((btn) => {
        btn.onclick = () => {
          state.weatherOverride = btn.dataset.w;
          localStorage.setItem('fushan_weather', state.weatherOverride);
          updateSeasonUI();
          openSettingsModal('atmosphere');
        };
      });
      document.querySelectorAll('.daytime-btn').forEach((btn) => {
        btn.onclick = () => {
          state.timeOfDayOverride = btn.dataset.t;
          localStorage.setItem('fushan_daytime', state.timeOfDayOverride);
          updateSeasonUI();
          openSettingsModal('atmosphere');
        };
      });
      document.getElementById('autoOrbitBtn').onclick = () => {
        state.autoOrbit = !state.autoOrbit;
        openSettingsModal('atmosphere');
      };
      document.getElementById('modalMuteBtn').onclick = () => {
        audio.setMuted(!audio.muted);
        refreshMuteBtn();
        openSettingsModal('atmosphere');
      };
    } else if (activeSubTab === 'archive') {
      document.getElementById('setArchiveBtn').onclick = () => openArchiveModal('relics');
      document.getElementById('setFoldBtn').onclick = () => {
        toggleFoldRift();
        openSettingsModal('archive');
      };
      document.getElementById('setReverseBtn').onclick = () => {
        toggleReverseEntropy();
        openSettingsModal('archive');
      };
      document.getElementById('setKeyBtn').onclick = () => openSoulKeyModal();
      document.getElementById('setCardBtn').onclick = () => {
        closeModal();
        exportSpecimenCard();
      };
    } else {
      document.querySelectorAll('.lang-opt-btn').forEach((btn) => {
        btn.onclick = () => {
          setLang(btn.dataset.lang);
          showToast(t('toastLangSwitched'));
          openSettingsModal('system');
        };
      });
      document.getElementById('shareVisitBtn').onclick = () => {
        const shareUrl = `${window.location.origin}${window.location.pathname}?visitSeed=${homeSeed}&visitId=${encodeURIComponent(planetId)}`;
        navigator.clipboard?.writeText(shareUrl);
        showToast(t('toastShareCopied'));
      };
      document.getElementById('rerollSeedBtn').onclick = () => {
        closeModal();
        openGenesisScreen();
      };
      if (testUnlocked) {
        document.getElementById('lockTestBtn').onclick = () => {
          setTestEntryUnlocked(false);
          showToast(t('toastTestLocked'));
          openSettingsModal('system');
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
      } else {
        document.getElementById('openCipherFromSettings').onclick = () => {
          closeModal();
          openDandelionInline();
        };
      }
    }
  }

  const orbitCompassEl = document.getElementById('orbitCompass');
  const orbitCoreBtn = document.getElementById('orbitCoreBtn');
  if (orbitCoreBtn && orbitCompassEl) {
    orbitCoreBtn.onclick = (e) => {
      e.stopPropagation();
      orbitCompassEl.classList.toggle('open');
      audio.playChime(orbitCompassEl.classList.contains('open') ? 528 : 392);
      wakeHud();
    };
    document.addEventListener('pointerdown', (e) => {
      if (!orbitCompassEl.contains(e.target)) {
        orbitCompassEl.classList.remove('open');
      }
    });
  }

  const settingsBtnEl = document.getElementById('settingsBtn');
  if (settingsBtnEl) {
    settingsBtnEl.onclick = (e) => {
      e.stopPropagation();
      orbitCompassEl?.classList.remove('open');
      openSettingsModal();
    };
  }

  return { openSettingsModal, openSoulKeyModal };
}
