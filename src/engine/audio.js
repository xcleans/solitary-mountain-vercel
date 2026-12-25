export const SOUNDSCAPE_PRESETS = [
  { id: 'wind', collector: false },
  { id: 'hearth', collector: true },
  { id: 'temple_rain', collector: true },
  { id: 'whale_song', collector: true },
  { id: 'guqin_pentatonic', collector: true }
];

// 零外部依赖 Web Audio API 程序化环境声景（12 秒呼吸同频松涛山风 + 典藏声景：雪夜炭火/古刹檐雨/深海鲸歌/古琴五调）
export class AmbientSoundscape {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.windGain = null;
    this.windFilter = null;
    this.rainGain = null;
    this.hearthGain = null;
    this.whaleGain = null;
    this.whaleOsc = null;
    this.preset = localStorage.getItem('fushan_soundscape') || 'wind';
    this._accentTimer = 0;
    this.muted = localStorage.getItem('fushan_muted') === '1';
    this.started = false;
    this.weatherMode = 'clear';
  }

  _ensureContext() {
    if (this.ctx) return true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    this.ctx = new AudioCtx();

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.72;
    this.masterGain.connect(this.ctx.destination);

    // 4 秒循环布朗/粉红混合噪声缓冲
    const bufferSize = this.ctx.sampleRate * 4;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const out = noiseBuffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      out[i] = (lastOut + 0.025 * white) / 1.025;
      lastOut = out[i];
      out[i] *= 2.4;
    }

    // 1) 呼吸同频松涛山风层（滤波器与音量直接由 12s 呼吸曲线驱动）
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = noiseBuffer;
    windSrc.loop = true;

    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 320;
    this.windFilter.Q.value = 1.5;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.12;

    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    windSrc.start();

    // 2) 细雨丝声层
    const rainSrc = this.ctx.createBufferSource();
    rainSrc.buffer = noiseBuffer;
    rainSrc.loop = true;

    const rainFilter = this.ctx.createBiquadFilter();
    rainFilter.type = 'highpass';
    rainFilter.frequency.value = 1800;

    this.rainGain = this.ctx.createGain();
    this.rainGain.gain.value = 0.0;

    rainSrc.connect(rainFilter);
    rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.masterGain);
    rainSrc.start();

    // 3) 典藏声景层：雪夜炭火低频暖噪
    const hearthSrc = this.ctx.createBufferSource();
    hearthSrc.buffer = noiseBuffer;
    hearthSrc.loop = true;
    const hearthFilter = this.ctx.createBiquadFilter();
    hearthFilter.type = 'lowpass';
    hearthFilter.frequency.value = 180;
    this.hearthGain = this.ctx.createGain();
    this.hearthGain.gain.value = 0.0;
    hearthSrc.connect(hearthFilter);
    hearthFilter.connect(this.hearthGain);
    this.hearthGain.connect(this.masterGain);
    hearthSrc.start();

    // 4) 典藏声景层：深海鲸歌低频共鸣垫音
    this.whaleOsc = this.ctx.createOscillator();
    this.whaleOsc.type = 'sine';
    this.whaleOsc.frequency.value = 68;
    const whaleFilter = this.ctx.createBiquadFilter();
    whaleFilter.type = 'lowpass';
    whaleFilter.frequency.value = 260;
    this.whaleGain = this.ctx.createGain();
    this.whaleGain.gain.value = 0.0;
    this.whaleOsc.connect(whaleFilter);
    whaleFilter.connect(this.whaleGain);
    this.whaleGain.connect(this.masterGain);
    this.whaleOsc.start();

    this.started = true;
    this._applyPresetGains();
    this._ensureAccentLoop();
    return true;
  }

  setPreset(presetId) {
    const valid = SOUNDSCAPE_PRESETS.some((p) => p.id === presetId) ? presetId : 'wind';
    this.preset = valid;
    localStorage.setItem('fushan_soundscape', valid);
    if (this.ctx) {
      this._applyPresetGains();
      this._ensureAccentLoop();
    }
  }

  _applyPresetGains() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const isHearth = this.preset === 'hearth';
    const isTemple = this.preset === 'temple_rain';
    const isWhale = this.preset === 'whale_song';
    if (this.hearthGain) this.hearthGain.gain.setTargetAtTime(isHearth ? 0.22 : 0.0, now, 0.7);
    if (this.whaleGain) this.whaleGain.gain.setTargetAtTime(isWhale ? 0.06 : 0.0, now, 1.0);
    if (this.rainGain) {
      const rainTarget = isTemple ? 0.13 : (this.weatherMode === 'rain' ? 0.085 : 0.0);
      this.rainGain.gain.setTargetAtTime(rainTarget, now, 0.7);
    }
  }

  _ensureAccentLoop() {
    if (this._accentTimer) {
      clearInterval(this._accentTimer);
      this._accentTimer = 0;
    }
    if (this.preset === 'wind') return;
    const intervalMs = this.preset === 'hearth' ? 950 : (this.preset === 'guqin_pentatonic' ? 2600 : 4800);
    this._accentTimer = setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== 'running' || (typeof document !== 'undefined' && document.hidden)) return;
      if (this.preset === 'hearth') this._playCrackle();
      else if (this.preset === 'temple_rain' && Math.random() < 0.45) this._playTempleBell();
      else if (this.preset === 'whale_song' && Math.random() < 0.6) this._playWhaleCall();
      else if (this.preset === 'guqin_pentatonic' && Math.random() < 0.75) this._playPentatonicPluck();
    }, intervalMs);
  }

  _playCrackle() {
    if (Math.random() > 0.55) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1100 + Math.random() * 1900, now);
    osc.frequency.exponentialRampToValueAtTime(180, now + 0.045);
    g.gain.setValueAtTime(0.025 + Math.random() * 0.025, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  _playTempleBell() {
    const now = this.ctx.currentTime;
    [130.81, 261.63, 392.0].forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      g.gain.setValueAtTime(0.032 / (idx + 1), now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 4.2 - idx * 0.6);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 4.3);
    });
  }

  _playWhaleCall() {
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const startF = 115 + Math.random() * 65;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(startF * 1.45, now + 1.4);
    osc.frequency.exponentialRampToValueAtTime(startF * 0.72, now + 3.6);
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(0.045, now + 1.1);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 3.7);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 3.8);
  }

  setOnPluck(fn) {
    this._onPluck = typeof fn === 'function' ? fn : null;
  }

  _playPentatonicPluck() {
    this._onPluck?.();
    // 宫商角徵羽五声音阶（C4 / D4 / E4 / G4 / A4 / C5）
    const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
    const freq = scale[Math.floor(Math.random() * scale.length)];
    this._triggerGuqinTone(freq, 0.048, 2.4);
  }

  _triggerGuqinTone(freq, peakGain = 0.055, decaySec = 2.6) {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const overtone = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const og = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 2.0, now);

    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(peakGain, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, now + decaySec);

    og.gain.setValueAtTime(0.0004, now);
    og.gain.linearRampToValueAtTime(peakGain * 0.28, now + 0.018);
    og.gain.exponentialRampToValueAtTime(0.0001, now + decaySec * 0.55);

    osc.connect(g);
    overtone.connect(og);
    g.connect(this.masterGain);
    og.connect(this.masterGain);
    osc.start(now);
    overtone.start(now);
    osc.stop(now + decaySec + 0.08);
    overtone.stop(now + decaySec * 0.6 + 0.08);
  }

  // 拨动底部 7 根地脉光丝 → 奏响五声调式古琴泛音（无半音冲突）
  playLeyString(stringIndex = 0) {
    if (this.muted) return;
    if (!this._ensureContext()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    const scale = [196.0, 220.0, 261.63, 293.66, 329.63, 392.0, 440.0];
    const freq = scale[Math.abs(Math.floor(stringIndex)) % scale.length];
    this._triggerGuqinTone(freq, 0.062, 2.8);
  }

  // 整点星海彗星同频 15 秒开场空灵和弦
  playCometSyncChord() {
    if (this.muted) return;
    if (!this._ensureContext()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    [261.63, 392.0, 523.25, 659.25].forEach((f, idx) => {
      setTimeout(() => {
        if (!this.muted) this._triggerGuqinTone(f, 0.042, 3.8);
      }, idx * 240);
    });
  }

  unlock() {
    if (!this._ensureContext()) return;
    if (this.ctx.state === 'suspended' && !this.muted) {
      this.ctx.resume().catch(() => {});
    }
  }

  // 创世成山瞬间平滑淡入山风环境音（严格尊重用户历史静音偏好，避免突兀爆音）
  fadeInAmbient(durationSec = 1.8) {
    if (this.muted) return;
    const wasStarted = Boolean(this.ctx);
    if (!this._ensureContext()) return;
    const now = this.ctx.currentTime;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this.masterGain) {
      this.masterGain.gain.cancelScheduledValues(now);
      const startVal = wasStarted ? Math.max(0.002, this.masterGain.gain.value) : 0.002;
      this.masterGain.gain.setValueAtTime(startVal, now);
      this.masterGain.gain.exponentialRampToValueAtTime(0.72, now + Math.max(0.4, durationSec));
    }
  }

  getMediaStream() {
    if (this.muted) return null;
    if (!this._ensureContext()) return null;
    if (typeof this.ctx.createMediaStreamDestination !== 'function') return null;
    if (!this._mediaDest) {
      this._mediaDest = this.ctx.createMediaStreamDestination();
      this.masterGain.connect(this._mediaDest);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this._mediaDest.stream;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    localStorage.setItem('fushan_muted', this.muted ? '1' : '0');
    if (this.ctx && this.masterGain) {
      if (!this.muted && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.72, this.ctx.currentTime, 0.25);
    } else if (!this.muted) {
      this.unlock();
    }
  }

  updateWeather(weatherMode) {
    this.weatherMode = weatherMode;
    if (!this.ctx || !this.rainGain) return;
    this._applyPresetGains();
  }

  // 与 12 秒非对称呼吸曲线实时同频（吸气风起，呼气风落）
  syncBreath(breath01, depthAttenuation = 1.0) {
    if (!this.ctx || !this.windFilter || !this.windGain || this.muted) return;
    const now = this.ctx.currentTime;
    const baseGain = this.weatherMode === 'fog' ? 0.07 : 0.095;
    const targetFreq = 230 + breath01 * 310;
    const targetGain = (baseGain + breath01 * 0.115) * Math.max(0.35, depthAttenuation);
    this.windFilter.frequency.setTargetAtTime(targetFreq, now, 0.18);
    this.windGain.gain.setTargetAtTime(targetGain, now, 0.22);
  }

  playWarpWhoosh() {
    if (this.muted) return;
    if (!this._ensureContext()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.55);
    osc.frequency.exponentialRampToValueAtTime(180, now + 1.15);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.065, now + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.2);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 1.25);
  }

  playChime(freq = 528) {
    if (this.muted) return;
    if (!this._ensureContext()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.5);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 1.55);
  }

  playGuqinChord() {
    if (this.muted) return;
    this.playChime(392);
    setTimeout(() => this.playChime(523.25), 240);
    setTimeout(() => this.playChime(659.25), 480);
  }
}
