(() => {
  'use strict';

  const SAVE_VERSION = 1;
  const COMBO_WINDOW_MS = 1400;
  const MAX_COMBO = 25;
  const OFFLINE_CAP_SECONDS = 8 * 60 * 60;

  const UPGRADES = Object.freeze([
    { id: 'pulse', name: 'Пульс', description: '+1 к силе клика', baseCost: 15, costScale: 1.55, maxLevel: 50 },
    { id: 'generator', name: 'Генератор', description: '+1 квант в секунду', baseCost: 100, costScale: 1.58, maxLevel: 50 },
    { id: 'capacitor', name: 'Конденсатор', description: '+5 к силе клика', baseCost: 500, costScale: 1.62, maxLevel: 40 },
    { id: 'reactor', name: 'Реактор', description: '+10 квантов в секунду', baseCost: 1000, costScale: 1.66, maxLevel: 40 },
    { id: 'singularity', name: 'Сингулярность', description: '+50 клика и +50 в секунду', baseCost: 10000, costScale: 1.72, maxLevel: 25 },
    { id: 'overdrive', name: 'Овердрайв', description: '+50% ко всему доходу', baseCost: 100000, costScale: 2, maxLevel: 10 }
  ]);

  const ACHIEVEMENTS = Object.freeze([
    { id: 'first_click', name: 'Первый импульс', description: 'Сделай первый клик', test: state => state.data.clicks >= 1 },
    { id: 'click_100', name: 'Поток', description: 'Сделай 100 кликов', test: state => state.data.clicks >= 100 },
    { id: 'combo_10', name: 'Резонанс', description: 'Достигни комбо x10', test: state => state.data.maxCombo >= 10 },
    { id: 'upgrade_5', name: 'Инженер', description: 'Купи 5 уровней улучшений', test: state => Object.values(state.data.upgrades).reduce((sum, level) => sum + level, 0) >= 5 },
    { id: 'level_5', name: 'Эволюция', description: 'Достигни 5 уровня', test: state => state.getLevelInfo().level >= 5 },
    { id: 'earn_1k', name: 'Энергетик', description: 'Заработай 1 000 квантов', test: state => state.data.totalEarned >= 1000 },
    { id: 'earn_1m', name: 'Сверхновая', description: 'Заработай 1 000 000 квантов', test: state => state.data.totalEarned >= 1000000 }
  ]);

  const nonNegative = value => {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : 0;
  };

  const integer = value => Math.floor(nonNegative(value));

  class EventBus {
    constructor() {
      this.listeners = new Map();
    }

    on(event, listener) {
      if (!this.listeners.has(event)) this.listeners.set(event, new Set());
      this.listeners.get(event).add(listener);
      return () => this.off(event, listener);
    }

    off(event, listener) {
      this.listeners.get(event)?.delete(listener);
    }

    emit(event, payload) {
      for (const listener of this.listeners.get(event) || []) listener(payload);
    }
  }

  class StorageAdapter {
    constructor(storage, key = 'neon-clicker-save-v1') {
      this.storage = storage;
      this.key = key;
    }

    load() {
      if (!this.storage) return null;
      try {
        const raw = this.storage.getItem(this.key);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
      } catch {
        return null;
      }
    }

    save(state, now = Date.now()) {
      if (!this.storage) return false;
      try {
        state.markSaved(now);
        this.storage.setItem(this.key, JSON.stringify(state.toJSON()));
        return true;
      } catch {
        return false;
      }
    }

    clear() {
      if (!this.storage) return false;
      try {
        this.storage.removeItem(this.key);
        return true;
      } catch {
        return false;
      }
    }
  }

  class GameState {
    constructor(data = {}, now = Date.now()) {
      this.events = new EventBus();
      this.data = this.sanitize(data, now);
    }

    sanitize(data, now) {
      const source = data && typeof data === 'object' ? data : {};
      const upgrades = {};
      for (const definition of UPGRADES) {
        const value = source.upgrades?.[definition.id];
        upgrades[definition.id] = Math.min(definition.maxLevel, integer(value));
      }
      const settings = source.settings && typeof source.settings === 'object' ? source.settings : {};
      return {
        version: SAVE_VERSION,
        score: nonNegative(source.score),
        totalEarned: nonNegative(source.totalEarned),
        clicks: integer(source.clicks),
        maxCombo: integer(source.maxCombo),
        combo: 0,
        comboExpiresAt: 0,
        upgrades,
        achievements: source.achievements && typeof source.achievements === 'object' ? { ...source.achievements } : {},
        settings: {
          sound: settings.sound !== false,
          haptics: settings.haptics !== false,
          reducedMotion: settings.reducedMotion === true
        },
        createdAt: nonNegative(source.createdAt) || now,
        lastSavedAt: nonNegative(source.lastSavedAt) || now,
        lastTickAt: nonNegative(source.lastTickAt) || now
      };
    }

    static fromJSON(data, now = Date.now()) {
      const state = new GameState(data, now);
      state.data.lastTickAt = now;
      return state;
    }

    getClickPower() {
      const levels = this.data.upgrades;
      const base = 1 + levels.pulse + levels.capacitor * 5 + levels.singularity * 50;
      return base * this.getGlobalMultiplier();
    }

    getPerSecond() {
      const levels = this.data.upgrades;
      const base = levels.generator + levels.reactor * 10 + levels.singularity * 50;
      return base * this.getGlobalMultiplier();
    }

    getGlobalMultiplier() {
      return 1 + this.data.upgrades.overdrive * 0.5;
    }

    getComboMultiplier() {
      return 1 + Math.max(0, this.data.combo - 1) * 0.02;
    }

    getLevelInfo() {
      const level = Math.max(1, Math.floor(Math.sqrt(this.data.totalEarned / 250)) + 1);
      const current = 250 * (level - 1) ** 2;
      const next = 250 * level ** 2;
      const progress = Math.max(0, Math.min(1, (this.data.totalEarned - current) / (next - current)));
      return { level, current, next, progress };
    }

    getUpgradeCost(id) {
      const definition = UPGRADES.find(item => item.id === id);
      if (!definition) return Infinity;
      const level = this.data.upgrades[id] || 0;
      return Math.floor(definition.baseCost * definition.costScale ** level);
    }

    registerClick(now = Date.now()) {
      if (now < this.data.comboExpiresAt && this.data.combo > 0) {
        this.data.combo = Math.min(MAX_COMBO, this.data.combo + 1);
      } else {
        this.data.combo = 1;
      }
      this.data.comboExpiresAt = now + COMBO_WINDOW_MS;
      this.data.maxCombo = Math.max(this.data.maxCombo, this.data.combo);
      const comboMultiplier = this.getComboMultiplier();
      const gain = this.getClickPower() * comboMultiplier;
      this.data.score += gain;
      this.data.totalEarned += gain;
      this.data.clicks += 1;
      const achievements = this.checkAchievements(now);
      this.events.emit('click', { gain, combo: this.data.combo });
      if (achievements.length) this.events.emit('achievements', achievements);
      return { gain, combo: this.data.combo, comboMultiplier, achievements };
    }

    tick(now = Date.now()) {
      const delta = Math.max(0, (now - this.data.lastTickAt) / 1000);
      this.data.lastTickAt = now;
      if (this.data.comboExpiresAt && now > this.data.comboExpiresAt) {
        this.data.combo = 0;
        this.data.comboExpiresAt = 0;
      }
      const gain = this.getPerSecond() * Math.min(delta, 5);
      if (gain > 0) {
        this.data.score += gain;
        this.data.totalEarned += gain;
      }
      return gain;
    }

    applyOffline(now = Date.now()) {
      const elapsed = Math.max(0, (now - this.data.lastSavedAt) / 1000);
      const seconds = Math.min(elapsed, OFFLINE_CAP_SECONDS);
      const gain = this.getPerSecond() * seconds * 0.5;
      if (gain > 0) {
        this.data.score += gain;
        this.data.totalEarned += gain;
      }
      this.data.lastSavedAt = now;
      this.data.lastTickAt = now;
      return { seconds, gain };
    }

    buyUpgrade(id, now = Date.now()) {
      const definition = UPGRADES.find(item => item.id === id);
      if (!definition) return { ok: false, reason: 'unknown' };
      const level = this.data.upgrades[id] || 0;
      if (level >= definition.maxLevel) return { ok: false, reason: 'max' };
      const cost = this.getUpgradeCost(id);
      if (this.data.score + 1e-9 < cost) return { ok: false, reason: 'funds', cost };
      this.data.score -= cost;
      this.data.upgrades[id] = level + 1;
      const achievements = this.checkAchievements(now);
      this.events.emit('purchase', { id, level: level + 1, cost });
      if (achievements.length) this.events.emit('achievements', achievements);
      return { ok: true, cost, level: level + 1, achievements };
    }

    checkAchievements(now = Date.now()) {
      const unlocked = [];
      for (const achievement of ACHIEVEMENTS) {
        if (!this.data.achievements[achievement.id] && achievement.test(this)) {
          this.data.achievements[achievement.id] = now;
          unlocked.push(achievement);
        }
      }
      return unlocked;
    }

    markSaved(now = Date.now()) {
      this.data.lastSavedAt = now;
      this.data.lastTickAt = now;
    }

    toJSON() {
      return {
        ...this.data,
        upgrades: { ...this.data.upgrades },
        settings: { ...this.data.settings },
        achievements: { ...this.data.achievements }
      };
    }
  }

  const formatNumber = value => {
    const number = nonNegative(value);
    if (number < 1000) return number.toFixed(number % 1 === 0 ? 0 : 1);
    return new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 }).format(number);
  };

  const api = { EventBus, StorageAdapter, GameState, UPGRADES, ACHIEVEMENTS, SAVE_VERSION, formatNumber };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ClickerEngine = api;
})();
