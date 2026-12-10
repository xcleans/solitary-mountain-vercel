import { getRealCelestialInfo } from '../engine/celestial.js';
import { getSeasonProfile } from '../engine/seasons.js';
import { getLang, getLangMeta, t } from '../i18n/index.js';
import { openCardPreviewModal } from './cardPreviewModal.js';
import { drawQrOnCanvas } from './qrCanvas.js';

const FONT_STACK = '"PingFang SC", "Hiragino Kaku Gothic ProN", "Noto Sans SC", -apple-system, sans-serif';

// 兼容中/日/英的 Canvas 文本自动换行
export function wrapCanvasText(ctx, text, maxWidth) {
  const lines = [];
  const hasSpaces = /\s/.test(text) && !/[\u4e00-\u9fff\u3040-\u30ff]/.test(text);
  const tokens = hasSpaces ? text.split(' ') : [...text];
  let current = '';
  for (const tok of tokens) {
    const candidate = current ? (hasSpaces ? `${current} ${tok}` : `${current}${tok}`) : tok;
    if (ctx.measureText(candidate).width > maxWidth && current) {
      lines.push(current);
      current = tok;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function downloadCanvas(canvas, filename) {
  const a = document.createElement('a');
  a.download = filename;
  a.href = canvas.toDataURL('image/png');
  a.click();
}

// 导出 750×1180 竖版「漂流灯笺图」
export function exportLanternCard({
  srcCanvas,
  planetId,
  fromPlanetId,
  text,
  day,
  weather,
  fallbackDay,
  getLocalizedSeasonName,
  showToast
}) {
  const out = document.createElement('canvas');
  out.width = 750;
  out.height = 1180;
  const ctx = out.getContext('2d');
  const d = Number(day || fallbackDay);
  const s = getSeasonProfile(d);
  const seasonName = getLocalizedSeasonName(s);
  const wLabel = (!weather || weather === 'auto') ? t(`seasonWeather_${s.id}`) : t(`weather_${weather}`);

  const bg = ctx.createLinearGradient(0, 0, 0, 1180);
  bg.addColorStop(0, s.skyTop);
  bg.addColorStop(0.5, s.skyMid);
  bg.addColorStop(1, '#070b14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 750, 1180);

  if (srcCanvas) {
    ctx.save();
    ctx.globalAlpha = 0.85;
    const ratio = Math.max(750 / srcCanvas.width, 620 / srcCanvas.height);
    const dw = srcCanvas.width * ratio;
    const dh = srcCanvas.height * ratio;
    ctx.drawImage(srcCanvas, (750 - dw) / 2, 70 + (620 - dh) / 2, dw, dh);
    ctx.restore();
  }

  const fade = ctx.createLinearGradient(0, 480, 0, 1180);
  fade.addColorStop(0, 'rgba(7,11,20,0)');
  fade.addColorStop(0.38, 'rgba(7,11,20,0.88)');
  fade.addColorStop(1, 'rgba(7,11,20,0.98)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 480, 750, 700);

  ctx.strokeStyle = 'rgba(246, 213, 142, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, 678, 1108);

  ctx.fillStyle = '#f6d58e';
  ctx.font = `600 28px ${FONT_STACK}`;
  ctx.fillText(t('lanternCardTitle'), 64, 98);

  ctx.fillStyle = 'rgba(123, 227, 246, 0.85)';
  ctx.font = '18px monospace';
  ctx.fillText(`LANTERN // ${fromPlanetId}`, 64, 132);

  ctx.fillStyle = 'rgba(238, 243, 251, 0.65)';
  ctx.font = `22px ${FONT_STACK}`;
  ctx.fillText(t('lanternCardFrom', { id: fromPlanetId }), 64, 748);

  ctx.fillStyle = '#f6d58e';
  ctx.font = `600 30px ${FONT_STACK}`;
  const quote = getLang() === 'en' ? `“${text}”` : `「${text}」`;
  const lines = wrapCanvasText(ctx, quote, 620);
  let lineY = 816;
  for (const line of lines.slice(0, 4)) {
    ctx.fillText(line, 64, lineY);
    lineY += 48;
  }

  ctx.fillStyle = 'rgba(238, 243, 251, 0.52)';
  ctx.font = `20px ${FONT_STACK}`;
  const dateStr = new Date().toLocaleDateString(getLangMeta().htmlLang, { year: 'numeric', month: '2-digit', day: '2-digit' });
  ctx.fillText(t('oracleCardFoot1', { day: Math.floor(d), season: seasonName, weather: wLabel, date: dateStr }), 64, 1068);
  ctx.fillText(`Solitary Mountain · ${planetId}`, 64, 1104);

  openCardPreviewModal({
    title: t('lanternCardTitle'),
    renderCanvas: () => ({ canvas: out, filename: `fushan-lantern-${Date.now().toString(36)}.png` }),
    shareText: text,
    showToast
  });
}

// 导出 750×1180 竖版「山灵回响签图」（预览内支持 暗夜星海版 / 素笺宣纸版 实时切换）
export function exportOracleSignCard(opts) {
  const {
    srcCanvas,
    planetId,
    day,
    question,
    answer,
    seasonName,
    weatherLabel,
    source,
    theme = 'night',
    showToast
  } = opts;

  function buildOracleCanvas(activeTheme) {
    const out = document.createElement('canvas');
    out.width = 750;
    out.height = 1180;
    const ctx = out.getContext('2d');
    const s = getSeasonProfile(day);
    const cel = getRealCelestialInfo(new Date(), getLang());
    const dateStr = new Date().toLocaleDateString(getLangMeta().htmlLang, { year: 'numeric', month: '2-digit', day: '2-digit' });
    const shortQ = question ? `${question.slice(0, 28)}${question.length > 28 ? '…' : ''}` : '';
    const quote = getLang() === 'en' ? `“${answer}”` : `「${answer}」`;

    if (activeTheme === 'paper') {
      const bg = ctx.createLinearGradient(0, 0, 0, 1180);
      bg.addColorStop(0, '#f9f5eb');
      bg.addColorStop(0.6, '#f3ecdc');
      bg.addColorStop(1, '#eae0cc');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 750, 1180);

      ctx.fillStyle = 'rgba(120, 102, 76, 0.035)';
      for (let y = 16; y < 1180; y += 14) ctx.fillRect(0, y, 750, 1);

      ctx.fillStyle = 'rgba(42, 54, 68, 0.08)';
      ctx.beginPath();
      ctx.moveTo(0, 560);
      ctx.quadraticCurveTo(180, 410, 360, 495);
      ctx.quadraticCurveTo(540, 355, 750, 470);
      ctx.lineTo(750, 620);
      ctx.lineTo(0, 620);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = 'rgba(34, 46, 58, 0.14)';
      ctx.beginPath();
      ctx.moveTo(0, 600);
      ctx.quadraticCurveTo(220, 495, 420, 550);
      ctx.quadraticCurveTo(600, 455, 750, 540);
      ctx.lineTo(750, 640);
      ctx.lineTo(0, 640);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(55, 65, 81, 0.24)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(40, 40, 670, 1100);
      ctx.strokeStyle = 'rgba(55, 65, 81, 0.1)';
      ctx.strokeRect(48, 48, 654, 1084);

      ctx.fillStyle = '#27313d';
      ctx.font = `600 30px ${FONT_STACK}`;
      ctx.fillText(t('oracleCardTitle'), 76, 116);

      ctx.fillStyle = 'rgba(55, 65, 81, 0.56)';
      ctx.font = '17px monospace';
      ctx.fillText(`ORACLE // ${planetId}`, 76, 150);

      ctx.save();
      ctx.strokeStyle = '#b83b2d';
      ctx.fillStyle = 'rgba(184, 59, 45, 0.07)';
      ctx.lineWidth = 2;
      ctx.fillRect(546, 78, 128, 56);
      ctx.strokeRect(546, 78, 128, 56);
      ctx.fillStyle = '#b83b2d';
      ctx.textAlign = 'center';
      ctx.font = `600 18px ${FONT_STACK}`;
      ctx.fillText(`${cel.termName}`, 610, 104);
      ctx.font = `14px ${FONT_STACK}`;
      ctx.fillText(`${cel.moonIcon} ${cel.moonName}`, 610, 126);
      ctx.restore();

      ctx.fillStyle = 'rgba(55, 65, 81, 0.65)';
      ctx.font = `22px ${FONT_STACK}`;
      ctx.fillText(question ? t('oracleCardQ', { q: shortQ }) : t('oracleCardSilentQ'), 76, 706);

      ctx.fillStyle = '#1f2937';
      ctx.font = `600 32px ${FONT_STACK}`;
      const lines = wrapCanvasText(ctx, quote, 598);
      let lineY = 776;
      for (const line of lines.slice(0, 4)) {
        ctx.fillText(line, 76, lineY);
        lineY += 52;
      }

      ctx.fillStyle = 'rgba(55, 65, 81, 0.56)';
      ctx.font = `19px ${FONT_STACK}`;
      ctx.fillText(t('oracleCardFoot1', { day: Math.floor(day), season: seasonName, weather: weatherLabel, date: dateStr }), 76, 1054);
      ctx.fillText('mountain.flowupx.io · Solitary Mountain', 76, 1090);

      return { canvas: out, filename: `fushan-oracle-paper-${Date.now().toString(36)}.png` };
    }

    const bg = ctx.createLinearGradient(0, 0, 0, 1180);
    bg.addColorStop(0, s.skyTop);
    bg.addColorStop(0.5, s.skyMid);
    bg.addColorStop(1, '#070b14');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 750, 1180);

    if (srcCanvas) {
      ctx.save();
      ctx.globalAlpha = 0.86;
      const ratio = Math.max(750 / srcCanvas.width, 620 / srcCanvas.height);
      const dw = srcCanvas.width * ratio;
      const dh = srcCanvas.height * ratio;
      ctx.drawImage(srcCanvas, (750 - dw) / 2, 70 + (620 - dh) / 2, dw, dh);
      ctx.restore();
    }

    const fade = ctx.createLinearGradient(0, 480, 0, 1180);
    fade.addColorStop(0, 'rgba(7,11,20,0)');
    fade.addColorStop(0.38, 'rgba(7,11,20,0.88)');
    fade.addColorStop(1, 'rgba(7,11,20,0.98)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 480, 750, 700);

    ctx.strokeStyle = 'rgba(246, 213, 142, 0.45)';
    ctx.lineWidth = 2;
    ctx.strokeRect(36, 36, 678, 1108);

    ctx.fillStyle = '#f6d58e';
    ctx.font = `600 28px ${FONT_STACK}`;
    ctx.fillText(t('oracleCardTitle'), 64, 98);

    ctx.fillStyle = 'rgba(123, 227, 246, 0.85)';
    ctx.font = '18px monospace';
    ctx.fillText(`ORACLE // ${planetId}`, 64, 132);

    ctx.fillStyle = 'rgba(238, 243, 251, 0.65)';
    ctx.font = `22px ${FONT_STACK}`;
    ctx.fillText(question ? t('oracleCardQ', { q: shortQ }) : t('oracleCardSilentQ'), 64, 748);

    ctx.fillStyle = '#f6d58e';
    ctx.font = `600 30px ${FONT_STACK}`;
    const lines = wrapCanvasText(ctx, quote, 620);
    let lineY = 816;
    for (const line of lines.slice(0, 4)) {
      ctx.fillText(line, 64, lineY);
      lineY += 48;
    }

    ctx.fillStyle = 'rgba(238, 243, 251, 0.52)';
    ctx.font = `20px ${FONT_STACK}`;
    ctx.fillText(t('oracleCardFoot1', { day: Math.floor(day), season: seasonName, weather: weatherLabel, date: dateStr }), 64, 1068);
    ctx.fillText(t('oracleCardFoot2', { source: source || 'fallback' }), 64, 1104);

    return { canvas: out, filename: `fushan-oracle-${Date.now().toString(36)}.png` };
  }

  openCardPreviewModal({
    title: t('oracleCardTitle'),
    renderCanvas: buildOracleCanvas,
    initialTheme: theme,
    supportsThemeSwitch: true,
    shareText: answer,
    showToast
  });
}

// 导出 750×1334 竖版标本档案卡
export function exportSpecimenCard({
  srcCanvas,
  day,
  labelId,
  currentSeed,
  getLocalizedSeasonName,
  getLocalizedWeatherLabel,
  showToast
}) {
  if (!srcCanvas) return showToast?.(t('toastCanvasNotReady'));
  const out = document.createElement('canvas');
  out.width = 750;
  out.height = 1334;
  const ctx = out.getContext('2d');
  const s = getSeasonProfile(day);
  const wLabel = getLocalizedWeatherLabel(s);

  const bg = ctx.createLinearGradient(0, 0, 0, 1334);
  bg.addColorStop(0, s.skyTop);
  bg.addColorStop(0.55, s.skyMid);
  bg.addColorStop(1, '#070b14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 750, 1334);

  const ratio = Math.max(750 / srcCanvas.width, 900 / srcCanvas.height);
  const dw = srcCanvas.width * ratio;
  const dh = srcCanvas.height * ratio;
  ctx.drawImage(srcCanvas, (750 - dw) / 2, 120 + (900 - dh) / 2, dw, dh);

  ctx.strokeStyle = 'rgba(246, 213, 142, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, 678, 1262);

  ctx.fillStyle = '#f6d58e';
  ctx.font = `600 32px ${FONT_STACK}`;
  ctx.fillText(t('cardTitle'), 64, 108);

  const cel = getRealCelestialInfo(new Date(), getLang());
  ctx.save();
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(246, 213, 142, 0.86)';
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillText(`${cel.moonIcon} ${cel.sealText}`, 686, 104);
  ctx.restore();

  ctx.fillStyle = 'rgba(238, 243, 251, 0.85)';
  ctx.font = '24px monospace';
  ctx.fillText(`SPECIMEN // ${labelId}`, 64, 1140);
  ctx.fillStyle = 'rgba(238, 243, 251, 0.65)';
  ctx.font = `22px ${FONT_STACK}`;
  ctx.fillText(t('cardMetaLine', { day: Math.floor(day), season: getLocalizedSeasonName(s), weather: wLabel }), 64, 1190);
  ctx.fillText(t('cardSubLine', { seed: currentSeed }), 64, 1235);

  const visitUrl = `https://mountain.flowupx.io/?visitSeed=${encodeURIComponent(currentSeed)}&visitId=${encodeURIComponent(labelId)}`;
  drawQrOnCanvas(ctx, visitUrl, 574, 1134, 116, { fg: '#0c1424', bg: '#f8f5ec', quiet: 2 });

  openCardPreviewModal({
    title: t('cardTitle'),
    renderCanvas: () => ({ canvas: out, filename: `fushan-${labelId}.png` }),
    shareText: `${t('cardTitle')} · ${labelId}`,
    showToast
  });
}

// 导出 750×1180 竖版「双生山邀请函 / 双生星契卡」
export function exportTwinInviteCard({
  srcCanvas,
  planetId,
  twinCode,
  inviteUrl,
  day,
  getLocalizedSeasonName,
  showToast
}) {
  const out = document.createElement('canvas');
  out.width = 750;
  out.height = 1180;
  const ctx = out.getContext('2d');
  const s = getSeasonProfile(day);
  const seasonName = getLocalizedSeasonName(s);
  const cel = getRealCelestialInfo(new Date(), getLang());

  const bg = ctx.createLinearGradient(0, 0, 0, 1180);
  bg.addColorStop(0, s.skyTop);
  bg.addColorStop(0.5, s.skyMid);
  bg.addColorStop(1, '#070b14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 750, 1180);

  if (srcCanvas) {
    ctx.save();
    ctx.globalAlpha = 0.84;
    const ratio = Math.max(750 / srcCanvas.width, 620 / srcCanvas.height);
    const dw = srcCanvas.width * ratio;
    const dh = srcCanvas.height * ratio;
    ctx.drawImage(srcCanvas, (750 - dw) / 2, 70 + (620 - dh) / 2, dw, dh);
    ctx.restore();
  }

  const fade = ctx.createLinearGradient(0, 480, 0, 1180);
  fade.addColorStop(0, 'rgba(7,11,20,0)');
  fade.addColorStop(0.4, 'rgba(7,11,20,0.88)');
  fade.addColorStop(1, 'rgba(7,11,20,0.98)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 480, 750, 700);

  ctx.strokeStyle = 'rgba(246, 213, 142, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, 678, 1108);

  ctx.fillStyle = '#f6d58e';
  ctx.font = `600 28px ${FONT_STACK}`;
  ctx.fillText(t('twinCardTitle'), 64, 98);

  ctx.save();
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(246, 213, 142, 0.84)';
  ctx.font = `500 18px ${FONT_STACK}`;
  ctx.fillText(`${cel.moonIcon} ${cel.sealText}`, 686, 96);
  ctx.restore();

  ctx.fillStyle = 'rgba(123, 227, 246, 0.85)';
  ctx.font = '18px monospace';
  ctx.fillText(`TWIN BOND // ${planetId}`, 64, 132);

  // 中部双生星契暗号框
  ctx.fillStyle = 'rgba(246, 213, 142, 0.1)';
  ctx.strokeStyle = 'rgba(246, 213, 142, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.fillRect(64, 728, 622, 118);
  ctx.strokeRect(64, 728, 622, 118);

  ctx.fillStyle = 'rgba(238, 243, 251, 0.65)';
  ctx.font = `18px ${FONT_STACK}`;
  ctx.fillText(t('twinCardCodeLabel'), 88, 766);

  ctx.fillStyle = '#f6d58e';
  ctx.font = '700 34px monospace';
  ctx.fillText(twinCode, 88, 818);

  ctx.fillStyle = 'rgba(238, 243, 251, 0.82)';
  ctx.font = `22px ${FONT_STACK}`;
  const descLines = wrapCanvasText(ctx, t('twinCardDesc'), 460).slice(0, 2);
  let y = 892;
  for (const line of descLines) {
    ctx.fillText(line, 64, y);
    y += 38;
  }

  ctx.fillStyle = 'rgba(123, 227, 246, 0.88)';
  ctx.font = '16px monospace';
  const urlLines = wrapCanvasText(ctx, inviteUrl, 456).slice(0, 2);
  let uy = 1004;
  for (const line of urlLines) {
    ctx.fillText(line, 64, uy);
    uy += 26;
  }

  ctx.fillStyle = 'rgba(238, 243, 251, 0.5)';
  ctx.font = `19px ${FONT_STACK}`;
  ctx.fillText(`${t('modalSeasonDay', { day: Math.floor(day), season: seasonName })} · Solitary Mountain`, 64, 1106);

  drawQrOnCanvas(ctx, inviteUrl, 548, 956, 138, { fg: '#0c1424', bg: '#f8f5ec', quiet: 2 });
  ctx.save();
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(246, 213, 142, 0.78)';
  ctx.font = `15px ${FONT_STACK}`;
  ctx.fillText(t('twinCardScanHint'), 617, 1116);
  ctx.restore();

  openCardPreviewModal({
    title: t('twinCardTitle'),
    renderCanvas: () => ({ canvas: out, filename: `fushan-twin-${twinCode.replace(/[^a-zA-Z0-9_-]/g, '')}.png` }),
    shareText: `${t('twinCardTitle')} · ${twinCode} · ${inviteUrl}`,
    showToast
  });
}

// 导出 2160×3840 4K 超清无水印标本海报（典藏包专属）
export function export4KPosterCard({ srcCanvas, day, labelId, showToast }) {
  if (!srcCanvas) return showToast?.(t('toastCanvasNotReady'));
  const width = 2160;
  const height = 3840;
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const s = getSeasonProfile(day);
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, s.skyTop);
  bg.addColorStop(0.55, s.skyMid);
  bg.addColorStop(1, '#050811');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const ratio = Math.max(width / Math.max(1, srcCanvas.width), height / Math.max(1, srcCanvas.height));
  const dw = srcCanvas.width * ratio;
  const dh = srcCanvas.height * ratio;
  ctx.drawImage(srcCanvas, (width - dw) / 2, (height - dh) / 2, dw, dh);

  openCardPreviewModal({
    title: t('poster4KBtn'),
    renderCanvas: () => ({ canvas: out, filename: `fushan-4k-poster-${labelId || Date.now().toString(36)}.png` }),
    shareText: `${t('cardTitle')} 4K`,
    showToast
  });
}

// 导出 750×1334 竖版「月度情绪回溯年鉴」
export function exportMonthlyAlmanacCard({
  srcCanvas,
  planetId,
  day,
  monthLabel,
  stats,
  highlights = [],
  getLocalizedSeasonName,
  showToast
}) {
  const out = document.createElement('canvas');
  out.width = 750;
  out.height = 1334;
  const ctx = out.getContext('2d');
  const s = getSeasonProfile(day);
  const cel = getRealCelestialInfo(new Date(), getLang());

  const bg = ctx.createLinearGradient(0, 0, 0, 1334);
  bg.addColorStop(0, s.skyTop);
  bg.addColorStop(0.45, s.skyMid);
  bg.addColorStop(1, '#060a13');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 750, 1334);

  if (srcCanvas) {
    ctx.save();
    ctx.globalAlpha = 0.55;
    const ratio = Math.max(750 / srcCanvas.width, 620 / srcCanvas.height);
    const dw = srcCanvas.width * ratio;
    const dh = srcCanvas.height * ratio;
    ctx.drawImage(srcCanvas, (750 - dw) / 2, 40 + (620 - dh) / 2, dw, dh);
    ctx.restore();
  }

  const fade = ctx.createLinearGradient(0, 320, 0, 1334);
  fade.addColorStop(0, 'rgba(6,10,19,0.12)');
  fade.addColorStop(0.32, 'rgba(6,10,19,0.86)');
  fade.addColorStop(1, 'rgba(6,10,19,0.97)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 320, 750, 1014);

  ctx.strokeStyle = 'rgba(246, 213, 142, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, 678, 1262);

  ctx.fillStyle = '#f6d58e';
  ctx.font = `600 30px ${FONT_STACK}`;
  ctx.fillText(t('almanacCardTitle', { month: monthLabel }), 64, 102);

  ctx.save();
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(246, 213, 142, 0.84)';
  ctx.font = `500 18px ${FONT_STACK}`;
  ctx.fillText(`${cel.moonIcon} ${cel.sealText}`, 686, 100);
  ctx.restore();

  ctx.fillStyle = 'rgba(123, 227, 246, 0.85)';
  ctx.font = '18px monospace';
  ctx.fillText(`ALMANAC // ${planetId}`, 64, 138);

  // 月度 4 项统计
  const metrics = [
    [t('almanacStatOracles'), String(stats.oracles || 0)],
    [t('almanacStatLanterns'), String(stats.lanterns || 0)],
    [t('almanacStatRelics'), String(stats.relics || 0)],
    [t('almanacStatFocus'), `${stats.focusMinutes || 0}m`]
  ];
  metrics.forEach(([label, val], idx) => {
    const x = 64 + idx * 158;
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(x, 536, 146, 98);
    ctx.strokeStyle = 'rgba(246,213,142,0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, 536, 146, 98);
    ctx.fillStyle = '#f6d58e';
    ctx.font = '700 32px monospace';
    ctx.fillText(val, x + 16, 586);
    ctx.fillStyle = 'rgba(238,243,251,0.68)';
    ctx.font = `16px ${FONT_STACK}`;
    ctx.fillText(label, x + 16, 618);
  });

  // 精选本月回响
  ctx.fillStyle = 'rgba(238, 243, 251, 0.65)';
  ctx.font = `20px ${FONT_STACK}`;
  ctx.fillText(t('almanacHighlightsLabel'), 64, 696);

  let y = 746;
  const items = highlights.length ? highlights.slice(0, 3) : [t('almanacEmptyQuote')];
  for (const h of items) {
    ctx.fillStyle = '#f6d58e';
    ctx.font = `500 24px ${FONT_STACK}`;
    const q = getLang() === 'en' ? `“${h}”` : `「${h}」`;
    for (const line of wrapCanvasText(ctx, q, 612).slice(0, 2)) {
      ctx.fillText(line, 64, y);
      y += 38;
    }
    y += 28;
  }

  ctx.fillStyle = 'rgba(238, 243, 251, 0.5)';
  ctx.font = `19px ${FONT_STACK}`;
  ctx.fillText(`${t('modalSeasonDay', { day: Math.floor(day), season: getLocalizedSeasonName(s) })} · Solitary Mountain`, 64, 1250);

  openCardPreviewModal({
    title: t('almanacCardTitle', { month: monthLabel }),
    renderCanvas: () => ({ canvas: out, filename: `fushan-almanac-${monthLabel}.png` }),
    shareText: t('almanacCardTitle', { month: monthLabel }),
    showToast
  });
}
