/**
 * 《麗風麻將》音頻與四家角色人聲報牌管理模組
 * 支援：素雅古箏循環配樂、搓牌音效、四家不同聲線報牌（一萬～九條/東南西北中發白）及碰/吃/槓/胡/自摸/快一點配音
 */
(function (global) {
  'use strict';

  const VOICE_LINES = {
    peng:  ['碰！'],
    chi:   ['吃！'],
    gang:  ['槓！'],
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

      this.bgm = new Audio('BGM_01_table_loop.wav');
      this.bgm.loop = true;
      this.bgm.volume = 0.18;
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

    vibrate(ms = 18) {
      if (this.vibrateEnabled && navigator.vibrate) {
        try { navigator.vibrate(ms); } catch (e) {}
      }
    }

    setSfx(on) { this.sfxEnabled = !!on; }
    setVoice(on) { this.voiceEnabled = !!on; }
    setBgm(on) {
      this.bgmEnabled = !!on;
      if (!this.bgm) return;
      if (this.bgmEnabled && this.unlocked) this.bgm.play().catch(() => {});
      else this.bgm.pause();
    }
    setVibrate(on) { this.vibrateEnabled = !!on; }
    toggleMuteAll() {
      const next = !(this.sfxEnabled || this.bgmEnabled || this.voiceEnabled);
      this.setSfx(next);
      this.setBgm(next);
      this.setVoice(next);
      return next;
    }
  }

  global.AudioManager = new AudioManager();
})(window);
