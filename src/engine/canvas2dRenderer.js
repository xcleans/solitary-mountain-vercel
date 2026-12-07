import { getOppositeSeasonProfile, getSeasonProfile, mulberry32 } from './seasons.js';

function hexToRgb(hex) {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

export class Canvas2DSoftwareRenderer {
  constructor(container, sharedState, callbacks = {}) {
    this.container = container;
    this.state = sharedState;
    this.callbacks = callbacks;
    this.disposed = false;
    this.rafId = null;

    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.container.innerHTML = '';
    this.container.appendChild(this.canvas);

    this.relicScreenPts = [];
    this.relics = [];
    this._buildMesh(this.state.currentSeed);
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this.resize();
  }

  _buildMesh(seed) {
    const rand = mulberry32(seed);
    const rings = 6, segs = 16;
    const verts = [{ x: 0, y: -1.35, z: 0 }];
    for (let r = 1; r <= rings; r++) {
      const t = r / rings;
      const rad = r <= 4 ? (r / 4) * 1.25 : 1.25 * (1 - (r - 4) / 3);
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const n = (rand() - 0.5) * 0.16;
        const y = r <= 4 ? (-1.35 + (r / 4) * 1.45 + n) : (0.1 + (r - 4) * 0.65 + n);
        verts.push({ x: Math.cos(a) * (rad + n), y, z: Math.sin(a) * (rad + n) });
      }
    }
    const bottomIdx = verts.length;
    verts.push({ x: 0, y: 1.85, z: 0 });
    const faces = [];
    for (let i = 0; i < segs; i++) faces.push([0, 1 + i, 1 + ((i + 1) % segs)]);
    for (let r = 1; r < rings; r++) {
      const base = 1 + (r - 1) * segs;
      const next = 1 + r * segs;
      for (let i = 0; i < segs; i++) {
        const i2 = (i + 1) % segs;
        faces.push([base + i, next + i, next + i2]);
        faces.push([base + i, next + i2, base + i2]);
      }
    }
    const lastBase = 1 + (rings - 1) * segs;
    for (let i = 0; i < segs; i++) faces.push([lastBase + i, bottomIdx, lastBase + ((i + 1) % segs)]);
    this.mesh = { verts, faces };
  }

  rebuildForSeed(seed, relics = []) {
    this._buildMesh(seed);
    this.relics = relics;
  }
  setRelics(relics = []) { this.relics = relics; }
  setVisitorStones() {}
  spawnLantern() {}
  spawnDandelionBurst() {}
  spawnMeteorShower() {}

  handleTap(x, y) {
    for (const p of this.relicScreenPts) {
      if (Math.hypot(p.x - x, p.y - y) < 28) {
        this.callbacks.onRelicTap?.(p.relic);
        return true;
      }
    }
    return false;
  }

  resize() {
    this.W = innerWidth;
    this.H = innerHeight;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.W * dpr);
    this.canvas.height = Math.floor(this.H * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  captureCanvas() { return this.canvas; }

  start() {
    const loop = () => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(loop);
      this._renderFrame();
    };
    loop();
  }

  _project(v) {
    const s = this.state;
    const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
    const cp = Math.cos(s.pitch), sp = Math.sin(s.pitch);
    const x1 = v.x * cy - v.z * sy;
    const z1 = v.x * sy + v.z * cy;
    const y2 = v.y * cp - z1 * sp;
    const z2 = v.y * sp + z1 * cp + 4.8;
    const scale = Math.min(this.W, this.H) * 0.44 * s.zoom / z2;
    return { x: this.W / 2 + x1 * scale, y: this.H / 2 + y2 * scale, z: z2, rx: x1 };
  }

  _renderFrame() {
    const ctx = this.ctx, s = this.state;
    const seasonA = getSeasonProfile(s.day);
    const seasonB = getOppositeSeasonProfile(s.day);
    const topA = hexToRgb(seasonA.topHex), rockA = hexToRgb(seasonA.rockHex);
    const topB = hexToRgb(seasonB.topHex), rockB = hexToRgb(seasonB.rockHex);

    const grad = ctx.createLinearGradient(0, 0, 0, this.H);
    grad.addColorStop(0, seasonA.skyTop);
    grad.addColorStop(0.55, seasonA.skyMid);
    grad.addColorStop(1, seasonA.skyBot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.W, this.H);

    const floatY = Math.sin(s.time * 1.2) * 0.08;
    const pts = this.mesh.verts.map((v) => this._project({ x: v.x, y: v.y + floatY, z: v.z }));

    const tris = this.mesh.faces.map(([a, b, c]) => {
      const pa = pts[a], pb = pts[b], pc = pts[c];
      const cross = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x);
      return { pa, pb, pc, z: (pa.z + pb.z + pc.z) / 3, cross, avgY: (this.mesh.verts[a].y + this.mesh.verts[b].y + this.mesh.verts[c].y) / 3, avgX: (pa.rx + pb.rx + pc.rx) / 3 };
    }).filter((t) => t.cross > 0).sort((a, b) => b.z - a.z);

    for (const t of tris) {
      const isTop = t.avgY < 0.1;
      const base = (s.foldActive && t.avgX > 0) ? (isTop ? topB : rockB) : (isTop ? topA : rockA);
      const shade = Math.max(0.45, Math.min(1.18, 0.8 + (t.pa.x - t.pb.x) * 0.004));
      ctx.beginPath();
      ctx.moveTo(t.pa.x, t.pa.y); ctx.lineTo(t.pb.x, t.pb.y); ctx.lineTo(t.pc.x, t.pc.y); ctx.closePath();
      ctx.fillStyle = `rgb(${Math.round(base[0]*shade)},${Math.round(base[1]*shade)},${Math.round(base[2]*shade)})`;
      ctx.fill();
    }

    // 遗珍信标
    this.relicScreenPts = [];
    this.relics.forEach((relic, i) => {
      const p = this._project({ x: Math.cos(i * 2.1) * 0.65, y: -1.1 + floatY, z: Math.sin(i * 2.1) * 0.65 });
      this.relicScreenPts.push({ x: p.x, y: p.y, relic });
      ctx.beginPath();
      ctx.arc(p.x, p.y, 10 + Math.sin(s.time * 4) * 2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(246, 213, 142, 0.9)';
      ctx.fill();
    });

    if (s.wormholeFlash > 0) {
      ctx.fillStyle = `rgba(246, 213, 142, ${s.wormholeFlash * 0.45})`;
      ctx.fillRect(0, 0, this.W, this.H);
    }
  }

  destroy() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this._onResize);
  }
}
