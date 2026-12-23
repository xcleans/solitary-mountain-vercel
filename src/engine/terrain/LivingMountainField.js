// 浮山统一高度场真相源（LivingMountainField）：
// 将原典孤山的程序化基底（field）与实时雕刻/侵蚀高度增量（terrainField）合二为一，
// 保证地形、山道、水文、植被、建筑与伴侣 AI 永远读取同一份真实高度与坡度。

export function createLivingMountainField(baseField, terrainField) {
  const listeners = new Set();

  function sampleSurfaceY(x, z, iterations = 4) {
    const base = baseField ? baseField.sampleSurfaceY(x, z, iterations) : 0;
    const delta = terrainField ? terrainField.sampleDelta(x, z) : 0;
    return base + delta;
  }

  function sampleSlope(x, z, eps = 0.08) {
    const yc = sampleSurfaceY(x, z, 3);
    const dx = (sampleSurfaceY(x + eps, z, 3) - sampleSurfaceY(x - eps, z, 3)) / (2 * eps);
    const dz = (sampleSurfaceY(x, z + eps, 3) - sampleSurfaceY(x, z - eps, 3)) / (2 * eps);
    return { y: yc, dx, dz, slope: Math.hypot(dx, dz) };
  }

  function sampleNormal(x, z, eps = 0.08) {
    const { dx, dz } = sampleSlope(x, z, eps);
    const len = Math.hypot(-dx, 1, -dz) || 1;
    return { x: -dx / len, y: 1 / len, z: -dz / len };
  }

  function sampleWaterDepth(x, z) {
    const y = sampleSurfaceY(x, z, 3);
    const waterLevel = terrainField?.waterLevel ?? 0.12;
    const splatW = terrainField?.sampleSplatAt ? terrainField.sampleSplatAt(x, z).water : 0;
    const streamDist = baseField?.distanceToStream ? baseField.distanceToStream(x, z) : { inside: false, dist: 99 };
    const basinDepth = Math.max(0, waterLevel - y);
    const streamDepth = streamDist.inside ? Math.max(0.06, 0.14 * (1 - streamDist.dist / Math.max(0.05, streamDist.halfWidth || 0.1))) : 0;
    return Math.max(basinDepth, streamDepth, splatW > 0.35 ? splatW * 0.18 : 0);
  }

  function notifyChanged(dirtyBounds = null) {
    const payload = {
      dirtyBounds: dirtyBounds || terrainField?.lastDirtyBounds || null,
      version: terrainField?.dirtyVersion || 0
    };
    for (const fn of listeners) {
      try { fn(payload); } catch {}
    }
  }

  function subscribeChanged(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // Proxy 透传 baseField 所有原生属性（pavilionSpot, toLocal, toWorld, streamCenterLX, trail 等），
  // 同时覆写 sampleSurfaceY 为“基底 + 实时雕刻/侵蚀增量”的唯一真相源。
  return new Proxy(baseField, {
    get(target, prop, receiver) {
      if (prop === 'sampleSurfaceY') return sampleSurfaceY;
      if (prop === 'sampleBaseSurfaceY') return (x, z, it = 4) => target.sampleSurfaceY(x, z, it);
      if (prop === 'sampleSlope') return sampleSlope;
      if (prop === 'sampleNormal') return sampleNormal;
      if (prop === 'sampleWaterDepth') return sampleWaterDepth;
      if (prop === 'terrainField') return terrainField;
      if (prop === 'isLivingField') return true;
      if (prop === 'notifyChanged') return notifyChanged;
      if (prop === 'subscribeChanged') return subscribeChanged;
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    }
  });
}
