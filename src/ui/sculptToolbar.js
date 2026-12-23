import { FEATURE_FLAGS } from '../engine/core/featureFlags.js';

// 极简可收起「地形塑形工坊」底部浮条（默认完全隐藏，零首屏干扰）

const TOOLS = [
  { id: 'raise', icon: '⛰', zh: '抬峰', en: 'Raise' },
  { id: 'carve', icon: '🌊', zh: '凿谷', en: 'Carve' },
  { id: 'smooth', icon: '〰️', zh: '平滑', en: 'Smooth' },
  { id: 'flatten', icon: '📐', zh: '压平', en: 'Flatten' },
  { id: 'erode', icon: '💧', zh: '侵蚀', en: 'Erode' },
  { id: 'terrace', icon: '🪜', zh: '梯田', en: 'Terrace' },
  { id: 'paint_snow', icon: '❄️', zh: '绘雪', en: 'Snow' },
  { id: 'paint_moss', icon: '🌿', zh: '绘苔', en: 'Moss' },
  { id: 'paint_water', icon: '💎', zh: '绘水', en: 'Water' }
];

export function createSculptToolbar({ getRenderer, getLang, showToast }) {
  let barEl = document.getElementById('sculptToolbar');
  if (!barEl) {
    barEl = document.createElement('div');
    barEl.id = 'sculptToolbar';
    barEl.className = 'sculpt-toolbar glass';
    barEl.style.display = 'none';
    document.body.appendChild(barEl);
  }

  let activeMode = 'off';
  let canUndo = false;
  let canRedo = false;

  function render() {
    const isEn = (getLang?.() || 'zh') === 'en';
    barEl.style.display = activeMode === 'off' ? 'none' : 'flex';
    document.body.classList.toggle('in-sculpt-mode', activeMode !== 'off');
    if (activeMode === 'off') return;

    barEl.innerHTML = `
      <div class="sculpt-tools-row">
        ${TOOLS.map((t) => `
          <button type="button" class="btn small glass sculpt-tool-btn ${activeMode === t.id ? 'active' : ''}" data-sculpt-mode="${t.id}">
            <span>${t.icon}</span><span>${isEn ? t.en : t.zh}</span>
          </button>
        `).join('')}
        <span class="sculpt-sep"></span>
        <button type="button" class="btn small glass" id="sculptUndoBtn" ${canUndo ? '' : 'disabled'} title="${isEn ? 'Undo' : '撤销'}">↩</button>
        <button type="button" class="btn small glass" id="sculptRedoBtn" ${canRedo ? '' : 'disabled'} title="${isEn ? 'Redo' : '重做'}">↪</button>
        <button type="button" class="btn small glass active" id="sculptDoneBtn">${isEn ? 'Done' : '完成'}</button>
      </div>
    `;

    barEl.querySelectorAll('[data-sculpt-mode]').forEach((btn) => {
      btn.onclick = () => {
        const next = btn.dataset.sculptMode;
        getRenderer()?.setSculptMode?.(next);
      };
    });
    const undoBtn = barEl.querySelector('#sculptUndoBtn');
    const redoBtn = barEl.querySelector('#sculptRedoBtn');
    const doneBtn = barEl.querySelector('#sculptDoneBtn');
    if (undoBtn) undoBtn.onclick = () => getRenderer()?.undoSculpt?.();
    if (redoBtn) redoBtn.onclick = () => getRenderer()?.redoSculpt?.();
    if (doneBtn) doneBtn.onclick = () => close();
  }

  function open(initialMode = 'raise') {
    if (!FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT) return;
    const r = getRenderer?.();
    if (!r) return;
    r.setSculptMode?.(initialMode);
    const isEn = (getLang?.() || 'zh') === 'en';
    showToast?.(isEn ? 'Drag on island to sculpt · drag sky to rotate' : '在浮屿上拖动即可雕刻 · 拖空白星空旋转视角');
  }

  function close() {
    getRenderer()?.setSculptMode?.('off');
  }

  function syncState(st) {
    activeMode = FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT ? (st?.mode || 'off') : 'off';
    canUndo = Boolean(st?.canUndo);
    canRedo = Boolean(st?.canRedo);
    render();
  }

  return { open, close, syncState, isOpen: () => activeMode !== 'off' };
}
