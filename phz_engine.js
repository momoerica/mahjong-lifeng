/**
 * 《麗風麻將 · 湖南跑胡子》3人局 15胡息核心規則引擎（純邏輯，零 DOM 依賴）
 * 嚴格對齊 Rules Spec v1.0：
 * - 80張牌（小寫一~十 typeId 1..10，大寫壹~拾 typeId 11..20，每種4張；2/7/10為紅字）
 * - 3人發牌：莊家21張（第21張亮張）、閒家各20張、底牌墩19張
 * - 門子與胡息：提(12/9)、跑(9/6)、坎(6/3)、偎/臭偎(6/3)、碰(3/1)、壹貳參/貳柒拾(6/3)、普通順子(0)、絞牌(0)
 * - 比牌（下火）遞歸校驗、吃臭/碰臭、重跑規則（>=2提/跑禁出牌）、DFS最大胡息(>=15)求解與名堂算分
 */
(function (global) {
  'use strict';

  const SMALL_CHARS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  const BIG_CHARS   = ['', '壹', '貳', '參', '肆', '伍', '陸', '柒', '捌', '玖', '拾'];
  const RED_VALUES  = new Set([2, 7, 10]);

  const DEFAULT_ROOM_CFG = {
    minHuXi: 15,
    allowDianPao: false,
    dianPaoFullPay: false,
    allowSiShou: false,
    mingTangMode: 'basic'
  };

  function typeSize(typeId) { return typeId <= 10 ? 'small' : 'big'; }
  function typeValue(typeId) { return typeId <= 10 ? typeId : typeId - 10; }
  function isRed(typeId) { return RED_VALUES.has(typeValue(typeId)); }
  function typeChar(typeId) {
    const v = typeValue(typeId);
    return typeId <= 10 ? SMALL_CHARS[v] : BIG_CHARS[v];
  }
  function typeLabel(typeId) {
    return (typeId <= 10 ? '小' : '大') + typeChar(typeId);
  }
  function otherSize(typeId) { return typeId <= 10 ? typeId + 10 : typeId - 10; }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createDeck(seed) {
    const cards = [];
    let uid = 0;
    for (let t = 1; t <= 20; t++) {
      for (let c = 0; c < 4; c++) {
        cards.push({
          uid: uid++,
          typeId: t,
          size: typeSize(t),
          value: typeValue(t),
          color: isRed(t) ? 'red' : 'black'
        });
      }
    }
    const rng = mulberry32(seed || (Date.now() & 0xffffffff));
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = cards[i]; cards[i] = cards[j]; cards[j] = tmp;
    }
    return cards;
  }

  function toCounts(typeIds) {
    const c = new Int8Array(21);
    for (let i = 0; i < typeIds.length; i++) c[typeIds[i]]++;
    return c;
  }

  // Extract locked Kans (3 identical) and remaining unlocked cards from a raw hand
  function splitLockedKans(typeIds) {
    const c = toCounts(typeIds);
    const kans = [];
    const unlocked = [];
    for (let t = 1; t <= 20; t++) {
      if (c[t] === 3) {
        kans.push(t);
      } else {
        for (let k = 0; k < c[t]; k++) unlocked.push(t);
      }
    }
    return { kans, unlocked };
  }

  // HuXi for a single meld
  function meldHuXi(meldType, cards) {
    const big = cards[0] > 10;
    if (meldType === 'ti')   return big ? 12 : 9;
    if (meldType === 'pao')  return big ? 9 : 6;
    if (meldType === 'kan' || meldType === 'wei' || meldType === 'chouwei') return big ? 6 : 3;
    if (meldType === 'peng') return big ? 3 : 1;
    if (meldType === 'chi' || meldType === 'bi' || meldType === 'seq') {
      const s = cards.slice().sort((a, b) => a - b);
      // 1-2-3 / 2-7-10
      if ((s[0] === 1 && s[1] === 2 && s[2] === 3) || (s[0] === 2 && s[1] === 7 && s[2] === 10)) return 3;
      if ((s[0] === 11 && s[1] === 12 && s[2] === 13) || (s[0] === 12 && s[1] === 17 && s[2] === 20)) return 6;
    }
    return 0;
  }

  // Generate all candidate 3-card Chi/Seq/Jiao combinations containing `target` using `counts` (mutates nothing)
  function getSingleChiCombos(counts, target) {
    const combos = [];
    const base = target <= 10 ? 0 : 10;
    const v = typeValue(target);

    const tryAdd = (a, b, c) => {
      // Check if counts has needed hand cards (excluding one target)
      const need = {};
      need[a] = (need[a] || 0) + 1;
      need[b] = (need[b] || 0) + 1;
      need[c] = (need[c] || 0) + 1;
      need[target]--;
      for (const k in need) {
        if ((counts[k] || 0) < need[k]) return;
      }
      const arr = [a, b, c].sort((x, y) => x - y);
      const key = arr.join('-');
      if (!combos.some(x => x.key === key)) {
        combos.push({ key, cards: arr, huxi: meldHuXi('chi', arr) });
      }
    };

    // 1. Consecutive sequences of same size
    if (v >= 3) tryAdd(base + v - 2, base + v - 1, target);
    if (v >= 2 && v <= 9) tryAdd(base + v - 1, target, base + v + 1);
    if (v <= 8) tryAdd(target, base + v + 1, base + v + 2);

    // 2. 2-7-10 of same size
    if (v === 2 || v === 7 || v === 10) tryAdd(base + 2, base + 7, base + 10);

    // 3. 絞牌 (Jiao): 2 of one size + 1 of the other size with same value
    const oth = otherSize(target);
    tryAdd(target, target, oth);
    tryAdd(target, oth, oth);

    return combos;
  }

  /**
   * 吃牌與比牌（下火）遞歸求解器
   * @param {number[]} unlockedHand - 玩家手牌中「非坎」的牌 (typeId 陣列)
   * @param {number} target - 目標吃牌 typeId
   * @param {boolean} requireKeepOne - 吃後是否至少需留1張手牌可打（防死鎖；若剛胡牌則可 false）
   * @returns {Array<{ main: number[], bi: number[][], consumed: number[], huxi: number }>}
   */
  function getChiOptions(unlockedHand, target, requireKeepOne) {
    if (requireKeepOne === undefined) requireKeepOne = true;
    const baseCounts = toCounts(unlockedHand);
    const results = [];
    const seenSig = new Set();

    // Temporarily add 1 target to baseCounts so getSingleChiCombos works uniformly
    baseCounts[target]++;
    const mainCombos = getSingleChiCombos(baseCounts, target);

    for (const main of mainCombos) {
      const c1 = baseCounts.slice();
      for (const x of main.cards) c1[x]--;

      // Check how many copies of `target` remain in unlocked hand!
      const remTargets = c1[target];
      if (remTargets === 0) {
        const remTotal = c1.reduce((a, b) => a + b, 0);
        if (!requireKeepOne || remTotal >= 1) {
          const sig = main.key + '|';
          if (!seenSig.has(sig)) {
            seenSig.add(sig);
            const consumed = main.cards.slice();
            consumed.splice(consumed.indexOf(target), 1);
            results.push({ main: main.cards, bi: [], consumed, huxi: main.huxi });
          }
        }
      } else {
        // Must recursively form `remTargets` additional Bi melds each containing `target`
        const biSearch = (curCounts, biList) => {
          if (curCounts[target] === 0) {
            const remTotal = curCounts.reduce((a, b) => a + b, 0);
            if (!requireKeepOne || remTotal >= 1) {
              const biKeys = biList.map(b => b.key).sort().join(',');
              const sig = main.key + '|' + biKeys;
              if (!seenSig.has(sig)) {
                seenSig.add(sig);
                const consumed = [];
                for (const x of main.cards) consumed.push(x);
                consumed.splice(consumed.indexOf(target), 1);
                for (const b of biList) for (const x of b.cards) consumed.push(x);
                const totalHx = main.huxi + biList.reduce((s, b) => s + b.huxi, 0);
                results.push({
                  main: main.cards,
                  bi: biList.map(b => b.cards),
                  consumed,
                  huxi: totalHx
                });
              }
            }
            return;
          }
          const subCombos = getSingleChiCombos(curCounts, target);
          for (const sub of subCombos) {
            const nxt = curCounts.slice();
            for (const x of sub.cards) nxt[x]--;
            biList.push(sub);
            biSearch(nxt, biList);
            biList.pop();
          }
        };
        biSearch(c1, []);
      }
    }
    return results;
  }

  // DFS decompose `counts` into exact 3-card melds (sequences / 2-7-10 / jiao / triplets if allowed)
  // Returns max HuXi achievable or -1 if impossible
  function solve3CardMeldsMaxHuXi(counts, allowTriplets) {
    let first = -1;
    for (let t = 1; t <= 20; t++) {
      if (counts[t] > 0) { first = t; break; }
    }
    if (first === -1) return 0;

    let best = -1;
    const base = first <= 10 ? 0 : 10;
    const v = typeValue(first);

    // 1. Triplet (if allowed, e.g. hand Kan or Peng/Wei)
    if (allowTriplets && counts[first] >= 3) {
      counts[first] -= 3;
      const sub = solve3CardMeldsMaxHuXi(counts, allowTriplets);
      counts[first] += 3;
      if (sub >= 0) best = Math.max(best, (first > 10 ? 6 : 3) + sub);
    }

    // 2. 1-2-3 (special 6/3 huxi)
    if (v === 1 && counts[base + 2] > 0 && counts[base + 3] > 0) {
      counts[base + 1]--; counts[base + 2]--; counts[base + 3]--;
      const sub = solve3CardMeldsMaxHuXi(counts, allowTriplets);
      counts[base + 1]++; counts[base + 2]++; counts[base + 3]++;
      if (sub >= 0) best = Math.max(best, (base > 0 ? 6 : 3) + sub);
    }

    // 3. 2-7-10 (special 6/3 huxi)
    if (v === 2 && counts[base + 7] > 0 && counts[base + 10] > 0) {
      counts[base + 2]--; counts[base + 7]--; counts[base + 10]--;
      const sub = solve3CardMeldsMaxHuXi(counts, allowTriplets);
      counts[base + 2]++; counts[base + 7]++; counts[base + 10]++;
      if (sub >= 0) best = Math.max(best, (base > 0 ? 6 : 3) + sub);
    }

    // 4. General sequence [first, first+1, first+2]
    if (v <= 8 && counts[first + 1] > 0 && counts[first + 2] > 0) {
      counts[first]--; counts[first + 1]--; counts[first + 2]--;
      const sub = solve3CardMeldsMaxHuXi(counts, allowTriplets);
      counts[first]++; counts[first + 1]++; counts[first + 2]++;
      if (sub >= 0) best = Math.max(best, sub);
    }

    // 5. Jiao: [first, first, other]
    const oth = otherSize(first);
    if (counts[first] >= 2 && counts[oth] >= 1) {
      counts[first] -= 2; counts[oth]--;
      const sub = solve3CardMeldsMaxHuXi(counts, allowTriplets);
      counts[first] += 2; counts[oth]++;
      if (sub >= 0) best = Math.max(best, sub);
    }

    // 6. Jiao: [first, other, other]
    if (counts[first] >= 1 && counts[oth] >= 2) {
      counts[first]--; counts[oth] -= 2;
      const sub = solve3CardMeldsMaxHuXi(counts, allowTriplets);
      counts[first]++; counts[oth] += 2;
      if (sub >= 0) best = Math.max(best, sub);
    }

    return best;
  }

  /**
   * 跑胡子胡牌求解器 (Hu Solver)
   * @param {number[]} rawHand - 玩家當前手牌 typeId 陣列（不含已落地的桌牌）
   * @param {Array} tableMelds - 已落地門子 [{ type: 'ti'|'pao'|'wei'|'chouwei'|'peng'|'chi'|'bi', cards: number[], huxi: number }]
   * @param {number|null} targetCard - 待胡的牌 typeId（起手亮張胡或開局天胡為 null）
   * @param {string} sourceType - 'self_draw' | 'other_draw' | 'discard' | 'opening'
   * @param {object} opts - { minHuXi, isTianHu, isDiHu, bannedPengSet }
   */
  function solveHu(rawHand, tableMelds, targetCard, sourceType, opts) {
    opts = opts || {};
    const minHuXi = opts.minHuXi || 15;
    tableMelds = tableMelds || [];

    if (sourceType === 'discard' && !opts.allowDianPao) return null;

    // Split hand into locked Kans & unlocked cards
    const { kans, unlocked } = splitLockedKans(rawHand);

    // Base HuXi from tableMelds + hand Kans
    let baseHuXi = 0;
    let k = 0; // Ti + Pao count
    let allTripletMelds = true;
    for (const m of tableMelds) {
      baseHuXi += m.huxi;
      if (m.type === 'ti' || m.type === 'pao') k++;
      if (m.type === 'chi' || m.type === 'bi') allTripletMelds = false;
    }
    for (const kt of kans) {
      baseHuXi += (kt > 10 ? 6 : 3);
    }

    // Count all red cards (tableMelds + hand + targetCard)
    let redCount = 0;
    for (const m of tableMelds) for (const x of m.cards) if (isRed(x)) redCount++;
    for (const x of rawHand) if (isRed(x)) redCount++;
    if (targetCard) if (isRed(targetCard)) redCount++;

    // Helper to finish scoring once remaining unlocked cards are solved
    const finalize = (extraHuXi, isAllTripAfter, isZimo) => {
      const totalHuXi = baseHuXi + extraHuXi;
      if (totalHuXi < minHuXi) return null;
      const baseTun = Math.floor((totalHuXi - minHuXi) / 3) + 1;
      const zimoTun = isZimo ? 1 : 0;
      let mult = 1;
      const labels = [];

      if (opts.isTianHu) { mult *= 2; labels.push('天胡'); }
      if (opts.isDiHu)   { mult *= 2; labels.push('地胡'); }
      if (redCount >= 13) { mult *= 4; labels.push('大紅胡'); }
      else if (redCount >= 10) { mult *= 2; labels.push('紅胡'); }
      else if (redCount === 1) { mult *= 3; labels.push('點胡'); }
      else if (redCount === 0) { mult *= 4; labels.push('烏胡'); }

      if (allTripletMelds && isAllTripAfter) { mult *= 4; labels.push('對對胡'); }
      if (isZimo) labels.push('自摸');
      if (labels.length === 0) labels.push('平胡');

      const score = (baseTun + zimoTun) * mult;
      return {
        totalHuXi,
        baseTun,
        zimoTun,
        mult,
        score,
        redCount,
        labels
      };
    };

    // Case A: Opening TianHu check (3+ Ti or 5+ Kan already guaranteed, or 21-card dealer opening)
    if (sourceType === 'opening') {
      const tiCount = tableMelds.filter(m => m.type === 'ti').length;
      if (tiCount >= 3 || kans.length >= 5) {
        const effHuXi = Math.max(minHuXi, baseHuXi);
        const res = finalize(effHuXi - baseHuXi, true, true);
        if (res) return res;
      }
      // Standard 21-card check
      const c = toCounts(unlocked);
      if (k >= 1) {
        let bestHx = -1;
        for (let p = 1; p <= 20; p++) {
          if (c[p] >= 2) {
            c[p] -= 2;
            const sub = solve3CardMeldsMaxHuXi(c, false);
            c[p] += 2;
            if (sub > bestHx) bestHx = sub;
          }
        }
        if (bestHx >= 0) return finalize(bestHx, bestHx === 0 && unlocked.length === 2, true);
      } else {
        const sub = solve3CardMeldsMaxHuXi(c, false);
        if (sub >= 0) return finalize(sub, unlocked.length === 0, true);
      }
      return null;
    }

    if (!targetCard) return null;

    const isZimo = (sourceType === 'self_draw');
    let bestResult = null;
    const consider = (cand) => {
      if (cand && (!bestResult || cand.score > bestResult.score || (cand.score === bestResult.score && cand.totalHuXi > bestResult.totalHuXi))) {
        bestResult = cand;
      }
    };

    const solveWithPairOrNot = (counts, curK, addedHx, canAllTrip) => {
      if (curK >= 1) {
        for (let p = 1; p <= 20; p++) {
          if (counts[p] >= 2) {
            counts[p] -= 2;
            const remTotal = counts.reduce((a, b) => a + b, 0);
            const sub = solve3CardMeldsMaxHuXi(counts, false);
            counts[p] += 2;
            if (sub >= 0) {
              consider(finalize(addedHx + sub, canAllTrip && remTotal === 0, isZimo));
            }
          }
        }
      } else {
        const remTotal = counts.reduce((a, b) => a + b, 0);
        const sub = solve3CardMeldsMaxHuXi(counts, false);
        if (sub >= 0) {
          consider(finalize(addedHx + sub, canAllTrip && remTotal === 0, isZimo));
        }
      }
    };

    // Way 1: targetCard forms Ti/Pao with a hand Kan
    if (kans.includes(targetCard)) {
      // Wait: if targetCard is already in kans, that Kan was counted in baseHuXi as 6/3; upgrade to Ti(12/9) or Pao(9/6)
      const kanHx = targetCard > 10 ? 6 : 3;
      const upHx = isZimo ? (targetCard > 10 ? 12 : 9) : (targetCard > 10 ? 9 : 6);
      const c = toCounts(unlocked);
      solveWithPairOrNot(c, k + 1, upHx - kanHx, true);
    }

    // Way 2: targetCard upgrades a table Wei or Peng to Ti/Pao
    for (const m of tableMelds) {
      if ((m.type === 'wei' || m.type === 'chouwei') && m.cards[0] === targetCard) {
        const upHx = isZimo ? (targetCard > 10 ? 12 : 9) : (targetCard > 10 ? 9 : 6);
        const c = toCounts(unlocked);
        solveWithPairOrNot(c, k + 1, upHx - m.huxi, true);
      } else if (m.type === 'peng' && m.cards[0] === targetCard && sourceType !== 'discard') {
        const upHx = targetCard > 10 ? 9 : 6;
        const c = toCounts(unlocked);
        solveWithPairOrNot(c, k + 1, upHx - m.huxi, true);
      }
    }

    // Way 3: targetCard combines with a pair in unlocked hand -> Wei (self_draw) or Peng (other_draw)
    const uc = toCounts(unlocked);
    if (uc[targetCard] >= 2) {
      const c = uc.slice();
      c[targetCard] -= 2;
      const hx = isZimo ? (targetCard > 10 ? 6 : 3) : (targetCard > 10 ? 3 : 1);
      solveWithPairOrNot(c, k, hx, true);
    }

    // Way 4: targetCard forms Jiang (pair) when k >= 1
    if (k >= 1 && uc[targetCard] >= 1) {
      const c = uc.slice();
      c[targetCard] -= 1;
      const remTotal = c.reduce((a, b) => a + b, 0);
      const sub = solve3CardMeldsMaxHuXi(c, false);
      if (sub >= 0) {
        consider(finalize(sub, remTotal === 0, isZimo));
      }
    }

    // Way 5: targetCard combines into a Chi/Seq/Jiao meld (with possible Bi)
    const cWithTarget = uc.slice();
    cWithTarget[targetCard]++;
    solveWithPairOrNot(cWithTarget, k, 0, false);

    return bestResult;
  }

  // Get all winning waits for a player's current hand (after discarding 1 card)
  function getTingWaits(rawHand, tableMelds, opts) {
    const waits = [];
    for (let t = 1; t <= 20; t++) {
      const res = solveHu(rawHand, tableMelds, t, 'self_draw', opts);
      if (res) {
        waits.push({ typeId: t, totalHuXi: res.totalHuXi, score: res.score, labels: res.labels });
      }
    }
    return waits;
  }

  /**
   * 10 列 × 4 張自動理牌演算法：坎(鎖定) > 對子 > 壹貳參/貳柒拾 > 順子/絞牌 > 單張
   */
  function organizeColumns(rawHand) {
    const c = toCounts(rawHand);
    const cols = []; // each item: { cards: number[], locked: boolean }

    // 1. Locked Kans (3 identical) & 4-of-a-kind
    for (let t = 1; t <= 20; t++) {
      if (c[t] >= 3) {
        const cnt = c[t];
        cols.push({ cards: new Array(cnt).fill(t), locked: cnt === 3 });
        c[t] = 0;
      }
    }

    // 2. Pairs
    for (let t = 1; t <= 20; t++) {
      if (c[t] === 2) {
        cols.push({ cards: [t, t], locked: false });
        c[t] = 0;
      }
    }

    // 3. Special 1-2-3 & 2-7-10
    for (const base of [0, 10]) {
      while (c[base+1] > 0 && c[base+2] > 0 && c[base+3] > 0) {
        cols.push({ cards: [base+1, base+2, base+3], locked: false });
        c[base+1]--; c[base+2]--; c[base+3]--;
      }
      while (c[base+2] > 0 && c[base+7] > 0 && c[base+10] > 0) {
        cols.push({ cards: [base+2, base+7, base+10], locked: false });
        c[base+2]--; c[base+7]--; c[base+10]--;
      }
    }

    // 4. Consecutive sequences
    for (const base of [0, 10]) {
      for (let v = 1; v <= 8; v++) {
        while (c[base+v] > 0 && c[base+v+1] > 0 && c[base+v+2] > 0) {
          cols.push({ cards: [base+v, base+v+1, base+v+2], locked: false });
          c[base+v]--; c[base+v+1]--; c[base+v+2]--;
        }
      }
    }

    // 5. Remaining singles (group pairs of same value or adjacent if > 10 cols)
    const singles = [];
    for (let t = 1; t <= 20; t++) {
      while (c[t] > 0) { singles.push(t); c[t]--; }
    }
    // Group singles neatly into columns so total columns <= 10
    while (singles.length > 0) {
      if (cols.length < 10 && singles.length <= (10 - cols.length)) {
        cols.push({ cards: [singles.shift()], locked: false });
      } else {
        // Merge into a 2-3 card column
        const take = Math.min(3, singles.length);
        cols.push({ cards: singles.splice(0, take), locked: false });
      }
    }
    // Safety merge if still > 10 columns
    while (cols.length > 10) {
      const last = cols.pop();
      let placed = false;
      for (let i = cols.length - 1; i >= 0; i--) {
        if (!cols[i].locked && cols[i].cards.length + last.cards.length <= 4) {
          cols[i].cards = cols[i].cards.concat(last.cards);
          placed = true;
          break;
        }
      }
      if (!placed) break;
    }
    return cols;
  }

  // Simple AI discard & player hint for Paohuzi
  function chooseDiscard(rawHand, tableMelds, opts) {
    const { kans, unlocked } = splitLockedKans(rawHand);
    if (unlocked.length === 0) return null;

    const tried = new Set();
    let bestCard = unlocked[0];
    let bestScore = -1e9;
    let bestReason = '';

    const c = toCounts(unlocked);
    for (const t of unlocked) {
      if (tried.has(t)) continue;
      tried.add(t);

      // Simulate discarding t
      const remHand = rawHand.slice();
      remHand.splice(remHand.indexOf(t), 1);
      const waits = getTingWaits(remHand, tableMelds, opts);
      if (waits.length > 0) {
        const maxHx = waits.reduce((m, w) => Math.max(m, w.totalHuXi), 0);
        const sc = 10000 + waits.length * 40 + maxHx;
        if (sc > bestScore) {
          bestScore = sc;
          bestCard = t;
          bestReason = `打出後可聽牌（可胡 ${waits.length} 種，最高 ${maxHx} 胡息）`;
        }
        continue;
      }

      // Heuristic connectivity score of keeping t (lower = better to discard)
      const base = t <= 10 ? 0 : 10;
      const v = typeValue(t);
      let keepVal = 0;
      if (c[t] >= 2) keepVal += 30; // Keep pairs!
      if (c[otherSize(t)] >= 1) keepVal += 10;
      if (v > 1 && c[base + v - 1] > 0) keepVal += 12;
      if (v < 10 && c[base + v + 1] > 0) keepVal += 12;
      if (v === 2 || v === 7 || v === 10) keepVal += 6; // Red 2-7-10 value
      const sc = 100 - keepVal;
      if (sc > bestScore) {
        bestScore = sc;
        bestCard = t;
        bestReason = c[t] === 1 ? '單張孤牌，保留對子與二七十組合' : '拆張理牌，保留高胡息門子';
      }
    }
    return { typeId: bestCard, reason: bestReason, isTing: bestScore >= 10000 };
  }

  global.PhzEngine = {
    DEFAULT_ROOM_CFG,
    typeSize,
    typeValue,
    isRed,
    typeChar,
    typeLabel,
    otherSize,
    createDeck,
    toCounts,
    splitLockedKans,
    meldHuXi,
    getChiOptions,
    solveHu,
    getTingWaits,
    organizeColumns,
    chooseDiscard
  };
})(typeof window !== 'undefined' ? window : globalThis);
