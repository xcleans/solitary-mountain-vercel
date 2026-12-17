import * as THREE from 'three';

// 独立天气粒子系统（细雨 / 初雪 / 晨雾 / 季节花瓣星屑）
export function createWeatherSystem({ scene, particleCount = 280, particleTex = null }) {
  const pos = new Float32Array(particleCount * 3);
  for (let i = 0; i < particleCount; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 10;
    pos[i * 3 + 1] = (Math.random() - 0.5) * 8;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 10;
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

  function update({ effectiveWeather, soundscapePreset, seasonA, mountainVis, time, dir, windBoost = 0 }) {
    const isTempleRain = soundscapePreset === 'temple_rain';
    const isRain = effectiveWeather === 'rain' || isTempleRain;
    if (isTempleRain) {
      mat.color.setHex(0x7dd3fc);
      mat.size = 0.095;
      mat.opacity = 0.86 * mountainVis;
    } else if (effectiveWeather === 'rain') {
      mat.color.setHex(0x88c9f9);
      mat.size = 0.092;
      mat.opacity = 0.84 * mountainVis;
    } else if (effectiveWeather === 'snow') {
      mat.color.setHex(0xffffff);
      mat.size = 0.16;
      mat.opacity = 0.88 * mountainVis;
    } else if (effectiveWeather === 'fog') {
      mat.color.setHex(0xd6e4f0);
      mat.size = 0.28;
      mat.opacity = 0.52 * mountainVis;
    } else if (effectiveWeather === 'aurora') {
      mat.color.setHex(0x7cf5d6);
      mat.size = 0.13;
      mat.opacity = 0.68 * mountainVis;
    } else if (effectiveWeather === 'clear') {
      mat.color.setHex(seasonA.particleHex);
      mat.size = 0.11;
      mat.opacity = 0.34 * mountainVis;
    } else {
      mat.color.setHex(seasonA.particleHex);
      mat.size = 0.135;
      mat.opacity = 0.72 * mountainVis;
    }

    if (mountainVis <= 0.02) return;
    const wPos = points.geometry.attributes.position;
    const gust = Math.max(0, Math.min(1, windBoost));
    const fallSpeed = isRain ? 0.085 : (effectiveWeather === 'fog' ? -0.006 : 0.016 + gust * 0.012);
    for (let i = 0; i < wPos.count; i++) {
      let y = wPos.getY(i) - fallSpeed * dir + gust * 0.028 * Math.sin(time * 4 + i);
      let x = wPos.getX(i) + (isRain ? -0.01 : Math.sin(time + i) * 0.003) + gust * 0.095;
      if (y < -4) y = 4;
      if (y > 4) y = -4;
      if (x < -5) x = 5;
      if (x > 5) x = -5;
      wPos.setXYZ(i, x, y, wPos.getZ(i));
    }
    wPos.needsUpdate = true;
  }

  return { points, mat, update };
}
