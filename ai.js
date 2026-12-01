/**
 * 《麗風麻將》三檔離線單機 AI 模組（支援 27 張萬筒條與 34 張廣東字牌）
 */
(function (global) {
  'use strict';

  const E = global.MahjongEngine;

  const SUIT_CACHE = new Map();

  function bestSuitScore(c, offset) {
    const key = (c[offset] << 24) | (c[offset+1] << 21) | (c[offset+2] << 18)
              | (c[offset+3] << 15) | (c[offset+4] << 12) | (c[offset+5] << 9)
              | (c[offset+6] << 6) | (c[offset+7] << 3) | c[offset+8];
    const cached = SUIT_CACHE.get(key);
    if (cached !== undefined) return cached;

    const arr = [
      c[offset], c[offset+1], c[offset+2],
      c[offset+3], c[offset+4], c[offset+5],
      c[offset+6], c[offset+7], c[offset+8]
    ];
    let bestM = 0, bestT = 0;

    function dfs(idx, m, t) {
      while (idx < 9 && arr[idx] === 0) idx++;
      if (idx === 9) {
        if (m * 2 + t > bestM * 2 + bestT || (m * 2 + t === bestM * 2 + bestT && m > bestM)) {
          bestM = m; bestT = t;
        }
        return;
      }
      if (arr[idx] >= 3) { arr[idx] -= 3; dfs(idx, m + 1, t); arr[idx] += 3; }
      if (idx <= 6 && arr[idx+1] > 0 && arr[idx+2] > 0) {
        arr[idx]--; arr[idx+1]--; arr[idx+2]--; dfs(idx, m + 1, t);
        arr[idx]++; arr[idx+1]++; arr[idx+2]++;
      }
      if (arr[idx] >= 2) { arr[idx] -= 2; dfs(idx, m, t + 1); arr[idx] += 2; }
      if (idx <= 7 && arr[idx+1] > 0) { arr[idx]--; arr[idx+1]--; dfs(idx, m, t + 1); arr[idx]++; arr[idx+1]++; }
      if (idx <= 6 && arr[idx+2] > 0) { arr[idx]--; arr[idx+2]--; dfs(idx, m, t + 1); arr[idx]++; arr[idx+2]++; }
      arr[idx]--; dfs(idx, m, t); arr[idx]++;
    }

    dfs(0, 0, 0);
    const res = { m: bestM, t: bestT };
    if (SUIT_CACHE.size < 20000) SUIT_CACHE.set(key, res);
    return res;
  }

  function honorScore(c) {
    let m = 0, t = 0;
    for (let i = 27; i < 34; i++) {
      if (c[i] >= 3) m++;
      else if (c[i] === 2) t++;
    }
    return { m, t };
  }

  function calcShanten(hand, meldsCount) {
    const c = E.toCounts(hand);
    const needMelds = 4 - (meldsCount || 0);
    let bestShanten = 8;

    if (!meldsCount) {
      let pairs = 0;
      for (let i = 0; i < 34; i++) pairs += Math.floor(c[i] / 2);
      bestShanten = Math.min(bestShanten, 6 - pairs);
    }

    const evalNoHead = () => {
      const s0 = bestSuitScore(c, 0);
      const s1 = bestSuitScore(c, 9);
      const s2 = bestSuitScore(c, 18);
      const sh = honorScore(c);
      const m = s0.m + s1.m + s2.m + sh.m;
      const t = Math.min(needMelds - m, s0.t + s1.t + s2.t + sh.t);
      return 2 * needMelds - 2 * m - t;
    };

    bestShanten = Math.min(bestShanten, evalNoHead());

    for (let i = 0; i < 34; i++) {
      if (c[i] >= 2) {
        c[i] -= 2;
        const s0 = bestSuitScore(c, 0);
        const s1 = bestSuitScore(c, 9);
        const s2 = bestSuitScore(c, 18);
        const sh = honorScore(c);
        c[i] += 2;
        const m = s0.m + s1.m + s2.m + sh.m;
        const t = Math.min(needMelds - m, s0.t + s1.t + s2.t + sh.t);
        const v = 2 * needMelds - 2 * m - t - 1;
        if (v < bestShanten) bestShanten = v;
      }
    }
    return bestShanten;
  }

  function calcUkeire(hand13, meldsCount, voidSuit, visibleCounts, mode) {
    const baseSh = calcShanten(hand13, meldsCount);
    const maxTypes = (mode && E.MODE_META[mode]) ? E.MODE_META[mode].deckTypes : 27;
    let ukeire = 0;
    for (let t = 0; t < maxTypes; t++) {
      if (voidSuit !== null && voidSuit !== undefined && voidSuit >= 0 && E.tileSuit(t) === voidSuit) continue;
      const left = Math.max(0, 4 - (visibleCounts ? visibleCounts[t] : 0));
      if (left <= 0) continue;
      const nextHand = hand13.concat([t]);
      if (baseSh === 0) {
        const dummySuit = (voidSuit !== null && voidSuit >= 0) ? ((voidSuit + 1) % 3) : 0;
        if (E.canHu(nextHand, meldsCount ? new Array(meldsCount).fill({ tile: dummySuit * 9, type: 'peng' }) : [], voidSuit, mode)) {
          ukeire += left;
        }
      } else {
        const shAfter = calcShanten(nextHand, meldsCount);
        if (shAfter < baseSh) ukeire += left;
      }
    }
    return { shanten: baseSh, ukeire };
  }

  function tileDangerScore(tile, state, myId) {
    let safety = 0;
    let seenRiver = 0;
    for (const p of state.players) {
      for (const r of p.river) if (r === tile) seenRiver++;
    }
    safety += seenRiver * 12;

    if (tile >= 27) {
      safety += seenRiver > 0 ? 10 : -2;
    } else {
      const r = E.tileRank(tile);
      if (r === 1 || r === 9) safety += 5;
      else if (r === 2 || r === 8) safety += 2;
      else safety -= 3;
    }

    const s = E.tileSuit(tile);
    for (const p of state.players) {
      if (p.id === myId || p.hasWon) continue;
      if (p.melds.length >= 2 && p.melds.every(m => E.tileSuit(m.tile) === s)) {
        safety -= 28;
      }
    }
    return safety;
  }

  function chooseDiscard(player, state, difficulty) {
    const hand = player.hand;
    const voidSuit = player.voidSuit;
    const mode = state.mode || 'sichuan';

    if (voidSuit !== null && voidSuit !== undefined && voidSuit >= 0) {
      const voidTiles = hand.filter(t => E.tileSuit(t) === voidSuit);
      if (voidTiles.length > 0) {
        voidTiles.sort((a, b) => Math.abs(E.tileRank(b) - 5) - Math.abs(E.tileRank(a) - 5));
        return voidTiles[0];
      }
    }

    const tried = new Set();
    const candidates = [];
    for (let i = 0; i < hand.length; i++) {
      const t = hand[i];
      if (tried.has(t)) continue;
      tried.add(t);
      const rem = hand.slice();
      rem.splice(i, 1);
      candidates.push({ tile: t, rem });
    }

    if (difficulty === 'easy') {
      const counts = E.toCounts(hand);
      candidates.sort((a, b) => {
        const conn = (t) => {
          if (t >= 27) return (counts[t] - 1) * 5 - 1;
          const r = E.tileRank(t);
          let sc = (counts[t] - 1) * 4;
          if (r > 1 && counts[t - 1] > 0) sc += 2;
          if (r < 9 && counts[t + 1] > 0) sc += 2;
          if (r > 2 && counts[t - 2] > 0) sc += 1;
          if (r < 8 && counts[t + 2] > 0) sc += 1;
          return sc - Math.abs(r - 5) * 0.2;
        };
        return conn(a.tile) - conn(b.tile);
      });
      return candidates[0].tile;
    }

    const visible = state.getVisibleCounts(player.id);
    const lateGame = state.wall.length < 20;
    let bestTile = candidates[0].tile;
    let bestScore = -1e9;

    for (const c of candidates) {
      const { shanten, ukeire } = calcUkeire(c.rem, player.melds.length, voidSuit, visible, mode);
      let score = -shanten * 100 + ukeire * 3.5;
      if (difficulty === 'hard') {
        const safety = tileDangerScore(c.tile, state, player.id);
        score += safety * (lateGame ? 1.8 : 0.7);
      }
      if (score > bestScore) {
        bestScore = score;
        bestTile = c.tile;
      }
    }
    return bestTile;
  }

  function decidePeng(player, tile, difficulty) {
    if (player.voidSuit !== null && player.voidSuit >= 0 && E.tileSuit(tile) === player.voidSuit) return false;
    if (difficulty === 'easy') return true;
    const beforeSh = calcShanten(player.hand, player.melds.length);
    if (beforeSh <= 0) return false;
    const nextHand = player.hand.slice();
    let removed = 0;
    for (let i = nextHand.length - 1; i >= 0 && removed < 2; i--) {
      if (nextHand[i] === tile) { nextHand.splice(i, 1); removed++; }
    }
    let bestAfter = 9;
    const tried = new Set();
    for (let i = 0; i < nextHand.length; i++) {
      if (tried.has(nextHand[i])) continue;
      tried.add(nextHand[i]);
      const rem = nextHand.slice();
      rem.splice(i, 1);
      const sh = calcShanten(rem, player.melds.length + 1);
      if (sh < bestAfter) bestAfter = sh;
    }
    return bestAfter < beforeSh || (beforeSh >= 2 && bestAfter <= beforeSh);
  }

  function decideGang(player, tile, difficulty) {
    if (player.voidSuit !== null && player.voidSuit >= 0 && E.tileSuit(tile) === player.voidSuit) return false;
    return true;
  }

  function thinkDelay(difficulty, speedMult) {
    const ranges = { easy: [320, 460], medium: [360, 520], hard: [400, 580] };
    const [lo, hi] = ranges[difficulty] || [500, 800];
    return Math.round((lo + Math.random() * (hi - lo)) / (speedMult || 1));
  }


  // Smart discard advisor for the human player: returns { tile, reason, shanten, ukeire, isTing }
  function suggestDiscard(player, state) {
    const hand = player.hand;
    const voidSuit = player.voidSuit;
    const mode = state.mode || 'sichuan';

    // 1. Void suit always first
    if (voidSuit !== null && voidSuit !== undefined && voidSuit >= 0) {
      const voidTiles = hand.filter(t => E.tileSuit(t) === voidSuit);
      if (voidTiles.length > 0) {
        voidTiles.sort((a, b) => Math.abs(E.tileRank(b) - 5) - Math.abs(E.tileRank(a) - 5));
        return {
          tile: voidTiles[0],
          reason: `優先打出缺門（${E.SUIT_NAMES[voidSuit]}）`,
          shanten: 9,
          ukeire: 0,
          isTing: false
        };
      }
    }

    const visible = state.getVisibleCounts(player.id);
    const tried = new Set();
    let best = null;

    for (let i = 0; i < hand.length; i++) {
      const t = hand[i];
      if (tried.has(t)) continue;
      tried.add(t);
      const rem = hand.slice();
      rem.splice(i, 1);

      // Check immediate Ting first
      const waits = E.getWaitingTiles(rem, player.melds, voidSuit, state.capMult || 32, mode);
      if (waits.length > 0) {
        let liveLeft = 0, maxFan = 0;
        for (const w of waits) {
          liveLeft += Math.max(0, 4 - visible[w.tile]);
          if (w.fan > maxFan) maxFan = w.fan;
        }
        const safety = tileDangerScore(t, state, player.id);
        const score = 10000 + liveLeft * 60 + maxFan * 18 + safety * 0.6;
        if (!best || score > best.score) {
          best = {
            tile: t,
            score,
            shanten: 0,
            ukeire: liveLeft,
            isTing: true,
            reason: liveLeft > 0
              ? `打出後立即聽牌（共 ${liveLeft} 張活口，最高 ${maxFan} 番）`
              : `打出後進入聽牌（可胡 ${waits.length} 種）`
          };
        }
        continue;
      }

      const { shanten, ukeire } = calcUkeire(rem, player.melds.length, voidSuit, visible, mode);
      const safety = tileDangerScore(t, state, player.id);
      const score = -shanten * 1000 + ukeire * 12 + safety * 0.8;
      if (!best || score > best.score) {
        best = {
          tile: t,
          score,
          shanten,
          ukeire,
          isTing: false,
          reason: `最優理牌（有效進張 ${ukeire} 張，距聽牌 ${shanten} 步）`
        };
      }
    }
    return best || { tile: hand[hand.length - 1], reason: '建議打出此牌', shanten: 2, ukeire: 0, isTing: false };
  }

  // Gentle player-favorable draw assist (uses only real tiles within next 4 cards of wall)
  function assistPlayerDraw(player, wall, mode) {
    if (!wall || wall.length < 5) return;
    if (Math.random() > 0.34) return;
    const baseSh = calcShanten(player.hand, player.melds.length);
    if (baseSh > 2) return;
    const look = Math.min(4, wall.length);
    let bestIdx = -1;
    let bestRank = -1;
    for (let i = 0; i < look; i++) {
      const t = wall[i];
      if (player.voidSuit !== null && player.voidSuit >= 0 && E.tileSuit(t) === player.voidSuit) continue;
      const test = player.hand.concat([t]);
      if (E.canHu(test, player.melds, player.voidSuit, mode)) {
        bestIdx = i; bestRank = 100; break;
      }
      const shAfter = calcShanten(test, player.melds.length);
      if (shAfter < baseSh && 50 > bestRank) {
        bestIdx = i; bestRank = 50;
      }
    }
    if (bestIdx > 0) {
      const tmp = wall[0];
      wall[0] = wall[bestIdx];
      wall[bestIdx] = tmp;
    }
  }

  global.MahjongAI = {
    calcShanten,
    chooseDiscard,
    suggestDiscard,
    assistPlayerDraw,
    decidePeng,
    decideGang,
    thinkDelay
  };
})(typeof window !== 'undefined' ? window : globalThis);
