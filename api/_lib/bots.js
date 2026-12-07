import crypto from 'crypto';

// 冷启动星海：没有真人时也有可拜访的荒芜星球、遗珍和机器人留下的需求。
export const BOT_PLANETS = [
  {
    planetId: 'FS-25·3D9A·CHRONO',
    seed: 3948172,
    daysAdrift: 95,
    need: '想有人替这座山听一场秋风',
    relics: [
      { id: 'relic_chrono_1', name: '琥珀星尘瓶', note: '若有人穿过光缝来到这里，请替我听一场秋风。' },
      { id: 'relic_chrono_2', name: '逆熵怀表残片', note: '时间在这里停在了第 28 个黄昏。' }
    ]
  },
  {
    planetId: 'FS-24·7C1E·MIST',
    seed: 1842201,
    daysAdrift: 120,
    need: '想把没说完的话放进一盏灯里',
    relics: [
      { id: 'relic_mist_1', name: '雾纹信笺', note: '今天山顶起雾了，慢一点也没关系。' },
      { id: 'relic_mist_2', name: '未寄出的灯油', note: '如果灯还亮着，请替我把这句话送到对岸。' }
    ]
  },
  {
    planetId: 'FS-23·4B2A·SOL',
    seed: 2201844,
    daysAdrift: 64,
    need: '想有人记得这里曾经很亮',
    relics: [
      { id: 'relic_sol_1', name: '日光折页', note: '把焦虑折成纸船，放进星海里漂走吧。' },
      { id: 'relic_sol_2', name: '暖石', note: '我把正午留在石头里，谁捡到谁就暖一会儿。' }
    ]
  },
  {
    planetId: 'FS-22·9E01·AURORA',
    seed: 551902,
    daysAdrift: 41,
    need: '想被安静地看一眼',
    relics: [
      { id: 'relic_aurora_1', name: '极光丝线', note: '不必回答，看见这道光就算遇见了。' },
      { id: 'relic_aurora_2', name: '夜航纽扣', note: '扣子掉了也没关系，路还在衣服上。' }
    ]
  },
  {
    planetId: 'FS-21·1A77·DUSK',
    seed: 773310,
    daysAdrift: 150,
    need: '想把一天的尽头交给别人保管',
    relics: [
      { id: 'relic_dusk_1', name: '黄昏贝壳', note: '我把没听完的潮声留在这里。' },
      { id: 'relic_dusk_2', name: '归鸟哨', note: '吹一下，就当有人在等你回家。' }
    ]
  },
  {
    planetId: 'FS-20·6F3C·NORTH',
    seed: 990214,
    daysAdrift: 77,
    need: '想知道北方还有没有人醒着',
    relics: [
      { id: 'relic_north_1', name: '北风罗盘', note: '针不指向路，只指向还醒着的人。' },
      { id: 'relic_north_2', name: '薄雪封蜡', note: '信没有写完，蜡已经替我封好了。' }
    ]
  }
];

export const BOT_LANTERNS = [
  { fromPlanetId: 'FS-24·7C1E·MIST', text: '今天山顶起雾了，慢一点也没关系。' },
  { fromPlanetId: 'FS-23·4B2A·SOL', text: '把焦虑折成纸船，放进星海里漂走吧。' },
  { fromPlanetId: 'FS-25·3D9A·CHRONO', text: '若还来得及，请替我把窗留一条缝。' },
  { fromPlanetId: 'FS-22·9E01·AURORA', text: '不必赶路，光会在转弯处等你。' },
  { fromPlanetId: 'FS-21·1A77·DUSK', text: '今天可以只完成一件很小的事。' },
  { fromPlanetId: 'FS-20·6F3C·NORTH', text: '北方有人醒着，你不必独自亮着。' },
  { fromPlanetId: 'FS-24·7C1E·MIST', text: '想被记得九十天，所以把这句话留在灯里。' },
  { fromPlanetId: 'FS-23·4B2A·SOL', text: '如果你也在找一个安静的位置，这里还空着。' }
];

function shuffle(list) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const swap = copy[i];
    copy[i] = copy[j];
    copy[j] = swap;
  }
  return copy;
}

export function botPlanets() {
  return shuffle(BOT_PLANETS).map((planet) => ({
    planetId: planet.planetId,
    seed: planet.seed,
    daysAdrift: planet.daysAdrift,
    need: planet.need,
    relics: planet.relics.map((relic) => ({ id: relic.id, name: relic.name, note: relic.note }))
  }));
}

export function botRelic(planetId, relicId) {
  const planet = BOT_PLANETS.find((item) => item.planetId === planetId);
  const relic = planet?.relics.find((item) => item.id === relicId);
  if (!planet || !relic) return null;
  return { id: relic.id, name: relic.name, note: relic.note, fromPlanetId: planet.planetId };
}

export function pickBotLantern(excludeId) {
  const pool = BOT_LANTERNS.filter((item) => item.fromPlanetId !== excludeId);
  const source = pool.length ? pool : BOT_LANTERNS;
  const picked = source[crypto.randomInt(0, source.length)];
  return { fromPlanetId: picked.fromPlanetId, text: picked.text, createdAt: Date.now() - 3600 * 1000 };
}

export function botStones() {
  const now = Date.now();
  return BOT_PLANETS.slice(0, 3).map((planet, index) => ({
    fromPlanetId: planet.planetId,
    at: now - (index + 2) * 3600 * 1000
  }));
}

export function botPulse() {
  const planet = BOT_PLANETS[crypto.randomInt(0, BOT_PLANETS.length)];
  return { fromPlanetId: planet.planetId, type: 'meteor', at: Date.now() - 180 * 1000, bot: true };
}

export function storedBotPlanet(bot, now) {
  return {
    planetId: bot.planetId,
    seed: bot.seed,
    ownerHash: `bot:${bot.planetId}`,
    exiled: true,
    exiledAt: now - bot.daysAdrift * 24 * 3600 * 1000,
    lastSeenAt: now - bot.daysAdrift * 24 * 3600 * 1000,
    encryptedSnapshot: '',
    need: bot.need,
    relics: bot.relics.map((relic) => ({
      id: relic.id,
      name: relic.name,
      note: relic.note,
      claimed: false
    }))
  };
}
