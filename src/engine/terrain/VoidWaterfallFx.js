import * as THREE from 'three';
import { disposeObject } from '../dispose.js';

// 浮屿边缘凿穿自动触发的 3D 体积「虚空瀑布」与飞溅星雾特效
// 使用三维弧形圆柱水柱 + 视角菲涅耳边缘柔化，360° 任意侧视角均立体丰盈、无扁平纸片穿帮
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
      // 起点微嵌崖口内侧，消除侧视时瀑布与岩壁之间的悬空缝隙
      const outR = Math.max(1.88, Math.min(2.12, (b.r ?? 2.0) - 0.04));
      const startX = dirX * outR;
      const startZ = dirZ * outR;
      const startY = b.y ?? 0.06;
      const dropH = 3.0;

      // 三维弧形锥柱体：顶部紧收成股、下落过程中自然向外抛弧并微展为水雾柱
      const geo = new THREE.CylinderGeometry(0.11, 0.22, dropH, 16, 22, true);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i); // +dropH/2 .. -dropH/2
        const z = pos.getZ(i);
        const t = (dropH * 0.5 - y) / dropH; // 0 top -> 1 bottom
        const archOut = Math.pow(t, 0.72) * 0.44;
        // 截面略呈自然扁椭圆（沿径向略厚、横向柔展），侧看与正看皆有饱满体积感
        pos.setXYZ(i, x * 1.12, y, z * 0.82 + archOut);
      }
      geo.computeVertexNormals();

      const uniforms = {
        uTime: { value: 0 },
        uOpacity: { value: 0.88 },
        uColor: { value: cWater.clone() }
      };
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
        blending: THREE.NormalBlending,
        uniforms,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying vec3 vWPos;
          varying vec3 vWNorm;
          void main() {
            vUv = uv;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWPos = wp.xyz;
            vWNorm = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uOpacity;
          uniform vec3 uColor;
          varying vec2 vUv;
          varying vec3 vWPos;
          varying vec3 vWNorm;

          float wfHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float wfNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(wfHash(i), wfHash(i + vec2(1.0, 0.0)), f.x),
              mix(wfHash(i + vec2(0.0, 1.0)), wfHash(i + vec2(1.0, 1.0)), f.x),
              f.y
            );
          }

          void main() {
            vec3 N = normalize(vWNorm);
            vec3 V = normalize(cameraPosition - vWPos);
            float ndv = abs(dot(N, V));
            // 3D 圆柱侧缘视角柔化：任意角度观察轮廓都如柔雾水幕，绝无硬纸片边
            float cylSoft = smoothstep(0.08, 0.58, ndv);

            float n1 = wfNoise(vec2(vUv.x * 12.0, vUv.y * 5.5 + uTime * 3.2));
            float n2 = wfNoise(vec2(vUv.x * 24.0 + n1 * 1.2, vUv.y * 12.0 + uTime * 5.4));
            float streaks = n1 * 0.54 + n2 * 0.46;

            float crestFoam = smoothstep(0.84, 1.0, vUv.y) * 0.85;
            float foam = smoothstep(0.52, 0.86, streaks) * 0.72 + crestFoam;
            float bottomFade = smoothstep(0.0, 0.38, vUv.y);
            float topFade = 1.0 - smoothstep(0.96, 1.0, vUv.y) * 0.35;

            vec3 deepCol = uColor * 0.76;
            vec3 col = mix(deepCol, vec3(0.93, 0.98, 1.0), clamp(foam + (1.0 - ndv) * 0.25, 0.0, 1.0));
            float alpha = cylSoft * bottomFade * topFade * (0.48 + streaks * 0.36 + foam * 0.26) * uOpacity;
            if (alpha < 0.01) discard;
            gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
          }
        `
      });

      const column = new THREE.Mesh(geo, mat);
      column.position.set(startX, startY - dropH * 0.5, startZ);
      column.rotation.y = Math.atan2(dirX, dirZ);
      column.renderOrder = 4;
      this.group.add(column);

      // 崖口白沫 + 瀑布入渊飞溅星雾
      const lipSprayMat = new THREE.SpriteMaterial({
        map: this.particleTex,
        color: 0xeaf8ff,
        transparent: true,
        opacity: 0.52,
        depthWrite: false
      });
      const lipSpray = new THREE.Sprite(lipSprayMat);
      lipSpray.position.set(startX + dirX * 0.08, startY - 0.06, startZ + dirZ * 0.08);
      lipSpray.scale.setScalar(0.58);
      this.group.add(lipSpray);

      const sprayMat = new THREE.SpriteMaterial({
        map: this.particleTex,
        color: 0xcbefff,
        transparent: true,
        opacity: 0.48,
        depthWrite: false
      });
      const spray = new THREE.Sprite(sprayMat);
      spray.position.set(startX + dirX * 0.42, startY - dropH * 0.84, startZ + dirZ * 0.42);
      spray.scale.setScalar(1.05);
      this.group.add(spray);

      this._falls.push({ uniforms, spray, sprayMat, lipSpray, lipSprayMat, phase: b.angle });
    }
  }

  update(time, mountainVis) {
    this.group.visible = mountainVis > 0.04 && this._falls.length > 0;
    if (!this.group.visible) return;
    for (const f of this._falls) {
      f.uniforms.uTime.value = time;
      f.uniforms.uOpacity.value = 0.86 * mountainVis;
      const p = 0.88 + Math.sin(time * 3.2 + f.phase) * 0.16;
      f.spray.scale.setScalar(1.0 * p);
      f.sprayMat.opacity = 0.46 * mountainVis;
      f.lipSpray.scale.setScalar(0.55 * (0.92 + Math.cos(time * 4.1 + f.phase) * 0.1));
      f.lipSprayMat.opacity = 0.48 * mountainVis;
    }
  }

  dispose() {
    this.syncBreaches([]);
    this.rootGroup?.remove(this.group);
  }
}
