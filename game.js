/**
 * 《麗風麻將》多玩法 H5 單機對局主控制器
 * 支援：四川血戰到底 / QQ 麻將 / 廣東推倒胡（含玩法切換講解與廣東買馬）
 */
(function () {
  'use strict';

  const E = window.MahjongEngine;
  const AI = window.MahjongAI;
  const AudioMgr = window.AudioManager;

  const SAVE_KEY = 'lifeng_mahjong_save_v1';
  const PROFILE_KEY = 'lifeng_mahjong_profile_v1';

  const ROOMS = {
    easy:   { name: '入門桌', base: 100,  ai: 'easy' },
    medium: { name: '休閒桌', base: 500,  ai: 'medium' },
    hard:   { name: '茶館桌', base: 2000, ai: 'hard' }
  };

  const VOID_ICONS = [
    'ICO_03_void_wan.png',
    'ICO_03_void_tong.png',
    'ICO_03_void_tiao.png'
  ];

  const SEAT_META = [
    { name: '阿柴（你）', avt: 'AVT_01_01_shiba.png' },
    { name: '橘貓',       avt: 'AVT_01_02_cat.png' },
    { name: '小雅',       avt: 'AVT_01_03_girl.png' },
    { name: '陳叔',       avt: 'AVT_01_05_uncle.png' }
  ];

  const STAMP_POS = [
    { x: 640, y: 510 },
    { x: 960, y: 360 },
    { x: 640, y: 200 },
    { x: 320, y: 360 }
  ];

  let profile = loadProfile();
  let cfg = { mode: 'sichuan', room: 'easy', swapThree: true, capMult: 32, speed: 1, hintOn: true };
  let currentHint = null;
  let state = null;
  let selectedIdx = -1;
  let swapSelected = [];
  let aiTimer = null;
  let idleTimer = null;
  let hurryHideTimer = null;
  let dragStartY = null;

  function loadProfile() {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return { coins: 5000, roundNo: 1, lastReliefDate: '' };
  }

  function saveProfile() {
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); } catch (e) {}
  }

  function saveGameState() {
    if (!state || state.phase === 'SETTLE') {
      try { localStorage.removeItem(SAVE_KEY); } catch (e) {}
      return;
    }
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ cfg, state })); } catch (e) {}
  }

  function hasSavedGame() {
    try { return !!localStorage.getItem(SAVE_KEY); } catch (e) { return false; }
  }

  function getModeInfo(modeId) {
    return E.MODE_META[modeId || cfg.mode] || E.MODE_META.sichuan;
  }

  function clearIdleTimer() {
    clearTimeout(idleTimer);
    idleTimer = null;
    clearTimeout(hurryHideTimer);
    const toast = document.getElementById('hurry-toast');
    if (toast) toast.classList.remove('show');
  }

  function startIdleTimer() {
    clearIdleTimer();
    if (!state || state.phase !== 'PLAY_LOOP') return;
    const p0 = state.players[0];
    const waitingForHuman = (!p0.hasWon) && (state.turn === 0 || (state.pendingPlayerActions && state.pendingPlayerActions.length > 0));
    if (!waitingForHuman) return;
    idleTimer = setTimeout(() => {
      if (!state || state.phase !== 'PLAY_LOOP') return;
      const hs = 1 + Math.floor(Math.random() * 3);
      showChatBubble(hs, AudioMgr.pickChatLine('hurry', hs), true);
      const toast = document.getElementById('hurry-toast');
      if (toast) {
        toast.classList.add('show');
        clearTimeout(hurryHideTimer);
        hurryHideTimer = setTimeout(() => toast.classList.remove('show'), 3500);
      }
      // Repeat reminder if still waiting another 30s
      startIdleTimer();
    }, 30000);
  }

  // Find valid Chi sequence pairs for QQ Mahjong from upstream discard
  function findChiOption(hand, tile) {
    if (tile >= 27) return null;
    const r = E.tileRank(tile);
    const has = (t) => hand.includes(t);
    if (r >= 3 && has(tile - 2) && has(tile - 1)) return [tile - 2, tile - 1];
    if (r >= 2 && r <= 8 && has(tile - 1) && has(tile + 1)) return [tile - 1, tile + 1];
    if (r <= 7 && has(tile + 1) && has(tile + 2)) return [tile + 1, tile + 2];
    return null;
  }


  // ===================== STAGE SCALING =====================
  function fitStage() {
    const shell = document.getElementById('app-shell');
    const stage = document.getElementById('stage');
    const forced = document.body.classList.contains('force-landscape');
    const vv = window.visualViewport;
    const rawW = vv ? vv.width : window.innerWidth;
    const rawH = vv ? vv.height : window.innerHeight;
    const vw = forced ? rawH : rawW;
    const vh = forced ? rawW : rawH;

    shell.style.width = vw + 'px';
    shell.style.height = vh + 'px';

    const scale = Math.min(vw / 1280, vh / 720);
    stage.style.transform = `translate(-50%, -50%) scale(${scale})`;
  }
  window.addEventListener('resize', fitStage);
  window.addEventListener('orientationchange', () => setTimeout(fitStage, 120));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', fitStage);

  // ===================== LOBBY & MODE INTRO =====================
  function refreshLobby() {
    document.getElementById('lobby-coins').textContent = profile.coins.toLocaleString();
    const today = new Date().toISOString().slice(0, 10);
    const needRelief = profile.coins < 100 && profile.lastReliefDate !== today;
    document.getElementById('btn-relief').style.display = needRelief ? 'inline-block' : 'none';
    document.getElementById('btn-resume-game').style.display = hasSavedGame() ? 'inline-block' : 'none';

    const m = getModeInfo(cfg.mode);
    document.getElementById('opt-swap-wrap').style.display = m.allowSwapThree ? 'flex' : 'none';
    const capEl = document.getElementById('opt-cap');
    if (capEl && capEl.parentElement) capEl.parentElement.style.display = (cfg.mode === 'paohuzi') ? 'none' : 'flex';
    document.querySelectorAll('.mode-card').forEach(c => c.classList.toggle('selected', c.dataset.mode === cfg.mode));
  }

  function renderIntroHTML(modeId) {
    const m = getModeInfo(modeId);
    return `
      <div style="font-size:13px;font-weight:700;color:#748F7E;margin-bottom:12px;">${m.tagline}</div>
      <div class="intro-block">
        <strong>① 牌庫與開局節奏</strong>
        ${m.intro.deck}
      </div>
      <div class="intro-block">
        <strong>② 核心胡牌與特色番型</strong>
        ${m.intro.win}
      </div>
      <div class="intro-block tip">
        <strong>③ 實戰小貼士</strong>
        ${m.intro.tip}
      </div>
    `;
  }

  function showModeIntroModal(modeId) {
    const m = getModeInfo(modeId);
    document.getElementById('intro-modal-title').textContent = `${m.name} · 玩法講解`;
    document.getElementById('intro-modal-content').innerHTML = renderIntroHTML(modeId);
    openModal('modal-mode-intro');
  }

  function showRulesModal() {
    const modeId = state ? state.mode : cfg.mode;
    const m = getModeInfo(modeId);
    document.getElementById('rules-modal-title').textContent = `${m.name} · 規則說明`;
    document.getElementById('rules-modal-body').innerHTML = renderIntroHTML(modeId);
    openModal('modal-rules');
  }

  function showScreen(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(id).classList.add('active');
  }

  function openModal(id) { document.getElementById(id).classList.add('show'); }
  function closeModal(id) { document.getElementById(id).classList.remove('show'); }

  // ===================== GAME STATE CREATION =====================
  function startNewRound() {
    clearTimeout(aiTimer);
    if (cfg.mode === 'paohuzi' && window.PhzGame) {
      state = null;
      window.PhzGame.startNewRound(profile.phzNextDealer);
      return;
    }
    clearIdleTimer();
    AudioMgr.unlock();
    if (profile.coins < 100) {
      profile.coins += 2000;
      profile.lastReliefDate = new Date().toISOString().slice(0, 10);
      saveProfile();
    }

    const modeInfo = getModeInfo(cfg.mode);
    const roomInfo = ROOMS[cfg.room];
    const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
    const deck = E.createShuffledDeck(seed, cfg.mode);
    const dealer = (profile.roundNo - 1) % 4;

    const players = SEAT_META.map((m, id) => ({
      id,
      name: m.name,
      avt: m.avt,
      score: id === 0 ? profile.coins : Math.max(5000, roomInfo.base * 20),
      startScore: id === 0 ? profile.coins : Math.max(5000, roomInfo.base * 20),
      hand: [],
      melds: [],
      river: [],
      voidSuit: null,
      hasWon: false,
      winInfo: null
    }));

    for (let p = 0; p < 4; p++) {
      players[p].hand = E.sortHand(deck.splice(0, 13), null);
    }
    players[dealer].hand.push(deck.shift());

    let startPhase = 'PLAY_LOOP';
    if (modeInfo.allowSwapThree && cfg.swapThree) startPhase = 'SWAP_THREE';
    else if (modeInfo.requireVoid) startPhase = 'CHOOSE_VOID';

    state = {
      seed,
      mode: cfg.mode,
      roundNo: profile.roundNo,
      room: cfg.room,
      baseScore: roomInfo.base,
      capMult: cfg.capMult,
      swapThree: modeInfo.allowSwapThree && cfg.swapThree,
      dealer,
      turn: dealer,
      wall: deck,
      players,
      phase: startPhase,
      justDrew: true,
      isFirstTurn: true,
      isGangKai: false,
      lastDiscard: null,
      pendingPlayerActions: null,
      horses: [],
      ledger: []
    };

    selectedIdx = -1;
    swapSelected = [];
    document.getElementById('banner-swap').classList.remove('show');
    document.getElementById('banner-void').classList.remove('show');
    closeModal('modal-mode-intro');
    closeModal('modal-settle');
    AudioMgr.play('shuffle');
    showScreen('screen-game');
    saveGameState();
    renderAll();

    const greetSeat = 1 + Math.floor(Math.random() * 3);
    setTimeout(() => showChatBubble(greetSeat, AudioMgr.pickChatLine('start', greetSeat)), 450);
    if (state.phase === 'SWAP_THREE') showSwapBanner();
    else if (state.phase === 'CHOOSE_VOID') showVoidBanner();
    else {
      if (state.turn === 0) checkPlayerSelfActions();
      else scheduleAITurn();
    }
  }

  function resumeSavedRound() {
    try {
      const parsed = JSON.parse(localStorage.getItem(SAVE_KEY));
      if (!parsed || !parsed.state) return startNewRound();
      cfg = Object.assign(cfg, parsed.cfg || {});
      state = parsed.state;
      if (!state.mode) state.mode = 'sichuan';
      if (!state.horses) state.horses = [];
      AudioMgr.unlock();
      showScreen('screen-game');
      renderAll();
      const greetSeat = 1 + Math.floor(Math.random() * 3);
    setTimeout(() => showChatBubble(greetSeat, AudioMgr.pickChatLine('start', greetSeat)), 450);
    if (state.phase === 'SWAP_THREE') showSwapBanner();
      else if (state.phase === 'CHOOSE_VOID') showVoidBanner();
      else if (state.phase === 'PLAY_LOOP') {
        if (state.pendingPlayerActions) renderActionBar(state.pendingPlayerActions);
        else if (state.turn === 0) checkPlayerSelfActions();
        else scheduleAITurn();
      }
    } catch (e) {
      startNewRound();
    }
  }

  function getVisibleCounts(seatId) {
    const c = new Int8Array(34);
    const me = state.players[seatId];
    for (const t of me.hand) c[t]++;
    for (const p of state.players) {
      for (const r of p.river) c[r]++;
      for (const m of p.melds) c[m.tile] += (m.type === 'peng' ? 3 : 4);
    }
    return c;
  }

  // ===================== PHASE: SWAP THREE =====================
  function showSwapBanner() {
    document.getElementById('banner-swap').classList.add('show');
    document.getElementById('banner-void').classList.remove('show');
    updateSwapUI();
  }

  function updateSwapUI() {
    document.getElementById('swap-count').textContent = String(swapSelected.length);
    document.getElementById('btn-swap-confirm').disabled = (swapSelected.length !== 3);
  }

  function toggleSwapTile(idx) {
    const pos = swapSelected.indexOf(idx);
    if (pos >= 0) {
      swapSelected.splice(pos, 1);
    } else {
      const suit = E.tileSuit(state.players[0].hand[idx]);
      if (swapSelected.length > 0 && E.tileSuit(state.players[0].hand[swapSelected[0]]) !== suit) {
        swapSelected = [idx];
      } else if (swapSelected.length < 3) {
        swapSelected.push(idx);
      }
    }
    AudioMgr.play('click', 0.6);
    updateSwapUI();
    renderHands();
  }

  function autoSelectSwap() {
    const hand = state.players[0].hand;
    const picked = E.autoPickSwapThree(hand);
    swapSelected = [];
    const used = new Set();
    for (const t of picked) {
      for (let i = 0; i < hand.length; i++) {
        if (!used.has(i) && hand[i] === t) { used.add(i); swapSelected.push(i); break; }
      }
    }
    AudioMgr.play('click', 0.6);
    updateSwapUI();
    renderHands();
  }

  function confirmSwapThree() {
    if (swapSelected.length !== 3) return;
    const p0 = state.players[0];
    const picks = [[], [], [], []];

    swapSelected.sort((a, b) => b - a);
    for (const idx of swapSelected) picks[0].push(p0.hand.splice(idx, 1)[0]);

    for (let s = 1; s < 4; s++) {
      const aiPicks = E.autoPickSwapThree(state.players[s].hand);
      picks[s] = aiPicks;
      for (const t of aiPicks) {
        const k = state.players[s].hand.indexOf(t);
        if (k >= 0) state.players[s].hand.splice(k, 1);
      }
    }

    for (let s = 0; s < 4; s++) {
      const incoming = picks[(s + 3) % 4];
      state.players[s].hand = E.sortHand(state.players[s].hand.concat(incoming), null);
    }

    swapSelected = [];
    document.getElementById('banner-swap').classList.remove('show');
    AudioMgr.play('shuffle');
    state.phase = 'CHOOSE_VOID';
    saveGameState();
    renderAll();
    showVoidBanner();
  }

  // ===================== PHASE: CHOOSE VOID =====================
  function showVoidBanner() {
    const rec = E.recommendVoidSuit(state.players[0].hand);
    for (let s = 0; s < 3; s++) {
      const btn = document.querySelector(`.void-btn[data-suit="${s}"]`);
      btn.classList.toggle('recommended', s === rec);
      document.getElementById(`rec-${s}`).textContent = (s === rec) ? '推薦' : '';
    }
    document.getElementById('banner-void').classList.add('show');
  }

  function confirmVoidSuit(suit) {
    state.players[0].voidSuit = suit;
    for (let s = 1; s < 4; s++) {
      state.players[s].voidSuit = E.recommendVoidSuit(state.players[s].hand);
    }
    for (let s = 0; s < 4; s++) {
      state.players[s].hand = E.sortHand(state.players[s].hand, state.players[s].voidSuit);
    }
    document.getElementById('banner-void').classList.remove('show');
    AudioMgr.play('click');
    state.phase = 'PLAY_LOOP';
    saveGameState();
    renderAll();

    if (state.turn === 0) checkPlayerSelfActions();
    else scheduleAITurn();
  }

  // ===================== CORE PLAY LOOP =====================
  function nextActiveSeat(fromSeat) {
    for (let step = 1; step <= 4; step++) {
      const s = (fromSeat + step) % 4;
      if (!state.players[s].hasWon) return s;
    }
    return -1;
  }

  function activePlayersCount() {
    return state.players.filter(p => !p.hasWon).length;
  }

  function shouldEndAfterHu() {
    const modeInfo = getModeInfo(state.mode);
    if (!modeInfo.bloodBattle) return true; // QQ & Guangdong: 一胡即結
    return activePlayersCount() <= 1 || state.wall.length === 0;
  }

  function startTurnDraw(seat) {
    if (activePlayersCount() <= 1 || state.wall.length === 0) {
      finishRound();
      return;
    }
    state.turn = seat;
    const p = state.players[seat];
    if (seat === 0) AI.assistPlayerDraw(p, state.wall, state.mode);
    const drawn = state.wall.shift();
    p.hand.push(drawn);
    state.justDrew = true;
    state.pendingPlayerActions = null;
    AudioMgr.play('draw', 0.7);
    saveGameState();
    renderAll();

    if (seat === 0) { checkPlayerSelfActions(); startIdleTimer(); }
    else { clearIdleTimer(); scheduleAITurn(); }
  }

  function getSelfGangOptions(player) {
    const opts = [];
    const counts = E.toCounts(player.hand);
    const maxTypes = getModeInfo(state.mode).deckTypes;
    for (let t = 0; t < maxTypes; t++) {
      if (counts[t] === 4 && (player.voidSuit === null || E.tileSuit(t) !== player.voidSuit)) {
        opts.push({ type: 'angang', tile: t });
      }
    }
    for (const m of player.melds) {
      if (m.type === 'peng' && counts[m.tile] >= 1) {
        opts.push({ type: 'bugang', tile: m.tile });
      }
    }
    return opts;
  }

  function checkPlayerSelfActions() {
    const p0 = state.players[0];
    const actions = [];
    if (E.canHu(p0.hand, p0.melds, p0.voidSuit, state.mode)) {
      actions.push({ type: 'zimo', label: '自摸', primary: true });
    }
    const gangs = getSelfGangOptions(p0);
    if (gangs.length > 0 && state.wall.length > 0) {
      actions.push({ type: 'selfgang', label: '槓', gangOpt: gangs[0], primary: actions.length === 0 });
    }
    if (actions.length > 0) {
      actions.push({ type: 'pass_self', label: '過', pass: true });
      state.pendingPlayerActions = actions;
      renderActionBar(actions);
    } else {
      renderActionBar([]);
    }
  }

  function executeDiscard(seat, tileIdx) {
    const p = state.players[seat];
    const tile = p.hand.splice(tileIdx, 1)[0];
    p.hand = E.sortHand(p.hand, p.voidSuit);
    p.river.push(tile);
    state.lastDiscard = { seat, tile };
    state.justDrew = false;
    state.isGangKai = false;
    if (seat === state.dealer) state.isFirstTurn = false;
    selectedIdx = -1;
    currentHint = null;
    hideHintBanner();
    hideTingBubble();
    renderActionBar([]);
    AudioMgr.play('discard', 0.9);
    AudioMgr.speakTile(tile, seat);
    if (seat > 0 && Math.random() < 0.14) {
      setTimeout(() => showChatBubble(seat, AudioMgr.pickChatLine('chatter', seat), false), 420);
    }
    AudioMgr.vibrate(14);
    saveGameState();
    renderAll();

    checkResponsesToDiscard(seat, tile);
  }

  function checkResponsesToDiscard(fromSeat, tile) {
    const huSeats = [];
    let gangSeat = -1;
    let pengSeat = -1;

    for (let step = 1; step <= 3; step++) {
      const s = (fromSeat + step) % 4;
      const p = state.players[s];
      if (p.hasWon) continue;

      if (E.canHu(p.hand.concat([tile]), p.melds, p.voidSuit, state.mode)) {
        huSeats.push(s);
      }
      const cnt = p.hand.filter(x => x === tile).length;
      const notVoid = (p.voidSuit === null || E.tileSuit(tile) !== p.voidSuit);
      if (cnt === 3 && notVoid && state.wall.length > 0 && gangSeat < 0) gangSeat = s;
      if (cnt >= 2 && notVoid && pengSeat < 0) pengSeat = s;
    }

    const playerOpts = [];
    if (huSeats.includes(0)) playerOpts.push({ type: 'hu', label: '胡', tile, fromSeat, primary: true });
    if (gangSeat === 0) playerOpts.push({ type: 'minggang', label: '槓', tile, fromSeat, primary: playerOpts.length === 0 });
    if (pengSeat === 0) playerOpts.push({ type: 'peng', label: '碰', tile, fromSeat, primary: playerOpts.length === 0 });
    if (state.mode === 'qq' && fromSeat === 3 && !state.players[0].hasWon) {
      const chiPair = findChiOption(state.players[0].hand, tile);
      if (chiPair) playerOpts.push({ type: 'chi', label: '吃', tile, fromSeat, chiPair, primary: playerOpts.length === 0 });
    }

    if (playerOpts.length > 0) {
      playerOpts.push({
        type: 'pass_resp', label: '過', tile, fromSeat, pass: true,
        otherHuSeats: huSeats.filter(x => x !== 0),
        otherGang: gangSeat > 0 ? gangSeat : -1,
        otherPeng: pengSeat > 0 ? pengSeat : -1
      });
      state.pendingPlayerActions = playerOpts;
      renderActionBar(playerOpts);
      startIdleTimer();
      return;
    }

    resolveAIResponses(fromSeat, tile, huSeats, gangSeat, pengSeat);
  }

  function resolveAIResponses(fromSeat, tile, huSeats, gangSeat, pengSeat) {
    const diff = ROOMS[state.room].ai;
    if (huSeats.length > 0) {
      for (const s of huSeats) executeHu(s, tile, fromSeat, false);
      if (shouldEndAfterHu()) {
        aiTimer = setTimeout(finishRound, 1100);
      } else {
        const nextS = nextActiveSeat(huSeats[huSeats.length - 1]);
        aiTimer = setTimeout(() => startTurnDraw(nextS), 900);
      }
      return;
    }

    if (gangSeat > 0 && AI.decideGang(state.players[gangSeat], tile, diff)) {
      executeMingGang(gangSeat, tile, fromSeat);
      return;
    }

    if (pengSeat > 0 && AI.decidePeng(state.players[pengSeat], tile, diff)) {
      executePeng(pengSeat, tile, fromSeat);
      return;
    }

    const nextS = nextActiveSeat(fromSeat);
    aiTimer = setTimeout(() => startTurnDraw(nextS), Math.round(280 / cfg.speed));
  }

  // ===================== ACTIONS: PENG / GANG / HU =====================
  function executeChi(seat, tile, fromSeat, pair) {
    const p = state.players[seat];
    state.players[fromSeat].river.pop();
    for (const pt of pair) {
      const idx = p.hand.indexOf(pt);
      if (idx >= 0) p.hand.splice(idx, 1);
    }
    const seq = [pair[0], pair[1], tile].sort((a, b) => a - b);
    p.melds.push({ type: 'chi', tile: seq[0], tiles: seq, from: fromSeat });
    state.turn = seat;
    state.justDrew = false;
    state.lastDiscard = null;
    state.pendingPlayerActions = null;

    AudioMgr.play('peng');
    AudioMgr.speak('chi', seat);
    saveGameState();
    renderAll();
    if (seat === 0) startIdleTimer();
  }

  function executePeng(seat, tile, fromSeat) {
    const p = state.players[seat];
    state.players[fromSeat].river.pop();
    let rem = 2;
    for (let i = p.hand.length - 1; i >= 0 && rem > 0; i--) {
      if (p.hand[i] === tile) { p.hand.splice(i, 1); rem--; }
    }
    p.melds.push({ type: 'peng', tile, from: fromSeat });
    state.turn = seat;
    state.justDrew = false;
    state.lastDiscard = null;
    state.pendingPlayerActions = null;

    AudioMgr.play('peng');
    if (seat > 0 && Math.random() < 0.45) showChatBubble(seat, AudioMgr.pickChatLine('action', seat));
    else AudioMgr.speak('peng', seat);
    showStamp(seat, 'peng');
    saveGameState();
    renderAll();

    if (seat !== 0) scheduleAITurn();
    else startIdleTimer();
  }

  function executeMingGang(seat, tile, fromSeat) {
    const p = state.players[seat];
    state.players[fromSeat].river.pop();
    let rem = 3;
    for (let i = p.hand.length - 1; i >= 0 && rem > 0; i--) {
      if (p.hand[i] === tile) { p.hand.splice(i, 1); rem--; }
    }
    p.melds.push({ type: 'minggang', tile, from: fromSeat });

    const pay = state.baseScore * 2;
    state.players[fromSeat].score -= pay;
    p.score += pay;
    if (seat === 0 || fromSeat === 0) syncProfileCoins();
    state.ledger.push(`明槓結分：${state.players[fromSeat].name} 付給 ${p.name} ${pay} 金幣`);
    showFloatScore(seat, +pay);
    showFloatScore(fromSeat, -pay);

    AudioMgr.play('gang');
    AudioMgr.speak('gang', seat);
    showStamp(seat, 'gang');
    state.isGangKai = true;
    state.lastDiscard = null;
    state.pendingPlayerActions = null;
    saveGameState();
    renderAll();

    aiTimer = setTimeout(() => startTurnDraw(seat), Math.round(260 / cfg.speed));
  }

  function executeSelfGang(seat, opt) {
    const p = state.players[seat];
    if (opt.type === 'angang') {
      let rem = 4;
      for (let i = p.hand.length - 1; i >= 0 && rem > 0; i--) {
        if (p.hand[i] === opt.tile) { p.hand.splice(i, 1); rem--; }
      }
      p.melds.push({ type: 'angang', tile: opt.tile });
    } else {
      const idx = p.hand.indexOf(opt.tile);
      if (idx >= 0) p.hand.splice(idx, 1);
      const m = p.melds.find(x => x.type === 'peng' && x.tile === opt.tile);
      if (m) m.type = 'bugang';
    }

    const unit = opt.type === 'angang' ? state.baseScore * 2 : state.baseScore;
    let gained = 0;
    for (const o of state.players) {
      if (o.id === seat || o.hasWon) continue;
      o.score -= unit;
      p.score += unit;
      gained += unit;
      showFloatScore(o.id, -unit);
    }
    if (gained > 0) {
      showFloatScore(seat, +gained);
      state.ledger.push(`${opt.type === 'angang' ? '暗槓結分' : '補槓結分'}：${p.name} 獲得 ${gained} 金幣`);
    }
    syncProfileCoins();

    AudioMgr.play('gang');
    AudioMgr.speak('gang', seat);
    showStamp(seat, 'gang');
    state.isGangKai = true;
    state.pendingPlayerActions = null;
    saveGameState();
    renderAll();

    aiTimer = setTimeout(() => startTurnDraw(seat), Math.round(260 / cfg.speed));
  }

  function executeHu(seat, winTile, fromSeat, isZimo) {
    const p = state.players[seat];
    if (!isZimo) {
      p.hand.push(winTile);
      if (state.players[fromSeat].river[state.players[fromSeat].river.length - 1] === winTile) {
        state.players[fromSeat].river.pop();
      }
    }
    const ev = E.evaluateHand(p.hand, p.melds, p.voidSuit, {
      mode: state.mode,
      isZimo,
      isGangKai: isZimo && state.isGangKai,
      isTianHu: isZimo && state.isFirstTurn && seat === state.dealer,
      capMult: state.capMult
    });

    // Guangdong Buy-Horse (買馬) bonus
    let horseBonus = 1;
    const modeInfo = getModeInfo(state.mode);
    if (modeInfo.buyHorseCount > 0 && state.horses.length === 0) {
      state.horses = E.drawGuangdongHorses(state.wall, modeInfo.buyHorseCount);
      const hits = state.horses.filter(h => h.hit).length;
      horseBonus = 1 + hits;
      if (hits > 0) {
        state.ledger.push(`廣東買馬：翻出 ${state.horses.map(h => E.tileLabel(h.tile)).join('、')}，中 ${hits} 匹馬（結算 ×${horseBonus}）`);
      } else if (state.horses.length > 0) {
        state.ledger.push(`廣東買馬：翻出 ${state.horses.map(h => E.tileLabel(h.tile)).join('、')}（未中馬）`);
      }
    } else if (modeInfo.buyHorseCount > 0 && state.horses.length > 0) {
      horseBonus = 1 + state.horses.filter(h => h.hit).length;
    }

    const unit = state.baseScore * (ev ? ev.mult : 1) * horseBonus;
    let totalGain = 0;
    if (isZimo) {
      for (const o of state.players) {
        if (o.id === seat || o.hasWon) continue;
        o.score -= unit;
        p.score += unit;
        totalGain += unit;
        showFloatScore(o.id, -unit);
      }
    } else {
      state.players[fromSeat].score -= unit;
      p.score += unit;
      totalGain = unit;
      showFloatScore(fromSeat, -unit);
    }
    showFloatScore(seat, +totalGain);
    syncProfileCoins();

    p.hasWon = true;
    p.winInfo = { tile: winTile, isZimo, ev, gain: totalGain };
    const labelStr = ev ? ev.labels.join(' · ') : '平胡';
    state.ledger.push(`${p.name} ${isZimo ? '自摸' : '胡牌'}【${labelStr}】（${ev ? ev.fan : 0}番 +${totalGain}）`);

    AudioMgr.play('hu');
    AudioMgr.speak(isZimo ? 'zimo' : 'hu', seat);
    setTimeout(() => showChatBubble(seat, AudioMgr.pickChatLine('win', seat)), 520);
    showStamp(seat, isZimo ? 'zimo' : 'hu');
    spawnCelebrationParticles();
    state.pendingPlayerActions = null;
    saveGameState();
    renderAll();
  }

  function syncProfileCoins() {
    profile.coins = Math.max(0, state.players[0].score);
    saveProfile();
  }

  function scheduleAITurn() {
    clearTimeout(aiTimer);
    clearIdleTimer();
    if (!state || state.phase !== 'PLAY_LOOP') return;
    const seat = state.turn;
    const p = state.players[seat];
    if (p.hasWon) {
      startTurnDraw(nextActiveSeat(seat));
      return;
    }

    const diff = ROOMS[state.room].ai;
    const delay = AI.thinkDelay(diff, cfg.speed);

    aiTimer = setTimeout(() => {
      if (!state || state.phase !== 'PLAY_LOOP' || state.turn !== seat) return;

      if (state.justDrew && E.canHu(p.hand, p.melds, p.voidSuit, state.mode)) {
        const lastTile = p.hand[p.hand.length - 1];
        executeHu(seat, lastTile, seat, true);
        if (shouldEndAfterHu()) {
          aiTimer = setTimeout(finishRound, 1100);
        } else {
          const nextS = nextActiveSeat(seat);
          aiTimer = setTimeout(() => startTurnDraw(nextS), 900);
        }
        return;
      }

      if (state.justDrew && state.wall.length > 0) {
        const gangs = getSelfGangOptions(p);
        if (gangs.length > 0 && AI.decideGang(p, gangs[0].tile, diff)) {
          executeSelfGang(seat, gangs[0]);
          return;
        }
      }

      const tileToDrop = AI.chooseDiscard(p, {
        mode: state.mode,
        wall: state.wall,
        players: state.players,
        getVisibleCounts
      }, diff);
      let idx = p.hand.lastIndexOf(tileToDrop);
      if (idx < 0) idx = p.hand.length - 1;
      executeDiscard(seat, idx);
    }, delay);
  }

  // ===================== END OF ROUND SETTLEMENT =====================
  function finishRound() {
    clearTimeout(aiTimer);
    clearIdleTimer();
    if (!state || state.phase === 'SETTLE') return;

    const modeInfo = getModeInfo(state.mode);
    if (state.wall.length === 0 && activePlayersCount() > 1) {
      if (modeInfo.requireVoid) {
        const evts = E.settleExhaustiveDraw(state.players, state.baseScore, state.capMult);
        for (const e of evts) state.ledger.push(`${e.type}：${e.desc}（${e.amount}）`);
      } else {
        state.ledger.push('牌牆摸空流局（荒莊）。');
      }
      AudioMgr.play('exhaust');
    } else {
      AudioMgr.play('win');
    }

    syncProfileCoins();
    state.phase = 'SETTLE';
    profile.roundNo += 1;
    saveProfile();
    saveGameState();

    renderSettlementModal();
    openModal('modal-settle');
  }

  function renderSettlementModal() {
    const modeInfo = getModeInfo(state.mode);
    const p0Delta = state.players[0].score - state.players[0].startScore;
    document.getElementById('settle-title').textContent =
      `${modeInfo.shortName} · 第 ${state.roundNo} 局結算（${p0Delta >= 0 ? '滿載而歸' : '輕鬆再戰'}）`;

    // Guangdong Buy-Horse visual display
    const horseEl = document.getElementById('settle-horses');
    if (state.horses && state.horses.length > 0) {
      let hh = '<div class="horse-box"><strong style="font-size:14px;">廣東買馬</strong>';
      for (const h of state.horses) {
        hh += `<div class="horse-tile-wrap">
          <div class="tile tile-mini" style="width:38px;height:52px;">
            <img class="t-blank" src="TILE_B01_hand_front.png" />
            <img class="t-face" style="left:11%;top:23%;width:65%;height:66%;" src="${E.tileFacePath(h.tile)}" />
          </div>
          <span class="${h.hit ? 'horse-hit' : 'horse-miss'}">${E.tileLabel(h.tile)} ${h.hit ? '中馬!' : '未中'}</span>
        </div>`;
      }
      hh += '</div>';
      horseEl.innerHTML = hh;
    } else {
      horseEl.innerHTML = '';
    }

    const listEl = document.getElementById('settle-players');
    listEl.innerHTML = '';
    for (const p of state.players) {
      const delta = p.score - p.startScore;
      const sign = delta >= 0 ? '+' : '';
      const winTag = p.hasWon && p.winInfo ? p.winInfo.ev.labels.join('·') : '未胡';
      listEl.innerHTML += `
        <div class="settle-row ${p.id === 0 ? 'me' : ''}">
          <div class="settle-left">
            <img src="${p.avt}" />
            <div>
              <div style="font-weight:800;">${p.name}</div>
              <div style="font-size:12px;color:#748F7E;">${winTag} · 當前 ${p.score.toLocaleString()}</div>
            </div>
          </div>
          <div class="settle-delta ${delta >= 0 ? 'pos' : 'neg'}">${sign}${delta.toLocaleString()}</div>
        </div>`;
    }

    const ledEl = document.getElementById('settle-ledger');
    ledEl.innerHTML = state.ledger.length
      ? state.ledger.map(l => `<div>· ${l}</div>`).join('')
      : '<div>· 本局平穩流局，無額外賠付。</div>';
  }

  // ===================== RENDERING =====================
  function renderAll() {
    if (!state) return;
    const modeInfo = getModeInfo(state.mode);
    document.getElementById('hud-wall').textContent = String(state.wall.length);
    document.getElementById('compass-rem').textContent = String(state.wall.length);
    document.getElementById('hud-round').textContent = `${modeInfo.shortName} · 第 ${state.roundNo} 局 · ${ROOMS[state.room].name}`;

    for (let s = 0; s < 4; s++) {
      const p = state.players[s];
      document.getElementById(`cdir-${s}`).classList.toggle('active', state.turn === s && state.phase === 'PLAY_LOOP');
      const card = document.getElementById(`pcard-${s}`);
      card.classList.toggle('active-turn', state.turn === s && state.phase === 'PLAY_LOOP');
      card.classList.toggle('is-dealer', state.dealer === s);
      card.classList.toggle('has-won', p.hasWon);
      document.getElementById(`pchips-${s}`).textContent = p.score.toLocaleString();
      const vImg = document.getElementById(`pvoid-${s}`);
      if (p.voidSuit !== null) {
        vImg.src = VOID_ICONS[p.voidSuit];
        vImg.classList.add('show');
      } else {
        vImg.classList.remove('show');
      }
    }

    updateDiscardHint();
    renderHands();
    renderRivers();
  }

  function hideHintBanner() {
    const el = document.getElementById('hint-banner');
    if (el) el.classList.remove('show');
  }

  function updateDiscardHint() {
    const banner = document.getElementById('hint-banner');
    if (!banner) return;
    const p0 = state && state.players[0];
    const canDiscardNow = state && state.phase === 'PLAY_LOOP' && state.turn === 0 && !p0.hasWon && (p0.hand.length % 3 === 2);
    if (!cfg.hintOn || !canDiscardNow) {
      currentHint = null;
      banner.classList.remove('show');
      return;
    }
    const adv = AI.suggestDiscard(p0, {
      mode: state.mode,
      capMult: state.capMult,
      wall: state.wall,
      players: state.players,
      getVisibleCounts
    });
    const idx = p0.hand.lastIndexOf(adv.tile);
    currentHint = { idx, tile: adv.tile, reason: adv.reason };
    banner.innerHTML = `<span>💡 建議打出 <span class="hb-tile">${E.tileLabel(adv.tile)}</span> · ${adv.reason}</span><button class="hb-btn" id="btn-hint-play">一鍵打出</button>`;
    banner.classList.add('show');
    const playBtn = document.getElementById('btn-hint-play');
    if (playBtn) {
      playBtn.onclick = (e) => {
        e.stopPropagation();
        if (currentHint && currentHint.idx >= 0 && state.phase === 'PLAY_LOOP' && state.turn === 0) {
          executeDiscard(0, currentHint.idx);
        }
      };
    }
  }

  function makeTileHTML(blankSrc, faceSrc, cls) {
    return `<div class="tile ${cls}"><img class="t-blank" src="${blankSrc}" />${faceSrc ? `<img class="t-face" src="${faceSrc}" />` : ''}</div>`;
  }

  function renderHands() {
    const p0 = state.players[0];
    const h0 = document.getElementById('hand-0');
    let html = '';

    if (p0.melds.length > 0) {
      html += '<div class="melds-group">';
      for (const m of p0.melds) {
        const seqTiles = (m.type === 'chi' && m.tiles) ? m.tiles : null;
        const cnt = seqTiles ? seqTiles.length : (m.type === 'peng' ? 3 : 4);
        html += '<div class="meld-set">';
        for (let k = 0; k < cnt; k++) {
          const isHidden = (m.type === 'angang' && k < 3);
          const faceTile = seqTiles ? seqTiles[k] : m.tile;
          html += makeTileHTML(
            isHidden ? 'TILE_B04_back.png' : 'TILE_B02_river_flat.png',
            isHidden ? '' : E.tileFacePath(faceTile),
            'tile-meld'
          );
        }
        html += '</div>';
      }
      html += '</div>';
    }

    html += '<div class="tiles-group">';
    const showGap = (state.phase === 'PLAY_LOOP' && state.turn === 0 && state.justDrew && p0.hand.length % 3 === 2);
    for (let i = 0; i < p0.hand.length; i++) {
      const t = p0.hand[i];
      const isVoid = (p0.voidSuit !== null && E.tileSuit(t) === p0.voidSuit);
      const isSug = (currentHint && currentHint.idx === i);
      const cls = [
        'tile-hand',
        (showGap && i === p0.hand.length - 1) ? 'drawn-gap' : '',
        (state.phase === 'PLAY_LOOP' && selectedIdx === i) ? 'selected' : '',
        (state.phase === 'SWAP_THREE' && swapSelected.includes(i)) ? 'swap-selected' : '',
        isVoid ? 'is-void' : '',
        isSug ? 'is-suggested' : ''
      ].filter(Boolean).join(' ');
      html += `<div class="tile ${cls}" data-idx="${i}">
        <img class="t-blank" src="TILE_B01_hand_front.png" />
        <img class="t-face" src="${E.tileFacePath(t)}" />
        ${isSug ? '<span class="tile-suggest-badge">薦</span>' : ''}
      </div>`;
    }
    html += '</div>';
    h0.innerHTML = html;

    h0.querySelectorAll('.tile-hand').forEach(el => {
      const idx = parseInt(el.dataset.idx, 10);
      el.addEventListener('pointerdown', (e) => { dragStartY = e.clientY; });
      el.addEventListener('pointerup', (e) => {
        if (state.phase === 'SWAP_THREE') { toggleSwapTile(idx); return; }
        if (state.phase !== 'PLAY_LOOP' || state.turn !== 0 || p0.hasWon) return;
        if (dragStartY !== null && dragStartY - e.clientY > 40) {
          executeDiscard(0, idx);
          dragStartY = null;
          return;
        }
        dragStartY = null;
        if (selectedIdx === idx) {
          executeDiscard(0, idx);
        } else {
          selectedIdx = idx;
          AudioMgr.play('click', 0.45);
          renderHands();
          renderRivers();
          updateTingBubbleForSelection(idx);
        }
      });
    });

    for (const s of [1, 2, 3]) {
      const p = state.players[s];
      const el = document.getElementById(`hand-${s}`);
      let oh = '';
      if (p.hasWon) {
        for (const t of p.hand) {
          oh += makeTileHTML('TILE_B02_river_flat.png', E.tileFacePath(t), 'tile-back-sm');
        }
      } else {
        const cls = s === 2 ? 'tile-back-sm' : 'tile-back-side';
        const src = s === 2 ? 'TILE_B04_back.png' : 'TILE_B03_side.png';
        for (let k = 0; k < p.hand.length; k++) oh += makeTileHTML(src, '', cls);
      }
      el.innerHTML = oh;
    }
  }

  function renderRivers() {
    const selTile = (state.phase === 'PLAY_LOOP' && selectedIdx >= 0 && state.players[0].hand[selectedIdx] !== undefined)
      ? state.players[0].hand[selectedIdx] : -1;

    for (let s = 0; s < 4; s++) {
      const rEl = document.getElementById(`river-${s}`);
      const riv = state.players[s].river;
      let rh = '';
      for (let i = 0; i < riv.length; i++) {
        const t = riv[i];
        const isLast = (state.lastDiscard && state.lastDiscard.seat === s && i === riv.length - 1);
        const hi = (selTile >= 0 && t === selTile) ? 'same-highlight' : '';
        rh += `<div class="tile tile-river ${hi}">
          <img class="t-blank" src="TILE_B02_river_flat.png" />
          <img class="t-face" src="${E.tileFacePath(t)}" />
          ${isLast ? '<img class="discard-cursor" src="FX_02_cursor.png" />' : ''}
        </div>`;
      }
      rEl.innerHTML = rh;
    }
  }

  function updateTingBubbleForSelection(idx) {
    const p0 = state.players[0];
    if (p0.hand.length % 3 !== 2) { hideTingBubble(); return; }
    const rem = p0.hand.slice();
    rem.splice(idx, 1);
    const waits = E.getWaitingTiles(rem, p0.melds, p0.voidSuit, state.capMult, state.mode);
    const bub = document.getElementById('ting-bubble');
    if (!waits || waits.length === 0) { hideTingBubble(); return; }
    const vis = getVisibleCounts(0);
    let html = '<span class="ting-title">聽牌提示</span>';
    for (const w of waits) {
      const left = Math.max(0, 4 - vis[w.tile]);
      html += `<div class="ting-item">
        <div class="tile tile-mini">
          <img class="t-blank" src="TILE_B01_hand_front.png" />
          <img class="t-face" src="${E.tileFacePath(w.tile)}" />
        </div>
        <span class="t-left">剩${left}張</span>
        <span class="t-fan">${w.fan}番</span>
      </div>`;
    }
    bub.innerHTML = html;
    bub.classList.add('show');
  }

  function hideTingBubble() {
    document.getElementById('ting-bubble').classList.remove('show');
  }

  function renderActionBar(actions) {
    const bar = document.getElementById('action-bar');
    bar.innerHTML = '';
    if (!actions || actions.length === 0) return;

    for (const act of actions) {
      const btn = document.createElement('button');
      btn.className = 'btn-act' + (act.primary ? ' primary' : '') + (act.pass ? ' pass' : '');
      btn.textContent = act.label;
      btn.addEventListener('click', () => handlePlayerAction(act));
      bar.appendChild(btn);
    }
  }

  function handlePlayerAction(act) {
    clearIdleTimer();
    AudioMgr.play('click', 0.7);
    renderActionBar([]);
    state.pendingPlayerActions = null;

    if (act.type === 'zimo') {
      const p0 = state.players[0];
      executeHu(0, p0.hand[p0.hand.length - 1], 0, true);
      if (shouldEndAfterHu()) aiTimer = setTimeout(finishRound, 1100);
      else aiTimer = setTimeout(() => startTurnDraw(nextActiveSeat(0)), 900);
    } else if (act.type === 'selfgang') {
      executeSelfGang(0, act.gangOpt);
    } else if (act.type === 'pass_self') {
      // Continue player's discard turn
    } else if (act.type === 'hu') {
      executeHu(0, act.tile, act.fromSeat, false);
      if (shouldEndAfterHu()) aiTimer = setTimeout(finishRound, 1100);
      else aiTimer = setTimeout(() => startTurnDraw(nextActiveSeat(0)), 900);
    } else if (act.type === 'minggang') {
      executeMingGang(0, act.tile, act.fromSeat);
    } else if (act.type === 'peng') {
      executePeng(0, act.tile, act.fromSeat);
    } else if (act.type === 'chi') {
      executeChi(0, act.tile, act.fromSeat, act.chiPair);
    } else if (act.type === 'pass_resp') {
      resolveAIResponses(act.fromSeat, act.tile, act.otherHuSeats || [], act.otherGang || -1, act.otherPeng || -1);
    }
  }

  // ===================== FX STAMPS & PARTICLES =====================

  const MJ_CHAT_POS = [
    { left: '34px',  bottom: '205px' },
    { right: '32px', top: '165px' },
    { left: '345px', top: '86px' },
    { left: '32px',  top: '165px' }
  ];

  function showChatBubble(seat, text, speakIt = true) {
    if (!text) return;
    const layer = document.getElementById('fx-layer');
    if (!layer) return;
    const old = layer.querySelector(`.chat-bubble[data-seat="${seat}"]`);
    if (old) old.remove();
    const div = document.createElement('div');
    div.className = 'chat-bubble';
    div.dataset.seat = String(seat);
    div.textContent = text;
    const pos = MJ_CHAT_POS[seat] || MJ_CHAT_POS[0];
    Object.assign(div.style, pos);
    layer.appendChild(div);
    if (speakIt) AudioMgr.speakChat(text, seat);
    setTimeout(() => div.remove(), 2950);
  }

  function showStamp(seat, kind) {
    const layer = document.getElementById('fx-layer');
    const img = document.createElement('img');
    img.className = 'fx-stamp';
    img.src = `FX_01_${kind}.png`;
    img.style.left = STAMP_POS[seat].x + 'px';
    img.style.top = STAMP_POS[seat].y + 'px';
    layer.appendChild(img);
    setTimeout(() => img.remove(), 860);
  }

  function showFloatScore(seat, delta) {
    const layer = document.getElementById('fx-layer');
    const div = document.createElement('div');
    div.className = 'fx-float-score ' + (delta >= 0 ? 'pos' : 'neg');
    div.textContent = (delta >= 0 ? '+' : '') + delta;
    div.style.left = STAMP_POS[seat].x + 'px';
    div.style.top = (STAMP_POS[seat].y - 54) + 'px';
    layer.appendChild(div);
    setTimeout(() => div.remove(), 1450);
  }

  function spawnCelebrationParticles() {
    const layer = document.getElementById('fx-layer');
    const imgs = [
      'FX_03_star.png',
      'FX_03_leaf.png',
      'FX_03_confetti.png'
    ];
    for (let i = 0; i < 18; i++) {
      const p = document.createElement('img');
      p.className = 'fx-particle';
      p.src = imgs[i % imgs.length];
      p.style.left = (120 + Math.random() * 1040) + 'px';
      p.style.top = (-20 - Math.random() * 80) + 'px';
      p.style.animationDelay = (Math.random() * 0.55) + 's';
      layer.appendChild(p);
      setTimeout(() => p.remove(), 3200);
    }
  }

  // ===================== EVENT BINDINGS =====================
  function bindEvents() {
    // Mode selection -> select mode AND immediately pop up the mode introduction card!
    document.querySelectorAll('.mode-card').forEach(card => {
      card.addEventListener('click', () => {
        AudioMgr.unlock(); AudioMgr.play('click', 0.6);
        cfg.mode = card.dataset.mode;
        refreshLobby();
        showModeIntroModal(cfg.mode);
      });
    });

    document.getElementById('btn-intro-close').addEventListener('click', () => closeModal('modal-mode-intro'));
    document.getElementById('btn-intro-play').addEventListener('click', () => startNewRound());

    document.querySelectorAll('.room-card').forEach(card => {
      card.addEventListener('click', () => {
        AudioMgr.unlock(); AudioMgr.play('click', 0.6);
        document.querySelectorAll('.room-card').forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        cfg.room = card.dataset.room;
      });
    });

    document.querySelectorAll('#opt-swap button').forEach(b => {
      b.addEventListener('click', () => {
        AudioMgr.play('click', 0.5);
        document.querySelectorAll('#opt-swap button').forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        cfg.swapThree = b.dataset.val === '1';
      });
    });
    document.querySelectorAll('#opt-cap button').forEach(b => {
      b.addEventListener('click', () => {
        AudioMgr.play('click', 0.5);
        document.querySelectorAll('#opt-cap button').forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        cfg.capMult = parseInt(b.dataset.val, 10);
      });
    });

    document.getElementById('btn-start-game').addEventListener('click', () => showModeIntroModal(cfg.mode));
    document.getElementById('btn-resume-game').addEventListener('click', resumeSavedRound);
    document.getElementById('btn-relief').addEventListener('click', () => {
      AudioMgr.play('win', 0.6);
      profile.coins += 2000;
      profile.lastReliefDate = new Date().toISOString().slice(0, 10);
      saveProfile();
      refreshLobby();
    });
    document.getElementById('lobby-btn-rules').addEventListener('click', showRulesModal);
    document.getElementById('lobby-btn-settings').addEventListener('click', () => openModal('modal-settings'));

    const mjMenu = document.getElementById('mj-chat-menu');
    AudioMgr.getPlayerPresets().forEach(txt => {
      const b = document.createElement('button');
      b.textContent = txt;
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        mjMenu.classList.remove('show');
        showChatBubble(0, txt, true);
      });
      mjMenu.appendChild(b);
    });
    document.getElementById('btn-chat').addEventListener('click', (ev) => {
      ev.stopPropagation();
      AudioMgr.play('click', 0.5);
      mjMenu.classList.toggle('show');
    });
    document.getElementById('screen-game').addEventListener('click', () => mjMenu.classList.remove('show'));
    document.getElementById('btn-hint').addEventListener('click', (e) => {
      AudioMgr.play('click', 0.5);
      cfg.hintOn = !cfg.hintOn;
      e.currentTarget.classList.toggle('hint-on', cfg.hintOn);
      e.currentTarget.classList.toggle('hint-off', !cfg.hintOn);
      e.currentTarget.textContent = cfg.hintOn ? '💡 建議' : '建議關';
      if (state) { updateDiscardHint(); renderHands(); }
    });
    document.getElementById('btn-speed').addEventListener('click', (e) => {
      AudioMgr.play('click', 0.5);
      cfg.speed = cfg.speed === 1 ? 1.5 : 1;
      e.currentTarget.textContent = cfg.speed + 'x';
      e.currentTarget.classList.toggle('speed-fast', cfg.speed > 1);
    });
    document.getElementById('btn-sound').addEventListener('click', (e) => {
      const on = AudioMgr.toggleMuteAll();
      e.currentTarget.style.opacity = on ? '1' : '0.45';
      document.getElementById('chk-bgm').checked = on;
      document.getElementById('chk-sfx').checked = on;
      document.getElementById('chk-voice').checked = on;
    });
    document.getElementById('btn-settings').addEventListener('click', () => openModal('modal-settings'));
    document.getElementById('btn-menu').addEventListener('click', showRulesModal);

    document.getElementById('btn-swap-auto').addEventListener('click', autoSelectSwap);
    document.getElementById('btn-swap-confirm').addEventListener('click', confirmSwapThree);
    document.querySelectorAll('.void-btn').forEach(btn => {
      btn.addEventListener('click', () => confirmVoidSuit(parseInt(btn.dataset.suit, 10)));
    });

    document.getElementById('screen-game').addEventListener('click', (e) => {
      if (!e.target.closest('.tile-hand') && !e.target.closest('#ting-bubble') && selectedIdx >= 0) {
        selectedIdx = -1;
        hideTingBubble();
        renderHands();
        renderRivers();
      }
    });

    document.querySelectorAll('.lf-modal-close').forEach(b => {
      b.addEventListener('click', () => closeModal(b.dataset.close));
    });
    document.getElementById('chk-bgm').addEventListener('change', e => AudioMgr.setBgm(e.target.checked));
    document.getElementById('chk-sfx').addEventListener('change', e => AudioMgr.setSfx(e.target.checked));
    document.getElementById('chk-voice').addEventListener('change', e => AudioMgr.setVoice(e.target.checked));
    document.getElementById('chk-vib').addEventListener('change', e => AudioMgr.setVibrate(e.target.checked));

    document.getElementById('btn-next-round').addEventListener('click', startNewRound);
    document.getElementById('btn-back-lobby').addEventListener('click', () => {
      closeModal('modal-settle');
      refreshLobby();
      showScreen('screen-lobby');
    });
    document.getElementById('btn-restart-round').addEventListener('click', () => {
      closeModal('modal-settings');
      startNewRound();
    });
    document.getElementById('btn-exit-lobby').addEventListener('click', () => {
      clearTimeout(aiTimer);
      if (window.PhzGame) window.PhzGame.stop();
    clearIdleTimer();
      closeModal('modal-settings');
      refreshLobby();
      showScreen('screen-lobby');
    });

    document.getElementById('btn-force-landscape').addEventListener('click', () => {
      document.body.classList.toggle('force-landscape');
      fitStage();
    });
  }

  if (window.PhzGame) {
    window.PhzGame.init({
      getCfg: () => cfg,
      getProfile: () => profile,
      saveProfile,
      showScreen,
      openModal,
      closeModal,
      refreshLobby,
      showRulesModal
    });
  }
  fitStage();
  bindEvents();
  refreshLobby();
})();
