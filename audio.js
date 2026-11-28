/**
 * 《麗風麻將》音頻管理模組
 * 支援首次點擊解鎖音頻上下文、出牌 3 音高隨機防聽覺疲勞、BGM 無縫循環與靜音開關
 */
(function (global) {
  'use strict';

  class AudioManager {
    constructor() {
      this.sfxEnabled = true;
      this.bgmEnabled = true;
      this.vibrateEnabled = true;
      this.unlocked = false;
      this.pools = {};
      this.bgm = null;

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
      this.bgm.volume = 0.28;
      this.bgm.preload = 'auto';
    }

    unlock() {
      if (this.unlocked) return;
      this.unlocked = true;
      if (this.bgmEnabled) {
        this.bgm.play().catch(() => {});
      }
    }

    play(name, volume = 0.85) {
      if (!this.sfxEnabled) return;
      const list = this.pools[name];
      if (!list || !list.length) return;
      const src = list[Math.floor(Math.random() * list.length)];
      try {
        const inst = src.cloneNode();
        inst.volume = volume;
        inst.play().catch(() => {});
      } catch (e) {}
    }

    vibrate(ms = 18) {
      if (this.vibrateEnabled && navigator.vibrate) {
        try { navigator.vibrate(ms); } catch (e) {}
      }
    }

    setSfx(on) { this.sfxEnabled = !!on; }
    setBgm(on) {
      this.bgmEnabled = !!on;
      if (!this.bgm) return;
      if (this.bgmEnabled && this.unlocked) this.bgm.play().catch(() => {});
      else this.bgm.pause();
    }
    setVibrate(on) { this.vibrateEnabled = !!on; }
    toggleMuteAll() {
      const next = !(this.sfxEnabled || this.bgmEnabled);
      this.setSfx(next);
      this.setBgm(next);
      return next;
    }
  }

  global.AudioManager = new AudioManager();
})(window);
