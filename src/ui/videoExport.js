import { getRealCelestialInfo } from '../engine/celestial.js';
import { getSeasonProfile } from '../engine/seasons.js';
import { getLang, t } from '../i18n/index.js';
import { wrapCanvasText } from './cardExport.js';

const FONT_STACK = '"PingFang SC", "Hiragino Kaku Gothic ProN", "Noto Sans SC", -apple-system, sans-serif';

function pickSupportedMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm'
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}

let activeRecording = false;

export function isVideoRecording() {
  return activeRecording;
}

// 录制 8 秒竖屏实况短视频 或 12 秒 1080×1920 无水印实况壁纸
export function exportBreathingVideo({
  srcCanvas,
  audio,
  day,
  planetId,
  quote = '',
  durationSec = 8,
  wallpaperMode = false,
  getLocalizedSeasonName,
  getLocalizedWeatherLabel,
  onProgress,
  showToast
}) {
  if (activeRecording) return Promise.resolve(false);
  if (!srcCanvas) {
    showToast?.(t('toastCanvasNotReady'));
    return Promise.resolve(false);
  }
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    showToast?.(t('toastVideoUnsupported'));
    return Promise.resolve(false);
  }

  activeRecording = true;
  const width = wallpaperMode ? 1080 : 720;
  const height = wallpaperMode ? 1920 : 1280;
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');

  const s = getSeasonProfile(day);
  const seasonName = getLocalizedSeasonName(s);
  const weatherLabel = getLocalizedWeatherLabel(s);
  const cel = getRealCelestialInfo(new Date(), getLang());
  const cleanQuote = String(quote || '').trim();
  const formattedQuote = cleanQuote
    ? (getLang() === 'en' ? `“${cleanQuote}”` : `「${cleanQuote}」`)
    : '';

  const videoStream = out.captureStream(30);
  const tracks = [...videoStream.getVideoTracks()];
  try {
    const audioStream = audio?.getMediaStream?.();
    if (audioStream) {
      tracks.push(...audioStream.getAudioTracks());
    }
  } catch {
    // 静音或浏览器不支持 WebAudio 轨道时自动退回纯画面录制
  }

  const combinedStream = new MediaStream(tracks);
  const mimeType = pickSupportedMimeType();
  const bitrate = wallpaperMode ? 6_000_000 : 3_200_000;
  let recorder;
  try {
    recorder = new MediaRecorder(
      combinedStream,
      mimeType ? { mimeType, videoBitsPerSecond: bitrate } : { videoBitsPerSecond: bitrate }
    );
  } catch {
    activeRecording = false;
    videoStream.getTracks().forEach((tr) => tr.stop());
    showToast?.(t('toastVideoUnsupported'));
    return Promise.resolve(false);
  }

  const chunks = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const startedAt = performance.now();
  const totalMs = Math.max(4, Math.min(12, durationSec)) * 1000;
  let rafId = 0;
  let lastSecReported = -1;

  function drawFrame(now) {
    const elapsed = now - startedAt;
    const progress = Math.min(1, elapsed / totalMs);
    const secNow = Math.min(durationSec, Math.floor(elapsed / 1000));
    if (secNow !== lastSecReported) {
      lastSecReported = secNow;
      onProgress?.(secNow, durationSec);
    }

    // 1) 季节天色背景
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, s.skyTop);
    bg.addColorStop(0.55, s.skyMid);
    bg.addColorStop(1, '#060a13');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // 2) 实时 3D 浮山画面等比裁切居中
    const ratio = Math.max(width / Math.max(1, srcCanvas.width), (wallpaperMode ? height : height * 0.78) / Math.max(1, srcCanvas.height));
    const dw = srcCanvas.width * ratio;
    const dh = srcCanvas.height * ratio;
    ctx.drawImage(srcCanvas, (width - dw) / 2, (height - dh) / 2 - (wallpaperMode ? 0 : 20), dw, dh);

    if (!wallpaperMode) {
      // 3) 上下柔暗渐隐以凸显文字与印章
      const topFade = ctx.createLinearGradient(0, 0, 0, 220);
      topFade.addColorStop(0, 'rgba(6, 10, 19, 0.72)');
      topFade.addColorStop(1, 'rgba(6, 10, 19, 0)');
      ctx.fillStyle = topFade;
      ctx.fillRect(0, 0, width, 220);

      const botFade = ctx.createLinearGradient(0, height - 380, 0, height);
      botFade.addColorStop(0, 'rgba(6, 10, 19, 0)');
      botFade.addColorStop(0.55, 'rgba(6, 10, 19, 0.78)');
      botFade.addColorStop(1, 'rgba(6, 10, 19, 0.94)');
      ctx.fillStyle = botFade;
      ctx.fillRect(0, height - 380, width, 380);

      // 4) 金色细框
      ctx.strokeStyle = 'rgba(246, 213, 142, 0.36)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(30, 30, width - 60, height - 60);

      // 5) 顶部标题与节气月相印章
      ctx.fillStyle = '#f6d58e';
      ctx.font = `600 28px ${FONT_STACK}`;
      ctx.fillText(t('cardTitle'), 56, 92);

      ctx.save();
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(246, 213, 142, 0.86)';
      ctx.font = `500 18px ${FONT_STACK}`;
      ctx.fillText(`${cel.moonIcon} ${cel.sealText}`, width - 56, 89);
      ctx.restore();

      // 6) 底部金句与坐标信息
      if (formattedQuote) {
        ctx.fillStyle = '#f6d58e';
        ctx.font = `500 26px ${FONT_STACK}`;
        const lines = wrapCanvasText(ctx, formattedQuote, width - 112).slice(0, 2);
        let qy = height - 214;
        for (const line of lines) {
          ctx.fillText(line, 56, qy);
          qy += 40;
        }
      }

      ctx.fillStyle = 'rgba(238, 243, 251, 0.84)';
      ctx.font = '20px monospace';
      ctx.fillText(`SOLITARY MOUNTAIN // ${planetId}`, 56, height - 116);

      ctx.fillStyle = 'rgba(238, 243, 251, 0.62)';
      ctx.font = `19px ${FONT_STACK}`;
      ctx.fillText(t('cardMetaLine', { day: Math.floor(day), season: seasonName, weather: weatherLabel }), 56, height - 76);

      // 7) 极细底部呼吸进度光线
      ctx.fillStyle = 'rgba(246, 213, 142, 0.52)';
      ctx.fillRect(30, height - 32, (width - 60) * progress, 2);
    }

    if (elapsed < totalMs && recorder.state === 'recording') {
      rafId = requestAnimationFrame(drawFrame);
    } else if (recorder.state === 'recording') {
      recorder.stop();
    }
  }

  return new Promise((resolve) => {
    recorder.onstop = () => {
      cancelAnimationFrame(rafId);
      activeRecording = false;
      videoStream.getTracks().forEach((tr) => tr.stop());
      const outMime = recorder.mimeType || mimeType || 'video/webm';
      const ext = outMime.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type: outMime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = wallpaperMode
        ? `fushan-wallpaper-12s-${Date.now().toString(36)}.${ext}`
        : `fushan-live-${Date.now().toString(36)}.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      onProgress?.(durationSec, durationSec, true);
      showToast?.(t(wallpaperMode ? 'toastWallpaperExported' : 'toastVideoExported'));
      resolve(true);
    };

    recorder.onerror = () => {
      cancelAnimationFrame(rafId);
      activeRecording = false;
      videoStream.getTracks().forEach((tr) => tr.stop());
      onProgress?.(0, durationSec, true);
      showToast?.(t('toastVideoUnsupported'));
      resolve(false);
    };

    showToast?.(t('toastVideoRecording', { sec: durationSec }));
    recorder.start(250);
    rafId = requestAnimationFrame(drawFrame);
  });
}
