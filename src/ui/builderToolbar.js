import { BUILDER_STRUCTURES } from '../engine/core/catalogMeta.js';
import { FEATURE_FLAGS } from '../engine/core/featureFlags.js';

// 极简可收起「3A 诗意建造工坊」底部浮条（默认完全隐藏，零首屏干扰）
export function createBuilderToolbar({ getRenderer, getLang, showToast }) {
  let barEl = document.getElementById('builderToolbar');
  if (!barEl) {
    barEl = document.createElement('div');
    barEl.id = 'builderToolbar';
    barEl.className = 'sculpt-toolbar builder-toolbar glass';
    barEl.style.display = 'none';
    document.body.appendChild(barEl);
  }

  let activeMode = 'off';
  let canUndo = false;
  let canRedo = false;

  function render() {
    const isEn = (getLang?.() || 'zh') === 'en';
    barEl.style.display = activeMode === 'off' ? 'none' : 'flex';
    document.body.classList.toggle('in-builder-mode', activeMode !== 'off');
    if (activeMode === 'off') return;

    barEl.innerHTML = `
      <div class="sculpt-tools-row">
        <button type="button" class="btn small glass sculpt-tool-btn ${activeMode === 'path' ? 'active' : ''}" data-builder-mode="path">
          <span>🛤️</span><span>${isEn ? 'Path & Bridge' : '一笔成路/生桥'}</span>
        </button>
        ${BUILDER_STRUCTURES.map((s) => `
          <button type="button" class="btn small glass sculpt-tool-btn ${activeMode === `place:${s.assetRef}` ? 'active' : ''}" data-builder-mode="place:${s.assetRef}">
            <span>${s.icon}</span><span>${isEn ? s.en : s.zh}</span>
          </button>
        `).join('')}
        <button type="button" class="btn small glass sculpt-tool-btn ${activeMode === 'erase' ? 'active' : ''}" data-builder-mode="erase">
          <span>🧹</span><span>${isEn ? 'Remove' : '拆除'}</span>
        </button>
        <span class="sculpt-sep"></span>
        ${activeMode.startsWith('place:') ? `<button type="button" class="btn small glass" id="builderRotateBtn" title="${isEn ? 'Rotate 45°' : '旋转朝向'}">↻</button>` : ''}
        <button type="button" class="btn small glass" id="builderUndoBtn" ${canUndo ? '' : 'disabled'} title="${isEn ? 'Undo' : '撤销'}">↩</button>
        <button type="button" class="btn small glass" id="builderRedoBtn" ${canRedo ? '' : 'disabled'} title="${isEn ? 'Redo' : '重做'}">↪</button>
        <button type="button" class="btn small glass active" id="builderDoneBtn">${isEn ? 'Done' : '完成'}</button>
      </div>
    `;

    barEl.querySelectorAll('[data-builder-mode]').forEach((btn) => {
      btn.onclick = () => {
        const next = btn.dataset.builderMode;
        getRenderer()?.setBuilderMode?.(next);
      };
    });
    const rotBtn = barEl.querySelector('#builderRotateBtn');
    const undoBtn = barEl.querySelector('#builderUndoBtn');
    const redoBtn = barEl.querySelector('#builderRedoBtn');
    const doneBtn = barEl.querySelector('#builderDoneBtn');
    if (rotBtn) rotBtn.onclick = () => getRenderer()?.rotateBuilderPlacement?.();
    if (undoBtn) undoBtn.onclick = () => getRenderer()?.undoBuild?.();
    if (redoBtn) redoBtn.onclick = () => getRenderer()?.redoBuild?.();
    if (doneBtn) doneBtn.onclick = () => close();
  }

  function open(initialMode = 'place:struct.teahouse_wood_v1') {
    if (!FEATURE_FLAGS.ENABLE_POETIC_BUILDER) return;
    const r = getRenderer?.();
    if (!r) return;
    r.setSculptMode?.('off');
    r.setBuilderMode?.(initialMode);
    const isEn = (getLang?.() || 'zh') === 'en';
    showToast?.(
      initialMode === 'path'
        ? (isEn ? 'Drag across island to lay stone path & auto-bridges' : '在浮屿上拖动一笔成路 · 遇水或跨谷自动生成拱桥/吊桥')
        : (isEn ? 'Tap terrain to place structure · drag sky to rotate' : '轻触地面贴坡建造 · 拖空白星空旋转视角')
    );
  }

  function close() {
    getRenderer()?.setBuilderMode?.('off');
  }

  function syncState(st) {
    activeMode = FEATURE_FLAGS.ENABLE_POETIC_BUILDER ? (st?.mode || 'off') : 'off';
    canUndo = Boolean(st?.canUndo);
    canRedo = Boolean(st?.canRedo);
    render();
  }

  return { open, close, syncState, isOpen: () => activeMode !== 'off' };
}
