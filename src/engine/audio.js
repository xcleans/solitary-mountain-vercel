// 零外部依赖 Web Audio API 程序化环境声景（12 秒呼吸同频松涛山风 + 微雨声 + 虫洞滑音 + 五声音阶古琴/风铃）
export class AmbientSoundscape {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.windGain = null;
    this.windFilter = null;
    this.rainGain = null;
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

    this.started = true;
    return true;
  }

  unlock() {
    if (!this._ensureContext()) return;
    if (this.ctx.state === 'suspended' && !this.muted) {
      this.ctx.resume().catch(() => {});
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
    const now = this.ctx.currentTime;
    const isRain = weatherMode === 'rain';
    this.rainGain.gain.setTargetAtTime(isRain ? 0.085 : 0.0, now, 0.8);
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
