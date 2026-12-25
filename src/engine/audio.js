export const SOUNDSCAPE_PRESETS = [
  { id: 'wind', collector: false },
  { id: 'hearth', collector: true },
  { id: 'temple_rain', collector: true },
  { id: 'whale_song', collector: true },
  { id: 'guqin_pentatonic', collector: true }
];

// 零外部依赖 Web Audio API 杜比 3D 空间声景引擎
// 特性：HRTF 头部相关传输函数 3D 定位 + 相机视角实时联动听者朝向 + 真立体声去相关算法厅堂混响
// + 8 秒无缝循环双声道噪声池 + 母带温暖均衡/空气感高架/动态柔限 + 5 套物理启发高阶声景
export class AmbientSoundscape {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.masterMixBus = null;
    this.reverbSend = null;
    this.reverbReturn = null;
    this.convolver = null;

    // 连续环境层增益与滤波
    this.windLowFilter = null;
    this.windLowGain = null;
    this.windLowPanner = null;
    this.windHighFilter = null;
    this.windHighGain = null;
    this.windHighPanner = null;
    this.brookGain = null;
    this.brookPanner = null;

    this.rainLeftGain = null;
    this.rainRightGain = null;
    this.rainTopGain = null;

    this.hearthLowGain = null;
    this.hearthMidGain = null;
    this.hearthPanner = null;

    this.whaleDroneGain = null;
    this.whaleBedGain = null;
    this.whalePanner = null;

    // 观星模式深空泛音垫音
    this.stargazePadGain = null;
    this.stargazePanner = null;
    this._stargazeMode = false;

    this._noiseBrown = null;
    this._noisePink = null;
    this._noiseCrisp = null;
    this._panners = [];
    this._spatialTime = 0;
    this._lastListenerSync = 0;
    this._lastScaleLog = 0;

    this.preset = localStorage.getItem('fushan_soundscape') || 'wind';
    this.spatialEnabled = localStorage.getItem('fushan_spatial_audio') !== '0';
    this._accentTimer = 0;
    this._secondaryTimer = 0;
    this.muted = localStorage.getItem('fushan_muted') === '1';
    this.started = false;
    this.weatherMode = 'clear';
  }

  // 生成双声道去相关、首尾余弦交叉淡化无缝循环噪声缓冲（零接缝爆音）
  _createSeamlessNoiseBuffer(kind = 'pink', seconds = 8) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const fadeLen = Math.min(Math.floor(sr * 0.5), Math.floor(len * 0.15));
    const buffer = this.ctx.createBuffer(2, len, sr);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const raw = new Float32Array(len + fadeLen);

      if (kind === 'brown') {
        let last = 0;
        for (let i = 0; i < raw.length; i++) {
          const white = Math.random() * 2 - 1;
          last = (last + 0.022 * white) / 1.022;
          raw[i] = last * 3.1;
        }
      } else if (kind === 'pink') {
        // Paul Kellet 7 极点高精度粉红噪声（-3 dB/oct，最贴近自然松涛与雨声频谱）
        let b0 = 0; let b1 = 0; let b2 = 0; let b3 = 0; let b4 = 0; let b5 = 0; let b6 = 0;
        for (let i = 0; i < raw.length; i++) {
          const w = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + w * 0.0555179;
          b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.96900 * b2 + w * 0.1538520;
          b3 = 0.86650 * b3 + w * 0.3104856;
          b4 = 0.55000 * b4 + w * 0.5329522;
          b5 = -0.7616 * b5 - w * 0.0168980;
          raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.14;
          b6 = w * 0.115926;
        }
      } else {
        // 高频丝绒白噪（用于木炭爆裂、细雨点、古琴指尖拨弦瞬态）
        let prev = 0;
        for (let i = 0; i < raw.length; i++) {
          const w = Math.random() * 2 - 1;
          raw[i] = (w - prev * 0.45) * 0.55;
          prev = w;
        }
      }

      // 首尾等功率余弦交叉淡化实现绝对无缝循环
      for (let i = 0; i < len; i++) {
        if (i < fadeLen) {
          const t = i / fadeLen;
          const a = Math.sin(t * Math.PI * 0.5);
          const b = Math.cos(t * Math.PI * 0.5);
          data[i] = raw[i] * a + raw[len + i] * b;
        } else {
          data[i] = raw[i];
        }
      }
    }
    return buffer;
  }

  // 生成杜比风格立体声去相关山谷/古刹脉冲响应（非对称早期反射 + 空气高频衰减尾音）
  _createAlpineSpatialIR(durationSec = 3.2) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * durationSec);
    const ir = this.ctx.createBuffer(2, len, sr);
    const left = ir.getChannelData(0);
    const right = ir.getChannelData(1);

    // 1) 非对称早期反射（模拟山崖/殿堂木檐的立体声空间定位线索）
    const earlyTaps = [
      { ms: 16, l: 0.48, r: 0.18 },
      { ms: 24, l: 0.16, r: 0.44 },
      { ms: 35, l: -0.34, r: 0.22 },
      { ms: 47, l: 0.21, r: -0.32 },
      { ms: 61, l: 0.28, r: 0.14 },
      { ms: 76, l: -0.15, r: 0.26 }
    ];
    for (const tap of earlyTaps) {
      const idx = Math.floor((tap.ms / 1000) * sr);
      if (idx < len) {
        left[idx] += tap.l;
        right[idx] += tap.r;
      }
    }

    // 2) 渐进高频阻尼立体声扩散尾音（模拟雾气吸收高频，温润无金属振铃）
    let lpL = 0;
    let lpR = 0;
    const preDelay = Math.floor(sr * 0.022);
    for (let i = preDelay; i < len; i++) {
      const progress = (i - preDelay) / (len - preDelay);
      const env = Math.pow(1 - progress, 2.65) * 0.24;
      // 随时间推移低通截止逐渐收柔，高频比低频先消散
      const damp = Math.max(0.08, 0.58 - progress * 0.46);
      const nL = Math.random() * 2 - 1;
      const nR = Math.random() * 2 - 1;
      lpL += (nL - lpL) * damp;
      lpR += (nR - lpR) * damp;
      left[i] += lpL * env;
      right[i] += lpR * env;
    }
    return ir;
  }

  _createSpatialPanner(x = 0, y = 0, z = -2, { refDistance = 1.6, rolloff = 0.72, track = true } = {}) {
    const panner = this.ctx.createPanner();
    try {
      panner.panningModel = this.spatialEnabled ? 'HRTF' : 'equalpower';
    } catch {
      panner.panningModel = 'equalpower';
    }
    panner.distanceModel = 'inverse';
    panner.refDistance = refDistance;
    panner.maxDistance = 42;
    panner.rolloffFactor = rolloff;
    this._setPannerPos(panner, x, y, z, this.ctx.currentTime, 0);
    if (track) this._panners.push(panner);
    return panner;
  }

  _setPannerPos(panner, x, y, z, now, tau = 0.08) {
    if (!panner) return;
    if (panner.positionX && typeof panner.positionX.setTargetAtTime === 'function') {
      if (tau > 0) {
        panner.positionX.setTargetAtTime(x, now, tau);
        panner.positionY.setTargetAtTime(y, now, tau);
        panner.positionZ.setTargetAtTime(z, now, tau);
      } else {
        panner.positionX.setValueAtTime(x, now);
        panner.positionY.setValueAtTime(y, now);
        panner.positionZ.setValueAtTime(z, now);
      }
    } else if (typeof panner.setPosition === 'function') {
      panner.setPosition(x, y, z);
    }
  }

  _connectSpatialOutput(node, panner, reverbAmt = 0.35) {
    node.connect(panner);
    panner.connect(this.masterMixBus);
    if (reverbAmt > 0 && this.reverbSend) {
      const send = this.ctx.createGain();
      send.gain.value = reverbAmt;
      panner.connect(send);
      send.connect(this.reverbSend);
    }
  }

  _ensureContext() {
    if (this.ctx) return true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    this.ctx = new AudioCtx();
    const now = this.ctx.currentTime;

    // 0) 杜比空间母带处理总线（Warmth Shelf -> Mud Cut -> Air Shelf -> Dynamics Glue -> MasterGain）
    this.masterMixBus = this.ctx.createGain();
    this.masterMixBus.gain.value = 1.0;

    const warmthEQ = this.ctx.createBiquadFilter();
    warmthEQ.type = 'lowshelf';
    warmthEQ.frequency.value = 95;
    warmthEQ.gain.value = 3.0;

    const clarityEQ = this.ctx.createBiquadFilter();
    clarityEQ.type = 'peaking';
    clarityEQ.frequency.value = 280;
    clarityEQ.Q.value = 1.1;
    clarityEQ.gain.value = -2.2;

    const airEQ = this.ctx.createBiquadFilter();
    airEQ.type = 'highshelf';
    airEQ.frequency.value = 7600;
    airEQ.gain.value = 2.4;

    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-15, now);
    compressor.knee.setValueAtTime(18, now);
    compressor.ratio.setValueAtTime(3.0, now);
    compressor.attack.setValueAtTime(0.012, now);
    compressor.release.setValueAtTime(0.22, now);

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.78;

    this.masterMixBus.connect(warmthEQ);
    warmthEQ.connect(clarityEQ);
    clarityEQ.connect(airEQ);
    airEQ.connect(compressor);
    compressor.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);

    // 空间大厅/山谷卷积混响总线
    this.reverbSend = this.ctx.createGain();
    this.reverbSend.gain.value = 1.0;
    this.convolver = this.ctx.createConvolver();
    this.convolver.buffer = this._createAlpineSpatialIR(3.2);
    this.reverbReturn = this.ctx.createGain();
    this.reverbReturn.gain.value = this.spatialEnabled ? 0.44 : 0.16;

    this.reverbSend.connect(this.convolver);
    this.convolver.connect(this.reverbReturn);
    this.reverbReturn.connect(this.masterMixBus);

    // 预生成 3 套 8 秒无缝立体声噪声池
    this._noiseBrown = this._createSeamlessNoiseBuffer('brown', 8);
    this._noisePink = this._createSeamlessNoiseBuffer('pink', 8);
    this._noiseCrisp = this._createSeamlessNoiseBuffer('crisp', 4);

    // 1A) 松涛低频山谷风层（随 12s 呼吸同频 + 低空环绕）
    const windLowSrc = this.ctx.createBufferSource();
    windLowSrc.buffer = this._noiseBrown;
    windLowSrc.loop = true;

    this.windLowFilter = this.ctx.createBiquadFilter();
    this.windLowFilter.type = 'bandpass';
    this.windLowFilter.frequency.value = 280;
    this.windLowFilter.Q.value = 1.35;

    this.windLowGain = this.ctx.createGain();
    this.windLowGain.gain.value = 0.14;

    this.windLowPanner = this._createSpatialPanner(-2.4, -0.5, -2.8, { refDistance: 2.2, rolloff: 0.55 });
    windLowSrc.connect(this.windLowFilter);
    this.windLowFilter.connect(this.windLowGain);
    this._connectSpatialOutput(this.windLowGain, this.windLowPanner, 0.34);
    windLowSrc.start();

    // 1B) 杜比天空声道：高枝松针清风层（+Y 高空方位缓慢巡游，呼吸同频）
    const windHighSrc = this.ctx.createBufferSource();
    windHighSrc.buffer = this._noisePink;
    windHighSrc.loop = true;

    this.windHighFilter = this.ctx.createBiquadFilter();
    this.windHighFilter.type = 'bandpass';
    this.windHighFilter.frequency.value = 1120;
    this.windHighFilter.Q.value = 0.9;

    this.windHighGain = this.ctx.createGain();
    this.windHighGain.gain.value = 0.055;

    this.windHighPanner = this._createSpatialPanner(2.6, 2.3, -2.0, { refDistance: 2.4, rolloff: 0.55 });
    windHighSrc.connect(this.windHighFilter);
    this.windHighFilter.connect(this.windHighGain);
    this._connectSpatialOutput(this.windHighGain, this.windHighPanner, 0.45);
    windHighSrc.start();

    // 1C) 远山溪涧薄雾层（锚定山坡左后侧，旋转相机可清晰感知水声方位移动）
    const brookSrc = this.ctx.createBufferSource();
    brookSrc.buffer = this._noisePink;
    brookSrc.loop = true;
    const brookHP = this.ctx.createBiquadFilter();
    brookHP.type = 'highpass';
    brookHP.frequency.value = 520;
    const brookBP = this.ctx.createBiquadFilter();
    brookBP.type = 'bandpass';
    brookBP.frequency.value = 1480;
    brookBP.Q.value = 0.7;
    this.brookGain = this.ctx.createGain();
    this.brookGain.gain.value = 0.022;
    this.brookPanner = this._createSpatialPanner(-3.1, -1.1, 1.8, { refDistance: 1.8, rolloff: 0.75 });
    brookSrc.connect(brookHP);
    brookHP.connect(brookBP);
    brookBP.connect(this.brookGain);
    this._connectSpatialOutput(this.brookGain, this.brookPanner, 0.42);
    brookSrc.start();

    // 2) 360° 立体环绕雨幕层（左庭院 + 右庭院 + 头顶木檐天空声道）
    const makeRainCurtain = (freq, type, q, pos, reverbAmt) => {
      const src = this.ctx.createBufferSource();
      src.buffer = this._noisePink;
      src.loop = true;
      const flt = this.ctx.createBiquadFilter();
      flt.type = type;
      flt.frequency.value = freq;
      flt.Q.value = q;
      const g = this.ctx.createGain();
      g.gain.value = 0.0;
      const p = this._createSpatialPanner(pos[0], pos[1], pos[2], { refDistance: 2.0, rolloff: 0.6 });
      src.connect(flt);
      flt.connect(g);
      this._connectSpatialOutput(g, p, reverbAmt);
      src.start(now, Math.random() * 4);
      return g;
    };
    this.rainLeftGain = makeRainCurtain(2100, 'bandpass', 0.65, [-2.9, 1.1, -1.6], 0.36);
    this.rainRightGain = makeRainCurtain(2850, 'bandpass', 0.7, [2.9, 1.1, -1.6], 0.36);
    this.rainTopGain = makeRainCurtain(3400, 'highpass', 0.7, [0, 3.1, -0.5], 0.48);

    // 3) 典藏声景：雪夜炭火 3D 暖炉层（近前低频炉火暖轰 + 中频火苗呼吸摆动）
    this.hearthPanner = this._createSpatialPanner(0.35, -0.8, -2.0, { refDistance: 1.5, rolloff: 0.78 });

    const hearthLowSrc = this.ctx.createBufferSource();
    hearthLowSrc.buffer = this._noiseBrown;
    hearthLowSrc.loop = true;
    const hearthLowFlt = this.ctx.createBiquadFilter();
    hearthLowFlt.type = 'lowpass';
    hearthLowFlt.frequency.value = 165;
    this.hearthLowGain = this.ctx.createGain();
    this.hearthLowGain.gain.value = 0.0;
    hearthLowSrc.connect(hearthLowFlt);
    hearthLowFlt.connect(this.hearthLowGain);
    this._connectSpatialOutput(this.hearthLowGain, this.hearthPanner, 0.22);
    hearthLowSrc.start();

    const hearthMidSrc = this.ctx.createBufferSource();
    hearthMidSrc.buffer = this._noisePink;
    hearthMidSrc.loop = true;
    const hearthMidFlt = this.ctx.createBiquadFilter();
    hearthMidFlt.type = 'bandpass';
    hearthMidFlt.frequency.value = 460;
    hearthMidFlt.Q.value = 1.2;
    this.hearthMidGain = this.ctx.createGain();
    this.hearthMidGain.gain.value = 0.0;
    // 柔和火苗呼吸调制
    const flameLfo = this.ctx.createOscillator();
    flameLfo.type = 'sine';
    flameLfo.frequency.value = 0.42;
    const flameLfoAmt = this.ctx.createGain();
    flameLfoAmt.gain.value = 110;
    flameLfo.connect(flameLfoAmt);
    flameLfoAmt.connect(hearthMidFlt.frequency);
    flameLfo.start();
    hearthMidSrc.connect(hearthMidFlt);
    hearthMidFlt.connect(this.hearthMidGain);
    this._connectSpatialOutput(this.hearthMidGain, this.hearthPanner, 0.28);
    hearthMidSrc.start();

    // 4) 典藏声景：深海鲸歌 双耳拍频潜流 + 深海压力共振垫音
    this.whalePanner = this._createSpatialPanner(0, -2.2, -3.2, { refDistance: 2.5, rolloff: 0.48 });
    const whaleOscL = this.ctx.createOscillator();
    const whaleOscR = this.ctx.createOscillator();
    whaleOscL.type = 'sine';
    whaleOscR.type = 'sine';
    whaleOscL.frequency.value = 55.0;
    whaleOscR.frequency.value = 55.42; // 0.42 Hz 舒缓深海微拍频
    const whaleSubLP = this.ctx.createBiquadFilter();
    whaleSubLP.type = 'lowpass';
    whaleSubLP.frequency.value = 190;
    this.whaleDroneGain = this.ctx.createGain();
    this.whaleDroneGain.gain.value = 0.0;
    whaleOscL.connect(whaleSubLP);
    whaleOscR.connect(whaleSubLP);
    whaleSubLP.connect(this.whaleDroneGain);
    this._connectSpatialOutput(this.whaleDroneGain, this.whalePanner, 0.58);
    whaleOscL.start();
    whaleOscR.start();

    const whaleBedSrc = this.ctx.createBufferSource();
    whaleBedSrc.buffer = this._noiseBrown;
    whaleBedSrc.loop = true;
    const whaleBedLP = this.ctx.createBiquadFilter();
    whaleBedLP.type = 'lowpass';
    whaleBedLP.frequency.value = 135;
    this.whaleBedGain = this.ctx.createGain();
    this.whaleBedGain.gain.value = 0.0;
    whaleBedSrc.connect(whaleBedLP);
    whaleBedLP.connect(this.whaleBedGain);
    this._connectSpatialOutput(this.whaleBedGain, this.whalePanner, 0.52);
    whaleBedSrc.start();

    // 5) 观星模式：高空深空五度泛音垫音（进入仰望星空时柔和切入）
    this.stargazePanner = this._createSpatialPanner(0, 3.2, -2.5, { refDistance: 2.8, rolloff: 0.4 });
    const sgRoot = this.ctx.createOscillator();
    const sgFifth = this.ctx.createOscillator();
    sgRoot.type = 'sine';
    sgFifth.type = 'sine';
    sgRoot.frequency.value = 130.81;  // C3
    sgFifth.frequency.value = 196.0;  // G3 纯五度空灵深空和声
    const sgLP = this.ctx.createBiquadFilter();
    sgLP.type = 'lowpass';
    sgLP.frequency.value = 380;
    this.stargazePadGain = this.ctx.createGain();
    this.stargazePadGain.gain.value = 0.0;
    sgRoot.connect(sgLP);
    sgFifth.connect(sgLP);
    sgLP.connect(this.stargazePadGain);
    this._connectSpatialOutput(this.stargazePadGain, this.stargazePanner, 0.85);
    sgRoot.start();
    sgFifth.start();

    this.started = true;
    this._applyPresetGains();
    this._ensureAccentLoop();
    return true;
  }

  setSpatialEnabled(enabled) {
    this.spatialEnabled = Boolean(enabled);
    localStorage.setItem('fushan_spatial_audio', this.spatialEnabled ? '1' : '0');
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const model = this.spatialEnabled ? 'HRTF' : 'equalpower';
    for (const p of this._panners) {
      try { p.panningModel = model; } catch {}
    }
    if (this.reverbReturn) {
      this.reverbReturn.gain.setTargetAtTime(this.spatialEnabled ? 0.44 : 0.16, now, 0.25);
    }
    if (!this.spatialEnabled) {
      this._setListenerOrientation(0, 0, -1, 0, 1, 0, now);
    }
  }

  _setListenerOrientation(fx, fy, fz, ux, uy, uz, now) {
    const l = this.ctx?.listener;
    if (!l) return;
    if (l.forwardX && typeof l.forwardX.setTargetAtTime === 'function') {
      l.forwardX.setTargetAtTime(fx, now, 0.08);
      l.forwardY.setTargetAtTime(fy, now, 0.08);
      l.forwardZ.setTargetAtTime(fz, now, 0.08);
      l.upX.setTargetAtTime(ux, now, 0.08);
      l.upY.setTargetAtTime(uy, now, 0.08);
      l.upZ.setTargetAtTime(uz, now, 0.08);
    } else if (typeof l.setOrientation === 'function') {
      l.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  // 与相机视角实时联动：旋转/缩放浮山时 3D 空间声场随之平滑环绕流转
  syncSpatialListener(yaw = 0, pitch = 0.25, scaleLog = 0, dt = 0.016) {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    this._spatialTime += Math.min(0.05, Math.max(0.004, Number(dt) || 0.016));
    this._lastScaleLog = scaleLog;

    const now = this.ctx.currentTime;
    if (now - this._lastListenerSync < 0.05) return; // 20 Hz 平滑刷新，极低 CPU 开销
    this._lastListenerSync = now;

    if (this.spatialEnabled) {
      const clampedPitch = Math.max(-1.1, Math.min(1.1, pitch));
      const cp = Math.cos(clampedPitch);
      const fx = -Math.sin(yaw) * cp;
      const fy = -Math.sin(clampedPitch);
      const fz = -Math.cos(yaw) * cp;
      this._setListenerOrientation(fx, fy, fz, 0, 1, 0, now);

      // 天空松风与谷底微风缓慢 3D 巡游，即使静止观山亦有呼吸般的杜比全景声包裹感
      const t = this._spatialTime;
      this._setPannerPos(this.windLowPanner, Math.cos(t * 0.14) * 3.1, -0.5 + Math.sin(t * 0.2) * 0.35, Math.sin(t * 0.14) * 3.1, now, 0.18);
      this._setPannerPos(this.windHighPanner, Math.cos(-t * 0.11 + 1.4) * 3.4, 2.3 + Math.sin(t * 0.17) * 0.65, Math.sin(-t * 0.11 + 1.4) * 3.4, now, 0.18);
      if (this.preset === 'whale_song') {
        this._setPannerPos(this.whalePanner, Math.sin(t * 0.09) * 3.6, -2.0 + Math.cos(t * 0.12) * 0.6, -2.6 + Math.cos(t * 0.09) * 2.2, now, 0.22);
      }

      // 缩放进星海远景时略微加大混响空间感，贴近岛心时更清晰通透
      const cosmicFactor = Math.max(0, Math.min(1, (-scaleLog - 0.3) * 0.7));
      if (this.reverbReturn) {
        this.reverbReturn.gain.setTargetAtTime(0.42 + cosmicFactor * 0.18, now, 0.25);
      }
    }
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
    const isWind = this.preset === 'wind';
    const isRainWeather = this.weatherMode === 'rain';

    if (this.brookGain) {
      this.brookGain.gain.setTargetAtTime(isWind ? 0.028 : (this.preset === 'guqin_pentatonic' ? 0.018 : 0.004), now, 0.8);
    }
    if (this.hearthLowGain) this.hearthLowGain.gain.setTargetAtTime(isHearth ? 0.26 : 0.0, now, 0.75);
    if (this.hearthMidGain) this.hearthMidGain.gain.setTargetAtTime(isHearth ? 0.048 : 0.0, now, 0.75);
    if (this.whaleDroneGain) this.whaleDroneGain.gain.setTargetAtTime(isWhale ? 0.072 : 0.0, now, 1.1);
    if (this.whaleBedGain) this.whaleBedGain.gain.setTargetAtTime(isWhale ? 0.16 : 0.0, now, 1.1);

    const rainBase = isTemple ? 0.088 : (isRainWeather ? 0.058 : 0.0);
    if (this.rainLeftGain) this.rainLeftGain.gain.setTargetAtTime(rainBase, now, 0.7);
    if (this.rainRightGain) this.rainRightGain.gain.setTargetAtTime(rainBase * 0.94, now, 0.7);
    if (this.rainTopGain) this.rainTopGain.gain.setTargetAtTime(rainBase * (isTemple ? 0.52 : 0.36), now, 0.7);
  }

  _ensureAccentLoop() {
    if (this._accentTimer) { clearInterval(this._accentTimer); this._accentTimer = 0; }
    if (this._secondaryTimer) { clearInterval(this._secondaryTimer); this._secondaryTimer = 0; }

    if (this.preset === 'wind') {
      // 偶发远山高空松风玉铃泛音
      this._accentTimer = setInterval(() => {
        if (!this._isActive()) return;
        if (Math.random() < 0.38) this._playAlpineWindBell();
      }, 6500);
      return;
    }

    if (this.preset === 'hearth') {
      this._accentTimer = setInterval(() => {
        if (!this._isActive()) return;
        this._playHearthCrackle();
      }, 620);
      return;
    }

    if (this.preset === 'temple_rain') {
      // 庭院屋檐滴水 + 远山古刹梵钟
      this._secondaryTimer = setInterval(() => {
        if (!this._isActive()) return;
        if (Math.random() < 0.72) this._playEaveDroplet();
      }, 1150);
      this._accentTimer = setInterval(() => {
        if (!this._isActive()) return;
        if (Math.random() < 0.42) this._playTempleBell();
      }, 6200);
      return;
    }

    if (this.preset === 'whale_song') {
      this._accentTimer = setInterval(() => {
        if (!this._isActive()) return;
        if (Math.random() < 0.62) this._playWhaleCall();
      }, 5400);
      this._secondaryTimer = setInterval(() => {
        if (!this._isActive()) return;
        if (Math.random() < 0.34) this._playOceanShimmer();
      }, 4200);
      return;
    }

    if (this.preset === 'guqin_pentatonic') {
      this._accentTimer = setInterval(() => {
        if (!this._isActive()) return;
        if (Math.random() < 0.78) this._playPentatonicPhrase();
      }, 3100);
    }
  }

  _isActive() {
    return !this.muted
      && Boolean(this.ctx)
      && this.ctx.state === 'running'
      && (typeof document === 'undefined' || !document.hidden);
  }

  // 远山风铃玉磬（高空方位轻鸣）
  _playAlpineWindBell() {
    const now = this.ctx.currentTime;
    const notes = [523.25, 587.33, 659.25, 783.99, 1046.5];
    const base = notes[Math.floor(Math.random() * notes.length)];
    const side = Math.random() < 0.5 ? -1 : 1;
    const panner = this._createSpatialPanner(side * (2.5 + Math.random() * 2.5), 2.1 + Math.random() * 1.4, -3.5, { track: false });

    [1, 2.756].forEach((ratio, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * ratio, now);
      g.gain.setValueAtTime(0.0005, now);
      g.gain.linearRampToValueAtTime(idx === 0 ? 0.022 : 0.008, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + (idx === 0 ? 3.2 : 1.6));
      osc.connect(g);
      this._connectSpatialOutput(g, panner, 0.75);
      osc.start(now);
      osc.stop(now + 3.4);
    });
  }

  // 真实 3D 木炭爆裂 + 火星噼啪声
  _playHearthCrackle() {
    if (Math.random() > 0.65) return;
    const now = this.ctx.currentTime;
    const x = -0.85 + Math.random() * 1.7;
    const panner = this._createSpatialPanner(x, -0.75 + Math.random() * 0.25, -1.9 - Math.random() * 0.5, { track: false });

    // 高频火星脆裂脉冲
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseCrisp;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1900 + Math.random() * 2800, now);
    bp.Q.value = 2.4;
    const g = this.ctx.createGain();
    const peak = 0.04 + Math.random() * 0.055;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.028 + Math.random() * 0.032);
    src.connect(bp);
    bp.connect(g);
    this._connectSpatialOutput(g, panner, 0.22);
    src.start(now, Math.random() * 3, 0.08);

    // 30% 概率伴随木柴纤维低沉弹响
    if (Math.random() < 0.3) {
      const pop = this.ctx.createOscillator();
      const pg = this.ctx.createGain();
      pop.type = 'triangle';
      pop.frequency.setValueAtTime(420 + Math.random() * 340, now);
      pop.frequency.exponentialRampToValueAtTime(125, now + 0.038);
      pg.gain.setValueAtTime(0.032, now);
      pg.gain.exponentialRampToValueAtTime(0.0001, now + 0.044);
      pop.connect(pg);
      this._connectSpatialOutput(pg, panner, 0.18);
      pop.start(now);
      pop.stop(now + 0.05);
    }
  }

  // 古刹屋檐水滴落石阶（物理气泡上滑音色 + 庭院空间方位）
  _playEaveDroplet() {
    const now = this.ctx.currentTime;
    const angle = (Math.random() - 0.5) * Math.PI * 1.4;
    const dist = 2.0 + Math.random() * 2.2;
    const panner = this._createSpatialPanner(Math.sin(angle) * dist, -0.4 + Math.random() * 1.1, -Math.cos(angle) * dist, { track: false });

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const f0 = 640 + Math.random() * 520;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * 2.15, now + 0.042);
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(0.018 + Math.random() * 0.014, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    osc.connect(g);
    this._connectSpatialOutput(g, panner, 0.72);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  // 古刹青铜梵钟（非谐模态泛音 + 微失谐拍频 + 远谷深混响）
  _playTempleBell() {
    const now = this.ctx.currentTime;
    const side = Math.random() < 0.5 ? -1 : 1;
    const panner = this._createSpatialPanner(side * (4.2 + Math.random() * 1.8), 1.6, -5.8, { refDistance: 2.8, rolloff: 0.5, track: false });

    const root = Math.random() < 0.5 ? 110.0 : 130.81;
    const partials = [
      { r: 1.0, amp: 0.055, decay: 6.2 },
      { r: 1.0038, amp: 0.042, decay: 5.8 }, // 青铜钟体特有低频拍音
      { r: 2.0, amp: 0.032, decay: 4.4 },
      { r: 2.756, amp: 0.018, decay: 3.1 },
      { r: 4.07, amp: 0.009, decay: 2.1 }
    ];
    for (const p of partials) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(root * p.r, now);
      g.gain.setValueAtTime(0.0005, now);
      g.gain.linearRampToValueAtTime(p.amp, now + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);
      osc.connect(g);
      this._connectSpatialOutput(g, panner, 0.85);
      osc.start(now);
      osc.stop(now + p.decay + 0.15);
    }
  }

  // 深海鲸歌（3 谐波共振峰动态扫描 + 3D 空间游弋轨迹 + 深海长尾混响）
  _playWhaleCall() {
    const now = this.ctx.currentTime;
    const startSide = Math.random() < 0.5 ? -1 : 1;
    const startX = startSide * (3.8 + Math.random() * 2.2);
    const endX = -startSide * (1.8 + Math.random() * 2.4);
    const y = -1.6 + Math.random() * 2.4;
    const z = -4.2 - Math.random() * 2.5;
    const panner = this._createSpatialPanner(startX, y, z, { refDistance: 2.4, rolloff: 0.45, track: false });
    // 鸣唱期间鲸鱼声源沿 3D 弧线缓缓掠过听者前方
    this._setPannerPos(panner, endX, y + 0.6, z + 0.8, now + 0.1, 1.8);

    const formant = this.ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.Q.value = 2.6;
    formant.frequency.setValueAtTime(220, now);
    formant.frequency.exponentialRampToValueAtTime(620, now + 1.5);
    formant.frequency.exponentialRampToValueAtTime(175, now + 4.0);

    const envGain = this.ctx.createGain();
    envGain.gain.setValueAtTime(0.0006, now);
    envGain.gain.linearRampToValueAtTime(0.068, now + 1.15);
    envGain.gain.exponentialRampToValueAtTime(0.0001, now + 4.3);

    const baseF = 98 + Math.random() * 58;
    [1.0, 2.0, 3.01].forEach((mult, idx) => {
      const osc = this.ctx.createOscillator();
      const hg = this.ctx.createGain();
      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(baseF * mult, now);
      osc.frequency.exponentialRampToValueAtTime(baseF * mult * 1.48, now + 1.45);
      osc.frequency.exponentialRampToValueAtTime(baseF * mult * 0.68, now + 4.1);
      hg.gain.value = idx === 0 ? 1.0 : (idx === 1 ? 0.38 : 0.16);
      osc.connect(hg);
      hg.connect(formant);
      osc.start(now);
      osc.stop(now + 4.4);
    });

    formant.connect(envGain);
    this._connectSpatialOutput(envGain, panner, 0.92);
  }

  _playOceanShimmer() {
    const now = this.ctx.currentTime;
    const panner = this._createSpatialPanner((Math.random() - 0.5) * 6, 2.0 + Math.random() * 1.5, -3.5, { track: false });
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880 + Math.random() * 520, now);
    g.gain.setValueAtTime(0.0004, now);
    g.gain.linearRampToValueAtTime(0.012, now + 0.15);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);
    osc.connect(g);
    this._connectSpatialOutput(g, panner, 0.88);
    osc.start(now);
    osc.stop(now + 2.7);
  }

  setOnPluck(fn) {
    this._onPluck = typeof fn === 'function' ? fn : null;
  }

  // 古琴五调乐句：自动编排 1-2 音错落留白乐句 + 散音/泛音交替 + 3D 庭院定位
  _playPentatonicPhrase() {
    const scale = [196.0, 220.0, 261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
    const idx = Math.floor(Math.random() * scale.length);
    const isHarmonic = Math.random() < 0.3;
    const freq = isHarmonic ? scale[idx] * 2.0 : scale[idx];
    const panX = -1.9 + (idx / (scale.length - 1)) * 3.8;
    this._onPluck?.();
    this._triggerGuqinTone(freq, isHarmonic ? 0.042 : 0.058, isHarmonic ? 3.2 : 2.9, {
      x: panX,
      y: isHarmonic ? 1.1 : 0.1,
      z: -2.5,
      slide: !isHarmonic && Math.random() < 0.35
    });

    // 45% 概率追加轻柔回响第二音，构成水墨留白式古琴短句
    if (Math.random() < 0.45) {
      const nextIdx = (idx + (Math.random() < 0.5 ? 2 : 3)) % scale.length;
      const delayMs = 460 + Math.floor(Math.random() * 540);
      setTimeout(() => {
        if (!this._isActive() || this.preset !== 'guqin_pentatonic') return;
        this._triggerGuqinTone(scale[nextIdx], 0.038, 2.7, {
          x: -panX * 0.65,
          y: 0.4,
          z: -2.8,
          slide: false
        });
      }, delayMs);
    }
  }

  // 物理启发古琴发声：指尖瞬态拨噪 + 四重泛音 + 揉弦/微滑音 + 桐木琴箱共鸣 + 3D HRTF 空间定位
  _triggerGuqinTone(freq, peakGain = 0.055, decaySec = 2.8, spatial = {}) {
    if (!this.ctx || !this.masterMixBus) return;
    const now = this.ctx.currentTime;
    const x = spatial.x ?? (Math.random() - 0.5) * 2.4;
    const y = spatial.y ?? 0.25;
    const z = spatial.z ?? -2.4;
    const panner = this._createSpatialPanner(x, y, z, { refDistance: 2.0, rolloff: 0.55, track: false });

    // 桐木共鸣箱体滤波
    const bodyLow = this.ctx.createBiquadFilter();
    bodyLow.type = 'peaking';
    bodyLow.frequency.value = 240;
    bodyLow.Q.value = 1.4;
    bodyLow.gain.value = 3.2;

    const bodyAir = this.ctx.createBiquadFilter();
    bodyAir.type = 'lowpass';
    bodyAir.frequency.setValueAtTime(Math.min(4200, freq * 6.5), now);
    bodyAir.frequency.exponentialRampToValueAtTime(Math.max(520, freq * 1.9), now + decaySec * 0.85);

    bodyLow.connect(bodyAir);
    this._connectSpatialOutput(bodyAir, panner, 0.56);

    // 1) 指尖触弦丝质瞬态拨音（14ms）
    if (this._noiseCrisp) {
      const pick = this.ctx.createBufferSource();
      pick.buffer = this._noiseCrisp;
      const pickBP = this.ctx.createBiquadFilter();
      pickBP.type = 'bandpass';
      pickBP.frequency.value = Math.min(3400, freq * 4.5);
      pickBP.Q.value = 1.8;
      const pickG = this.ctx.createGain();
      pickG.gain.setValueAtTime(peakGain * 0.42, now);
      pickG.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
      pick.connect(pickBP);
      pickBP.connect(pickG);
      pickG.connect(bodyLow);
      pick.start(now, Math.random() * 2.5, 0.03);
    }

    // 2) 基音 + 泛音列 + 轻柔揉弦微颤
    const vibrato = this.ctx.createOscillator();
    const vibGain = this.ctx.createGain();
    vibrato.type = 'sine';
    vibrato.frequency.value = 4.6;
    vibGain.gain.setValueAtTime(0, now);
    vibGain.gain.linearRampToValueAtTime(freq * 0.0045, now + 0.45);
    vibrato.connect(vibGain);
    vibrato.start(now);
    vibrato.stop(now + decaySec + 0.1);

    const harmonics = [
      { mult: 1.0, type: 'triangle', amp: 1.0, dec: 1.0 },
      { mult: 2.0, type: 'sine', amp: 0.34, dec: 0.65 },
      { mult: 3.0, type: 'sine', amp: 0.14, dec: 0.42 },
      { mult: 4.0, type: 'sine', amp: 0.06, dec: 0.25 }
    ];
    for (const h of harmonics) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = h.type;
      const targetF = freq * h.mult;
      if (spatial.slide && h.mult === 1.0) {
        osc.frequency.setValueAtTime(targetF * 0.94, now);
        osc.frequency.exponentialRampToValueAtTime(targetF, now + 0.16);
      } else {
        osc.frequency.setValueAtTime(targetF, now);
      }
      if (h.mult === 1.0) vibGain.connect(osc.frequency);

      g.gain.setValueAtTime(0.0005, now);
      g.gain.linearRampToValueAtTime(peakGain * h.amp, now + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0001, now + decaySec * h.dec);
      osc.connect(g);
      g.connect(bodyLow);
      osc.start(now);
      osc.stop(now + decaySec * h.dec + 0.08);
    }
  }

  // 拨动底部 7 根地脉光丝 → 左右扇形展开的杜比空间五声古琴泛音
  playLeyString(stringIndex = 0) {
    if (this.muted) return;
    if (!this._ensureContext()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    const scale = [196.0, 220.0, 261.63, 293.66, 329.63, 392.0, 440.0];
    const idx = Math.abs(Math.floor(stringIndex)) % scale.length;
    const panX = ((idx / 6) * 2 - 1) * 2.4;
    this._triggerGuqinTone(scale[idx], 0.064, 3.0, { x: panX, y: -0.2, z: -2.2, slide: false });
  }

  // 整点星海彗星同频 15 秒开场天穹和弦（高空自左向右掠过）
  playCometSyncChord() {
    if (this.muted) return;
    if (!this._ensureContext()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    const notes = [261.63, 392.0, 523.25, 659.25];
    notes.forEach((f, idx) => {
      setTimeout(() => {
        if (!this.muted) {
          this._triggerGuqinTone(f, 0.044, 4.0, {
            x: -2.4 + idx * 1.6,
            y: 1.8,
            z: -3.2
          });
        }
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
      this.masterGain.gain.exponentialRampToValueAtTime(0.78, now + Math.max(0.4, durationSec));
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
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.78, this.ctx.currentTime, 0.25);
    } else if (!this.muted) {
      this.unlock();
    }
  }

  updateWeather(weatherMode) {
    this.weatherMode = weatherMode;
    if (!this.ctx) return;
    this._applyPresetGains();
  }

  // 观星模式声景联动：柔和切入高空深空五度泛音与微风，退出时平滑淡出
  setStargazeMode(active) {
    this._stargazeMode = Boolean(active);
    if (!this.ctx || !this.stargazePadGain) return;
    const now = this.ctx.currentTime;
    this.stargazePadGain.gain.setTargetAtTime(this._stargazeMode ? 0.036 : 0.0, now, 0.85);
  }

  // 与 12 秒非对称呼吸曲线实时同频（吸气谷风起、松针拂动；呼气渐静）
  syncBreath(breath01, depthAttenuation = 1.0) {
    if (!this.ctx || !this.windLowFilter || !this.windLowGain || this.muted) return;
    const now = this.ctx.currentTime;
    const att = Math.max(0.35, depthAttenuation);
    const isQuietPreset = this.preset === 'whale_song' || this.preset === 'hearth';
    const presetScale = isQuietPreset ? 0.48 : 1.0;

    const baseLow = this.weatherMode === 'fog' ? 0.075 : 0.11;
    this.windLowFilter.frequency.setTargetAtTime(185 + breath01 * 270, now, 0.18);
    this.windLowGain.gain.setTargetAtTime((baseLow + breath01 * 0.115) * att * presetScale, now, 0.22);

    if (this.windHighFilter && this.windHighGain) {
      this.windHighFilter.frequency.setTargetAtTime(860 + breath01 * 760, now, 0.22);
      this.windHighGain.gain.setTargetAtTime((0.024 + breath01 * 0.048) * att * presetScale, now, 0.24);
    }
  }

  // 跃迁流光呼啸（空间掠过耳畔感）
  playWarpWhoosh() {
    if (this.muted) return;
    if (!this._ensureContext()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    const now = this.ctx.currentTime;
    const panner = this._createSpatialPanner(-3.2, 0.6, -2.0, { track: false });
    this._setPannerPos(panner, 3.2, 1.4, -1.2, now + 0.05, 0.45);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.55);
    osc.frequency.exponentialRampToValueAtTime(175, now + 1.15);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.062, now + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.2);
    osc.connect(gain);
    this._connectSpatialOutput(gain, panner, 0.68);
    osc.start(now);
    osc.stop(now + 1.28);
  }

  // 空间玉磬清音
  playChime(freq = 528) {
    if (this.muted) return;
    if (!this._ensureContext()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    const now = this.ctx.currentTime;
    const panner = this._createSpatialPanner((Math.random() - 0.5) * 1.8, 0.8, -2.2, { track: false });

    [1.0, 2.0].forEach((mult, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * mult, now);
      gain.gain.setValueAtTime(0.0006, now);
      gain.gain.linearRampToValueAtTime(idx === 0 ? 0.068 : 0.018, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + (idx === 0 ? 1.8 : 0.9));
      osc.connect(gain);
      this._connectSpatialOutput(gain, panner, 0.58);
      osc.start(now);
      osc.stop(now + 1.9);
    });
  }

  playGuqinChord() {
    if (this.muted) return;
    if (!this._ensureContext()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    [392.0, 523.25, 659.25].forEach((f, idx) => {
      setTimeout(() => {
        if (!this.muted) {
          this._triggerGuqinTone(f, 0.052, 3.0, { x: (idx - 1) * 1.5, y: 0.4, z: -2.4 });
        }
      }, idx * 210);
    });
  }
}
