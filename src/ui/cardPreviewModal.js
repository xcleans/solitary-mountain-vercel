import { t } from '../i18n/index.js';

function canvasToBlob(canvas) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

function triggerDirectDownload(dataUrl, filename) {
  const a = document.createElement('a');
  a.download = filename;
  a.href = dataUrl;
  a.click();
}

let overlayEl = null;

function ensurePreviewOverlay() {
  if (overlayEl) return overlayEl;
  overlayEl = document.createElement('div');
  overlayEl.id = 'cardPreviewOverlay';
  overlayEl.className = 'card-preview-overlay';
  overlayEl.innerHTML = `
    <div class="card-preview-sheet glass" role="dialog" aria-modal="true">
      <div class="card-preview-head">
        <strong id="cardPreviewTitle"></strong>
        <button class="drawer-close-btn" id="cardPreviewCloseBtn" type="button" aria-label="Close">✕</button>
      </div>
      <div class="card-preview-themes" id="cardPreviewThemes" style="display:none">
        <button class="btn small glass active" data-theme="night" type="button" id="previewThemeNight"></button>
        <button class="btn small glass" data-theme="paper" type="button" id="previewThemePaper"></button>
      </div>
      <div class="card-preview-stage">
        <img id="cardPreviewImg" alt="Card Preview" />
      </div>
      <div class="card-preview-hint" id="cardPreviewHint"></div>
      <div class="card-preview-actions">
        <button class="btn small glass active" id="cardPreviewShareBtn" type="button"></button>
        <button class="btn small glass" id="cardPreviewSaveAsBtn" type="button"></button>
        <button class="btn small glass" id="cardPreviewDownloadBtn" type="button"></button>
      </div>
    </div>
  `;
  document.body.appendChild(overlayEl);
  overlayEl.addEventListener('click', (e) => {
    if (e.target === overlayEl) overlayEl.classList.remove('open');
  });
  overlayEl.querySelector('#cardPreviewCloseBtn').onclick = () => overlayEl.classList.remove('open');
  return overlayEl;
}

// 统一卡片预览工坊：先所见即所得预览（支持暗夜/素笺实时切换），再选择系统分享/存相册、自选保存路径或直接下载
export function openCardPreviewModal({
  title,
  renderCanvas,
  initialTheme = 'night',
  supportsThemeSwitch = false,
  shareText = '',
  showToast
}) {
  const el = ensurePreviewOverlay();
  const titleEl = el.querySelector('#cardPreviewTitle');
  const themesEl = el.querySelector('#cardPreviewThemes');
  const nightBtn = el.querySelector('#previewThemeNight');
  const paperBtn = el.querySelector('#previewThemePaper');
  const imgEl = el.querySelector('#cardPreviewImg');
  const hintEl = el.querySelector('#cardPreviewHint');
  const shareBtn = el.querySelector('#cardPreviewShareBtn');
  const saveAsBtn = el.querySelector('#cardPreviewSaveAsBtn');
  const downloadBtn = el.querySelector('#cardPreviewDownloadBtn');

  let currentTheme = initialTheme;
  let currentResult = null;
  let currentDataUrl = '';

  titleEl.textContent = title || t('cardPreviewTitle');
  hintEl.textContent = t('cardPreviewLongPressHint');
  nightBtn.textContent = t('themeNightBtn');
  paperBtn.textContent = t('themePaperBtn');
  shareBtn.textContent = t('cardPreviewShareBtn');
  saveAsBtn.textContent = t('cardPreviewSaveAsBtn');
  downloadBtn.textContent = t('cardPreviewDownloadBtn');

  themesEl.style.display = supportsThemeSwitch ? 'flex' : 'none';

  function refreshPreview(theme) {
    currentTheme = theme;
    nightBtn.classList.toggle('active', theme === 'night');
    paperBtn.classList.toggle('active', theme === 'paper');
    currentResult = renderCanvas(theme);
    if (!currentResult?.canvas) return;
    currentDataUrl = currentResult.canvas.toDataURL('image/png');
    imgEl.src = currentDataUrl;
  }

  nightBtn.onclick = () => refreshPreview('night');
  paperBtn.onclick = () => refreshPreview('paper');

  // 1) 直接分享 / 存至手机相册（Web Share API Level 2）
  shareBtn.onclick = async () => {
    if (!currentResult?.canvas) return;
    try {
      const blob = await canvasToBlob(currentResult.canvas);
      if (!blob) throw new Error('blob_failed');
      const file = new File([blob], currentResult.filename || 'fushan-card.png', { type: 'image/png' });
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        const sharePayload = {
          title: title || 'Solitary Mountain · 浮山',
          text: shareText || t('cardPreviewShareDefaultText')
        };
        if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
          sharePayload.files = [file];
        }
        await navigator.share(sharePayload);
        showToast?.(t('toastCardShared'));
        return;
      }
      // 桌面不支持 Web Share 时降级为复制到剪贴板或下载
      if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        showToast?.(t('toastCardCopiedClipboard'));
        return;
      }
      triggerDirectDownload(currentDataUrl, currentResult.filename || 'fushan-card.png');
      showToast?.(t('toastCardExported'));
    } catch (err) {
      if (err?.name === 'AbortError') return;
      triggerDirectDownload(currentDataUrl, currentResult.filename || 'fushan-card.png');
      showToast?.(t('toastCardExported'));
    }
  };

  // 2) 自由选择保存位置（File System Access API，移动端自动降级为下载/相册提示）
  saveAsBtn.onclick = async () => {
    if (!currentResult?.canvas) return;
    const filename = currentResult.filename || 'fushan-card.png';
    try {
      const blob = await canvasToBlob(currentResult.canvas);
      if (typeof window.showSaveFilePicker === 'function' && blob) {
        const handle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: 'PNG Image', accept: { 'image/png': ['.png'] } }]
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        showToast?.(t('toastCardSavedToLocation'));
        return;
      }
      triggerDirectDownload(currentDataUrl, filename);
      showToast?.(t('toastCardSavedFallback'));
    } catch (err) {
      if (err?.name === 'AbortError') return;
      triggerDirectDownload(currentDataUrl, filename);
      showToast?.(t('toastCardExported'));
    }
  };

  // 3) 快速直接下载
  downloadBtn.onclick = () => {
    if (!currentDataUrl || !currentResult) return;
    triggerDirectDownload(currentDataUrl, currentResult.filename || 'fushan-card.png');
    showToast?.(t('toastCardExported'));
  };

  refreshPreview(initialTheme);
  el.classList.add('open');
}
