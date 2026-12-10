// 真实月相 + 二十四节气 + 现实星历映射（零外部依赖）
const SYNODIC_MONTH = 29.53058867;
const REF_NEW_MOON_UTC = Date.UTC(2000, 0, 6, 18, 14, 0);

const SOLAR_TERMS = [
  { m: 1, d: 5, id: 'xiaohan', zh: '小寒', en: 'Minor Cold', ja: '小寒' },
  { m: 1, d: 20, id: 'dahan', zh: '大寒', en: 'Major Cold', ja: '大寒' },
  { m: 2, d: 4, id: 'lichun', zh: '立春', en: 'Start of Spring', ja: '立春' },
  { m: 2, d: 19, id: 'yushui', zh: '雨水', en: 'Rain Water', ja: '雨水' },
  { m: 3, d: 6, id: 'jingzhe', zh: '惊蛰', en: 'Awakening', ja: '啓蟄' },
  { m: 3, d: 21, id: 'chunfen', zh: '春分', en: 'Spring Equinox', ja: '春分' },
  { m: 4, d: 5, id: 'qingming', zh: '清明', en: 'Pure Brightness', ja: '清明' },
  { m: 4, d: 20, id: 'guyu', zh: '谷雨', en: 'Grain Rain', ja: '穀雨' },
  { m: 5, d: 6, id: 'lixia', zh: '立夏', en: 'Start of Summer', ja: '立夏' },
  { m: 5, d: 21, id: 'xiaoman', zh: '小满', en: 'Grain Buds', ja: '小満' },
  { m: 6, d: 6, id: 'mangzhong', zh: '芒种', en: 'Grain in Ear', ja: '芒種' },
  { m: 6, d: 21, id: 'xiazhi', zh: '夏至', en: 'Summer Solstice', ja: '夏至' },
  { m: 7, d: 7, id: 'xiaoshu', zh: '小暑', en: 'Minor Heat', ja: '小暑' },
  { m: 7, d: 23, id: 'dashu', zh: '大暑', en: 'Major Heat', ja: '大暑' },
  { m: 8, d: 8, id: 'liqiu', zh: '立秋', en: 'Start of Autumn', ja: '立秋' },
  { m: 8, d: 23, id: 'chushu', zh: '处暑', en: 'End of Heat', ja: '処暑' },
  { m: 9, d: 8, id: 'bailu', zh: '白露', en: 'White Dew', ja: '白露' },
  { m: 9, d: 23, id: 'qiufen', zh: '秋分', en: 'Autumn Equinox', ja: '秋分' },
  { m: 10, d: 8, id: 'hanlu', zh: '寒露', en: 'Cold Dew', ja: '寒露' },
  { m: 10, d: 23, id: 'shuangjiang', zh: '霜降', en: 'Frost Descent', ja: '霜降' },
  { m: 11, d: 7, id: 'lidong', zh: '立冬', en: 'Start of Winter', ja: '立冬' },
  { m: 11, d: 22, id: 'xiaoxue', zh: '小雪', en: 'Minor Snow', ja: '小雪' },
  { m: 12, d: 7, id: 'daxue', zh: '大雪', en: 'Major Snow', ja: '大雪' },
  { m: 12, d: 22, id: 'dongzhi', zh: '冬至', en: 'Winter Solstice', ja: '冬至' }
];

const MOON_PHASES = [
  { max: 0.06, id: 'new', icon: '🌑', zh: '新月', en: 'New Moon', ja: '新月' },
  { max: 0.22, id: 'waxing_crescent', icon: '🌒', zh: '蛾眉月', en: 'Waxing Crescent', ja: '三日月' },
  { max: 0.30, id: 'first_quarter', icon: '🌓', zh: '上弦月', en: 'First Quarter', ja: '上弦の月' },
  { max: 0.46, id: 'waxing_gibbous', icon: '🌔', zh: '盈凸月', en: 'Waxing Gibbous', ja: '十三夜月' },
  { max: 0.54, id: 'full', icon: '🌕', zh: '满月', en: 'Full Moon', ja: '満月' },
  { max: 0.72, id: 'waning_gibbous', icon: '🌖', zh: '亏凸月', en: 'Waning Gibbous', ja: '居待月' },
  { max: 0.80, id: 'last_quarter', icon: '🌗', zh: '下弦月', en: 'Last Quarter', ja: '下弦の月' },
  { max: 0.95, id: 'waning_crescent', icon: '🌘', zh: '残月', en: 'Waning Crescent', ja: '有明月' },
  { max: 1.01, id: 'new', icon: '🌑', zh: '新月', en: 'New Moon', ja: '新月' }
];

export function getRealCelestialInfo(date = new Date(), lang = 'zh') {
  const l = lang === 'en' ? 'en' : (lang === 'ja' ? 'ja' : 'zh');
  const daysSinceRef = (date.getTime() - REF_NEW_MOON_UTC) / 86400000;
  const phase = ((daysSinceRef % SYNODIC_MONTH) + SYNODIC_MONTH) % SYNODIC_MONTH / SYNODIC_MONTH;
  const moonObj = MOON_PHASES.find((p) => phase < p.max) || MOON_PHASES[0];

  const m = date.getMonth() + 1;
  const d = date.getDate();
  const md = m * 100 + d;
  let term = SOLAR_TERMS[SOLAR_TERMS.length - 1];
  for (let i = 0; i < SOLAR_TERMS.length; i++) {
    if (md >= SOLAR_TERMS[i].m * 100 + SOLAR_TERMS[i].d) term = SOLAR_TERMS[i];
  }

  // 是否处于满月或主要流星雨/节气奇观窗（如双子座 12/10-16、英仙座 8/10-15）
  const isMeteorSeason = (m === 12 && d >= 10 && d <= 16) || (m === 8 && d >= 10 && d <= 15);
  const isFullMoon = moonObj.id === 'full';

  // 将真实月份与日期平滑映射到 1~28 天四季星历（3-5春、6-8夏、9-11秋、12-2冬）
  const seasonOrderMonth = ((m - 3 + 12) % 12); // 0=Mar .. 11=Feb
  const dayInSeason = (seasonOrderMonth % 3) * 30 + d; // 1..91
  const seasonIdx = Math.floor(seasonOrderMonth / 3); // 0=春 1=夏 2=秋 3=冬
  const mappedDay = Number((1 + seasonIdx * 7 + Math.min(6.9, (dayInSeason / 92) * 7)).toFixed(1));

  return {
    moonId: moonObj.id,
    moonIcon: moonObj.icon,
    moonName: moonObj[l],
    termId: term.id,
    termName: term[l],
    isFullMoon,
    isMeteorSeason,
    mappedDay,
    sealText: `${term[l]} · ${moonObj[l]}`
  };
}
