const test = require('node:test');
const assert = require('node:assert/strict');
const { GameState, StorageAdapter, UPGRADES, formatNumber } = require('./clicker-engine.js');

test('clicks increase score and build combo', () => {
  const state = new GameState({}, 0);
  const first = state.registerClick(1000);
  const second = state.registerClick(1100);
  assert.equal(first.gain, 1);
  assert.equal(second.combo, 2);
  assert.equal(second.gain, 1.02);
  assert.equal(state.data.clicks, 2);
  assert.equal(state.data.score, 2.02);
  assert.equal(state.data.maxCombo, 2);
});

test('combo expires after the window', () => {
  const state = new GameState({}, 0);
  state.registerClick(1000);
  state.tick(3000);
  assert.equal(state.data.combo, 0);
  const next = state.registerClick(3001);
  assert.equal(next.combo, 1);
});

test('upgrades spend score and improve stats', () => {
  const state = new GameState({ score: 100, totalEarned: 100 }, 0);
  const result = state.buyUpgrade('pulse', 1000);
  assert.equal(result.ok, true);
  assert.equal(result.cost, 15);
  assert.equal(state.data.score, 85);
  assert.equal(state.data.upgrades.pulse, 1);
  assert.equal(state.getClickPower(), 2);
  assert.equal(state.getUpgradeCost('pulse'), 23);
});

test('upgrades reject insufficient funds and unknown ids', () => {
  const state = new GameState({}, 0);
  assert.equal(state.buyUpgrade('generator').ok, false);
  assert.equal(state.buyUpgrade('missing').reason, 'unknown');
  assert.equal(state.data.score, 0);
});

test('passive income uses elapsed time', () => {
  const state = new GameState({ upgrades: { generator: 2 }, lastTickAt: 1000 }, 0);
  const gain = state.tick(3000);
  assert.equal(gain, 4);
  assert.equal(state.data.score, 4);
  assert.equal(state.data.totalEarned, 4);
});

test('offline income is capped and paid at half rate', () => {
  const state = new GameState({ upgrades: { generator: 2 }, lastSavedAt: 1000 }, 0);
  const result = state.applyOffline(1000 + 10 * 60 * 60 * 1000);
  assert.equal(result.seconds, 8 * 60 * 60);
  assert.equal(result.gain, 2 * 8 * 60 * 60 * 0.5);
  assert.equal(state.data.score, result.gain);
});

test('save data survives a storage round trip', () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
  const adapter = new StorageAdapter(storage);
  const state = new GameState({ score: 42, settings: { sound: false, haptics: true } }, 0);
  assert.equal(adapter.save(state, 5000), true);
  const restored = GameState.fromJSON(adapter.load(), 6000);
  assert.equal(restored.data.score, 42);
  assert.equal(restored.data.settings.sound, false);
  assert.equal(restored.data.lastSavedAt, 5000);
});

test('achievements unlock once', () => {
  const state = new GameState({ clicks: 99 }, 0);
  const result = state.registerClick(1000);
  assert.ok(result.achievements.some(achievement => achievement.id === 'click_100'));
  const again = state.checkAchievements(2000);
  assert.equal(again.length, 0);
});

test('level thresholds and number formatting are stable', () => {
  const state = new GameState({ totalEarned: 4000 }, 0);
  const level = state.getLevelInfo();
  assert.equal(level.level, 5);
  assert.equal(level.current, 4000);
  assert.equal(level.next, 6250);
  assert.equal(formatNumber(999), '999');
  assert.equal(typeof formatNumber(1000000), 'string');
  assert.equal(UPGRADES.length, 6);
});

test('invalid save values are sanitized', () => {
  const state = new GameState({ score: -10, clicks: 'bad', upgrades: { pulse: 999 } }, 0);
  assert.equal(state.data.score, 0);
  assert.equal(state.data.clicks, 0);
  assert.equal(state.data.upgrades.pulse, UPGRADES[0].maxLevel);
});
