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
    return { skyTop: '#141933', skyMid: '#4c3252', skyBot: '#d98a73', sunHex: 0xffd1a3, sunInt: 2.0, starOpacity: 0.35 };
  }
  if (timeMode === 'noon') {
    return { skyTop: '#0f2d4d', skyMid: '#1f567a', skyBot: '#4d8ca3', sunHex: 0xfff8e6, sunInt: 2.55, starOpacity: 0.18 };
  }
  if (timeMode === 'dusk') {
    return { skyTop: '#181026', skyMid: '#4d243b', skyBot: '#a64d42', sunHex: 0xff9f68, sunInt: 1.85, starOpacity: 0.55 };
  }
  if (timeMode === 'night') {
    return { skyTop: '#03060f', skyMid: '#091224', skyBot: '#132440', sunHex: 0x9cc5ff, sunInt: 1.15, starOpacity: 0.96 };
  }
  return { skyTop: season.skyTop, skyMid: season.skyMid, skyBot: season.skyBot, sunHex: season.sunHex, sunInt: 2.15, starOpacity: 0.78 };
}
