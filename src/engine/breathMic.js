// 纯本地麦克风吹气气流检测（不录制、不上传任何音频，用户主动开启后方申请权限）
export function createBreathMicController({ onLevel, onBlowTrigger, onStateChange } = {}) {
  let active = false;
  let stream = null;
  let ctx = null;
  let analyser = null;
  let freqData = null;
  let rafId = null;
  let noiseFloor = 16;
  let smoothLevel = 0;
  let sustainSec = 0;
  let lastTriggerAt = 0;
  let lastTs = 0;

  function notify() {
    onStateChange?.(active);
  }

  function stop() {
    active = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
    analyser = null;
    freqData = null;
    smoothLevel = 0;
    sustainSec = 0;
    onLevel?.(0);
    notify();
  }

  function tick(now) {
    if (!active || !analyser || !freqData) return;
    rafId = requestAnimationFrame(tick);
    const dt = lastTs ? Math.min(0.08, Math.max(0.008, (now - lastTs) / 1000)) : 0.016;
    lastTs = now;

    analyser.getByteFrequencyData(freqData);
    // 吹气气流能量主要集中在 60Hz ~ 850Hz 宽带低频风噪
    const lowStart = 2;
    const lowEnd = Math.min(freqData.length - 1, 28);
    let lowSum = 0;
    for (let i = lowStart; i <= lowEnd; i++) lowSum += freqData[i];
    const lowAvg = lowSum / Math.max(1, lowEnd - lowStart + 1);

    // 慢速追踪环境底噪，避免在安静/略吵环境下误触发
    noiseFloor = lowAvg < noiseFloor + 12
      ? noiseFloor * 0.985 + lowAvg * 0.015
      : noiseFloor * 0.996 + lowAvg * 0.004;

    const excess = Math.max(0, lowAvg - Math.max(18, noiseFloor + 14));
    const rawLevel = Math.min(1, excess / 54);
    smoothLevel = smoothLevel * 0.78 + rawLevel * 0.22;
    onLevel?.(smoothLevel);

    if (smoothLevel > 0.38) {
      sustainSec += dt;
      if (sustainSec >= 0.62 && now - lastTriggerAt > 5200) {
        lastTriggerAt = now;
        sustainSec = 0;
        onBlowTrigger?.();
      }
    } else {
      sustainSec = Math.max(0, sustainSec - dt * 1.8);
    }
  }

  async function start() {
    if (active) return { ok: true };
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return { ok: false, reason: 'unsupported' };
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      freqData = new Uint8Array(analyser.frequencyBinCount);
      noiseFloor = 16;
      smoothLevel = 0;
      sustainSec = 0;
      lastTs = performance.now();
      active = true;
      notify();
      rafId = requestAnimationFrame(tick);
      return { ok: true };
    } catch {
      stop();
      return { ok: false, reason: 'denied' };
    }
  }

  async function toggle() {
    if (active) {
      stop();
      return { ok: true, active: false };
    }
    const res = await start();
    return { ...res, active };
  }

  return {
    start,
    stop,
    toggle,
    isActive: () => active
  };
}
