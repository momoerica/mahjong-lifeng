/**
 * 《麗風麻將》音頻與四家角色人聲報牌管理模組
 * 支援：輕柔鋼琴循環配樂、搓牌音效、四家不同聲線報牌（一萬～九條/東南西北中發白）及碰/吃/槓/胡/自摸/快一點配音
 */
(function (global) {
  'use strict';


  const CHAT_LINES = {
    start: {
      1: ['喵～今天手氣不錯，大家手下留情呀！', '剛曬完太陽來搓兩把，贏了請吃小魚乾！'],
      2: ['來來來，茶剛泡好，邊喝邊打最放鬆～', '今天感覺牌路很順，大家加油喔！'],
      3: ['老規矩，穩紮穩打，大家開心最重要。', '來囉，看看這局誰先聽牌！']
    },
    action: {
      1: ['這張剛好湊一對，先收下囉！', '嘿嘿，這下可被我抓到了！'],
      2: ['謝謝這張牌呀，剛剛好用得上～', '這步走得不錯吧！'],
      3: ['好牌不等人，這組我拿下了！', '穩住節奏，慢慢做大牌！']
    },
    chatter: {
      1: ['喵嗚～這張牌該不會在等我吧？', '打慢一點沒關係，我在旁邊打個盹～'],
      2: ['哎呀，差一點點就湊成好牌了呢！', '這牌面好精彩，大家都有備而來呀～'],
      3: ['嗯…這張牌打出去要小心點才行。', '看這牌河，這局競爭很激烈喔！']
    },
    win: {
      0: ['耶！這把胡牌真爽快！', '手氣來了擋都擋不住～'],
      1: ['喵哈哈！這把算我的啦，承讓承讓！', '贏了贏了，今晚加餐小魚乾！'],
      2: ['哇，剛剛好湊齊胡牌啦，好開心！', '謝謝大家承讓，下一局繼續呀～'],
      3: ['薑還是老的辣，這局我先收下了！', '哈哈，算準了這張牌！']
    },
    hurry: {
      1: ['喵嗚～快一點啦，我的小魚乾都快涼了！', '輪到你出牌囉，快一點嘛！'],
      2: ['快一點哦，大家都在等你出牌呢～', '想太久會錯過好運氣喔，快出吧！'],
      3: ['年輕人想這麼久，是不是在憋大牌呀？快一點囉！']
    },
    playerPresets: [
      '今天手氣真不錯！',
      '這牌好難選呀，讓我思考一下～',
      '快一點哦，等著接招呢！',
      '承讓承讓，大家打得真好！'
    ]
  };

  const VOICE_LINES = {
    peng:  ['碰！'],
    chi:   ['吃！'],
    gang:  ['槓！'],
    ti:    ['提！'],
    pao:   ['跑！'],
    wei:   ['偎！'],
    chouwei: ['臭偎！'],
    hu:    ['胡啦！'],
    zimo:  ['自摸！'],
    hurry: ['快一點哦！', '快一點啦，輪到你出牌囉！']
  };

  // Distinct pitch/rate per seat (0:阿柴/你, 1:橘貓, 2:小雅, 3:陳叔)
  const SEAT_PROFILES = [
    { pitch: 1.04, rate: 1.15, preferMale: false },
    { pitch: 1.22, rate: 1.18, preferMale: false },
    { pitch: 1.10, rate: 1.12, preferMale: false },
    { pitch: 0.82, rate: 1.06, preferMale: true  }
  ];

  const HONOR_SPOKEN = ['東風', '南風', '西風', '北風', '紅中', '發財', '白板'];
  const NUM_SPOKEN = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const SUIT_SPOKEN = ['萬', '筒', '條'];

  function tileSpokenText(tile) {
    if (tile >= 27) return HONOR_SPOKEN[tile - 27] || '';
    return NUM_SPOKEN[tile % 9] + SUIT_SPOKEN[Math.floor(tile / 9)];
  }

  class AudioManager {
    constructor() {
      this.sfxEnabled = true;
      this.bgmEnabled = true;
      this.voiceEnabled = true;
      this.vibrateEnabled = true;
      this.unlocked = false;
      this.pools = {};
      this.bgm = null;
      this.zhFemale = null;
      this.zhMale = null;

      const sfxFiles = {
        draw: ['SFX_01_draw.wav'],
        discard: [
          'SFX_02_discard_1.wav',
          'SFX_02_discard_2.wav',
          'SFX_02_discard_3.wav'
        ],
        shuffle: ['SFX_03_shuffle.wav'],
        click: ['SFX_04_ui_click.wav'],
        peng: ['SFX_05_peng.wav'],
        gang: ['SFX_05_gang.wav'],
        hu: ['SFX_05_hu.wav'],
        win: ['SFX_06_win.wav'],
        exhaust: ['SFX_06_draw.wav']
      };

      for (const [key, urls] of Object.entries(sfxFiles)) {
        this.pools[key] = urls.map(u => {
          const a = new Audio(u);
          a.preload = 'auto';
          return a;
        });
      }

      this.bgm = new Audio('BGM_02_piano_loop.wav');
      this.bgm.loop = true;
      this.bgm.volume = 0.32;
      this.bgm.preload = 'auto';

      this._initVoices();
    }

    _initVoices() {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      const pick = () => {
        const voices = window.speechSynthesis.getVoices() || [];
        const zh = voices.filter(v => /^zh/i.test(v.lang));
        this.zhFemale =
          zh.find(v => /Meijia|美佳/i.test(v.name)) ||
          zh.find(v => /Tingting|婷婷/i.test(v.name)) ||
          zh.find(v => /zh[-_]TW/i.test(v.lang)) ||
          zh.find(v => /zh[-_]CN/i.test(v.lang)) ||
          zh[0] || null;
        this.zhMale =
          zh.find(v => /Yunxi|Kangkang|Eddy|Reed|Rocko|男/i.test(v.name)) ||
          this.zhFemale;
      };
      pick();
      if (window.speechSynthesis.onvoiceschanged !== undefined) {
        window.speechSynthesis.onvoiceschanged = pick;
      }
    }

    unlock() {
      if (this.unlocked) return;
      this.unlocked = true;
      if (this.bgmEnabled) {
        this.bgm.play().catch(() => {});
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const u = new SpeechSynthesisUtterance('');
          u.volume = 0;
          window.speechSynthesis.speak(u);
        } catch (e) {}
      }
    }

    play(name, volume = 0.85) {
      if (!this.sfxEnabled) return;
      const list = this.pools[name];
      if (!list || !list.length) return;
      const src = list[Math.floor(Math.random() * list.length)];
      try {
        src.volume = volume;
        src.currentTime = 0;
        src.play().catch(() => {});
      } catch (e) {}
    }

    _speakText(text, seat = 0, rateScale = 1.0) {
      if (!this.voiceEnabled || !text) return;
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      const prof = SEAT_PROFILES[seat] || SEAT_PROFILES[0];
      const voice = prof.preferMale ? (this.zhMale || this.zhFemale) : this.zhFemale;
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = voice ? voice.lang : 'zh-TW';
        if (voice) u.voice = voice;
        u.pitch = prof.pitch;
        u.rate = prof.rate * rateScale;
        u.volume = 0.96;
        window.speechSynthesis.speak(u);
      } catch (e) {}
    }

    speak(kind, seat = 0) {
      const lines = VOICE_LINES[kind];
      if (!lines || !lines.length) return;
      const text = lines[Math.floor(Math.random() * lines.length)];
      this._speakText(text, seat, kind === 'hurry' ? 0.92 : 0.98);
    }

    speakTile(tile, seat = 0) {
      const text = tileSpokenText(tile);
      if (!text) return;
      this._speakText(text, seat, 1.05);
    }

    pickChatLine(category, seat = 1) {
      const cat = CHAT_LINES[category];
      if (!cat) return '';
      const arr = cat[seat] || cat[1] || [];
      return arr.length ? arr[Math.floor(Math.random() * arr.length)] : '';
    }

    getPlayerPresets() {
      return CHAT_LINES.playerPresets.slice();
    }

    speakChat(text, seat = 0) {
      if (!text) return;
      this._speakText(text, seat, 1.0);
    }

    speakPhzCard(typeId, seat = 0) {
      const small = ['', '小一', '小二', '小三', '小四', '小五', '小六', '小七', '小八', '小九', '小十'];
      const big   = ['', '大壹', '大貳', '大參', '大肆', '大伍', '大陸', '大柒', '大捌', '大玖', '大拾'];
      const text = typeId <= 10 ? small[typeId] : big[typeId - 10];
      if (!text) return;
      this._speakText(text, seat, 1.06);
    }

    vibrate(ms = 18) {
      if (this.vibrateEnabled && navigator.vibrate) {
        try { navigator.vibrate(ms); } catch (e) {}
      }
    }

    _markToggles(ids, off) {
      if (typeof document === 'undefined') return;
      ids.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.toggle('is-off', off);
        el.setAttribute('aria-pressed', off ? 'false' : 'true');
      });
    }

    _syncUi() {
      if (typeof document === 'undefined') return;
      this._markToggles(['lobby-btn-music', 'btn-music', 'phz-btn-music'], !this.bgmEnabled);
      const soundOn = this.sfxEnabled && this.voiceEnabled;
      this._markToggles(['lobby-btn-sound', 'btn-sound', 'phz-btn-sound'], !soundOn);
      const bgm = document.getElementById('chk-bgm');
      const sound = document.getElementById('chk-sound');
      if (bgm) bgm.checked = this.bgmEnabled;
      if (sound) sound.checked = soundOn;
    }

    _stopVoice() {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }

    setSfx(on) {
      this.sfxEnabled = !!on;
      this._syncUi();
    }
    setVoice(on) {
      this.voiceEnabled = !!on;
      if (!this.voiceEnabled) this._stopVoice();
      this._syncUi();
    }
    setSound(on) {
      const enabled = !!on;
      this.sfxEnabled = enabled;
      this.voiceEnabled = enabled;
      if (!enabled) this._stopVoice();
      this._syncUi();
    }
    setBgm(on) {
      this.bgmEnabled = !!on;
      if (this.bgm) {
        if (this.bgmEnabled) {
          if (!this.unlocked) this.unlock();
          else this.bgm.play().catch(() => {});
        } else {
          this.bgm.pause();
        }
      }
      this._syncUi();
    }
    setVibrate(on) { this.vibrateEnabled = !!on; }
    toggleMusic() {
      const next = !this.bgmEnabled;
      if (next) this.unlock();
      this.setBgm(next);
      return this.bgmEnabled;
    }
    toggleSound() {
      this.setSound(!(this.sfxEnabled && this.voiceEnabled));
      return this.sfxEnabled && this.voiceEnabled;
    }
  }

  global.AudioManager = new AudioManager();
})(window);
