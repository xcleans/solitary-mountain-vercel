export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const WEATHER_LABELS = {
  auto: '随星历流转',
  clear: '晴空微风',
  rain: '山谷细雨',
  fog: '云海薄雾',
  snow: '静雪纷飞',
  aurora: '极夜星光'
};

export const DAYTIME_LABELS = {
  auto: '随星历流转',
  dawn: '晨曦破晓',
  noon: '朗朗正午',
  dusk: '橙红薄暮',
  night: '深蓝极夜'
};

export function getSeasonProfile(day) {
  const d = ((day - 1) % 28) + 1;
  if (d < 7.5) {
    return {
      id: 'spring',
      name: '春 · 苏醒',
      defaultWeather: 'clear',
      weatherLabel: '落樱微风',
      topHex: 0x7bc994,
      midHex: 0x52807a,
      rockHex: 0x3b4d63,
      treeHex: 0xf4a8c4,
      skyTop: '#0b1829',
      skyMid: '#18374c',
      skyBot: '#295461',
      ambientHex: 0x8ecae6,
      sunHex: 0xffe6b8,
      particleHex: 0xffc6d9,
      leyHex: 0x7be3f6
    };
  }
  if (d < 14.5) {
    return {
      id: 'summer',
      name: '夏 · 繁茂',
      defaultWeather: 'clear',
      weatherLabel: '流萤晴空',
      topHex: 0x3da87e,
      midHex: 0x2b6e68,
      rockHex: 0x32485c,
      treeHex: 0x2d8a64,
      skyTop: '#071426',
      skyMid: '#103552',
      skyBot: '#1f5e6e',
      ambientHex: 0x7ad7f0,
      sunHex: 0xfff0c4,
      particleHex: 0xc9ff8a,
      leyHex: 0x5df2d6
    };
  }
  if (d < 21.5) {
    return {
      id: 'autumn',
      name: '秋 · 沉淀',
      defaultWeather: 'fog',
      weatherLabel: '枫叶薄暮',
      topHex: 0xd98a4e,
      midHex: 0x8f5349,
      rockHex: 0x4b3c47,
      treeHex: 0xe06d3b,
      skyTop: '#160f21',
      skyMid: '#3c2135',
      skyBot: '#6e3b3d',
      ambientHex: 0xe3a888,
      sunHex: 0xffc882,
      particleHex: 0xffa65c,
      leyHex: 0xf6c978
    };
  }
  return {
    id: 'winter',
    name: '冬 · 澄明',
    defaultWeather: 'snow',
    weatherLabel: '静雪星夜',
    topHex: 0xe2eefc,
    midHex: 0x8ca6c4,
    rockHex: 0x3e4f68,
    treeHex: 0xd8e8f8,
    skyTop: '#070d1c',
    skyMid: '#142642',
    skyBot: '#264166',
    ambientHex: 0xa8c6ed,
    sunHex: 0xdbeeff,
    particleHex: 0xffffff,
    leyHex: 0x99d6ff
  };
}

export function getOppositeSeasonProfile(day) {
  return getSeasonProfile(((day + 13) % 28) + 1);
}

export function getTimeOfDayPalette(timeMode, season) {
  if (timeMode === 'dawn') {
    return {
      skyTop: '#141a3d',
      skyMid: '#5a3a62',
      skyBot: '#f09f74',
      sunHex: 0xffd2a4,
      ambientHex: 0xf2b59b,
      cloudLitHex: 0xffe4cc,
      cloudShadowHex: 0x4b3b62,
      cloudGlowHex: 0xffaa6e,
      sunDir: [-0.72, 0.34, 0.56],
      skySunDir: [-0.62, 0.14, -0.77],
      sunInt: 2.30,
      starOpacity: 0.22,
      cirrusOp: 0.42,
      isBright: true
    };
  }
  if (timeMode === 'noon') {
    return {
      skyTop: '#0d3e78',
      skyMid: '#2a79bd',
      skyBot: '#8cc7e8',
      sunHex: 0xfffcf2,
      ambientHex: 0xc2e6ff,
      cloudLitHex: 0xfafdff,
      cloudShadowHex: 0x5d84ab,
      cloudGlowHex: 0xfff6dc,
      sunDir: [0.28, 0.92, 0.28],
      skySunDir: [0.30, 0.62, -0.72],
      sunInt: 2.90,
      starOpacity: 0.0,
      cirrusOp: 0.38,
      isBright: true
    };
  }
  if (timeMode === 'dusk') {
    return {
      skyTop: '#160d2c',
      skyMid: '#682848',
      skyBot: '#df6b44',
      sunHex: 0xff8f48,
      ambientHex: 0xe08064,
      cloudLitHex: 0xffc69a,
      cloudShadowHex: 0x3b2244,
      cloudGlowHex: 0xff7034,
      sunDir: [0.76, 0.26, 0.55],
      skySunDir: [0.64, 0.11, -0.76],
      sunInt: 2.25,
      starOpacity: 0.34,
      cirrusOp: 0.46,
      isBright: false
    };
  }
  if (timeMode === 'night') {
    return {
      skyTop: '#020510',
      skyMid: '#061024',
      skyBot: '#0f2242',
      sunHex: 0x9ecaff,
      ambientHex: 0x567ab5,
      cloudLitHex: 0x6f92bf,
      cloudShadowHex: 0x0b172c,
      cloudGlowHex: 0x6ba8ff,
      sunDir: [-0.36, 0.74, -0.56],
      skySunDir: [-0.38, 0.48, -0.79],
      sunInt: 1.25,
      starOpacity: 0.98,
      cirrusOp: 0.0,
      isBright: false
    };
  }
  return {
    skyTop: season.skyTop,
    skyMid: season.skyMid,
    skyBot: season.skyBot,
    sunHex: season.sunHex,
    ambientHex: season.ambientHex,
    cloudLitHex: 0xf4f8fc,
    cloudShadowHex: 0x456384,
    cloudGlowHex: 0xfff1d6,
    sunDir: [0.52, 0.72, 0.45],
    skySunDir: [0.44, 0.46, -0.77],
    sunInt: 2.25,
    starOpacity: 0.78,
    cirrusOp: 0.12,
    isBright: false
  };
}
