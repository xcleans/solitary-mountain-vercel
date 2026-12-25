import * as THREE from 'three';

// 独立天气粒子与雨丝系统（细雨斜雨丝 / 静雪漫天 / 云海薄雾 / 极夜星屑 / 晴空花瓣）
export function createWeatherSystem({ scene, particleCount = 280, particleTex = null }) {
  const pos = new Float32Array(particleCount * 3);
  for (let i = 0; i < particleCount; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 11;
    pos[i * 3 + 1] = (Math.random() - 0.5) * 8.5;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 11;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    color: 0xffc6d9,
    size: 0.14,
    map: particleTex,
    transparent: true,
    opacity: 0.75,
    depthWrite: false
  });
  const points = new THREE.Points(geo, mat);
  scene.add(points);

  // 真实细雨斜落雨丝（LineSegments，晴/雪/雾时隐藏，山谷细雨与古刹檐雨时清晰呈现雨幕）
  const rainCount = Math.min(260, Math.max(120, Math.floor(particleCount * 0.9)));
  const rainPos = new Float32Array(rainCount * 6);
  const rainSeeds = [];
  for (let i = 0; i < rainCount; i++) {
    const rx = (Math.random() - 0.5) * 10.5;
    const ry = (Math.random() - 0.5) * 8.5;
    const rz = (Math.random() - 0.5) * 10.5;
    const len = 0.24 + Math.random() * 0.20;
    const spd = 0.16 + Math.random() * 0.08;
    rainSeeds.push({ x: rx, y: ry, z: rz, len, spd });
    const o = i * 6;
    rainPos[o] = rx;
    rainPos[o + 1] = ry;
    rainPos[o + 2] = rz;
    rainPos[o + 3] = rx - 0.04;
    rainPos[o + 4] = ry - len;
    rainPos[o + 5] = rz;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xbbe6ff,
    transparent: true,
    opacity: 0,
    depthWrite: false
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.visible = false;
  scene.add(rainLines);

  function update({ effectiveWeather, soundscapePreset, seasonA, mountainVis, time, dir, windBoost = 0, isBrightSky = false }) {
    const isTempleRain = soundscapePreset === 'temple_rain';
    const isRain = effectiveWeather === 'rain' || isTempleRain;
    if (isRain) {
      mat.color.setHex(isBrightSky ? 0x5c94bd : 0x9cd8ff);
      mat.size = 0.085;
      mat.opacity = 0.45 * mountainVis;
    } else if (effectiveWeather === 'snow') {
      mat.color.setHex(0xffffff);
      mat.size = 0.19;
      mat.opacity = 0.94 * mountainVis;
    } else if (effectiveWeather === 'fog') {
      mat.color.setHex(0xe2eef8);
      mat.size = 0.44;
      mat.opacity = 0.58 * mountainVis;
    } else if (effectiveWeather === 'aurora') {
      mat.color.setHex(0x7cf5d6);
      mat.size = 0.15;
      mat.opacity = 0.82 * mountainVis;
    } else if (effectiveWeather === 'clear') {
      mat.color.setHex(seasonA.particleHex);
      mat.size = 0.115;
      mat.opacity = 0.36 * mountainVis;
    } else {
      mat.color.setHex(seasonA.particleHex);
      mat.size = 0.135;
      mat.opacity = 0.72 * mountainVis;
    }

    const rainTargetOp = isRain ? (isBrightSky ? 0.52 : 0.62) * mountainVis : 0;
    rainMat.opacity += (rainTargetOp - rainMat.opacity) * 0.12;
    rainMat.color.setHex(isBrightSky ? 0x6ea8cc : 0xbce6ff);
    rainLines.visible = rainMat.opacity > 0.015;

    if (mountainVis <= 0.02) return;
    const wPos = points.geometry.attributes.position;
    const gust = Math.max(0, Math.min(1, windBoost));
    const fallSpeed = isRain
      ? 0.095
      : (effectiveWeather === 'snow' ? 0.024 + gust * 0.014 : (effectiveWeather === 'fog' ? -0.007 : 0.015 + gust * 0.012));
    for (let i = 0; i < wPos.count; i++) {
      let y = wPos.getY(i) - fallSpeed * dir + gust * 0.028 * Math.sin(time * 4 + i);
      const sway = effectiveWeather === 'snow' ? Math.sin(time * 1.4 + i * 0.7) * 0.0085 : Math.sin(time + i) * 0.0035;
      let x = wPos.getX(i) + (isRain ? -0.015 : sway) + gust * 0.095;
      if (y < -4.2) y = 4.2;
      if (y > 4.2) y = -4.2;
      if (x < -5.5) x = 5.5;
      if (x > 5.5) x = -5.5;
      wPos.setXYZ(i, x, y, wPos.getZ(i));
    }
    wPos.needsUpdate = true;

    if (rainLines.visible) {
      const rArr = rainGeo.attributes.position.array;
      const slant = 0.045 + gust * 0.11;
      for (let i = 0; i < rainSeeds.length; i++) {
        const rs = rainSeeds[i];
        rs.y -= rs.spd * dir;
        rs.x -= slant * 0.35;
        if (rs.y < -4.2) {
          rs.y = 4.4;
          rs.x = (Math.random() - 0.5) * 10.5;
        } else if (rs.y > 4.5) {
          rs.y = -4.1;
        }
        if (rs.x < -5.5) rs.x = 5.5;
        const o = i * 6;
        rArr[o] = rs.x;
        rArr[o + 1] = rs.y;
        rArr[o + 2] = rs.z;
        rArr[o + 3] = rs.x - slant;
        rArr[o + 4] = rs.y - rs.len;
        rArr[o + 5] = rs.z;
      }
      rainGeo.attributes.position.needsUpdate = true;
    }
  }

  return { points, mat, rainLines, rainMat, update };
}
