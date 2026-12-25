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
      skyTop: '#161b3a',
      skyMid: '#5a3a5c',
      skyBot: '#e39476',
      sunHex: 0xffcfa0,
      ambientHex: 0xf0b5a0,
      cloudLitHex: 0xffe4d0,
      cloudShadowHex: 0x5c476b,
      cloudGlowHex: 0xffb380,
      sunDir: [-0.76, 0.36, 0.54],
      sunInt: 2.15,
      starOpacity: 0.38
    };
  }
  if (timeMode === 'noon') {
    return {
      skyTop: '#103b66',
      skyMid: '#2870a0',
      skyBot: '#73b2cc',
      sunHex: 0xfffaf0,
      ambientHex: 0xbfe4ff,
      cloudLitHex: 0xf8fcff,
      cloudShadowHex: 0x6b92b5,
      cloudGlowHex: 0xfff6dc,
      sunDir: [0.24, 0.94, 0.25],
      sunInt: 2.85,
      starOpacity: 0.10
    };
  }
  if (timeMode === 'dusk') {
    return {
      skyTop: '#1a102e',
      skyMid: '#5c2644',
      skyBot: '#c95e48',
      sunHex: 0xff9352,
      ambientHex: 0xd9846c,
      cloudLitHex: 0xffcfb0,
      cloudShadowHex: 0x4b2b4a,
      cloudGlowHex: 0xff7b42,
      sunDir: [0.80, 0.28, 0.53],
      sunInt: 2.05,
      starOpacity: 0.52
    };
  }
  if (timeMode === 'night') {
    return {
      skyTop: '#030612',
      skyMid: '#081329',
      skyBot: '#13284a',
      sunHex: 0x9ecaff,
      ambientHex: 0x5a7db8,
      cloudLitHex: 0xa4c4e8,
      cloudShadowHex: 0x162642,
      cloudGlowHex: 0x7cb8ff,
      sunDir: [-0.36, 0.74, -0.56],
      sunInt: 1.25,
      starOpacity: 0.98
    };
  }
  return {
    skyTop: season.skyTop,
    skyMid: season.skyMid,
    skyBot: season.skyBot,
    sunHex: season.sunHex,
    ambientHex: season.ambientHex,
    cloudLitHex: 0xf4f8fc,
    cloudShadowHex: 0x567798,
    cloudGlowHex: 0xfff1d6,
    sunDir: [0.52, 0.72, 0.45],
    sunInt: 2.25,
    starOpacity: 0.78
  };
}
