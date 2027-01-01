(() => {
  'use strict';

  const engine = window.ClickerEngine;
  if (!engine) return;

  const $ = id => document.getElementById(id);
  const clickButton = $('clickButton');
  const clickZone = document.querySelector('.click-zone');
  const upgradeList = $('upgradeList');
  const achievementList = $('achievementList');
  const settingsDialog = $('settingsDialog');
  const importInput = $('importInput');
  const upgradeElements = new Map();
  const achievementElements = new Map();
  const upgradeIcons = { pulse: '✦', generator: '◉', capacitor: 'ϟ', reactor: '☢', singularity: '◎', overdrive: '↯' };
  const achievementIcons = { first_click: '✦', click_100: '➤', combo_10: '≋', upgrade_5: '⌬', level_5: '↑', earn_1k: '◇', earn_1m: '☀' };
  const particleColors = ['#55e7ff', '#9b7bff', '#ff6ec7', '#6dffc1', '#ffffff'];
  let toastTimer;
  let lastSaveAt = 0;
  let lastUiAt = 0;
  let lastFrameAt = performance.now();
  let fpsStartedAt = lastFrameAt;
  let fpsFrames = 0;

  const memory = new Map();
  const fallbackStorage = {
    getItem: key => memory.get(key) || null,
    setItem: (key, value) => memory.set(key, value),
    removeItem: key => memory.delete(key)
  };

  const getStorage = () => {
    try {
      return window.localStorage;
    } catch {
      return fallbackStorage;
    }
  };

  class AudioEngine {
    constructor(enabled) {
      this.enabled = enabled;
      this.context = null;
    }

    setEnabled(enabled) {
      this.enabled = enabled;
    }

    ensureContext() {
      if (!this.enabled) return null;
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return null;
      if (!this.context) this.context = new Context();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
      return this.context;
    }

    tone(frequency, duration, type = 'sine', volume = 0.035, delay = 0) {
      const context = this.ensureContext();
      if (!context) return;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + delay;
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, start);
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(40, frequency * 0.62), start + duration);
      gain.gain.setValueAtTime(volume, start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + duration);
    }

    click(combo) {
      const base = 220 + Math.min(combo, 25) * 12;
      this.tone(base, 0.09, 'triangle', 0.035);
      this.tone(base * 1.5, 0.055, 'sine', 0.018, 0.025);
    }

    buy() {
      this.tone(330, 0.12, 'square', 0.025);
      this.tone(495, 0.16, 'triangle', 0.03, 0.08);
    }

    achievement() {
      [523, 659, 784].forEach((frequency, index) => this.tone(frequency, 0.18, 'sine', 0.025, index * 0.09));
    }
  }

  class ParticleSystem {
    constructor(canvas, reducedMotion) {
      this.canvas = canvas;
      this.context = canvas.getContext('2d');
      this.particles = [];
      this.reducedMotion = reducedMotion;
      this.width = 0;
      this.height = 0;
      this.resize = this.resize.bind(this);
      window.addEventListener('resize', this.resize);
      this.resize();
    }

    resize() {
      if (!this.context) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.canvas.width = Math.floor(this.width * ratio);
      this.canvas.height = Math.floor(this.height * ratio);
      this.canvas.style.width = `${this.width}px`;
      this.canvas.style.height = `${this.height}px`;
      this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    }

    setReducedMotion(value) {
      this.reducedMotion = value;
      if (value) this.particles = [];
    }

    burst(x, y, count = 14) {
      if (this.reducedMotion || !this.context) return;
      for (let index = 0; index < count; index += 1) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 45 + Math.random() * 190;
        this.particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 45,
          size: 1.5 + Math.random() * 3.5,
          life: 1,
          decay: 0.65 + Math.random() * 0.7,
          color: particleColors[index % particleColors.length]
        });
      }
      if (this.particles.length > 320) this.particles.splice(0, this.particles.length - 320);
    }

    update(delta) {
      for (const particle of this.particles) {
        particle.x += particle.vx * delta;
        particle.y += particle.vy * delta;
        particle.vy += 210 * delta;
        particle.vx *= 0.985;
        particle.life -= particle.decay * delta;
      }
      this.particles = this.particles.filter(particle => particle.life > 0);
    }

    draw() {
      if (!this.context) return;
      this.context.clearRect(0, 0, this.width, this.height);
      for (const particle of this.particles) {
        this.context.globalAlpha = Math.max(0, particle.life);
        this.context.fillStyle = particle.color;
        this.context.shadowColor = particle.color;
        this.context.shadowBlur = 12;
        this.context.beginPath();
        this.context.arc(particle.x, particle.y, particle.size * particle.life, 0, Math.PI * 2);
        this.context.fill();
      }
      this.context.globalAlpha = 1;
      this.context.shadowBlur = 0;
    }
  }

  const saved = new engine.StorageAdapter(getStorage()).load();
  const storage = new engine.StorageAdapter(getStorage());
  let state = saved ? engine.GameState.fromJSON(saved) : new engine.GameState();
  const offline = saved ? state.applyOffline() : { gain: 0, seconds: 0 };
  const audio = new AudioEngine(state.data.settings.sound);
  const particles = new ParticleSystem($('fxCanvas'), state.data.settings.reducedMotion);

  const toast = message => {
    const element = $('toast');
    element.textContent = message;
    element.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('show'), 2600);
  };

  const notifyAchievements = achievements => {
    if (!achievements.length) return;
    audio.achievement();
    toast(`Достижение: ${achievements.map(achievement => achievement.name).join(', ')}`);
  };

  const save = (force = false) => {
    const now = Date.now();
    if (!force && now - lastSaveAt < 1000) return;
    lastSaveAt = now;
    const savedSuccessfully = storage.save(state, now);
    $('saveStatus').textContent = savedSuccessfully ? 'СОХРАНЕНО' : 'ЛОКАЛЬНО';
  };

  const floatText = (text, x, y) => {
    if (state.data.settings.reducedMotion) return;
    const rect = clickZone.getBoundingClientRect();
    const element = document.createElement('span');
    element.className = 'float-text';
    element.textContent = text;
    element.style.left = `${x - rect.left}px`;
    element.style.top = `${y - rect.top}px`;
    clickZone.append(element);
    setTimeout(() => element.remove(), 900);
  };

  const vibrate = pattern => {
    if (state.data.settings.haptics && typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
  };

  const handleClick = event => {
    const result = state.registerClick();
    const rect = clickButton.getBoundingClientRect();
    const x = event.clientX || rect.left + rect.width / 2;
    const y = event.clientY || rect.top + rect.height / 2;
    particles.burst(x, y, 12 + Math.min(result.combo, 15));
    floatText(`+${engine.formatNumber(result.gain)}`, x, y);
    audio.click(result.combo);
    vibrate(result.combo >= 10 ? [8, 25, 18] : 8);
    notifyAchievements(result.achievements);
    updateUi();
    save();
  };

  const buyUpgrade = id => {
    const result = state.buyUpgrade(id);
    if (!result.ok) {
      if (result.reason === 'funds') toast('Недостаточно квантов');
      if (result.reason === 'max') toast('Максимальный уровень');
      return;
    }
    const rect = clickButton.getBoundingClientRect();
    particles.burst(rect.left + rect.width / 2, rect.top + rect.height / 2, 24);
    audio.buy();
    vibrate([12, 35, 12]);
    notifyAchievements(result.achievements);
    toast(`${engine.UPGRADES.find(item => item.id === id)?.name || 'Улучшение'} → уровень ${result.level}`);
    updateUi();
    save(true);
  };

  const buildUpgrades = () => {
    upgradeList.innerHTML = engine.UPGRADES.map(definition => `
      <article class="upgrade-item" data-upgrade="${definition.id}">
        <div class="upgrade-icon">${upgradeIcons[definition.id] || '✦'}</div>
        <div class="upgrade-info">
          <div class="upgrade-name">${definition.name}<span class="upgrade-level" data-level>0</span></div>
          <div class="upgrade-description">${definition.description}</div>
          <div class="upgrade-progress"><div class="upgrade-progress-fill" data-progress></div></div>
        </div>
        <button class="buy-btn" type="button" data-buy="${definition.id}">0 ✦</button>
      </article>
    `).join('');
    for (const definition of engine.UPGRADES) {
      const item = upgradeList.querySelector(`[data-upgrade="${definition.id}"]`);
      upgradeElements.set(definition.id, {
        item,
        button: item.querySelector('[data-buy]'),
        level: item.querySelector('[data-level]'),
        progress: item.querySelector('[data-progress]')
      });
    }
    upgradeList.addEventListener('click', event => {
      const button = event.target.closest('[data-buy]');
      if (button) buyUpgrade(button.dataset.buy);
    });
  };

  const buildAchievements = () => {
    achievementList.innerHTML = engine.ACHIEVEMENTS.map(achievement => `
      <article class="achievement-item" data-achievement="${achievement.id}">
        <div class="achievement-icon">${achievementIcons[achievement.id] || '◇'}</div>
        <div class="achievement-copy"><b>${achievement.name}</b><small>${achievement.description}</small></div>
        <span class="achievement-check">○</span>
      </article>
    `).join('');
    for (const achievement of engine.ACHIEVEMENTS) {
      const item = achievementList.querySelector(`[data-achievement="${achievement.id}"]`);
      achievementElements.set(achievement.id, { item, check: item.querySelector('.achievement-check') });
    }
  };

  const updateUi = () => {
    const level = state.getLevelInfo();
    const comboMultiplier = state.getComboMultiplier();
    $('score').textContent = engine.formatNumber(state.data.score);
    $('income').textContent = `+${engine.formatNumber(state.getPerSecond())} / сек`;
    $('clickPower').textContent = `+${engine.formatNumber(state.getClickPower())}`;
    $('comboValue').textContent = `x${state.data.combo || 1}`;
    $('totalScore').textContent = engine.formatNumber(state.data.totalEarned);
    $('levelLabel').textContent = `УРОВЕНЬ ${level.level}`;
    $('levelProgress').style.width = `${level.progress * 100}%`;
    $('levelCurrent').textContent = engine.formatNumber(state.data.totalEarned);
    $('levelNext').textContent = engine.formatNumber(level.next);
    $('comboBadge').textContent = `x${comboMultiplier.toFixed(2)}`;
    $('comboBadge').classList.toggle('hot', state.data.combo >= 5);
    const purchased = Object.values(state.data.upgrades).filter(value => value > 0).length;
    $('upgradeCount').textContent = `${purchased} / ${engine.UPGRADES.length}`;

    for (const definition of engine.UPGRADES) {
      const elements = upgradeElements.get(definition.id);
      const currentLevel = state.data.upgrades[definition.id];
      const cost = state.getUpgradeCost(definition.id);
      const maxed = currentLevel >= definition.maxLevel;
      const affordable = !maxed && state.data.score + 1e-9 >= cost;
      elements.item.classList.toggle('affordable', affordable);
      elements.item.classList.toggle('maxed', maxed);
      elements.level.textContent = `${currentLevel} / ${definition.maxLevel}`;
      elements.progress.style.width = `${currentLevel / definition.maxLevel * 100}%`;
      elements.button.disabled = !affordable;
      elements.button.classList.toggle('maxed', maxed);
      elements.button.textContent = maxed ? 'MAX' : `${engine.formatNumber(cost)} ✦`;
    }

    let unlockedCount = 0;
    for (const achievement of engine.ACHIEVEMENTS) {
      const unlocked = Boolean(state.data.achievements[achievement.id]);
      if (unlocked) unlockedCount += 1;
      const elements = achievementElements.get(achievement.id);
      elements.item.classList.toggle('unlocked', unlocked);
      elements.check.textContent = unlocked ? '✓' : '○';
    }
    $('achievementCount').textContent = `${unlockedCount} / ${engine.ACHIEVEMENTS.length}`;
  };

  const syncSettings = () => {
    const { sound, haptics, reducedMotion } = state.data.settings;
    audio.setEnabled(sound);
    particles.setReducedMotion(reducedMotion);
    document.documentElement.classList.toggle('reduced-motion', reducedMotion);
    $('soundBtn').classList.toggle('muted', !sound);
    $('soundBtn').setAttribute('aria-label', sound ? 'Выключить звук' : 'Включить звук');
    $('soundToggle').setAttribute('aria-checked', String(sound));
    $('hapticsToggle').setAttribute('aria-checked', String(haptics));
    $('motionToggle').setAttribute('aria-checked', String(reducedMotion));
  };

  const toggleSetting = key => {
    state.data.settings[key] = !state.data.settings[key];
    syncSettings();
    save(true);
  };

  const exportSave = () => {
    const blob = new Blob([JSON.stringify(state.toJSON(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'neon-clicker-save.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Сохранение экспортировано');
  };

  const importSave = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    $('importMessage').textContent = '';
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object' || parsed.version !== engine.SAVE_VERSION) throw new Error('invalid');
      state = engine.GameState.fromJSON(parsed);
      storage.save(state);
      syncSettings();
      updateUi();
      toast('Сохранение импортировано');
    } catch {
      $('importMessage').textContent = 'Не удалось импортировать: нужен файл сохранения NEON CLICKER.';
    } finally {
      event.target.value = '';
    }
  };

  const resetGame = () => {
    if (!window.confirm('Сбросить весь прогресс NEON CLICKER? Это действие нельзя отменить.')) return;
    storage.clear();
    state = new engine.GameState();
    syncSettings();
    updateUi();
    save(true);
    settingsDialog.close();
    toast('Прогресс сброшен');
  };

  const frame = now => {
    const delta = Math.min((now - lastFrameAt) / 1000, 0.05);
    lastFrameAt = now;
    state.tick(Date.now());
    particles.update(delta);
    particles.draw();
    if (now - lastUiAt > 100) {
      notifyAchievements(state.checkAchievements());
      updateUi();
      lastUiAt = now;
    }
    fpsFrames += 1;
    if (now - fpsStartedAt >= 1000) {
      $('fpsBadge').textContent = `${fpsFrames} FPS`;
      fpsFrames = 0;
      fpsStartedAt = now;
    }
    requestAnimationFrame(frame);
  };

  buildUpgrades();
  buildAchievements();
  syncSettings();
  updateUi();

  clickButton.addEventListener('click', handleClick);
  clickButton.addEventListener('pointerdown', () => clickButton.classList.add('pressed'));
  window.addEventListener('pointerup', () => clickButton.classList.remove('pressed'));
  window.addEventListener('pointercancel', () => clickButton.classList.remove('pressed'));
  document.addEventListener('keydown', event => {
    if (event.code === 'Space' && !event.repeat && document.activeElement === document.body) {
      event.preventDefault();
      handleClick({ clientX: 0, clientY: 0 });
    }
  });
  $('soundBtn').addEventListener('click', () => toggleSetting('sound'));
  $('settingsBtn').addEventListener('click', () => settingsDialog.showModal());
  $('closeSettingsBtn').addEventListener('click', () => settingsDialog.close());
  $('soundToggle').addEventListener('click', () => toggleSetting('sound'));
  $('hapticsToggle').addEventListener('click', () => toggleSetting('haptics'));
  $('motionToggle').addEventListener('click', () => toggleSetting('reducedMotion'));
  $('exportBtn').addEventListener('click', exportSave);
  importInput.addEventListener('change', importSave);
  $('resetBtn').addEventListener('click', resetGame);
  window.addEventListener('beforeunload', () => save(true));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) save(true);
    else lastFrameAt = performance.now();
  });
  setInterval(() => save(true), 5000);

  if (offline.gain > 0) setTimeout(() => toast(`Оффлайн-доход: +${engine.formatNumber(offline.gain)} квантов`), 500);
  requestAnimationFrame(frame);
})();
