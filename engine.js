/**
 * 《麗風麻將》多玩法核心規則引擎（純邏輯，零 DOM 依賴）
 * 支援三種玩法模式：
 * 1. sichuan   (四川血戰到底): 108 張萬筒條、換三張、定缺、血戰至三家胡或流局、刮風下雨、查花豬/查大叫
 * 2. qq        (QQ 麻將):      108 張萬筒條、免定缺免換三張、一胡即結、一炮多響、門前清/斷么九加番
 * 3. guangdong (廣東推倒胡):   136 張（含東南西北中發白）、免定缺、一胡即結、混一色/十三么、胡牌買馬(2張)
 */
(function (global) {
  'use strict';

  const SUIT_NAMES = ['萬', '筒', '條', '字'];
  const NUM_NAMES = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const HONOR_NAMES = ['東', '南', '西', '北', '中', '發', '白'];
  const HONOR_KEYS = ['dong', 'nan', 'xi', 'bei', 'zhong', 'fa', 'bai'];
  const DIR_NAMES = ['東', '南', '西', '北'];
  const ORPHANS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

  const MODE_META = {
    sichuan: {
      id: 'sichuan',
      name: '四川血戰到底',
      shortName: '四川血戰',
      tagline: '108 張 · 換三張 / 定缺 / 血戰到底',
      deckTypes: 27,
      requireVoid: true,
      allowSwapThree: true,
      bloodBattle: true,
      buyHorseCount: 0,
      intro: {
        deck: '使用 108 張牌（萬、筒、條各 1–9，無風箭花牌），不可吃牌。開局可選「換三張」並強制選一門「定缺」，缺門牌需優先打出。',
        win: '一家胡牌後其餘未胡玩家繼續血戰，直至 3 家胡牌或摸空流局。支援平胡、碰碰胡、清一色、七對、龍七對、金鉤釣及刮風下雨即時結分。',
        tip: '未打完定缺花色前無法胡牌；牌牆摸空時會對未胡玩家執行「查花豬」與「查大叫」，盡早清缺聽牌最穩妥！'
      }
    },
    qq: {
      id: 'qq',
      name: 'QQ 麻將',
      shortName: 'QQ 麻將',
      tagline: '108 張 · 免定缺 / 快節奏 / 一胡即結',
      deckTypes: 27,
      requireVoid: false,
      allowSwapThree: false,
      bloodBattle: false,
      buyHorseCount: 0,
      intro: {
        deck: '採用經典 QQ 歡樂麻將 108 張萬筒條牌庫，免去換三張與定缺步驟，發牌後立刻開搓，單局節奏輕快（2–3 分鐘一局）。',
        win: '一胡即結並支援「一炮多響」與「搶槓胡」。除平胡、碰碰胡、清一色、七對外，額外加入「門前清 +1 番」與「斷么九 +1 番」大眾番型。',
        tip: '沒有定缺限制，三門花色可自由組順子與刻子；保持不碰不槓還能多拿門前清加番！'
      }
    },
    guangdong: {
      id: 'guangdong',
      name: '廣東推倒胡',
      shortName: '廣東麻將',
      tagline: '136 張含字牌 · 推倒胡 / 買馬加倍',
      deckTypes: 34,
      requireVoid: false,
      allowSwapThree: false,
      bloodBattle: false,
      buyHorseCount: 2,
      intro: {
        deck: '使用完整 136 張牌（萬、筒、條 + 東南西北中發白 7 種字牌），免定缺、免換三張、不可吃牌，可碰可槓，一胡即結。',
        win: '支援雞平胡、碰碰胡、混一色（2番）、清一色（3番）、七對及滿貫「十三么（8番）」。胡牌後自動從牌尾翻 2 張「買馬」牌，翻中 1/5/9 或東/中即每匹馬額外加倍！',
        tip: '東南西北中發白只能組刻子或對子，不能組順子；起手字牌對子多時，走「混一色」或「碰碰胡」收益很高！'
      }
    },
    paohuzi: {
      id: 'paohuzi',
      name: '湖南跑胡子',
      shortName: '跑胡子',
      tagline: '80 張字牌 · 3人局 / 15胡息起胡',
      deckTypes: 20,
      requireVoid: false,
      allowSwapThree: false,
      bloodBattle: false,
      buyHorseCount: 0,
      intro: {
        deck: '3 人局共 80 張長條字牌（小寫 一–十、大寫 壹–拾 各 4 張，二七十 / 貳柒拾 為紅字）。莊家 21 張（第21張亮張），閒家 20 張，牌墩 19 張。',
        win: '15 胡息起胡，只胡牌墩摸出的牌（不放炮）。門子含提(12/9)、跑(9/6)、坎(6/3)、偎(6/3)、碰(3/1)及 壹貳參/貳柒拾(6/3)，支援自摸、紅胡、點胡、烏胡、對對胡、天胡/地胡。',
        tip: '起手 3 張相同為「坎」鎖定不可拆；「提/跑」達 2 次為重跑禁止出牌；吃牌若手里還有同牌需觸發「比牌（下火）」一起落桌！'
      }
    }
  };

  function tileSuit(t) { return t < 27 ? Math.floor(t / 9) : 3; } // 0:萬, 1:筒, 2:條, 3:字
  function tileRank(t) { return t < 27 ? (t % 9) + 1 : (t - 26); }
  function tileLabel(t) {
    if (t >= 27) return HONOR_NAMES[t - 27] || '?';
    return NUM_NAMES[t % 9] + SUIT_NAMES[Math.floor(t / 9)];
  }

  function tileFacePath(t) {
    if (t >= 27) return `TILE_F04_${HONOR_KEYS[t - 27]}.svg`;
    const s = tileSuit(t);
    const r = tileRank(t);
    if (s === 0) return `TILE_F01_wan_${r}.png`;
    if (s === 1) return `TILE_F02_tong_${r}.png`;
    return `TILE_F03_tiao_${r}.png`;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createShuffledDeck(seed, mode) {
    const types = (mode && MODE_META[mode]) ? MODE_META[mode].deckTypes : 27;
    const deck = [];
    for (let t = 0; t < types; t++) {
      for (let c = 0; c < 4; c++) deck.push(t);
    }
    const rng = mulberry32(seed || (Date.now() & 0xffffffff));
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = deck[i]; deck[i] = deck[j]; deck[j] = tmp;
    }
    return deck;
  }

  function toCounts(tiles) {
    const c = new Int8Array(34);
    for (let i = 0; i < tiles.length; i++) c[tiles[i]]++;
    return c;
  }

  function sortHand(hand, voidSuit) {
    return hand.slice().sort((a, b) => {
      const sa = tileSuit(a), sb = tileSuit(b);
      const va = (voidSuit !== null && voidSuit !== undefined && voidSuit >= 0 && sa === voidSuit) ? 1 : 0;
      const vb = (voidSuit !== null && voidSuit !== undefined && voidSuit >= 0 && sb === voidSuit) ? 1 : 0;
      if (va !== vb) return va - vb;
      return a - b;
    });
  }

  function hasVoidTile(hand, melds, voidSuit) {
    if (voidSuit === null || voidSuit === undefined || voidSuit < 0) return false;
    for (let i = 0; i < hand.length; i++) {
      if (tileSuit(hand[i]) === voidSuit) return true;
    }
    if (melds) {
      for (let i = 0; i < melds.length; i++) {
        if (tileSuit(melds[i].tile) === voidSuit) return true;
      }
    }
    return false;
  }

  function canFormSuitMelds(counts, offset) {
    const c = [
      counts[offset], counts[offset+1], counts[offset+2],
      counts[offset+3], counts[offset+4], counts[offset+5],
      counts[offset+6], counts[offset+7], counts[offset+8]
    ];
    return _suitDFS(c, 0);
  }

  function _suitDFS(c, idx) {
    while (idx < 9 && c[idx] === 0) idx++;
    if (idx === 9) return true;
    if (c[idx] >= 3) {
      c[idx] -= 3;
      if (_suitDFS(c, idx)) return true;
      c[idx] += 3;
    }
    if (idx <= 6 && c[idx+1] > 0 && c[idx+2] > 0) {
      c[idx]--; c[idx+1]--; c[idx+2]--;
      if (_suitDFS(c, idx)) return true;
      c[idx]++; c[idx+1]++; c[idx+2]++;
    }
    return false;
  }

  function canFormHonorMelds(counts) {
    for (let i = 27; i < 34; i++) {
      if (counts[i] !== 0 && counts[i] !== 3) return false;
    }
    return true;
  }

  function isStandardWinCounts(counts) {
    let total = 0;
    for (let i = 0; i < 34; i++) total += counts[i];
    if (total % 3 !== 2) return false;

    for (let pair = 0; pair < 34; pair++) {
      if (counts[pair] >= 2) {
        counts[pair] -= 2;
        const ok = canFormHonorMelds(counts)
          && canFormSuitMelds(counts, 0)
          && canFormSuitMelds(counts, 9)
          && canFormSuitMelds(counts, 18);
        counts[pair] += 2;
        if (ok) return true;
      }
    }
    return false;
  }

  function isSevenPairsCounts(counts) {
    let total = 0, pairs = 0, quads = 0;
    for (let i = 0; i < 34; i++) {
      total += counts[i];
      if (counts[i] === 0) continue;
      if (counts[i] === 2) pairs += 1;
      else if (counts[i] === 4) { pairs += 2; quads += 1; }
      else return { ok: false, quads: 0 };
    }
    return { ok: total === 14 && pairs === 7, quads };
  }

  function isThirteenOrphansCounts(counts) {
    let total = 0;
    for (let i = 0; i < 34; i++) total += counts[i];
    if (total !== 14) return false;
    let hasPair = false;
    for (let i = 0; i < ORPHANS.length; i++) {
      const c = counts[ORPHANS[i]];
      if (c === 0) return false;
      if (c === 2) hasPair = true;
    }
    return hasPair;
  }

  function isAllTripletsCounts(counts) {
    let total = 0;
    for (let i = 0; i < 34; i++) total += counts[i];
    if (total % 3 !== 2) return false;
    let pairs = 0;
    for (let i = 0; i < 34; i++) {
      const v = counts[i];
      if (v === 0 || v === 3) continue;
      if (v === 2) pairs++;
      else return false;
    }
    return pairs === 1;
  }

  function canHu(hand, melds, voidSuit, mode) {
    if (hasVoidTile(hand, melds, voidSuit)) return false;
    const counts = toCounts(hand);
    if (!melds || melds.length === 0) {
      if (isSevenPairsCounts(counts).ok) return true;
      if (mode === 'guangdong' && isThirteenOrphansCounts(counts)) return true;
    }
    return isStandardWinCounts(counts);
  }

  function evaluateHand(hand, melds, voidSuit, opts) {
    opts = opts || {};
    melds = melds || [];
    const mode = opts.mode || 'sichuan';
    if (!canHu(hand, melds, voidSuit, mode)) return null;

    const counts = toCounts(hand);
    const seven = melds.length === 0 ? isSevenPairsCounts(counts) : { ok: false, quads: 0 };
    const orphans = (mode === 'guangdong' && melds.length === 0) ? isThirteenOrphansCounts(counts) : false;
    const allTrip = isAllTripletsCounts(counts);
    const isJinGouDiao = (hand.length === 2 && melds.length === 4);

    // Suit bitmask: bit0=萬, bit1=筒, bit2=條, bit3=字
    let suitMask = 0;
    for (let i = 0; i < hand.length; i++) suitMask |= (1 << tileSuit(hand[i]));
    for (let i = 0; i < melds.length; i++) suitMask |= (1 << tileSuit(melds[i].tile));
    const numMask = suitMask & 7;
    const hasHonors = (suitMask & 8) !== 0;
    const isPureFlush = (!hasHonors && (numMask === 1 || numMask === 2 || numMask === 4));
    const isHalfFlush = (hasHonors && (numMask === 1 || numMask === 2 || numMask === 4));

    // Count 根 (4-of-a-kind)
    const allCounts = toCounts(hand);
    for (let i = 0; i < melds.length; i++) {
      allCounts[melds[i].tile] += (melds[i].type === 'peng' ? 3 : 4);
    }
    let genCount = 0;
    for (let i = 0; i < 34; i++) if (allCounts[i] >= 4) genCount++;

    // 斷么九 check (QQ Mahjong bonus: no 1, 9, or honors)
    let isAllSimples = true;
    for (let i = 0; i < 34; i++) {
      if (allCounts[i] > 0 && (i >= 27 || i % 9 === 0 || i % 9 === 8)) { isAllSimples = false; break; }
    }
    // 門前清 check (no open melds except concealed angang)
    const isMenQing = melds.every(m => m.type === 'angang');

    let baseFan = 0;
    const labels = [];

    if (orphans) {
      baseFan = 5; labels.push('十三么');
    } else if (opts.isTianHu) {
      baseFan = 4; labels.push('天胡');
    } else if (opts.isDiHu) {
      baseFan = 4; labels.push('地胡');
    } else if (seven.ok) {
      if (isPureFlush && seven.quads > 0) {
        baseFan = 4; labels.push('清龍七對');
        genCount = Math.max(0, genCount - 1);
      } else if (isPureFlush) {
        baseFan = 4; labels.push('清七對');
      } else if (seven.quads > 0) {
        baseFan = 3; labels.push('龍七對');
        genCount = Math.max(0, genCount - 1);
      } else {
        baseFan = 2; labels.push('七對');
      }
    } else if (isPureFlush && allTrip) {
      baseFan = 3; labels.push('清碰');
    } else if (isPureFlush) {
      baseFan = mode === 'guangdong' ? 3 : 2; labels.push('清一色');
    } else if (mode === 'guangdong' && isHalfFlush && allTrip) {
      baseFan = 3; labels.push('混碰');
    } else if (mode === 'guangdong' && isHalfFlush) {
      baseFan = 2; labels.push('混一色');
    } else if (allTrip) {
      baseFan = 1; labels.push('碰碰胡');
    } else {
      baseFan = 0; labels.push(mode === 'guangdong' ? '雞平胡' : '平胡');
    }

    let extraFan = 0;
    if (isJinGouDiao) { extraFan += 1; labels.push('金鉤釣'); }
    if (opts.isZimo) { extraFan += 1; labels.push('自摸'); }
    if (opts.isGangKai) { extraFan += 1; labels.push('槓上開花'); }
    if (opts.isQiangGang) { extraFan += 1; labels.push('搶槓胡'); }
    if (mode === 'qq' && isMenQing && !seven.ok) { extraFan += 1; labels.push('門前清'); }
    if (mode === 'qq' && isAllSimples) { extraFan += 1; labels.push('斷么九'); }
    if (genCount > 0 && mode !== 'guangdong') { extraFan += genCount; labels.push(`${genCount}根`); }

    const rawFan = baseFan + extraFan;
    const capMult = opts.capMult || 32;
    const maxFan = Math.round(Math.log2(capMult));
    const finalFan = Math.min(rawFan, maxFan);
    const mult = Math.pow(2, finalFan);

    return { fan: finalFan, rawFan, mult, labels };
  }

  // Guangdong Buy-Horse (買馬): flip 2 tiles from wall; 1/5/9 or 東(27)/中(31) hits!
  function drawGuangdongHorses(wall, count) {
    const horses = [];
    const n = Math.min(count || 2, wall.length);
    for (let i = 0; i < n; i++) {
      const tile = wall.pop();
      const r = tile < 27 ? (tile % 9) + 1 : -1;
      const hit = (r === 1 || r === 5 || r === 9 || tile === 27 || tile === 31);
      horses.push({ tile, hit });
    }
    return horses;
  }

  function getWaitingTiles(hand13, melds, voidSuit, capMult, mode) {
    if (hasVoidTile(hand13, melds, voidSuit)) return [];
    const maxTypes = (mode && MODE_META[mode]) ? MODE_META[mode].deckTypes : 27;
    const waits = [];
    for (let t = 0; t < maxTypes; t++) {
      if (voidSuit !== null && voidSuit !== undefined && voidSuit >= 0 && tileSuit(t) === voidSuit) continue;
      const test = hand13.concat([t]);
      const res = evaluateHand(test, melds, voidSuit, { capMult: capMult || 32, mode: mode || 'sichuan' });
      if (res) {
        waits.push({ tile: t, fan: res.fan, mult: res.mult, labels: res.labels });
      }
    }
    return waits;
  }

  function getTingMap(hand14, melds, voidSuit, visibleCounts, capMult, mode) {
    const map = {};
    const tried = new Set();
    for (let i = 0; i < hand14.length; i++) {
      const d = hand14[i];
      if (tried.has(d)) continue;
      tried.add(d);
      const rem = hand14.slice();
      rem.splice(i, 1);
      const waits = getWaitingTiles(rem, melds, voidSuit, capMult, mode);
      if (waits.length > 0) {
        map[d] = waits.map(w => ({
          tile: w.tile,
          fan: w.fan,
          mult: w.mult,
          labels: w.labels,
          left: Math.max(0, 4 - (visibleCounts ? visibleCounts[w.tile] : 0))
        }));
      }
    }
    return map;
  }

  function recommendVoidSuit(hand) {
    const sc = [0, 0, 0];
    for (let i = 0; i < hand.length; i++) {
      const s = tileSuit(hand[i]);
      if (s < 3) sc[s]++;
    }
    let best = 0;
    for (let s = 1; s < 3; s++) if (sc[s] < sc[best]) best = s;
    return best;
  }

  function autoPickSwapThree(hand) {
    const bySuit = [[], [], []];
    for (let i = 0; i < hand.length; i++) {
      const s = tileSuit(hand[i]);
      if (s < 3) bySuit[s].push(hand[i]);
    }
    let chosenSuit = -1, minLen = 99;
    for (let s = 0; s < 3; s++) {
      if (bySuit[s].length >= 3 && bySuit[s].length < minLen) {
        minLen = bySuit[s].length;
        chosenSuit = s;
      }
    }
    return bySuit[chosenSuit].slice().sort((a, b) => a - b).slice(0, 3);
  }

  function settleExhaustiveDraw(players, baseScore, capMult) {
    const events = [];
    const active = players.filter(p => !p.hasWon);
    if (active.length <= 1) return events;

    const status = active.map(p => {
      const isHuaZhu = hasVoidTile(p.hand, p.melds, p.voidSuit);
      const waits = isHuaZhu ? [] : getWaitingTiles(p.hand, p.melds, p.voidSuit, capMult, 'sichuan');
      const maxFan = waits.reduce((m, w) => Math.max(m, w.fan), 0);
      return { p, isHuaZhu, isTing: waits.length > 0, maxFan };
    });

    const maxPay = baseScore * Math.min(capMult || 32, 16);
    for (const s of status) {
      if (!s.isHuaZhu) continue;
      for (const other of status) {
        if (other.isHuaZhu) continue;
        s.p.score -= maxPay;
        other.p.score += maxPay;
        events.push({ type: '查花豬', from: s.p.id, to: other.p.id, amount: maxPay, desc: `${s.p.name} 未打完缺門（查花豬）` });
      }
    }

    for (const s of status) {
      if (s.isHuaZhu || s.isTing) continue;
      for (const other of status) {
        if (!other.isTing) continue;
        const pay = baseScore * Math.pow(2, other.maxFan);
        s.p.score -= pay;
        other.p.score += pay;
        events.push({ type: '查大叫', from: s.p.id, to: other.p.id, amount: pay, desc: `${s.p.name} 未聽牌賠付 ${other.p.name}（${other.maxFan}番）` });
      }
    }
    return events;
  }

  global.MahjongEngine = {
    MODE_META,
    SUIT_NAMES,
    NUM_NAMES,
    HONOR_NAMES,
    DIR_NAMES,
    tileSuit,
    tileRank,
    tileLabel,
    tileFacePath,
    createShuffledDeck,
    toCounts,
    sortHand,
    hasVoidTile,
    canHu,
    evaluateHand,
    drawGuangdongHorses,
    getWaitingTiles,
    getTingMap,
    recommendVoidSuit,
    autoPickSwapThree,
    settleExhaustiveDraw
  };
})(typeof window !== 'undefined' ? window : globalThis);
