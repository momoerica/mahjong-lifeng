/**
 * 《麗風麻將 · 湖南跑胡子》3人局 15胡息單機對局控制器
 * 嚴格區分「手牌打出 (DISCARD)」與「底牌摸出 (DRAW)」事件源、比牌下火、臭牌、重跑規則與 10 列理牌
 */
(function (global) {
  'use strict';

  const P = global.PhzEngine;
  const AudioMgr = global.AudioManager;

  const SEAT_META = [
    { name: '阿柴（你）', avt: 'AVT_01_01_shiba.png' },
    { name: '橘貓',       avt: 'AVT_01_02_cat.png' },
    { name: '小雅',       avt: 'AVT_01_03_girl.png' }
  ];

  const STAMP_POS = [
    { x: 640, y: 470 },
    { x: 960, y: 240 },
    { x: 320, y: 240 }
  ];

  let phzState = null;
  let hostApi = null; // { getCfg, getProfile, saveProfile, showScreen, openModal, closeModal, refreshLobby }
  let selectedCol = -1;
  let selectedRow = -1;
  let dragStartY = null;
  let aiTimer = null;
  let idleTimer = null;
  let hurryHideTimer = null;
  let currentHint = null;

  function init(api) {
    hostApi = api;
    bindPhzEvents();
  }

  function clearTimers() {
    clearTimeout(aiTimer);
    clearTimeout(idleTimer);
    clearTimeout(hurryHideTimer);
    aiTimer = null; idleTimer = null;
    const toast = document.getElementById('phz-hurry-toast');
    if (toast) toast.classList.remove('show');
  }

  function startIdleTimer() {
    clearTimeout(idleTimer);
    if (!phzState || phzState.phase === 'ROUND_END') return;
    const waiting = (phzState.phase === 'WAIT_DISCARD' && phzState.turn === 0) || !!phzState.pendingPrompt;
    if (!waiting) return;
    idleTimer = setTimeout(() => {
      if (!phzState || phzState.phase === 'ROUND_END') return;
      const hs = 1 + Math.floor(Math.random() * 2);
      showPhzChat(hs, AudioMgr.pickChatLine('hurry', hs), true);
      const toast = document.getElementById('phz-hurry-toast');
      if (toast) {
        toast.classList.add('show');
        clearTimeout(hurryHideTimer);
        hurryHideTimer = setTimeout(() => toast.classList.remove('show'), 3500);
      }
      startIdleTimer();
    }, 30000);
  }

  function playerHuXi(p) {
    let hx = 0;
    for (const m of p.melds) hx += m.huxi;
    const { kans } = P.splitLockedKans(p.hand);
    for (const kt of kans) hx += (kt > 10 ? 6 : 3);
    return hx;
  }

  function startNewRound(dealerOverride) {
    clearTimers();
    AudioMgr.unlock();
    const profile = hostApi.getProfile();
    const cfg = hostApi.getCfg();
    const baseMap = { easy: 100, medium: 500, hard: 2000 };
    const baseScore = baseMap[cfg.room] || 100;

    if (profile.coins < 100) {
      profile.coins += 2000;
      profile.lastReliefDate = new Date().toISOString().slice(0, 10);
      hostApi.saveProfile();
    }

    const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
    const deckCards = P.createDeck(seed).map(c => c.typeId);
    const dealer = (dealerOverride !== undefined && dealerOverride !== null)
      ? dealerOverride
      : Math.floor(Math.random() * 3);

    const players = SEAT_META.map((m, id) => ({
      id,
      name: m.name,
      avt: m.avt,
      score: id === 0 ? profile.coins : Math.max(5000, baseScore * 20),
      startScore: id === 0 ? profile.coins : Math.max(5000, baseScore * 20),
      hand: [],        // raw typeId array
      columns: [],     // 10-col layout for seat 0
      melds: [],       // { type, cards, huxi }
      river: [],       // discarded/unclaimed typeIds
      tiPaoCount: 0,
      bannedChiSet: {},
      bannedPengSet: {},
      hasPlayedTurn: false
    }));

    // Deal: dealer 21 (21st is 亮張), others 20, deck 19
    for (let s = 0; s < 3; s++) {
      const cnt = (s === dealer) ? 21 : 20;
      players[s].hand = deckCards.splice(0, cnt);
    }
    const liangZhang = players[dealer].hand[20];

    phzState = {
      seed,
      roundNo: profile.roundNo,
      baseScore,
      dealer,
      turn: dealer,
      deck: deckCards, // 19 cards
      players,
      phase: 'OPENING_CHECK',
      centerCard: { typeId: liangZhang, tag: `${players[dealer].name} 起手亮張` },
      pendingPrompt: null,
      ledger: []
    };

    selectedCol = -1;
    selectedRow = -1;
    currentHint = null;
    AudioMgr.play('shuffle');
    hostApi.closeModal('modal-mode-intro');
    hostApi.closeModal('modal-settle');
    hostApi.showScreen('screen-phz');

    // OPENING_CHECK: auto-reveal any 4-of-a-kind Ti for all 3 players
    for (let s = 0; s < 3; s++) {
      const p = players[s];
      const counts = P.toCounts(p.hand);
      for (let t = 1; t <= 20; t++) {
        if (counts[t] === 4) {
          for (let k = 0; k < 4; k++) p.hand.splice(p.hand.indexOf(t), 1);
          const hx = P.meldHuXi('ti', [t, t, t, t]);
          p.melds.push({ type: 'ti', cards: [t, t, t, t], huxi: hx });
          p.tiPaoCount++;
          phzState.ledger.push(`${p.name} 起手提【${P.typeLabel(t)}】（+${hx}胡息）`);
        }
      }
    }
    players[0].columns = P.organizeColumns(players[0].hand);
    renderAll();
    const gs = 1 + Math.floor(Math.random() * 2);
    setTimeout(() => showPhzChat(gs, AudioMgr.pickChatLine('start', gs)), 450);

    // Check TianHu: >=3 Ti or >=5 Kan, or dealer 21-card win
    for (let s = 0; s < 3; s++) {
      const p = players[s];
      const tiCnt = p.melds.filter(m => m.type === 'ti').length;
      const { kans } = P.splitLockedKans(p.hand);
      if (tiCnt >= 3 || kans.length >= 5 || s === dealer) {
        const tianRes = P.solveHu(p.hand, p.melds, null, 'opening', { minHuXi: 15, isTianHu: true });
        if (tianRes) {
          finishWin(s, null, tianRes, false);
          return;
        }
      }
    }

    // Dealer skips discard if opening Ti >= 2 (重跑)
    if (players[dealer].tiPaoCount >= 2) {
      phzState.ledger.push(`${players[dealer].name} 起手雙提（重跑），跳過出牌`);
      renderAll();
      aiTimer = setTimeout(() => drawNextCard((dealer + 1) % 3), 900);
    } else {
      enterWaitDiscard(dealer);
    }
  }

  function enterWaitDiscard(seat) {
    phzState.phase = 'WAIT_DISCARD';
    phzState.turn = seat;
    phzState.pendingPrompt = null;
    if (seat === 0) {
      phzState.players[0].columns = P.organizeColumns(phzState.players[0].hand);
    }
    renderAll();

    if (seat === 0) {
      const { unlocked } = P.splitLockedKans(phzState.players[0].hand);
      if (unlocked.length === 0) {
        // Safety pass if somehow locked
        aiTimer = setTimeout(() => drawNextCard(1), 500);
      } else {
        startIdleTimer();
      }
    } else {
      const cfg = hostApi.getCfg();
      const delay = Math.round((420 + Math.random() * 240) / cfg.speed);
      aiTimer = setTimeout(() => {
        if (!phzState || phzState.phase !== 'WAIT_DISCARD' || phzState.turn !== seat) return;
        const p = phzState.players[seat];
        const pick = P.chooseDiscard(p.hand, p.melds, { minHuXi: 15 });
        if (!pick) {
          drawNextCard((seat + 1) % 3);
        } else {
          executeDiscard(seat, pick.typeId);
        }
      }, delay);
    }
  }

  function executeDiscard(seat, typeId) {
    clearTimeout(idleTimer);
    const p = phzState.players[seat];
    const idx = p.hand.indexOf(typeId);
    if (idx < 0) return;
    p.hand.splice(idx, 1);
    p.hasPlayedTurn = true;
    p.bannedChiSet[typeId] = true; // 打出過的牌永久吃臭
    if (seat === 0) {
      selectedCol = -1; selectedRow = -1;
      currentHint = null;
      hideTingBubble();
      hideHintBanner();
      p.columns = P.organizeColumns(p.hand);
    }
    phzState.centerCard = { typeId, tag: `${p.name} 打出` };
    AudioMgr.play('discard', 0.9);
    AudioMgr.speakPhzCard(typeId, seat);
    if (seat > 0 && Math.random() < 0.16) {
      setTimeout(() => showPhzChat(seat, AudioMgr.pickChatLine('chatter', seat), false), 420);
    }
    renderAll();

    resolveDiscardQueue(seat, typeId);
  }

  // RESOLVE_DISCARD: Hu(disabled by default) > Pao(Kan/Wei only, NOT Peng!) > Peng > Next seat Chi
  function resolveDiscardQueue(fromSeat, typeId) {
    phzState.phase = 'RESOLVE_DISCARD';
    const nextSeat = (fromSeat + 1) % 3;

    // 1. Mandatory Pao (on hand Kan or table Wei/ChouWei only)
    for (let step = 1; step <= 2; step++) {
      const s = (fromSeat + step) % 3;
      const p = phzState.players[s];
      if (canPaoOnDiscard(p, typeId)) {
        aiTimer = setTimeout(() => executePao(s, typeId, false), 420);
        return;
      }
    }

    // 2. Optional Peng (other seats, if not bannedPengSet)
    let pengSeat = -1;
    for (let step = 1; step <= 2; step++) {
      const s = (fromSeat + step) % 3;
      const p = phzState.players[s];
      const { unlocked } = P.splitLockedKans(p.hand);
      const cnt = unlocked.filter(x => x === typeId).length;
      if (cnt === 2 && !p.bannedPengSet[typeId]) { pengSeat = s; break; }
    }

    // 3. Optional Chi (ONLY nextSeat, if not bannedChiSet)
    const np = phzState.players[nextSeat];
    let nextChiOpts = [];
    if (!np.bannedChiSet[typeId]) {
      const { unlocked } = P.splitLockedKans(np.hand);
      nextChiOpts = P.getChiOptions(unlocked, typeId, true);
    }

    // Check if human (seat 0) has optional action
    const humanActions = [];
    if (pengSeat === 0) humanActions.push({ type: 'peng', label: '碰', typeId, fromSeat, primary: true });
    if (nextSeat === 0 && nextChiOpts.length > 0) {
      humanActions.push({ type: 'chi', label: '吃', typeId, fromSeat, chiOpts: nextChiOpts, primary: humanActions.length === 0 });
    }

    if (humanActions.length > 0) {
      humanActions.push({
        type: 'pass_discard', label: '過', typeId, fromSeat,
        pengSeat: pengSeat > 0 ? pengSeat : -1,
        nextChiOpts: nextSeat > 0 ? nextChiOpts : [],
        nextSeat, pass: true
      });
      phzState.pendingPrompt = humanActions;
      renderActionBar(humanActions);
      startIdleTimer();
      return;
    }

    finishDiscardAI(fromSeat, typeId, pengSeat, nextSeat, nextChiOpts);
  }

  function finishDiscardAI(fromSeat, typeId, pengSeat, nextSeat, nextChiOpts) {
    if (pengSeat > 0 && Math.random() < 0.72) {
      aiTimer = setTimeout(() => executePeng(pengSeat, typeId), 360);
      return;
    }
    if (pengSeat > 0) phzState.players[pengSeat].bannedPengSet[typeId] = true;

    if (nextSeat > 0 && nextChiOpts.length > 0 && Math.random() < 0.65) {
      // Pick highest HuXi option
      nextChiOpts.sort((a, b) => b.huxi - a.huxi);
      aiTimer = setTimeout(() => executeChi(nextSeat, typeId, nextChiOpts[0]), 360);
      return;
    }
    if (nextSeat > 0 && nextChiOpts.length > 0) phzState.players[nextSeat].bannedChiSet[typeId] = true;

    // Unclaimed -> discarder's river -> next seat draws
    phzState.players[fromSeat].river.push(typeId);
    phzState.centerCard = null;
    renderAll();
    aiTimer = setTimeout(() => drawNextCard(nextSeat), 320);
  }

  function drawNextCard(seat) {
    if (!phzState || phzState.phase === 'ROUND_END') return;
    if (phzState.deck.length === 0) {
      finishExhaustiveDraw();
      return;
    }
    phzState.phase = 'DRAW_CARD';
    phzState.turn = seat;
    const typeId = phzState.deck.shift();
    const drawer = phzState.players[seat];
    phzState.centerCard = { typeId, tag: `${drawer.name} 摸出` };
    AudioMgr.play('draw', 0.75);
    AudioMgr.speakPhzCard(typeId, seat);
    if (seat > 0 && Math.random() < 0.16) {
      setTimeout(() => showPhzChat(seat, AudioMgr.pickChatLine('chatter', seat), false), 420);
    }
    renderAll();

    resolveDrawQueue(seat, typeId);
  }

  // RESOLVE_DRAW: Drawer Ti/Wei(mandatory) > Any Hu (CCW) > Any Pao(mandatory) > Other Peng > Drawer Chi > Next Chi
  function resolveDrawQueue(drawerSeat, typeId) {
    phzState.phase = 'RESOLVE_DRAW';
    const drawer = phzState.players[drawerSeat];

    // 1. Check Drawer Ti (from hand Kan or table Wei/ChouWei) or Wei (pair in unlocked hand)
    const drawerCanTi = canTiOnSelfDraw(drawer, typeId);
    const { unlocked: dUnl } = P.splitLockedKans(drawer.hand);
    const drawerCanWei = !drawerCanTi && (dUnl.filter(x => x === typeId).length === 2);

    if (drawerCanTi) {
      // Check Ti-Hu first, otherwise mandatory Ti!
      const huRes = P.solveHu(drawer.hand, drawer.melds, typeId, 'self_draw', { minHuXi: 15 });
      if (huRes && drawerSeat > 0) {
        aiTimer = setTimeout(() => finishWin(drawerSeat, typeId, huRes, true), 480);
        return;
      }
      if (huRes && drawerSeat === 0) {
        const acts = [
          { type: 'hu_draw', label: '提胡', typeId, huRes, primary: true },
          { type: 'ti_forced', label: '提牌', typeId, pass: false }
        ];
        phzState.pendingPrompt = acts;
        renderActionBar(acts);
        startIdleTimer();
        return;
      }
      aiTimer = setTimeout(() => executeTi(drawerSeat, typeId), 420);
      return;
    }

    if (drawerCanWei) {
      const huRes = P.solveHu(drawer.hand, drawer.melds, typeId, 'self_draw', { minHuXi: 15 });
      if (huRes && drawerSeat > 0) {
        aiTimer = setTimeout(() => finishWin(drawerSeat, typeId, huRes, true), 480);
        return;
      }
      if (huRes && drawerSeat === 0) {
        const acts = [
          { type: 'hu_draw', label: '偎胡', typeId, huRes, primary: true },
          { type: 'wei_forced', label: '偎牌', typeId, pass: false }
        ];
        phzState.pendingPrompt = acts;
        renderActionBar(acts);
        startIdleTimer();
        return;
      }
      aiTimer = setTimeout(() => executeWei(drawerSeat, typeId), 420);
      return;
    }

    // 2. Check Any Hu (CCW priority: drawer -> next -> prev)
    for (let step = 0; step < 3; step++) {
      const s = (drawerSeat + step) % 3;
      const p = phzState.players[s];
      const src = (s === drawerSeat) ? 'self_draw' : 'other_draw';
      const isDiHu = (s !== phzState.dealer && !p.hasPlayedTurn);
      const huRes = P.solveHu(p.hand, p.melds, typeId, src, { minHuXi: 15, isDiHu });
      if (huRes) {
        if (s === 0) {
          const acts = [
            { type: 'hu_draw', label: s === drawerSeat ? '自摸胡' : '胡', typeId, huRes, primary: true },
            { type: 'pass_draw_hu', label: '過', typeId, drawerSeat, pass: true }
          ];
          phzState.pendingPrompt = acts;
          renderActionBar(acts);
          startIdleTimer();
          return;
        } else {
          aiTimer = setTimeout(() => finishWin(s, typeId, huRes, s === drawerSeat), 480);
          return;
        }
      }
    }

    // 3. Mandatory Pao by any seat (can Pao Kan, Wei, OR Peng on draw!)
    for (let step = 1; step <= 2; step++) {
      const s = (drawerSeat + step) % 3;
      if (canPaoOnDraw(phzState.players[s], typeId)) {
        aiTimer = setTimeout(() => executePao(s, typeId, true), 420);
        return;
      }
    }

    // 4. Optional Peng (other seats) & Chi (drawerSeat then nextSeat)
    continueDrawOptionals(drawerSeat, typeId, false);
  }

  function continueDrawOptionals(drawerSeat, typeId, drawerPassedChi) {
    const nextSeat = (drawerSeat + 1) % 3;

    // Peng check for non-drawers
    let pengSeat = -1;
    for (let step = 1; step <= 2; step++) {
      const s = (drawerSeat + step) % 3;
      const p = phzState.players[s];
      const { unlocked } = P.splitLockedKans(p.hand);
      if (unlocked.filter(x => x === typeId).length === 2 && !p.bannedPengSet[typeId]) {
        pengSeat = s; break;
      }
    }

    // Drawer Chi
    let drawerChiOpts = [];
    if (!drawerPassedChi && !phzState.players[drawerSeat].bannedChiSet[typeId]) {
      const { unlocked } = P.splitLockedKans(phzState.players[drawerSeat].hand);
      drawerChiOpts = P.getChiOptions(unlocked, typeId, true);
    }

    // Next seat Chi
    let nextChiOpts = [];
    if (!phzState.players[nextSeat].bannedChiSet[typeId]) {
      const { unlocked } = P.splitLockedKans(phzState.players[nextSeat].hand);
      nextChiOpts = P.getChiOptions(unlocked, typeId, true);
    }

    // Prompt human if eligible
    const humanActs = [];
    if (pengSeat === 0) humanActs.push({ type: 'peng', label: '碰', typeId, primary: true });
    if (drawerSeat === 0 && drawerChiOpts.length > 0) {
      humanActs.push({ type: 'chi', label: '吃', typeId, chiOpts: drawerChiOpts, primary: humanActs.length === 0 });
    } else if (nextSeat === 0 && nextChiOpts.length > 0 && drawerChiOpts.length === 0) {
      humanActs.push({ type: 'chi', label: '吃', typeId, chiOpts: nextChiOpts, primary: humanActs.length === 0 });
    }

    if (humanActs.length > 0) {
      humanActs.push({
        type: 'pass_draw_opt', label: '過', typeId, drawerSeat, nextSeat,
        pengSeat: pengSeat > 0 ? pengSeat : -1,
        drawerChiOpts: drawerSeat > 0 ? drawerChiOpts : [],
        nextChiOpts: nextSeat > 0 ? nextChiOpts : [],
        pass: true
      });
      phzState.pendingPrompt = humanActs;
      renderActionBar(humanActs);
      startIdleTimer();
      return;
    }

    // AI decisions
    if (pengSeat > 0 && Math.random() < 0.72) {
      aiTimer = setTimeout(() => executePeng(pengSeat, typeId), 340);
      return;
    }
    if (pengSeat > 0) phzState.players[pengSeat].bannedPengSet[typeId] = true;

    if (drawerSeat > 0 && drawerChiOpts.length > 0 && Math.random() < 0.68) {
      drawerChiOpts.sort((a, b) => b.huxi - a.huxi);
      aiTimer = setTimeout(() => executeChi(drawerSeat, typeId, drawerChiOpts[0]), 340);
      return;
    }
    if (drawerSeat > 0 && drawerChiOpts.length > 0) phzState.players[drawerSeat].bannedChiSet[typeId] = true;

    // After drawer doesn't chi, check if seat 0 is nextSeat!
    if (nextSeat === 0 && nextChiOpts.length > 0) {
      const acts = [
        { type: 'chi', label: '吃', typeId, chiOpts: nextChiOpts, primary: true },
        { type: 'pass_draw_opt', label: '過', typeId, drawerSeat, nextSeat, pengSeat: -1, drawerChiOpts: [], nextChiOpts: [], pass: true }
      ];
      phzState.pendingPrompt = acts;
      renderActionBar(acts);
      startIdleTimer();
      return;
    }

    if (nextSeat > 0 && nextChiOpts.length > 0 && Math.random() < 0.65) {
      nextChiOpts.sort((a, b) => b.huxi - a.huxi);
      aiTimer = setTimeout(() => executeChi(nextSeat, typeId, nextChiOpts[0]), 340);
      return;
    }
    if (nextSeat > 0 && nextChiOpts.length > 0) phzState.players[nextSeat].bannedChiSet[typeId] = true;

    // Unclaimed drawn card goes to drawer's river -> next seat draws
    phzState.players[drawerSeat].river.push(typeId);
    phzState.centerCard = null;
    renderAll();
    aiTimer = setTimeout(() => drawNextCard(nextSeat), 300);
  }

  // ===================== MELD EXECUTIONS =====================
  function canTiOnSelfDraw(p, typeId) {
    const { kans } = P.splitLockedKans(p.hand);
    if (kans.includes(typeId)) return true;
    return p.melds.some(m => (m.type === 'wei' || m.type === 'chouwei') && m.cards[0] === typeId);
  }

  function canPaoOnDiscard(p, typeId) {
    const { kans } = P.splitLockedKans(p.hand);
    if (kans.includes(typeId)) return true;
    return p.melds.some(m => (m.type === 'wei' || m.type === 'chouwei') && m.cards[0] === typeId);
  }

  function canPaoOnDraw(p, typeId) {
    if (canPaoOnDiscard(p, typeId)) return true;
    return p.melds.some(m => m.type === 'peng' && m.cards[0] === typeId);
  }

  function executeTi(seat, typeId) {
    const p = phzState.players[seat];
    const weiM = p.melds.find(m => (m.type === 'wei' || m.type === 'chouwei') && m.cards[0] === typeId);
    const hx = P.meldHuXi('ti', [typeId, typeId, typeId, typeId]);
    if (weiM) {
      weiM.type = 'ti'; weiM.cards = [typeId, typeId, typeId, typeId]; weiM.huxi = hx;
    } else {
      for (let k = 0; k < 3; k++) p.hand.splice(p.hand.indexOf(typeId), 1);
      p.melds.push({ type: 'ti', cards: [typeId, typeId, typeId, typeId], huxi: hx });
    }
    p.tiPaoCount++;
    phzState.centerCard = null;
    phzState.ledger.push(`${p.name} 提【${P.typeLabel(typeId)}】（+${hx}胡息）`);
    AudioMgr.play('gang'); AudioMgr.speak('ti', seat);
    showPhzStamp(seat, '提');
    renderAll();

    if (p.tiPaoCount >= 2) {
      phzState.ledger.push(`${p.name} 重跑（第${p.tiPaoCount}次提/跑），禁止出牌`);
      aiTimer = setTimeout(() => drawNextCard((seat + 1) % 3), 650);
    } else {
      enterWaitDiscard(seat);
    }
  }

  function executeWei(seat, typeId) {
    const p = phzState.players[seat];
    for (let k = 0; k < 2; k++) p.hand.splice(p.hand.indexOf(typeId), 1);
    const isChou = !!p.bannedPengSet[typeId];
    const mType = isChou ? 'chouwei' : 'wei';
    const hx = P.meldHuXi(mType, [typeId, typeId, typeId]);
    p.melds.push({ type: mType, cards: [typeId, typeId, typeId], huxi: hx });
    phzState.centerCard = null;
    phzState.ledger.push(`${p.name} ${isChou ? '臭偎' : '偎'}【${P.typeLabel(typeId)}】（+${hx}胡息）`);
    AudioMgr.play('peng'); AudioMgr.speak(isChou ? 'chouwei' : 'wei', seat);
    showPhzStamp(seat, isChou ? '臭偎' : '偎');
    enterWaitDiscard(seat);
  }

  function executePao(seat, typeId, fromDraw) {
    const p = phzState.players[seat];
    const hx = P.meldHuXi('pao', [typeId, typeId, typeId, typeId]);
    const tblM = p.melds.find(m =>
      (m.type === 'wei' || m.type === 'chouwei' || (fromDraw && m.type === 'peng')) && m.cards[0] === typeId
    );
    if (tblM) {
      tblM.type = 'pao'; tblM.cards = [typeId, typeId, typeId, typeId]; tblM.huxi = hx;
    } else {
      for (let k = 0; k < 3; k++) p.hand.splice(p.hand.indexOf(typeId), 1);
      p.melds.push({ type: 'pao', cards: [typeId, typeId, typeId, typeId], huxi: hx });
    }
    p.tiPaoCount++;
    phzState.centerCard = null;
    phzState.ledger.push(`${p.name} 跑【${P.typeLabel(typeId)}】（${hx}胡息）`);
    AudioMgr.play('gang'); AudioMgr.speak('pao', seat);
    showPhzStamp(seat, '跑');
    renderAll();

    // Check Pao-Hu on draw
    if (fromDraw) {
      const huRes = P.solveHu(p.hand, p.melds, typeId, 'other_draw', { minHuXi: 15 });
      if (huRes) {
        finishWin(seat, null, huRes, false);
        return;
      }
    }

    if (p.tiPaoCount >= 2) {
      phzState.ledger.push(`${p.name} 重跑（第${p.tiPaoCount}次提/跑），禁止出牌`);
      aiTimer = setTimeout(() => drawNextCard((seat + 1) % 3), 650);
    } else {
      enterWaitDiscard(seat);
    }
  }

  function executePeng(seat, typeId) {
    const p = phzState.players[seat];
    for (let k = 0; k < 2; k++) p.hand.splice(p.hand.indexOf(typeId), 1);
    const hx = P.meldHuXi('peng', [typeId, typeId, typeId]);
    p.melds.push({ type: 'peng', cards: [typeId, typeId, typeId], huxi: hx });
    phzState.centerCard = null;
    phzState.ledger.push(`${p.name} 碰【${P.typeLabel(typeId)}】（+${hx}胡息）`);
    AudioMgr.play('peng'); AudioMgr.speak('peng', seat);
    showPhzStamp(seat, '碰');
    enterWaitDiscard(seat);
  }

  function executeChi(seat, typeId, opt) {
    const p = phzState.players[seat];
    for (const c of opt.consumed) {
      const idx = p.hand.indexOf(c);
      if (idx >= 0) p.hand.splice(idx, 1);
    }
    p.melds.push({ type: 'chi', cards: opt.main, huxi: P.meldHuXi('chi', opt.main) });
    for (const bi of opt.bi) {
      p.melds.push({ type: 'bi', cards: bi, huxi: P.meldHuXi('bi', bi) });
    }
    phzState.centerCard = null;
    const biTxt = opt.bi.length ? `（連比${opt.bi.length}組）` : '';
    phzState.ledger.push(`${p.name} 吃【${P.typeLabel(typeId)}】${biTxt}`);
    AudioMgr.play('peng'); AudioMgr.speak('chi', seat);
    showPhzStamp(seat, '吃');
    enterWaitDiscard(seat);
  }

  // ===================== WIN & EXHAUSTIVE DRAW =====================
  function finishWin(winnerSeat, winCard, huRes, isZimo) {
    clearTimers();
    phzState.phase = 'ROUND_END';
    const winner = phzState.players[winnerSeat];
    const pay = phzState.baseScore * huRes.score;

    let totalGain = 0;
    for (let s = 0; s < 3; s++) {
      if (s === winnerSeat) continue;
      phzState.players[s].score -= pay;
      winner.score += pay;
      totalGain += pay;
    }

    const profile = hostApi.getProfile();
    profile.coins = Math.max(0, phzState.players[0].score);
    profile.roundNo += 1;
    profile.phzNextDealer = winnerSeat; // 誰胡誰坐莊
    hostApi.saveProfile();

    phzState.ledger.push(
      `${winner.name} ${isZimo ? '自摸' : ''}胡牌【${huRes.labels.join('·')}】${huRes.totalHuXi}胡息 = ${huRes.baseTun + huRes.zimoTun}囤 ×${huRes.mult}倍（+${totalGain}）`
    );

    AudioMgr.play('hu');
    AudioMgr.speak(isZimo ? 'zimo' : 'hu', winnerSeat);
    setTimeout(() => showPhzChat(winnerSeat, AudioMgr.pickChatLine('win', winnerSeat)), 520);
    showPhzStamp(winnerSeat, isZimo ? '自摸' : '胡');
    renderAll();

    aiTimer = setTimeout(() => {
      AudioMgr.play('win');
      renderPhzSettlement(`${winner.name} 勝出 · ${huRes.totalHuXi}胡息`);
      hostApi.openModal('modal-settle');
    }, 950);
  }

  function finishExhaustiveDraw() {
    clearTimers();
    phzState.phase = 'ROUND_END';
    const profile = hostApi.getProfile();
    profile.roundNo += 1;
    profile.phzNextDealer = (phzState.dealer + 1) % 3; // 荒莊下家坐莊
    hostApi.saveProfile();
    phzState.ledger.push('底牌摸完無人胡牌（荒莊），下局由下家坐莊。');
    AudioMgr.play('exhaust');
    renderPhzSettlement('本局荒莊（流局）');
    hostApi.openModal('modal-settle');
  }

  function renderPhzSettlement(titleText) {
    document.getElementById('settle-title').textContent = `湖南跑胡子 · ${titleText}`;
    document.getElementById('settle-horses').innerHTML = '';
    const listEl = document.getElementById('settle-players');
    listEl.innerHTML = '';
    for (const p of phzState.players) {
      const delta = p.score - p.startScore;
      const sign = delta >= 0 ? '+' : '';
      listEl.innerHTML += `
        <div class="settle-row ${p.id === 0 ? 'me' : ''}">
          <div class="settle-left">
            <img src="${p.avt}" />
            <div>
              <div style="font-weight:800;">${p.name}</div>
              <div style="font-size:12px;color:#748F7E;">當前胡息 ${playerHuXi(p)} · 金幣 ${p.score.toLocaleString()}</div>
            </div>
          </div>
          <div class="settle-delta ${delta >= 0 ? 'pos' : 'neg'}">${sign}${delta.toLocaleString()}</div>
        </div>`;
    }
    const ledEl = document.getElementById('settle-ledger');
    ledEl.innerHTML = phzState.ledger.map(l => `<div>· ${l}</div>`).join('');
  }

  // ===================== RENDERING =====================
  function cardHTML(typeId, opts) {
    opts = opts || {};
    const redCls = P.isRed(typeId) ? 'red' : 'black';
    const ch = P.typeChar(typeId);
    const smCls = opts.small ? 'phz-card-sm' : '';
    const blank = opts.back ? 'PHZ_blank_back.png' : 'PHZ_blank_front.png';
    const extraCls = [
      'phz-card', redCls, smCls,
      opts.selected ? 'selected' : '',
      opts.locked ? 'locked' : '',
      opts.suggested ? 'is-suggested' : ''
    ].filter(Boolean).join(' ');

    if (opts.back) {
      return `<div class="${extraCls}"><img class="p-blank" src="${blank}" /></div>`;
    }
    return `<div class="${extraCls}" ${opts.attrs || ''}>
      <img class="p-blank" src="${blank}" />
      <span class="p-top">${ch}</span>
      <span class="p-mid"></span>
      <span class="p-bot">${ch}</span>
      ${opts.locked ? '<span class="phz-lock-tag">坎</span>' : ''}
      ${opts.suggested ? '<span class="tile-suggest-badge">薦</span>' : ''}
    </div>`;
  }

  function renderAll() {
    if (!phzState) return;
    document.getElementById('phz-wall').textContent = String(phzState.deck.length);
    const myHx = playerHuXi(phzState.players[0]);
    document.getElementById('phz-my-huxi').textContent = String(myHx);
    document.getElementById('phz-round').textContent = `湖南跑胡子 · 第 ${phzState.roundNo} 局`;

    for (let s = 0; s < 3; s++) {
      const p = phzState.players[s];
      const card = document.getElementById(`phz-pcard-${s}`);
      card.classList.toggle('active-turn', phzState.turn === s && phzState.phase !== 'ROUND_END');
      card.classList.toggle('is-dealer', phzState.dealer === s);
      document.getElementById(`phz-pchips-${s}`).textContent = p.score.toLocaleString();
      document.getElementById(`phz-phuxi-${s}`).textContent = `${playerHuXi(p)}胡`;
    }

    // Center active card
    const cEl = document.getElementById('phz-center-card');
    if (phzState.centerCard) {
      cEl.innerHTML = `<div id="phz-center-tag">${phzState.centerCard.tag}</div>${cardHTML(phzState.centerCard.typeId)}`;
      cEl.classList.add('show');
    } else {
      cEl.classList.remove('show');
    }

    renderMeldsAndRivers();
    updatePhzHint();
    renderHand0();
  }

  function renderMeldsAndRivers() {
    const lblMap = { ti: '提', pao: '跑', wei: '偎', chouwei: '臭偎', peng: '碰', chi: '吃', bi: '比' };
    for (let s = 0; s < 3; s++) {
      const p = phzState.players[s];
      const mEl = document.getElementById(`phz-melds-${s}`);
      let mh = '';
      for (const m of p.melds) {
        mh += '<div class="phz-meld-col">';
        mh += `<span class="phz-meld-lbl">${lblMap[m.type] || ''}${m.huxi ? m.huxi : ''}</span>`;
        for (let k = 0; k < m.cards.length; k++) {
          let isBack = false;
          if (m.type === 'ti' && k < 3) isBack = true;
          if (m.type === 'wei' && s > 0) isBack = true;
          if (m.type === 'chouwei' && k < 2) isBack = true;
          mh += cardHTML(m.cards[k], { small: true, back: isBack });
        }
        mh += '</div>';
      }
      mEl.innerHTML = mh;

      const rEl = document.getElementById(`phz-river-${s}`);
      rEl.innerHTML = p.river.map(t => cardHTML(t, { small: true })).join('');
    }
  }

  function updatePhzHint() {
    const banner = document.getElementById('phz-hint-banner');
    const cfg = hostApi.getCfg();
    if (!cfg.hintOn || phzState.phase !== 'WAIT_DISCARD' || phzState.turn !== 0) {
      currentHint = null;
      banner.classList.remove('show');
      return;
    }
    const p0 = phzState.players[0];
    const adv = P.chooseDiscard(p0.hand, p0.melds, { minHuXi: 15 });
    if (!adv) { banner.classList.remove('show'); return; }
    currentHint = adv;
    banner.innerHTML = `<span>💡 建議打出 <span class="hb-tile">${P.typeLabel(adv.typeId)}</span> · ${adv.reason}</span><button class="hb-btn" id="phz-btn-hint-play">一鍵打出</button>`;
    banner.classList.add('show');
    const btn = document.getElementById('phz-btn-hint-play');
    if (btn) {
      btn.onclick = (e) => {
        e.stopPropagation();
        if (phzState.phase === 'WAIT_DISCARD' && phzState.turn === 0) {
          executeDiscard(0, adv.typeId);
        }
      };
    }
  }

  function renderHand0() {
    const p0 = phzState.players[0];
    const el = document.getElementById('phz-hand-0');
    let html = '';
    let markedSug = false;

    p0.columns.forEach((col, cIdx) => {
      html += `<div class="phz-col" data-col="${cIdx}">`;
      col.cards.forEach((typeId, rIdx) => {
        const isSel = (selectedCol === cIdx && selectedRow === rIdx);
        const isSug = (!col.locked && !markedSug && currentHint && currentHint.typeId === typeId);
        if (isSug) markedSug = true;
        html += cardHTML(typeId, {
          locked: col.locked,
          selected: isSel,
          suggested: isSug,
          attrs: `data-col="${cIdx}" data-row="${rIdx}" data-type="${typeId}"`
        });
      });
      html += '</div>';
    });
    el.innerHTML = html;

    el.querySelectorAll('.phz-card:not(.locked)').forEach(cardEl => {
      const cIdx = parseInt(cardEl.dataset.col, 10);
      const rIdx = parseInt(cardEl.dataset.row, 10);
      const typeId = parseInt(cardEl.dataset.type, 10);

      cardEl.addEventListener('pointerdown', (e) => { dragStartY = e.clientY; });
      cardEl.addEventListener('pointerup', (e) => {
        if (phzState.phase !== 'WAIT_DISCARD' || phzState.turn !== 0) return;
        if (dragStartY !== null && dragStartY - e.clientY > 42) {
          dragStartY = null;
          executeDiscard(0, typeId);
          return;
        }
        dragStartY = null;
        if (selectedCol === cIdx && selectedRow === rIdx) {
          executeDiscard(0, typeId);
        } else {
          selectedCol = cIdx; selectedRow = rIdx;
          AudioMgr.play('click', 0.45);
          renderHand0();
          showTingForCard(typeId);
        }
      });
    });
  }

  function showTingForCard(typeId) {
    const p0 = phzState.players[0];
    const rem = p0.hand.slice();
    const idx = rem.indexOf(typeId);
    if (idx < 0) { hideTingBubble(); return; }
    rem.splice(idx, 1);
    const waits = P.getTingWaits(rem, p0.melds, { minHuXi: 15 });
    const bub = document.getElementById('phz-ting-bubble');
    if (!waits.length) { hideTingBubble(); return; }
    let html = '<span class="ting-title">聽牌提示</span>';
    for (const w of waits.slice(0, 6)) {
      html += `<div class="ting-item">${cardHTML(w.typeId, { small: true })}<span class="t-fan">${w.totalHuXi}胡</span></div>`;
    }
    bub.innerHTML = html;
    bub.classList.add('show');
  }

  function hideTingBubble() { document.getElementById('phz-ting-bubble').classList.remove('show'); }
  function hideHintBanner() { document.getElementById('phz-hint-banner').classList.remove('show'); }

  function renderActionBar(actions) {
    const bar = document.getElementById('phz-action-bar');
    bar.innerHTML = '';
    document.getElementById('phz-chi-picker').classList.remove('show');
    if (!actions || !actions.length) return;
    for (const act of actions) {
      const btn = document.createElement('button');
      btn.className = 'btn-act' + (act.primary ? ' primary' : '') + (act.pass ? ' pass' : '');
      btn.textContent = act.label;
      btn.addEventListener('click', () => handleAction(act));
      bar.appendChild(btn);
    }
  }

  function showChiPicker(typeId, chiOpts) {
    const pk = document.getElementById('phz-chi-picker');
    let html = `<div style="font-size:14px;font-weight:800;">請選擇「吃 ${P.typeLabel(typeId)}」${chiOpts.some(o=>o.bi.length>0) ? '及連帶比牌' : ''}組合</div><div class="chi-opt-list">`;
    chiOpts.forEach((opt, i) => {
      html += `<button class="chi-opt-btn" data-opt="${i}">`;
      html += `<div class="chi-opt-group">${opt.main.map(t => cardHTML(t, { small: true })).join('')}</div>`;
      for (const bi of opt.bi) {
        html += `<span style="font-size:11px;font-weight:800;color:#D96B43;">+比</span>`;
        html += `<div class="chi-opt-group">${bi.map(t => cardHTML(t, { small: true })).join('')}</div>`;
      }
      if (opt.huxi > 0) html += `<span style="font-size:11px;font-weight:800;color:#4F7D63;">+${opt.huxi}胡</span>`;
      html += `</button>`;
    });
    html += '</div>';
    pk.innerHTML = html;
    pk.classList.add('show');
    pk.querySelectorAll('.chi-opt-btn').forEach(b => {
      b.addEventListener('click', () => {
        const chosen = chiOpts[parseInt(b.dataset.opt, 10)];
        pk.classList.remove('show');
        renderActionBar([]);
        phzState.pendingPrompt = null;
        executeChi(0, typeId, chosen);
      });
    });
  }

  function handleAction(act) {
    clearTimeout(idleTimer);
    AudioMgr.play('click', 0.65);

    if (act.type === 'chi') {
      if (act.chiOpts.length === 1) {
        renderActionBar([]); phzState.pendingPrompt = null;
        executeChi(0, act.typeId, act.chiOpts[0]);
      } else {
        showChiPicker(act.typeId, act.chiOpts);
      }
      return;
    }

    renderActionBar([]);
    phzState.pendingPrompt = null;

    if (act.type === 'peng') {
      executePeng(0, act.typeId);
    } else if (act.type === 'ti_forced') {
      executeTi(0, act.typeId);
    } else if (act.type === 'wei_forced') {
      executeWei(0, act.typeId);
    } else if (act.type === 'hu_draw') {
      finishWin(0, act.typeId, act.huRes, act.label === '自摸胡');
    } else if (act.type === 'pass_discard') {
      if (act.pengSeat === -1 && phzState.players[0].hand.filter(x => x === act.typeId).length === 2) {
        phzState.players[0].bannedPengSet[act.typeId] = true;
      }
      if (act.nextSeat === 0) phzState.players[0].bannedChiSet[act.typeId] = true;
      finishDiscardAI(act.fromSeat, act.typeId, act.pengSeat, act.nextSeat, act.nextChiOpts);
    } else if (act.type === 'pass_draw_hu') {
      // Continue mandatory Pao & optionals after passing Hu
      for (let step = 1; step <= 2; step++) {
        const s = (act.drawerSeat + step) % 3;
        if (canPaoOnDraw(phzState.players[s], act.typeId)) {
          aiTimer = setTimeout(() => executePao(s, act.typeId, true), 380);
          return;
        }
      }
      continueDrawOptionals(act.drawerSeat, act.typeId, false);
    } else if (act.type === 'pass_draw_opt') {
      phzState.players[0].bannedPengSet[act.typeId] = true;
      phzState.players[0].bannedChiSet[act.typeId] = true;
      if (act.drawerSeat === 0) {
        continueDrawOptionals(0, act.typeId, true);
      } else {
        // AI options after human passed
        if (act.pengSeat > 0 && Math.random() < 0.72) {
          aiTimer = setTimeout(() => executePeng(act.pengSeat, act.typeId), 340);
          return;
        }
        if (act.drawerChiOpts && act.drawerChiOpts.length > 0 && Math.random() < 0.68) {
          aiTimer = setTimeout(() => executeChi(act.drawerSeat, act.typeId, act.drawerChiOpts[0]), 340);
          return;
        }
        phzState.players[act.drawerSeat].river.push(act.typeId);
        phzState.centerCard = null;
        renderAll();
        aiTimer = setTimeout(() => drawNextCard(act.nextSeat), 300);
      }
    }
  }


  const PHZ_CHAT_POS = [
    { left: '34px',  bottom: '300px' },
    { right: '32px', top: '150px' },
    { left: '32px',  top: '150px' }
  ];

  function showPhzChat(seat, text, speakIt = true) {
    if (!text) return;
    const layer = document.getElementById('phz-fx-layer');
    if (!layer) return;
    const old = layer.querySelector(`.chat-bubble[data-seat="${seat}"]`);
    if (old) old.remove();
    const div = document.createElement('div');
    div.className = 'chat-bubble';
    div.dataset.seat = String(seat);
    div.textContent = text;
    const pos = PHZ_CHAT_POS[seat] || PHZ_CHAT_POS[0];
    Object.assign(div.style, pos);
    layer.appendChild(div);
    if (speakIt) AudioMgr.speakChat(text, seat);
    setTimeout(() => div.remove(), 2950);
  }

  function showPhzStamp(seat, text) {
    const layer = document.getElementById('phz-fx-layer');
    const d = document.createElement('div');
    d.className = 'phz-stamp-pill';
    d.textContent = text;
    d.style.left = STAMP_POS[seat].x + 'px';
    d.style.top = STAMP_POS[seat].y + 'px';
    layer.appendChild(d);
    setTimeout(() => d.remove(), 880);
  }

  function bindPhzEvents() {
    const phzMenu = document.getElementById('phz-chat-menu');
    AudioMgr.getPlayerPresets().forEach(txt => {
      const b = document.createElement('button');
      b.textContent = txt;
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        phzMenu.classList.remove('show');
        showPhzChat(0, txt, true);
      });
      phzMenu.appendChild(b);
    });
    document.getElementById('phz-btn-chat').addEventListener('click', (ev) => {
      ev.stopPropagation();
      AudioMgr.play('click', 0.5);
      phzMenu.classList.toggle('show');
    });
    document.getElementById('screen-phz').addEventListener('click', () => phzMenu.classList.remove('show'));
    document.getElementById('phz-btn-hint').addEventListener('click', (e) => {
      const cfg = hostApi.getCfg();
      cfg.hintOn = !cfg.hintOn;
      AudioMgr.play('click', 0.5);
      e.currentTarget.classList.toggle('hint-on', cfg.hintOn);
      e.currentTarget.classList.toggle('hint-off', !cfg.hintOn);
      e.currentTarget.textContent = cfg.hintOn ? '💡 建議' : '建議關';
      if (phzState) { updatePhzHint(); renderHand0(); }
    });
    document.getElementById('phz-btn-speed').addEventListener('click', (e) => {
      const cfg = hostApi.getCfg();
      cfg.speed = cfg.speed === 1 ? 1.5 : 1;
      AudioMgr.play('click', 0.5);
      e.currentTarget.textContent = cfg.speed + 'x';
      e.currentTarget.classList.toggle('speed-fast', cfg.speed > 1);
    });
    document.getElementById('phz-btn-sound').addEventListener('click', (e) => {
      const on = AudioMgr.toggleMuteAll();
      e.currentTarget.style.opacity = on ? '1' : '0.45';
      document.getElementById('chk-bgm').checked = on;
      document.getElementById('chk-sfx').checked = on;
      document.getElementById('chk-voice').checked = on;
    });
    document.getElementById('phz-btn-settings').addEventListener('click', () => hostApi.openModal('modal-settings'));
    document.getElementById('phz-btn-menu').addEventListener('click', () => hostApi.showRulesModal());
  }

  global.PhzGame = {
    init,
    startNewRound,
    stop: clearTimers
  };
})(window);
