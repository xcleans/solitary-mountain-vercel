import * as THREE from 'three';
import { disposeObject } from '../dispose.js';

// 浮屿边缘凿穿自动触发的 3D「虚空瀑布」与飞溅星雾特效
export class VoidWaterfallFx {
  constructor({ rootGroup, particleTex }) {
    this.rootGroup = rootGroup;
    this.particleTex = particleTex;
    this.group = new THREE.Group();
    this.group.name = 'VoidWaterfalls';
    this.rootGroup.add(this.group);
    this._falls = [];
  }

  syncBreaches(breaches = [], waterColorHex = 0x38bdf8) {
    while (this.group.children.length > 0) {
      const c = this.group.children[0];
      disposeObject(c);
      this.group.remove(c);
    }
    this._falls = [];
    if (!Array.isArray(breaches) || !breaches.length) return;

    const cWater = new THREE.Color(waterColorHex);
    for (const b of breaches.slice(0, 4)) {
      const dirX = Math.cos(b.angle);
      const dirZ = Math.sin(b.angle);
      const outR = Math.max(2.15, b.r + 0.14);
      const startX = dirX * outR;
      const startZ = dirZ * outR;
      const startY = b.y ?? 0.05;
      const dropH = 3.2;

      const geo = new THREE.PlaneGeometry(0.42, dropH, 6, 20);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i); // +dropH/2 .. -dropH/2
        const t = (dropH * 0.5 - y) / dropH; // 0 top -> 1 bottom
        const archOut = Math.sin(t * Math.PI * 0.5) * 0.42;
        pos.setZ(i, archOut);
      }
      geo.computeVertexNormals();

      const uniforms = {
        uTime: { value: 0 },
        uOpacity: { value: 0.85 },
        uColor: { value: cWater.clone() }
      };
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms,
        vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
          uniform float uTime;
          uniform float uOpacity;
          uniform vec3 uColor;
          varying vec2 vUv;
          float wfHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float wfNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(wfHash(i), wfHash(i + vec2(1.0, 0.0)), f.x), mix(wfHash(i + vec2(0.0, 1.0)), wfHash(i + vec2(1.0, 1.0)), f.x), f.y);
          }
          void main() {
            float n1 = wfNoise(vec2(vUv.x * 7.5, vUv.y * 5.0 + uTime * 3.4));
            float n2 = wfNoise(vec2(vUv.x * 16.0 + n1 * 1.1, vUv.y * 11.0 + uTime * 5.8));
            float streaks = n1 * 0.55 + n2 * 0.45;
            float foam = smoothstep(0.56, 0.88, streaks) * 0.65 + smoothstep(0.82, 1.0, vUv.y) * 0.65;
            float xEdge = smoothstep(0.0, 0.28, vUv.x) * (1.0 - smoothstep(0.72, 1.0, vUv.x));
            float bottomFade = smoothstep(0.0, 0.42, vUv.y);
            vec3 col = mix(uColor, vec3(0.92, 0.98, 1.0), clamp(foam, 0.0, 1.0));
            float alpha = xEdge * bottomFade * (0.28 + streaks * 0.52 + foam * 0.28) * uOpacity;
            if (alpha < 0.01) discard;
            gl_FragColor = vec4(col, alpha);
          }
        `
      });

      const ribbon = new THREE.Mesh(geo, mat);
      ribbon.position.set(startX, startY - dropH * 0.5, startZ);
      ribbon.rotation.y = Math.atan2(dirX, dirZ);
      this.group.add(ribbon);

      // 瀑布入渊飞溅星雾
      const sprayMat = new THREE.SpriteMaterial({
        map: this.particleTex,
        color: 0xbaf2ff,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const spray = new THREE.Sprite(sprayMat);
      spray.position.set(startX + dirX * 0.36, startY - dropH * 0.86, startZ + dirZ * 0.36);
      spray.scale.setScalar(1.1);
      this.group.add(spray);

      this._falls.push({ uniforms, spray, sprayMat, phase: b.angle });
    }
  }

  update(time, mountainVis) {
    this.group.visible = mountainVis > 0.04 && this._falls.length > 0;
    if (!this.group.visible) return;
    for (const f of this._falls) {
      f.uniforms.uTime.value = time;
      f.uniforms.uOpacity.value = 0.82 * mountainVis;
      const p = 0.85 + Math.sin(time * 3.4 + f.phase) * 0.2;
      f.spray.scale.setScalar(1.05 * p);
      f.sprayMat.opacity = 0.48 * mountainVis;
    }
  }

  dispose() {
    this.syncBreaches([]);
    this.rootGroup?.remove(this.group);
  }
}
