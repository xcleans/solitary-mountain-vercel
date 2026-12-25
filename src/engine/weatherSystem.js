import * as THREE from 'three';

// =========================================================================
// 3A 独立天气与大气光学粒子系统
// 1) 山谷细雨：自定义 GLSL 软渐隐三景深斜雨丝（头亮尾隐 + 近景柔焦水滴 + 远雷云中微闪）
// 2) 云海薄雾：彻底淘汰白圆点，改为程序化软羽化 fBm 绕山流动雾纱带 + 空气透视柔光
// 3) 静雪纷飞：自定义 GLSL 六瓣微晶 + 前景虚焦大雪片 + 山风涡旋吹雪
// 4) 晨昏丁达尔光束：随太阳方位投射的柔和体积霞光束（晨曦玫瑰金 / 薄暮熔金 / 正午云雾银蓝）
// =========================================================================

function createSoftMistTexture() {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  // 叠加多层偏移柔光云团，形成天然丝缕状薄雾纹理，杜绝圆形球感
  const puffs = [
    [0.50, 0.50, 0.44, 0.24],
    [0.34, 0.48, 0.34, 0.20],
    [0.68, 0.52, 0.34, 0.19],
    [0.44, 0.42, 0.28, 0.16],
    [0.58, 0.58, 0.28, 0.15],
    [0.24, 0.54, 0.24, 0.12],
    [0.78, 0.46, 0.24, 0.12]
  ];
  for (const [ux, uy, rad, a] of puffs) {
    const cx = ux * size;
    const cy = uy * size;
    const r = rad * size;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.45, `rgba(245,250,255,${(a * 0.52).toFixed(3)})`);
    g.addColorStop(1, 'rgba(240,248,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function createWeatherSystem({ scene, particleCount = 280 }) {
  const isLight = particleCount < 180;

  // ── 1) 多景深柔和雪片 / 晴空花瓣 / 极光微尘（自定义 GLSL 着色器，雾天与雨天完全隐退）──
  const flakeCount = Math.max(220, Math.round(particleCount * 1.15));
  const pos = new Float32Array(flakeCount * 3);
  const scales = new Float32Array(flakeCount);
  const phases = new Float32Array(flakeCount);
  const speeds = new Float32Array(flakeCount);

  for (let i = 0; i < flakeCount; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 12.5;
    pos[i * 3 + 1] = (Math.random() - 0.5) * 9.0;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 11.5;
    // 14% 前景柔焦大雪片，其余为精致中远景雪絮
    const isNearBokeh = Math.random() < 0.14;
    scales[i] = isNearBokeh ? (1.55 + Math.random() * 1.15) : (0.52 + Math.random() * 0.78);
    phases[i] = Math.random() * Math.PI * 2;
    speeds[i] = 0.75 + Math.random() * 0.65;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const pointUniforms = {
    uColor: { value: new THREE.Color(0xffc6d9) },
    uSize: { value: 26.0 },
    uOpacity: { value: 0.75 },
    uTime: { value: 0 },
    uMode: { value: 0.0 } // 0: petals/clear, 1: snow, 2: aurora motes
  };

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: pointUniforms,
    vertexShader: /* glsl */ `
      attribute float aScale;
      attribute float aPhase;
      uniform float uSize;
      uniform float uTime;
      uniform float uMode;
      varying float vPhase;
      varying float vScale;
      varying float vDepthFade;
      void main() {
        vPhase = aPhase;
        vScale = aScale;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.8, -mvPos.z);
        vDepthFade = smoothstep(1.8, 3.6, dist) * (1.0 - smoothstep(13.0, 22.0, dist));
        float pulse = 0.9 + 0.1 * sin(uTime * 2.4 + aPhase);
        gl_PointSize = clamp((uSize * aScale * pulse) / dist, 1.8, 42.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      uniform float uMode;
      varying float vPhase;
      varying float vScale;
      varying float vDepthFade;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float r = length(uv);
        if (r > 0.5) discard;

        float alpha = 0.0;
        vec3 col = uColor;

        if (uMode > 0.5 && uMode < 1.5) {
          // 静雪纷飞：前景大雪片柔焦虚化，中景雪片带细腻六角微晶
          float angle = atan(uv.y, uv.x) + uTime * 0.45 + vPhase;
          float hex = 0.88 + 0.12 * cos(angle * 6.0);
          float softBokeh = smoothstep(0.5, 0.06, r);
          float crispCrystal = smoothstep(0.46 * hex, 0.14, r) * 0.72 + smoothstep(0.24, 0.0, r) * 0.35;
          float bokehMix = smoothstep(1.25, 2.0, vScale);
          alpha = mix(crispCrystal, softBokeh * softBokeh * 0.68, bokehMix);
          col = mix(vec3(0.86, 0.93, 1.0), vec3(1.0), smoothstep(0.35, 0.0, r));
        } else if (uMode > 1.5) {
          // 极夜星屑：轻盈发光微粒 + 柔和星芒
          float core = exp(-r * r * 26.0);
          float halo = exp(-r * r * 7.5) * 0.48;
          float tw = 0.68 + 0.32 * sin(uTime * 3.8 + vPhase * 3.0);
          alpha = (core + halo) * tw;
          col = mix(uColor, vec3(1.0), core * 0.65);
        } else {
          // 晴空花瓣/暖光微絮
          float rot = uTime * 0.8 + vPhase;
          mat2 m = mat2(cos(rot), -sin(rot), sin(rot), cos(rot));
          vec2 p = m * uv;
          float petal = smoothstep(0.44, 0.10, length(vec2(p.x * 1.45, p.y)));
          alpha = petal * 0.85;
          col = mix(uColor, vec3(1.0, 0.97, 0.94), smoothstep(0.3, 0.0, r) * 0.4);
        }

        float finalA = alpha * uOpacity * vDepthFade;
        if (finalA < 0.008) discard;
        gl_FragColor = vec4(col, finalA);
      }
    `
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  scene.add(points);

  // ── 2) 3A 山谷细雨：自定义 GLSL 软渐隐三景深斜雨丝（彻底替代生硬 LineSegments）──
  const rainCount = isLight ? 240 : 480;
  const streakGeo = new THREE.PlaneGeometry(1, 1);
  const rainUniforms = {
    uColor: { value: new THREE.Color(0xc2e2f8) },
    uOpacity: { value: 0.0 },
    uSlant: { value: 0.12 },
    uTime: { value: 0 },
    uLightning: { value: 0 }
  };

  const rainMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: rainUniforms,
    vertexShader: /* glsl */ `
      uniform float uSlant;
      varying vec2 vUv;
      varying float vLayerFade;
      void main() {
        vUv = uv;
        // 提取实例中心世界坐标与宽高（由 instanceMatrix 编码）
        vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float w = length(instanceMatrix[0].xyz);
        float h = length(instanceMatrix[1].xyz);

        // 围绕雨丝竖直轴面向相机展开，同时按风力微微斜切
        vec3 toCam = normalize(cameraPosition - center);
        vec3 rainDir = normalize(vec3(-uSlant, -1.0, 0.0));
        vec3 side = normalize(cross(toCam, rainDir));
        vec3 worldPos = center + side * (position.x * w) - rainDir * (position.y * h);

        vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
        float dist = max(1.6, -mvPos.z);
        vLayerFade = smoothstep(1.6, 3.2, dist) * (1.0 - smoothstep(11.5, 19.0, dist));
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uLightning;
      varying vec2 vUv;
      varying float vLayerFade;
      void main() {
        // 细雨丝横向柔边 + 纵向「底端水珠亮、顶端拉丝渐隐」真实拖影
        float across = exp(-pow((vUv.x - 0.5) * 4.4, 2.0));
        float along = smoothstep(0.0, 0.22, vUv.y) * pow(1.0 - smoothstep(0.18, 1.0, vUv.y), 1.55);
        float tipGlint = smoothstep(0.32, 0.06, vUv.y) * smoothstep(0.0, 0.08, vUv.y) * 0.45;
        float a = across * (along + tipGlint) * uOpacity * vLayerFade;
        if (a < 0.006) discard;
        vec3 col = mix(uColor, vec3(0.95, 0.98, 1.0), tipGlint * 0.7 + uLightning * 0.5);
        gl_FragColor = vec4(col, a);
      }
    `
  });

  const rainLines = new THREE.InstancedMesh(streakGeo, rainMat, rainCount);
  rainLines.frustumCulled = false;
  rainLines.visible = false;
  scene.add(rainLines);

  const rainSeeds = [];
  const rainDummy = new THREE.Object3D();
  for (let i = 0; i < rainCount; i++) {
    const layer = i < rainCount * 0.18 ? 0 : (i < rainCount * 0.65 ? 1 : 2);
    // layer 0: 前景快雨丝, layer 1: 中景细密雨幕, layer 2: 远景薄雨帘
    const rx = (Math.random() - 0.5) * (layer === 0 ? 7.5 : (layer === 1 ? 10.5 : 14.5));
    const ry = (Math.random() - 0.5) * 9.5;
    const rz = layer === 0 ? (2.2 + Math.random() * 3.0) : ((Math.random() - 0.5) * (layer === 1 ? 9.5 : 13.5));
    const width = layer === 0 ? (0.022 + Math.random() * 0.012) : (layer === 1 ? (0.013 + Math.random() * 0.008) : 0.010);
    const len = layer === 0 ? (0.58 + Math.random() * 0.34) : (layer === 1 ? (0.36 + Math.random() * 0.24) : (0.24 + Math.random() * 0.16));
    const spd = layer === 0 ? (0.28 + Math.random() * 0.09) : (layer === 1 ? (0.19 + Math.random() * 0.07) : (0.13 + Math.random() * 0.05));
    rainSeeds.push({ x: rx, y: ry, z: rz, width, len, spd, layer });
  }

  // ── 3) 3A 云海薄雾流动山岚带（取代白圆点！多片大尺寸低透明度 fBm 软雾缓慢绕山飘移）──
  const mistTex = createSoftMistTexture();
  const mistGroup = new THREE.Group();
  const mistCount = isLight ? 12 : 20;
  const mistRibbons = [];
  const mistGeo = new THREE.PlaneGeometry(1, 1);

  for (let i = 0; i < mistCount; i++) {
    const mMat = new THREE.MeshBasicMaterial({
      map: mistTex,
      color: 0xdceaf5,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const m = new THREE.Mesh(mistGeo, mMat);
    const angle = (i / mistCount) * Math.PI * 2 + Math.random() * 0.4;
    const radius = 1.65 + (i % 4) * 0.92 + Math.random() * 0.65;
    const baseY = -0.75 + (i % 5) * 0.46 + (Math.random() - 0.5) * 0.35;
    const w = 3.2 + Math.random() * 2.8;
    const h = 1.25 + Math.random() * 1.05;
    m.scale.set(w, h, 1);
    mistGroup.add(m);
    mistRibbons.push({
      mesh: m,
      mat: mMat,
      angle,
      radius,
      baseY,
      speed: (0.045 + Math.random() * 0.055) * (i % 2 === 0 ? 1 : -0.75),
      bobPhase: Math.random() * Math.PI * 2,
      baseOp: 0.14 + Math.random() * 0.14
    });
  }
  mistGroup.visible = false;
  scene.add(mistGroup);

  // ── 4) 3A 晨昏/云雾丁达尔体积光束（God Rays，随太阳方向柔和投射过山巅）──
  const godRayGroup = new THREE.Group();
  const rayUniforms = {
    uColor: { value: new THREE.Color(0xffcfa0) },
    uOpacity: { value: 0.0 },
    uTime: { value: 0 }
  };
  const rayMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: rayUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        // 纵向柔和渐隐 + 多条细腻光柱呼吸律动
        float across = sin(vUv.x * 3.14159);
        float shafts = 0.52 + 0.48 * sin(vUv.x * 18.8 + uTime * 0.25) * sin(vUv.x * 9.4 - uTime * 0.16);
        float along = smoothstep(0.0, 0.22, vUv.y) * pow(1.0 - smoothstep(0.15, 1.0, vUv.y), 1.45);
        float a = pow(max(0.0, across), 1.7) * (0.45 + 0.55 * shafts) * along * uOpacity;
        if (a < 0.004) discard;
        gl_FragColor = vec4(uColor, a);
      }
    `
  });

  const rayConfigs = [
    { w: 4.8, h: 10.5, x: -0.7, y: 1.5, z: -2.4, rz: 0.32 },
    { w: 3.6, h: 9.6, x: 0.6, y: 1.8, z: -1.8, rz: 0.28 },
    { w: 5.4, h: 11.2, x: 0.0, y: 1.3, z: -3.2, rz: 0.34 }
  ];
  for (const rc of rayConfigs) {
    const rMesh = new THREE.Mesh(new THREE.PlaneGeometry(rc.w, rc.h), rayMat);
    rMesh.position.set(rc.x, rc.y, rc.z);
    rMesh.rotation.z = rc.rz;
    godRayGroup.add(rMesh);
  }
  godRayGroup.visible = false;
  scene.add(godRayGroup);

  // 远雷云层闷闪状态（仅山谷细雨时偶发，极柔和双闪）
  let lightningNextAt = 4.5 + Math.random() * 5.0;
  let lightningStartAt = -10;
  let lightningBoost = 0;
  const tmpSunDir = new THREE.Vector3();

  function update({
    effectiveWeather,
    soundscapePreset,
    seasonA,
    mountainVis,
    time,
    dir,
    windBoost = 0,
    isBrightSky = false,
    timeOfDay = 'auto',
    sunDir = null,
    camera = null,
    mistTintHex = null,
    godRayHex = null
  }) {
    const isTempleRain = soundscapePreset === 'temple_rain';
    const isRain = effectiveWeather === 'rain' || isTempleRain;
    const isFog = effectiveWeather === 'fog';
    const isSnow = effectiveWeather === 'snow';
    const isAurora = effectiveWeather === 'aurora';

    pointUniforms.uTime.value = time;
    rainUniforms.uTime.value = time;
    rayUniforms.uTime.value = time;

    // 1) 远雷闷闪计算（柔和不刺眼）
    if (isRain && mountainVis > 0.25) {
      if (time >= lightningNextAt) {
        lightningStartAt = time;
        lightningNextAt = time + 6.5 + Math.random() * 8.5;
      }
      const age = time - lightningStartAt;
      if (age >= 0 && age < 0.72) {
        const p1 = Math.exp(-Math.pow((age - 0.08) / 0.06, 2));
        const p2 = 0.65 * Math.exp(-Math.pow((age - 0.28) / 0.11, 2));
        lightningBoost = Math.min(0.65, (p1 + p2) * 0.58) * mountainVis;
      } else {
        lightningBoost *= 0.85;
      }
    } else {
      lightningBoost *= 0.85;
    }
    rainUniforms.uLightning.value = lightningBoost;

    // 2) 雪花 / 花瓣 / 极光微尘（雾天与雨天彻底隐藏，绝不出现白圆球！）
    let targetPointOp = 0;
    if (isSnow) {
      pointUniforms.uMode.value = 1.0;
      pointUniforms.uColor.value.setHex(0xf2f8ff);
      pointUniforms.uSize.value = 34.0;
      targetPointOp = 0.92 * mountainVis;
    } else if (isAurora) {
      pointUniforms.uMode.value = 2.0;
      pointUniforms.uColor.value.setHex(0x6bf7d6);
      pointUniforms.uSize.value = 24.0;
      targetPointOp = 0.72 * mountainVis;
    } else if (isFog || isRain) {
      targetPointOp = 0.0;
    } else if (effectiveWeather === 'clear') {
      pointUniforms.uMode.value = 0.0;
      pointUniforms.uColor.value.setHex(seasonA.particleHex);
      pointUniforms.uSize.value = 19.0;
      targetPointOp = 0.34 * mountainVis;
    } else {
      pointUniforms.uMode.value = 0.0;
      pointUniforms.uColor.value.setHex(seasonA.particleHex);
      pointUniforms.uSize.value = 21.0;
      targetPointOp = 0.55 * mountainVis;
    }
    pointUniforms.uOpacity.value += (targetPointOp - pointUniforms.uOpacity.value) * 0.12;
    points.visible = pointUniforms.uOpacity.value > 0.01;

    // 3) 3A 软渐变斜雨丝
    const rainTargetOp = isRain ? (isBrightSky ? 0.44 : 0.58) * mountainVis : 0;
    rainUniforms.uOpacity.value += (rainTargetOp - rainUniforms.uOpacity.value) * 0.12;
    rainUniforms.uColor.value.setHex(
      timeOfDay === 'dusk' ? 0xd9c2c0 : (timeOfDay === 'dawn' ? 0xe6d4d2 : (isBrightSky ? 0x9ec0d8 : 0xb8dcf5))
    );
    const gust = Math.max(0, Math.min(1, windBoost));
    const slant = 0.11 + gust * 0.22;
    rainUniforms.uSlant.value = slant;
    rainLines.visible = rainUniforms.uOpacity.value > 0.01;

    // 4) 3A 云海流动薄雾丝带（雾天浓郁缭绕，雨天轻薄水汽，其余隐退）
    const mistStrength = isFog ? 1.0 : (isRain ? 0.38 : 0.0);
    const mistTargetVis = mistStrength * mountainVis;
    if (mistTargetVis > 0.01 || mistGroup.visible) {
      let anyVis = false;
      const tint = mistTintHex ?? (timeOfDay === 'dusk' ? 0xd8a89a : (timeOfDay === 'dawn' ? 0xe8cabf : (timeOfDay === 'night' ? 0x4b6a94 : 0xdcebf7)));
      for (let i = 0; i < mistRibbons.length; i++) {
        const mr = mistRibbons[i];
        const tOp = mr.baseOp * mistTargetVis * (0.85 + 0.15 * Math.sin(time * 0.5 + mr.bobPhase));
        mr.mat.opacity += (tOp - mr.mat.opacity) * 0.07;
        mr.mat.color.setHex(tint);
        if (mr.mat.opacity > 0.005) {
          anyVis = true;
          const ang = mr.angle + time * mr.speed * dir;
          const y = mr.baseY + Math.sin(time * 0.38 + mr.bobPhase) * 0.16;
          mr.mesh.position.set(Math.cos(ang) * mr.radius, y, Math.sin(ang) * mr.radius);
          if (camera) {
            mr.mesh.quaternion.copy(camera.quaternion);
          }
        }
      }
      mistGroup.visible = anyVis;
    }

    // 5) 3A 晨昏 / 薄雾丁达尔体积光束
    const wantRays = (timeOfDay === 'dawn' || timeOfDay === 'dusk' || (isFog && timeOfDay !== 'night' && !isAurora)) && !isRain;
    const rayTargetOp = wantRays
      ? (timeOfDay === 'dusk' ? 0.22 : (timeOfDay === 'dawn' ? 0.20 : 0.13)) * mountainVis
      : 0.0;
    rayUniforms.uOpacity.value += (rayTargetOp - rayUniforms.uOpacity.value) * 0.07;
    rayUniforms.uColor.value.setHex(
      godRayHex ?? (timeOfDay === 'dusk' ? 0xff9b5e : (timeOfDay === 'dawn' ? 0xffcfa4 : 0xd6eeff))
    );
    godRayGroup.visible = rayUniforms.uOpacity.value > 0.005;
    if (godRayGroup.visible) {
      if (sunDir) {
        tmpSunDir.copy(sunDir).normalize();
        // 按太阳左右方位倾斜光束方向
        const tilt = THREE.MathUtils.clamp(-tmpSunDir.x * 0.52, -0.48, 0.48);
        godRayGroup.rotation.z = tilt;
        godRayGroup.position.x = tmpSunDir.x * 1.4;
      } else {
        godRayGroup.rotation.z = timeOfDay === 'dawn' ? 0.34 : -0.34;
      }
    }

    if (mountainVis <= 0.02) return;

    // 推进雪片/花瓣位置
    if (points.visible) {
      const wPos = points.geometry.attributes.position;
      const fallSpeed = isSnow ? 0.021 + gust * 0.015 : (isAurora ? -0.009 : 0.013 + gust * 0.012);
      for (let i = 0; i < wPos.count; i++) {
        const sp = speeds[i];
        const ph = phases[i];
        let y = wPos.getY(i) - fallSpeed * sp * dir + gust * 0.024 * Math.sin(time * 3.5 + ph);
        const sway = isSnow
          ? Math.sin(time * 1.25 + ph) * 0.009 + Math.cos(time * 0.7 + ph * 1.7) * 0.004
          : Math.sin(time * 0.9 + ph) * 0.0038;
        let x = wPos.getX(i) + sway + gust * 0.085;
        let z = wPos.getZ(i) + (isSnow ? Math.cos(time * 1.1 + ph) * 0.005 : 0);
        if (y < -4.5) y = 4.5;
        if (y > 4.5) y = -4.5;
        if (x < -6.2) x = 6.2;
        if (x > 6.2) x = -6.2;
        if (z < -5.8) z = 5.8;
        if (z > 5.8) z = -5.8;
        wPos.setXYZ(i, x, y, z);
      }
      wPos.needsUpdate = true;
    }

    // 推进 3A 雨丝实例矩阵
    if (rainLines.visible) {
      for (let i = 0; i < rainSeeds.length; i++) {
        const rs = rainSeeds[i];
        rs.y -= rs.spd * dir;
        rs.x -= rs.spd * slant * dir;
        if (rs.y < -4.6) {
          rs.y = 4.8;
          rs.x = (Math.random() - 0.5) * (rs.layer === 0 ? 7.5 : (rs.layer === 1 ? 10.5 : 14.5));
        } else if (rs.y > 4.9) {
          rs.y = -4.5;
        }
        if (rs.x < -7.4) rs.x = 7.4;
        if (rs.x > 7.4) rs.x = -7.4;
        rainDummy.position.set(rs.x, rs.y, rs.z);
        rainDummy.scale.set(rs.width, rs.len, 1);
        rainDummy.updateMatrix();
        rainLines.setMatrixAt(i, rainDummy.matrix);
      }
      rainLines.instanceMatrix.needsUpdate = true;
    }
  }

  return {
    points,
    mat,
    rainLines,
    rainMat,
    mistGroup,
    godRayGroup,
    getLightningBoost: () => lightningBoost,
    update
  };
}
