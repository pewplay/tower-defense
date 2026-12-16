// ================================================================
//  TOWER DEFENSE — PewPlay original, revised.
//  Enemies march along a winding path to your castle; build arrow,
//  cannon, frost and sniper towers beside it, upgrade each twice,
//  and survive 20 waves on the Meadow, Canyon or Spiral map.
//  Classic keeps the original numbers (maps, tower/enemy tables,
//  wave composition, 200 gold, 20 lives, score lives*100+gold);
//  Gentle gives more gold and lives against softer waves,
//  Onslaught scores x1.5 against tougher ones. Towers live in
//  canonical map coordinates, so rotating the screen mid-game
//  just turns the view. All graphics/sounds are generated in
//  code. No network. Zero-bar HUD: map/mode top-left, big wave
//  board top-centre, red fullscreen + pause/sound top-right
//  (fullscreen also in the menu, hidden where unsupported).
// ================================================================
(function () {
  'use strict';

  var COLS = 16, ROWS = 10, WAVES = 20;
  var STEP = 1 / 120;           // fixed simulation step
  var MAPS = [
    { name: 'Meadow', path: [[-1, 2], [4, 2], [4, 7], [9, 7], [9, 3], [13, 3], [13, 8], [16, 8]] },
    { name: 'Canyon', path: [[-1, 1], [13, 1], [13, 4], [2, 4], [2, 7], [14, 7], [14, 10]] },
    { name: 'Spiral', path: [[-1, 9], [14, 9], [14, 1], [1, 1], [1, 7], [11, 7], [11, 3], [5, 3], [5, 5], [8, 5]] }
  ];
  var MODES = [
    { name: 'Gentle', gold: 260, lives: 30, hpK: 0.85, mult: 1 },
    { name: 'Classic', gold: 200, lives: 20, hpK: 1, mult: 1 },
    { name: 'Onslaught', gold: 240, lives: 20, hpK: 1.2, mult: 1.5 }
  ];
  var TOWERS = {
    arrow:  { name: 'Arrow',  glyph: '▲', color: '#8bd450', dark: '#20401a', cost: [50, 60, 90],    range: [2.6, 2.8, 3.1], dmg: [10, 18, 30],   rate: [0.5, 0.42, 0.34], blurb: 'fast shots' },
    cannon: { name: 'Cannon', glyph: '●', color: '#f2994a', dark: '#5c3405', cost: [90, 110, 150],  range: [2.4, 2.5, 2.7], dmg: [26, 44, 70],   rate: [1.4, 1.3, 1.2],   splash: [0.9, 1.05, 1.2], blurb: 'splash damage' },
    frost:  { name: 'Frost',  glyph: '✻', color: '#56ccf2', dark: '#0b3d55', cost: [70, 80, 110],   range: [2.2, 2.4, 2.6], dmg: [4, 7, 11],     rate: [0.9, 0.8, 0.7],   slow: [0.45, 0.55, 0.65], blurb: 'slows enemies' },
    sniper: { name: 'Sniper', glyph: '◎', color: '#bb6bd9', dark: '#3d1452', cost: [130, 150, 200], range: [4.5, 5, 5.6],   dmg: [70, 130, 220], rate: [2.2, 2.0, 1.8],   blurb: 'long range, big hits' }
  };
  var TKEYS = Object.keys(TOWERS);
  var ENEMIES = {
    runner: { name: 'runner', hp: 28,   speed: 2.4, reward: 6,   color: '#f2c94c', r: 0.22 },
    grunt:  { name: 'grunt',  hp: 60,   speed: 1.4, reward: 8,   color: '#eb5757', r: 0.28 },
    tank:   { name: 'tank',   hp: 220,  speed: 0.8, reward: 18,  color: '#828282', r: 0.36 },
    boss:   { name: 'boss',   hp: 1300, speed: 0.7, reward: 120, color: '#9b51e0', r: 0.45 }
  };
  var TARGETS = ['first', 'strong', 'close'];
  var TARGET_LABEL = { first: 'First', strong: 'Strongest', close: 'Closest' };

  // ── storage: old keys keep their names and JSON formats ──────
  // tower-defense:map, tower-defense:best-<map> (Classic score),
  // tower-defense:muted. New: mode, best-gentle-<map>,
  // best-onslaught-<map>, played, wins, save (Continue).
  function storeGet(key, fallback) {
    try {
      var v = localStorage.getItem('tower-defense:' + key);
      return v === null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  }
  function storeSet(key, value) {
    try { localStorage.setItem('tower-defense:' + key, JSON.stringify(value)); } catch (e) { /* full/blocked */ }
  }
  function storeDel(key) {
    try { localStorage.removeItem('tower-defense:' + key); } catch (e) { /* ignore */ }
  }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // ── sound: tiny WebAudio synth, generated in code ────────────
  var ac = null, master = null;
  var muted = !!storeGet('muted', false);
  function audio() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return ac; }
    try {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain(); master.gain.value = muted ? 0 : 0.5;
      master.connect(ac.destination);
    } catch (e) { ac = null; }
    return ac;
  }
  function tone(freq, dur, type, vol, slideTo, delay) {
    if (!audio() || muted) return;
    var t = ac.currentTime + (delay || 0), o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(vol || 0.07, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
  }
  var lastShotSfx = 0, lastPopSfx = 0;
  var sfx = {
    click: function () { tone(520, 0.05, 'triangle', 0.05); },
    error: function () { tone(160, 0.09, 'square', 0.06); },
    build: function () { tone(440, 0.08, 'triangle', 0.11); tone(660, 0.08, 'triangle', 0.09, null, 0.06); },
    upgrade: function () { tone(523, 0.11, 'triangle', 0.11); tone(659, 0.11, 'triangle', 0.11, null, 0.05); tone(784, 0.13, 'triangle', 0.11, null, 0.1); },
    sell: function () { tone(300, 0.1, 'sine', 0.1, 600); },
    horn: function () { tone(392, 0.14, 'square', 0.06); tone(523, 0.16, 'square', 0.06, null, 0.09); },
    leak: function () { tone(150, 0.2, 'sawtooth', 0.1, 90); },
    shoot: function (kind) {
      var now = performance.now();
      if (now - lastShotSfx < 70) return;
      lastShotSfx = now;
      if (kind === 'cannon') tone(120, 0.07, 'sine', 0.12);
      else if (kind === 'sniper') tone(1200, 0.07, 'sawtooth', 0.035, 300);
      else if (kind === 'frost') tone(900, 0.05, 'sine', 0.03);
      else tone(700, 0.04, 'triangle', 0.03);
    },
    pop: function (boss) {
      var now = performance.now();
      if (!boss && now - lastPopSfx < 90) return;
      lastPopSfx = now;
      tone(boss ? 200 : 600, 0.07, 'square', 0.045, boss ? 80 : 900);
    },
    win: function () { [523, 659, 784, 1046].forEach(function (f, i) { tone(f, 0.18, 'triangle', 0.12, null, i * 0.12); }); },
    lose: function () { [392, 330, 262, 196].forEach(function (f, i) { tone(f, 0.22, 'triangle', 0.11, null, i * 0.15); }); }
  };

  // ── DOM ───────────────────────────────────────────────────────
  function $(id) { return document.getElementById(id); }
  var canvas = $('game'), ctx = canvas.getContext('2d');
  var hudMode = $('hud-mode'), hudModeName = $('hud-mode-name'),
      scoreboard = $('scoreboard'), sbWave = $('sb-wave'),
      sbLives = $('sb-lives'), sbGold = $('sb-gold'), sbScore = $('sb-score');
  var msgEl = $('msg'), toolbar = $('toolbar');
  var buildPanel = $('build-panel'), selPanel = $('sel-panel'),
      selInfo = $('sel-info'), tbInfo = $('tb-info');
  var startEl = $('start'), overlay = $('overlay');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var W = 0, H = 0, DPR = 1, geo = { cell: 40, x: 0, y: 60, rot: false };
  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    layout();
  }
  window.addEventListener('resize', resize);
  function layout() {
    // rot: portrait turns the 16x10 map into a 10x16 view; the
    // toolbar rail (landscape) or bottom bar (portrait) is reserved.
    var rot = H > W;
    var cols = rot ? ROWS : COLS, rows = rot ? COLS : ROWS;
    // reserve the zero-bar HUD: mode + wave board on top, tower rail
    // on the right (landscape) or bottom bar (portrait, board turned)
    var top = rot ? 168 : (H < 520 ? 92 : 124);
    var right = rot ? 14 : 240, bottom = rot ? 208 : 18, left = 18;
    var aw = W - left - right, ah = H - top - bottom;
    var cell = Math.max(14, Math.floor(Math.min(aw / cols, ah / rows)));
    geo = {
      cell: cell, rot: rot,
      x: left + Math.max(0, (aw - cell * cols) / 2),
      y: top + Math.max(0, (ah - cell * rows) / 2)
    };
  }
  // canonical map coords <-> screen pixels (centre of a point)
  function toScreen(x, y) {
    var dx = geo.rot ? y : x, dy = geo.rot ? x : y;
    return { x: geo.x + dx * geo.cell, y: geo.y + dy * geo.cell };
  }
  function cellAtScreen(px, py) {
    var dx = Math.floor((px - geo.x) / geo.cell), dy = Math.floor((py - geo.y) / geo.cell);
    var cx = geo.rot ? dy : dx, cy = geo.rot ? dx : dy;
    return (cx >= 0 && cy >= 0 && cx < COLS && cy < ROWS) ? { cx: cx, cy: cy } : null;
  }

  // ── state ─────────────────────────────────────────────────────
  var mapIdx = clamp(storeGet('map', 0) | 0, 0, 2);
  var mode = clamp(storeGet('mode', 1) | 0, 0, 2);
  var state = 'menu';           // menu | play | pause | over
  var path = [], pathCells = {}, pathLen = 0;
  var towers = [], enemies = [], shots = [], effects = [], particles = [], floaters = [];
  var gold = 200, lives = 20, wave = 0, waveActive = false;
  var spawnQueue = [], spawnT = 0, speed = 1;
  var selected = null, buildType = null, hover = null, cursor = null, cursorShown = false;
  var kills = 0, leaked = 0, earned = 0, shake = 0, time = 0;
  var msgTimer = 0, saveTimer = 0, overKind = null;

  function M() { return MODES[mode]; }
  function bestKey(m, map) {
    return m === 1 ? 'best-' + map : 'best-' + MODES[m].name.toLowerCase() + '-' + map;
  }
  function best(m, map) { return storeGet(bestKey(m, map), 0) || 0; }
  function announce(text) { $('sr-status').textContent = text; }
  function showMsg(text, ms) {
    msgEl.textContent = text; msgEl.classList.remove('hidden');
    clearTimeout(msgTimer);
    msgTimer = setTimeout(function () { msgEl.classList.add('hidden'); }, ms || 1800);
    announce(text);
  }

  // ── map / path (canonical coordinates) ───────────────────────
  function buildPath() {
    var pts = MAPS[mapIdx].path;
    path = pts.map(function (p) { return { x: p[0] + 0.5, y: p[1] + 0.5 }; });
    pathCells = {}; pathLen = 0;
    for (var i = 0; i < pts.length - 1; i++) {
      var ax = pts[i][0], ay = pts[i][1], bx = pts[i + 1][0], by = pts[i + 1][1];
      var n = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
      for (var k = 0; k <= n; k++) {
        pathCells[(ax + Math.sign(bx - ax) * k) + ',' + (ay + Math.sign(by - ay) * k)] = true;
      }
      pathLen += n;
    }
  }
  function posAt(d) {
    var left = d;
    for (var i = 0; i < path.length - 1; i++) {
      var a = path[i], b = path[i + 1], seg = Math.hypot(b.x - a.x, b.y - a.y);
      if (left <= seg) return { x: a.x + (b.x - a.x) * (left / seg), y: a.y + (b.y - a.y) * (left / seg) };
      left -= seg;
    }
    return { x: path[path.length - 1].x, y: path[path.length - 1].y, end: true };
  }
  function dirAt(d) {
    var a = posAt(Math.max(0, d - 0.05)), b = posAt(d + 0.05);
    return Math.atan2(b.y - a.y, b.x - a.x);
  }

  // ── waves (original composition) ─────────────────────────────
  function composeWave(n) {
    var q = [], count = 6 + Math.floor(n * 1.6);
    for (var i = 0; i < count; i++) {
      var type = 'grunt';
      if (n >= 2 && i % 3 === 1) type = 'runner';
      if (n >= 4 && i % 5 === 4) type = 'tank';
      if (n >= 9 && i % 4 === 2) type = 'runner';
      if (n >= 12 && i % 3 === 0) type = 'tank';
      q.push({ type: type, gap: type === 'runner' ? 0.45 : type === 'tank' ? 1.1 : 0.7 });
    }
    if (n % 5 === 0) q.push({ type: 'boss', gap: 1.5 });
    return q;
  }
  function wavePreview(n) {
    var counts = {};
    composeWave(n).forEach(function (e) { counts[e.type] = (counts[e.type] || 0) + 1; });
    return ['grunt', 'runner', 'tank', 'boss'].filter(function (t) { return counts[t]; })
      .map(function (t) { return counts[t] + ' ' + t + (counts[t] > 1 ? 's' : ''); }).join(' · ');
  }
  function startWave() {
    if (state !== 'play') return;
    if (waveActive) {
      showMsg('Wave ' + wave + ' is still marching — ' + (enemies.length + spawnQueue.length) + ' to go');
      sfx.error(); return;
    }
    if (wave >= WAVES) return;
    wave++; waveActive = true;
    spawnQueue = composeWave(wave); spawnT = 0.2;
    sfx.horn();
    showMsg(wave % 5 === 0 ? 'Wave ' + wave + ' — boss incoming!' : 'Wave ' + wave + ' incoming');
    save(); refreshUI();
  }
  function spawn(type) {
    var base = ENEMIES[type];
    var hp = Math.round(base.hp * Math.pow(1 + wave * 0.24, 1.18) * M().hpK);
    enemies.push({
      type: type, hp: hp, max: hp, d: 0, speed: base.speed,
      reward: base.reward + Math.floor(wave / 4),
      slowT: 0, slowK: 0, r: base.r, color: base.color, wob: Math.random() * 6.28
    });
  }

  // ── towers ────────────────────────────────────────────────────
  function towerAt(cx, cy) {
    for (var i = 0; i < towers.length; i++) if (towers[i].cx === cx && towers[i].cy === cy) return towers[i];
    return null;
  }
  function canBuild(cx, cy) {
    return cx >= 0 && cy >= 0 && cx < COLS && cy < ROWS && !pathCells[cx + ',' + cy] && !towerAt(cx, cy);
  }
  function burst(x, y, colors, n, spd, life) {
    if (reduced) n = Math.min(n, 4);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * 6.283, v = spd * (0.3 + Math.random() * 0.7);
      particles.push({
        x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - spd * 0.25,
        t: life * (0.6 + Math.random() * 0.7), life: life,
        color: colors[i % colors.length], r: 2 + Math.random() * 2.4
      });
    }
  }
  function floater(text, x, y, color) {
    floaters.push({ text: text, x: x, y: y, t: 1.1, color: color || '#ffd166' });
  }
  function build(cx, cy, type, quiet) {
    var c = TOWERS[type].cost[0];
    if (pathCells[cx + ',' + cy]) { if (!quiet) { showMsg('Towers cannot stand on the path'); sfx.error(); } return false; }
    if (towerAt(cx, cy)) { if (!quiet) { selectTower(towerAt(cx, cy)); } return false; }
    if (gold < c) {
      if (!quiet) { showMsg('Need ' + c + ' gold for ' + TOWERS[type].name + ' — you have ' + gold); sfx.error(); }
      return false;
    }
    gold -= c;
    var t = { type: type, cx: cx, cy: cy, lvl: 0, cd: 0, spent: c, angle: -Math.PI / 2, target: 'first', kills: 0 };
    towers.push(t);
    var p = toScreen(cx + 0.5, cy + 0.5);
    burst(p.x, p.y, [TOWERS[type].color, '#ffffff'], 12, 110, 0.45);
    if (!quiet) {
      sfx.build();
      announce(TOWERS[type].name + ' tower built. ' + gold + ' gold left.');
      if (gold < c) buildType = null;
      save(); refreshUI();
    }
    return t;
  }
  function upgrade(t) {
    if (!t) return;
    if (t.lvl >= 2) { showMsg(TOWERS[t.type].name + ' is already at max level'); sfx.error(); return; }
    var c = TOWERS[t.type].cost[t.lvl + 1];
    if (gold < c) { showMsg('Need ' + c + ' gold to upgrade — you have ' + gold); sfx.error(); return; }
    gold -= c; t.spent += c; t.lvl++;
    var p = toScreen(t.cx + 0.5, t.cy + 0.5);
    burst(p.x, p.y, ['#ffd166', '#ffffff'], 18, 150, 0.6);
    sfx.upgrade();
    showMsg(TOWERS[t.type].name + ' upgraded to level ' + (t.lvl + 1));
    save(); refreshUI();
  }
  function sell(t) {
    if (!t) return;
    var back = Math.floor(t.spent * 0.7);
    gold += back;
    towers = towers.filter(function (x) { return x !== t; });
    if (selected === t) selected = null;
    sfx.sell();
    showMsg(TOWERS[t.type].name + ' sold for ' + back + ' gold');
    save(); refreshUI();
  }
  function selectTower(t) {
    selected = t; buildType = null;
    if (t) {
      cursor = { cx: t.cx, cy: t.cy };
      announce(TOWERS[t.type].name + ' level ' + (t.lvl + 1) + ' selected. Damage ' +
        TOWERS[t.type].dmg[t.lvl] + ', range ' + TOWERS[t.type].range[t.lvl] + '.');
    }
    refreshUI();
  }
  function chooseBuild(type) {
    buildType = buildType === type ? null : type;
    selected = null;
    sfx.click();
    if (buildType) announce(TOWERS[type].name + ' chosen, ' + TOWERS[type].cost[0] + ' gold. Tap a grass tile to build.');
    refreshUI();
  }

  // ── simulation ────────────────────────────────────────────────
  function step(dt) {
    time += dt;
    if (spawnQueue.length) {
      spawnT -= dt;
      if (spawnT <= 0) { var e0 = spawnQueue.shift(); spawn(e0.type); spawnT = e0.gap; }
    }
    for (var i = enemies.length - 1; i >= 0; i--) {
      var e = enemies[i];
      e.slowT = Math.max(0, e.slowT - dt);
      e.d += e.speed * (e.slowT > 0 ? 1 - e.slowK : 1) * dt;
      if (e.d >= pathLen) {
        enemies.splice(i, 1);
        var cost = e.type === 'boss' ? 5 : 1;
        lives -= cost; leaked++;
        if (!reduced) shake = Math.max(shake, e.type === 'boss' ? 9 : 5);
        sfx.leak();
        var bp = toScreen(path[path.length - 1].x, path[path.length - 1].y);
        burst(clamp(bp.x, 20, W - 20), clamp(bp.y, 20, H - 20), ['#eb5757', '#ffd166'], 16, 160, 0.6);
        if (lives <= 0) { lives = 0; refreshUI(); return lose(); }
        showMsg((e.type === 'boss' ? 'The boss broke through! −5 lives' : 'An enemy reached the castle! −1 life') +
          ' — ' + lives + ' left');
        refreshUI();
      }
    }
    for (var ti = 0; ti < towers.length; ti++) {
      var t = towers[ti], T = TOWERS[t.type];
      t.cd -= dt;
      var range = T.range[t.lvl], target = null, bestScore = null;
      for (var ei = 0; ei < enemies.length; ei++) {
        var en = enemies[ei], p = posAt(en.d);
        var dist = Math.hypot(p.x - (t.cx + 0.5), p.y - (t.cy + 0.5));
        if (dist > range) continue;
        var score = t.target === 'strong' ? en.hp : t.target === 'close' ? -dist : en.d;
        if (bestScore === null || score > bestScore) { bestScore = score; target = en; }
      }
      if (target) {
        var tp = posAt(target.d);
        t.angle = Math.atan2(tp.y - t.cy - 0.5, tp.x - t.cx - 0.5);
        if (t.cd <= 0) { t.cd = T.rate[t.lvl]; fire(t, target); }
      }
    }
    for (var si = shots.length - 1; si >= 0; si--) {
      var s = shots[si];
      var alive = s.target && enemies.indexOf(s.target) >= 0;
      var tp2 = alive ? posAt(s.target.d) : s.last;
      s.last = tp2;
      var dx = tp2.x - s.x, dy = tp2.y - s.y, d = Math.hypot(dx, dy), mv = s.speed * dt;
      if (d <= mv || d === 0) { impact(s, tp2); shots.splice(si, 1); }
      else { s.x += dx / d * mv; s.y += dy / d * mv; }
    }
    for (var fi = effects.length - 1; fi >= 0; fi--) {
      effects[fi].t -= dt;
      if (effects[fi].t <= 0) effects.splice(fi, 1);
    }
    if (waveActive && !spawnQueue.length && !enemies.length) {
      waveActive = false;
      var bonus = 20 + wave * 3;
      gold += bonus; earned += bonus;
      showMsg('Wave ' + wave + ' cleared! +' + bonus + ' gold');
      tone(659, 0.12, 'triangle', 0.09); tone(880, 0.14, 'triangle', 0.09, null, 0.09);
      if (wave >= WAVES) { refreshUI(); return win(); }
      save(); refreshUI();
    }
  }
  function fire(t, e) {
    var T = TOWERS[t.type], from = { x: t.cx + 0.5, y: t.cy + 0.5 };
    sfx.shoot(t.type);
    if (t.type === 'sniper' || t.type === 'frost') {
      effects.push({ type: 'beam', a: from, b: posAt(e.d), t: t.type === 'frost' ? 0.18 : 0.15, life: 0.18, color: T.color });
      if (t.type === 'frost') { e.slowT = 1.6; e.slowK = T.slow[t.lvl]; }
      damage(e, T.dmg[t.lvl], t);
      return;
    }
    shots.push({
      type: t.type, x: from.x, y: from.y, target: e, last: posAt(e.d),
      speed: t.type === 'cannon' ? 7 : 14, dmg: T.dmg[t.lvl],
      splash: T.splash ? T.splash[t.lvl] : 0, from: t
    });
  }
  function impact(s, p) {
    if (s.splash) {
      enemies.slice().forEach(function (e) {
        var q = posAt(e.d);
        if (Math.hypot(q.x - p.x, q.y - p.y) <= s.splash) damage(e, s.dmg, s.from);
      });
      effects.push({ type: 'boom', p: p, r: s.splash, t: 0.3, life: 0.3 });
      var sp = toScreen(p.x, p.y);
      burst(sp.x, sp.y, ['#f2994a', '#ffd166', '#555555'], 10, 120, 0.4);
    } else if (s.target && enemies.indexOf(s.target) >= 0) {
      damage(s.target, s.dmg, s.from);
    }
  }
  function damage(e, dmg, from) {
    e.hp -= dmg;
    if (e.hp <= 0 && enemies.indexOf(e) >= 0) {
      enemies.splice(enemies.indexOf(e), 1);
      gold += e.reward; earned += e.reward; kills++;
      if (from) from.kills++;
      var p = posAt(e.d), sp = toScreen(p.x, p.y);
      burst(sp.x, sp.y, [e.color, '#ffffff'], e.type === 'boss' ? 40 : 10, 160, 0.5);
      floater('+' + e.reward, sp.x, sp.y - 12);
      sfx.pop(e.type === 'boss');
      if (e.type === 'boss') showMsg('Boss down! +' + e.reward + ' gold');
      refreshUI();
    }
  }
  function score() { return Math.round((lives * 100 + gold) * M().mult); }
  function win() {
    state = 'over'; overKind = 'win';
    var sc = score(), b = best(mode, mapIdx), rec = sc > b;
    if (rec) storeSet(bestKey(mode, mapIdx), sc);
    storeSet('wins', (storeGet('wins', 0) || 0) + 1);
    storeDel('save'); refreshContinue();
    sfx.win();
    burst(W / 2, H / 2, ['#8bd450', '#ffd166', '#ffffff'], 70, 380, 1.3);
    showOver(rec ? 'Victory — new record!' : 'Victory!',
      MAPS[mapIdx].name + ' defended through all ' + WAVES + ' waves on ' + M().name + '.',
      [['Score', sc], ['Lives left', lives], ['Gold', gold], ['Kills', kills], ['Best', Math.max(b, sc)]]);
  }
  function lose() {
    state = 'over'; overKind = 'lose';
    storeDel('save'); refreshContinue();
    sfx.lose();
    showOver('The castle has fallen',
      MAPS[mapIdx].name + ' · ' + M().name + ' · reached wave ' + wave + ' of ' + WAVES + '.',
      [['Wave', wave + '/' + WAVES], ['Kills', kills], ['Gold earned', earned], ['Best', best(mode, mapIdx) || '—']]);
  }

  // ── drawing ───────────────────────────────────────────────────
  var PALETTES = [
    { // Meadow
      light: { bg: '#2e5c26', a: '#5da244', b: '#54963c', pathEdge: '#a7834f', path: '#c9a36a', decor: '#3f7a30', flower: '#ffd166' },
      dark:  { bg: '#101f0c', a: '#2c5224', b: '#264a1f', pathEdge: '#6e5836', path: '#8a6f45', decor: '#1c3a16', flower: '#c9a36a' }
    },
    { // Canyon
      light: { bg: '#8a5a33', a: '#d9b380', b: '#cfa873', pathEdge: '#9c6b3f', path: '#c08a52', decor: '#b3854f', flower: '#c96f4a' },
      dark:  { bg: '#33200f', a: '#7a5a36', b: '#6e5130', pathEdge: '#5c3d20', path: '#7d5730', decor: '#4f3a20', flower: '#a85a3a' }
    },
    { // Spiral
      light: { bg: '#274b4a', a: '#4a8a7a', b: '#417d6e', pathEdge: '#8a7a5c', path: '#b3a077', decor: '#35685a', flower: '#bb6bd9' },
      dark:  { bg: '#0d2422', a: '#27544a', b: '#214a40', pathEdge: '#574c38', path: '#77684c', decor: '#173a32', flower: '#9b51e0' }
    }
  ];
  function palette() {
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    return PALETTES[mapIdx][dark ? 'dark' : 'light'];
  }
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  }
  function circle(x, y, r, fill) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  }
  function cellHash(cx, cy) {
    var h = (cx * 374761393 + cy * 668265263 + mapIdx * 974634) | 0;
    h = (h ^ (h >> 13)) | 0; h = Math.imul(h, 1274126177);
    return ((h ^ (h >> 16)) >>> 0) / 4294967296;
  }
  function draw() {
    var pal = palette(), cell = geo.cell;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, pal.a); grad.addColorStop(1, pal.bg);
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    if (shake > 0) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
      shake = Math.max(0, shake - 0.6);
    }
    // board frame + chequered ground with deterministic decor; the
    // chequer runs to the screen edges so the meadow fills the view,
    // dimmed outside the board with trees (rocks in the Canyon)
    var tl = toScreen(0, 0), br = toScreen(COLS, ROWS);
    var bx = Math.min(tl.x, br.x), by = Math.min(tl.y, br.y);
    var bw = Math.abs(br.x - tl.x), bh = Math.abs(br.y - tl.y);
    var colsV = geo.rot ? ROWS : COLS, rowsV = geo.rot ? COLS : ROWS;
    var i0 = Math.floor(-bx / cell), i1 = Math.ceil((W - bx) / cell);
    var j0 = Math.floor(-by / cell), j1 = Math.ceil((H - by) / cell);
    for (var tj = j0; tj < j1; tj++) for (var ti = i0; ti < i1; ti++) {
      if (ti >= 0 && ti < colsV && tj >= 0 && tj < rowsV) continue;
      var tx = bx + ti * cell, ty = by + tj * cell;
      ctx.fillStyle = (ti + tj) % 2 ? pal.b : pal.a;
      ctx.fillRect(tx, ty, cell + 1, cell + 1);
      ctx.fillStyle = 'rgba(0,0,0,.16)';
      ctx.fillRect(tx, ty, cell + 1, cell + 1);
      var th = cellHash(ti + 40, tj + 40);
      if (th < 0.15 && cell > 22) {
        var cxp = tx + cell * (0.3 + th * 2), cyp = ty + cell * 0.55, tr = cell * 0.3;
        if (mapIdx === 1) {
          ctx.fillStyle = pal.decor;
          ctx.beginPath();
          ctx.moveTo(cxp - tr, cyp + tr * 0.7); ctx.lineTo(cxp - tr * 0.3, cyp - tr * 0.8);
          ctx.lineTo(cxp + tr * 0.6, cyp - tr * 0.4); ctx.lineTo(cxp + tr, cyp + tr * 0.7);
          ctx.closePath(); ctx.fill();
        } else {
          ctx.fillStyle = '#6b4a2a';
          ctx.fillRect(cxp - cell * 0.035, cyp, cell * 0.07, cell * 0.24);
          circle(cxp, cyp - tr * 0.55, tr * 0.72, pal.decor);
          circle(cxp - tr * 0.55, cyp - tr * 0.1, tr * 0.52, pal.decor);
          circle(cxp + tr * 0.55, cyp - tr * 0.1, tr * 0.52, pal.decor);
        }
      }
    }
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    rr(bx - 6, by - 4, bw + 12, bh + 14, 14); ctx.fill();
    for (var cy = 0; cy < ROWS; cy++) for (var cx = 0; cx < COLS; cx++) {
      var s = toScreen(cx, cy);
      var x = geo.rot ? s.x - cell : s.x, y = geo.rot ? s.y - cell : s.y;
      // toScreen maps canonical point; a canonical cell's screen
      // square starts at toScreen(cx,cy) in landscape and at
      // toScreen(cx+1,cy+1)-cell in portrait (axes swapped).
      var c0 = toScreen(cx, cy), c1 = toScreen(cx + 1, cy + 1);
      x = Math.min(c0.x, c1.x); y = Math.min(c0.y, c1.y);
      ctx.fillStyle = (cx + cy) % 2 ? pal.b : pal.a;
      ctx.fillRect(x, y, cell, cell);
      if (!pathCells[cx + ',' + cy] && !towerAt(cx, cy)) {
        var h = cellHash(cx, cy);
        if (h < 0.3) {
          ctx.strokeStyle = pal.decor; ctx.lineWidth = Math.max(1.4, cell * 0.045);
          ctx.lineCap = 'round';
          var gx = x + cell * (0.25 + h), gy = y + cell * 0.72;
          ctx.beginPath();
          ctx.moveTo(gx, gy); ctx.lineTo(gx - cell * 0.07, gy - cell * 0.2);
          ctx.moveTo(gx + cell * 0.12, gy); ctx.lineTo(gx + cell * 0.12, gy - cell * 0.26);
          ctx.moveTo(gx + cell * 0.24, gy); ctx.lineTo(gx + cell * 0.31, gy - cell * 0.18);
          ctx.stroke();
        } else if (h > 0.93) {
          circle(x + cell * 0.3, y + cell * 0.34, cell * 0.055, pal.flower);
          circle(x + cell * 0.62, y + cell * 0.6, cell * 0.045, pal.flower);
        }
      }
    }
    // path
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = pal.pathEdge; ctx.lineWidth = cell * 0.88;
    ctx.beginPath();
    path.forEach(function (p, i) { var s = toScreen(p.x, p.y); i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); });
    ctx.stroke();
    ctx.strokeStyle = pal.path; ctx.lineWidth = cell * 0.68; ctx.stroke();
    // direction chevrons drifting towards the castle
    ctx.strokeStyle = 'rgba(90,60,25,.35)'; ctx.lineWidth = Math.max(2, cell * 0.07);
    var off = reduced ? 0 : (time * 0.55) % 1.6;
    for (var d = 0.8 + off; d < pathLen - 0.4; d += 1.6) {
      var pp = posAt(d), sp = toScreen(pp.x, pp.y);
      var ang = dirAt(d);
      if (geo.rot) ang = Math.PI / 2 - ang;
      ctx.save(); ctx.translate(sp.x, sp.y); ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(-cell * 0.11, -cell * 0.13); ctx.lineTo(cell * 0.1, 0); ctx.lineTo(-cell * 0.11, cell * 0.13);
      ctx.stroke(); ctx.restore();
    }
    drawCastle(cell);
    drawGate(cell);
    // build ghost / cursor / selected range
    var focus = hover || (cursorShown ? cursor : null);
    if (state === 'play' && buildType && focus) {
      var ok = canBuild(focus.cx, focus.cy) && gold >= TOWERS[buildType].cost[0];
      var fs = toScreen(focus.cx + 0.5, focus.cy + 0.5);
      ctx.fillStyle = ok ? 'rgba(255,255,255,.28)' : 'rgba(255,60,60,.38)';
      ctx.fillRect(fs.x - cell / 2, fs.y - cell / 2, cell, cell);
      if (canBuild(focus.cx, focus.cy)) {
        ctx.strokeStyle = 'rgba(255,255,255,.65)'; ctx.lineWidth = 2;
        ctx.setLineDash([6, 5]);
        ctx.beginPath(); ctx.arc(fs.x, fs.y, TOWERS[buildType].range[0] * cell, 0, 6.283); ctx.stroke();
        ctx.setLineDash([]);
        drawTowerShape(focus.cx, focus.cy, buildType, 0, -Math.PI / 2, 0.75);
      }
    }
    if (state === 'play' && cursorShown && cursor && !buildType) {
      var cs = toScreen(cursor.cx + 0.5, cursor.cy + 0.5);
      ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3;
      rr(cs.x - cell / 2 + 2, cs.y - cell / 2 + 2, cell - 4, cell - 4, 6); ctx.stroke();
    }
    towers.forEach(function (t) {
      if (selected === t) {
        var s = toScreen(t.cx + 0.5, t.cy + 0.5);
        ctx.fillStyle = 'rgba(255,255,255,.13)';
        ctx.beginPath(); ctx.arc(s.x, s.y, TOWERS[t.type].range[t.lvl] * cell, 0, 6.283); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 2; ctx.stroke();
      }
      drawTowerShape(t.cx, t.cy, t.type, t.lvl, t.angle, 1);
    });
    enemies.forEach(function (e) { drawEnemy(e, cell); });
    shots.forEach(function (s) {
      var p = toScreen(s.x, s.y);
      circle(p.x, p.y, s.type === 'cannon' ? cell * 0.12 : cell * 0.06, s.type === 'cannon' ? '#333333' : '#fff8d6');
    });
    effects.forEach(function (ef) {
      if (ef.type === 'beam') {
        var a = toScreen(ef.a.x, ef.a.y), b = toScreen(ef.b.x, ef.b.y);
        ctx.strokeStyle = ef.color; ctx.globalAlpha = clamp(ef.t / ef.life, 0, 1) * 0.9;
        ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (ef.type === 'boom') {
        var p = toScreen(ef.p.x, ef.p.y);
        ctx.fillStyle = 'rgba(255,170,60,' + (clamp(ef.t / ef.life, 0, 1) * 0.55) + ')';
        ctx.beginPath(); ctx.arc(p.x, p.y, ef.r * cell * (1.25 - ef.t), 0, 6.283); ctx.fill();
      }
    });
    // particles + floaters (screen space)
    for (var i = particles.length - 1; i >= 0; i--) {
      var pt = particles[i];
      if (state === 'play' || state === 'over') {
        pt.t -= 1 / 60; pt.x += pt.vx / 60; pt.y += pt.vy / 60; pt.vy += 260 / 60;
      }
      if (pt.t <= 0) { particles.splice(i, 1); continue; }
      ctx.globalAlpha = clamp(pt.t / pt.life, 0, 1);
      circle(pt.x, pt.y, pt.r, pt.color);
      ctx.globalAlpha = 1;
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (var j = floaters.length - 1; j >= 0; j--) {
      var f = floaters[j];
      if (state === 'play') { f.t -= 1 / 60; f.y -= 34 / 60; }
      if (f.t <= 0) { floaters.splice(j, 1); continue; }
      ctx.globalAlpha = clamp(f.t, 0, 1);
      ctx.font = '900 ' + Math.max(12, cell * 0.34) + 'px system-ui, sans-serif';
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
      ctx.globalAlpha = 1;
    }
  }
  function drawCastle(cell) {
    var end = path[path.length - 1], s = toScreen(end.x, end.y);
    var bx = clamp(s.x, geo.x + cell * 0.55, geo.x + cell * ((geo.rot ? ROWS : COLS) - 0.55));
    var by = clamp(s.y, geo.y + cell * 0.55, geo.y + cell * ((geo.rot ? COLS : ROWS) - 0.55));
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.beginPath(); ctx.ellipse(bx + 2, by + cell * 0.42, cell * 0.46, cell * 0.16, 0, 0, 6.283); ctx.fill();
    ctx.fillStyle = '#3d5a80';
    rr(bx - cell * 0.46, by - cell * 0.3, cell * 0.92, cell * 0.72, cell * 0.1); ctx.fill();
    ctx.fillStyle = '#2f4666';
    [-0.34, -0.06, 0.22].forEach(function (o) {
      ctx.fillRect(bx + cell * o, by - cell * 0.46, cell * 0.16, cell * 0.2);
    });
    ctx.fillStyle = '#1d2b3d';
    rr(bx - cell * 0.13, by + cell * 0.02, cell * 0.26, cell * 0.4, cell * 0.12); ctx.fill();
    ctx.fillStyle = '#e0fbfc';
    ctx.fillRect(bx - cell * 0.02, by - cell * 0.86, cell * 0.04, cell * 0.44);
    ctx.fillStyle = '#ee6c4d';
    ctx.beginPath();
    ctx.moveTo(bx + cell * 0.02, by - cell * 0.86);
    ctx.lineTo(bx + cell * 0.38, by - cell * 0.75);
    ctx.lineTo(bx + cell * 0.02, by - cell * 0.64);
    ctx.closePath(); ctx.fill();
    // lives pips over the castle
    if (state !== 'menu') {
      ctx.font = '900 ' + Math.max(11, cell * 0.3) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      var label = '♥ ' + lives, tw = ctx.measureText(label).width + 12;
      rr(bx - tw / 2, by - cell * 1.28, tw, Math.max(16, cell * 0.42), 4); ctx.fill();
      ctx.fillStyle = '#ffb3b3'; ctx.fillText(label, bx, by - cell * 1.28 + Math.max(16, cell * 0.42) / 2 + 1);
    }
  }
  function drawGate(cell) {
    var start = path[0], s = toScreen(start.x, start.y);
    var gx = clamp(s.x, geo.x + cell * 0.3, geo.x + cell * ((geo.rot ? ROWS : COLS) - 0.3));
    var gy = clamp(s.y, geo.y + cell * 0.3, geo.y + cell * ((geo.rot ? COLS : ROWS) - 0.3));
    ctx.fillStyle = '#4a3a2a';
    rr(gx - cell * 0.34, gy - cell * 0.34, cell * 0.68, cell * 0.68, cell * 0.14); ctx.fill();
    ctx.fillStyle = '#170f08';
    rr(gx - cell * 0.2, gy - cell * 0.2, cell * 0.4, cell * 0.4, cell * 0.18); ctx.fill();
  }
  function drawTowerShape(cx, cy, type, lvl, angle, alpha) {
    var cell = geo.cell, T = TOWERS[type], s = toScreen(cx + 0.5, cy + 0.5);
    ctx.save(); ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.beginPath(); ctx.ellipse(s.x + 2, s.y + cell * 0.32, cell * 0.38, cell * 0.14, 0, 0, 6.283); ctx.fill();
    ctx.fillStyle = '#e8e2d0';
    rr(s.x - cell * 0.38, s.y - cell * 0.38, cell * 0.76, cell * 0.76, cell * 0.16); ctx.fill();
    ctx.strokeStyle = 'rgba(90,75,50,.45)'; ctx.lineWidth = Math.max(1.2, cell * 0.035); ctx.stroke();
    // barrel under the cap, pointing at the target
    var scrAngle = geo.rot ? Math.PI / 2 - angle : angle;
    ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(scrAngle);
    ctx.fillStyle = '#2d2d2d';
    var bl = type === 'sniper' ? 0.5 : type === 'cannon' ? 0.38 : 0.33;
    var bw2 = type === 'cannon' ? 0.19 : 0.13;
    rr(0, -cell * bw2 / 2, cell * bl, cell * bw2, cell * 0.05); ctx.fill();
    ctx.restore();
    circle(s.x, s.y, cell * 0.28, T.color);
    ctx.strokeStyle = T.dark; ctx.lineWidth = Math.max(1.4, cell * 0.04);
    ctx.beginPath(); ctx.arc(s.x, s.y, cell * 0.28, 0, 6.283); ctx.stroke();
    // glyph: shape tells the tower kind, not colour alone
    ctx.fillStyle = T.dark; ctx.strokeStyle = T.dark;
    var r = cell * 0.15;
    if (type === 'arrow') {
      ctx.beginPath();
      ctx.moveTo(s.x, s.y - r); ctx.lineTo(s.x + r * 0.85, s.y + r * 0.75); ctx.lineTo(s.x - r * 0.85, s.y + r * 0.75);
      ctx.closePath(); ctx.fill();
    } else if (type === 'cannon') {
      circle(s.x, s.y, r * 0.72, T.dark);
      circle(s.x - r * 0.25, s.y - r * 0.25, r * 0.22, '#ffd9b0');
    } else if (type === 'frost') {
      ctx.lineWidth = Math.max(1.8, cell * 0.05); ctx.lineCap = 'round';
      for (var k = 0; k < 3; k++) {
        var a = k * Math.PI / 3;
        ctx.beginPath();
        ctx.moveTo(s.x - Math.cos(a) * r, s.y - Math.sin(a) * r);
        ctx.lineTo(s.x + Math.cos(a) * r, s.y + Math.sin(a) * r);
        ctx.stroke();
      }
    } else { // sniper crosshair
      ctx.lineWidth = Math.max(1.8, cell * 0.05); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(s.x, s.y, r * 0.8, 0, 6.283); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(s.x - r * 1.15, s.y); ctx.lineTo(s.x - r * 0.35, s.y);
      ctx.moveTo(s.x + r * 0.35, s.y); ctx.lineTo(s.x + r * 1.15, s.y);
      ctx.moveTo(s.x, s.y - r * 1.15); ctx.lineTo(s.x, s.y - r * 0.35);
      ctx.moveTo(s.x, s.y + r * 0.35); ctx.lineTo(s.x, s.y + r * 1.15);
      ctx.stroke();
      circle(s.x, s.y, r * 0.22, T.dark);
    }
    for (var p = 0; p < lvl; p++) {
      circle(s.x - cell * 0.26 + p * cell * 0.15, s.y - cell * 0.3, cell * 0.062, '#ffd166');
      ctx.strokeStyle = '#8a5d00'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(s.x - cell * 0.26 + p * cell * 0.15, s.y - cell * 0.3, cell * 0.062, 0, 6.283); ctx.stroke();
    }
    ctx.restore();
  }
  function drawEnemy(e, cell) {
    var p = posAt(e.d), s = toScreen(p.x, p.y), r = e.r * cell;
    var bob = reduced ? 0 : Math.sin(time * 9 + e.wob) * cell * 0.02;
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.beginPath(); ctx.ellipse(s.x, s.y + r * 0.78, r, r * 0.34, 0, 0, 6.283); ctx.fill();
    var ang = dirAt(e.d);
    if (geo.rot) ang = Math.PI / 2 - ang;
    ctx.save(); ctx.translate(s.x, s.y + bob);
    if (e.type === 'runner') {
      ctx.rotate(ang);
      ctx.fillStyle = e.color;
      ctx.beginPath();
      ctx.moveTo(r * 1.25, 0); ctx.lineTo(-r * 0.85, -r * 0.9); ctx.lineTo(-r * 0.45, 0); ctx.lineTo(-r * 0.85, r * 0.9);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#8a5d00'; ctx.lineWidth = Math.max(1.2, cell * 0.035); ctx.stroke();
    } else if (e.type === 'tank') {
      ctx.fillStyle = e.color;
      rr(-r, -r, r * 2, r * 2, r * 0.3); ctx.fill();
      ctx.strokeStyle = '#4d4d4d'; ctx.lineWidth = Math.max(1.4, cell * 0.04); ctx.stroke();
      ctx.strokeStyle = '#5c5c5c'; ctx.lineWidth = Math.max(2, cell * 0.06);
      ctx.beginPath();
      ctx.moveTo(-r, -r * 0.35); ctx.lineTo(r, -r * 0.35);
      ctx.moveTo(-r, r * 0.4); ctx.lineTo(r, r * 0.4);
      ctx.stroke();
      circle(0, 0, r * 0.3, '#a8a8a8');
    } else {
      circle(0, 0, r, e.color);
      ctx.strokeStyle = e.type === 'boss' ? '#5c1a8a' : '#8a2020';
      ctx.lineWidth = Math.max(1.4, cell * 0.04);
      ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.283); ctx.stroke();
      if (e.type === 'boss') {
        ctx.fillStyle = '#ffd166';
        ctx.beginPath();
        ctx.moveTo(-r * 0.62, -r * 0.78); ctx.lineTo(-r * 0.62, -r * 1.25); ctx.lineTo(-r * 0.2, -r * 0.95);
        ctx.lineTo(0, -r * 1.38); ctx.lineTo(r * 0.2, -r * 0.95); ctx.lineTo(r * 0.62, -r * 1.25);
        ctx.lineTo(r * 0.62, -r * 0.78); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#8a5d00'; ctx.lineWidth = 1.2; ctx.stroke();
      }
    }
    // eyes look along the path
    var ex = Math.cos(ang) * r * 0.28, ey = Math.sin(ang) * r * 0.28;
    var px = -Math.sin(ang) * r * 0.34, py = Math.cos(ang) * r * 0.34;
    [[ex + px, ey + py], [ex - px, ey - py]].forEach(function (o) {
      circle(o[0], o[1], r * 0.21, '#ffffff');
      circle(o[0] + Math.cos(ang) * r * 0.07, o[1] + Math.sin(ang) * r * 0.07, r * 0.1, '#111111');
    });
    ctx.restore();
    if (e.slowT > 0) {
      ctx.strokeStyle = '#a8e6ff'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(s.x, s.y + bob, r + 3, 0, 6.283); ctx.stroke();
      ctx.fillStyle = '#dff6ff';
      ctx.font = '900 ' + Math.max(10, cell * 0.26) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('✻', s.x + r + 4, s.y + bob - r - 2);
    }
    if (e.hp < e.max) {
      var w = Math.max(r * 2, 18);
      ctx.fillStyle = 'rgba(40,0,0,.75)';
      ctx.fillRect(s.x - w / 2, s.y + bob - r - 9, w, 4.5);
      ctx.fillStyle = e.hp / e.max > 0.35 ? '#6fcf97' : '#eb5757';
      ctx.fillRect(s.x - w / 2, s.y + bob - r - 9, w * clamp(e.hp / e.max, 0, 1), 4.5);
    }
  }

  // ── Continue autosave ─────────────────────────────────────────
  function save() {
    if (state !== 'play' && state !== 'pause') return;
    storeSet('save', {
      v: 1, map: mapIdx, mode: mode, gold: gold, lives: lives,
      wave: wave, waveActive: waveActive, spawnQueue: spawnQueue, spawnT: spawnT,
      speed: speed, kills: kills, leaked: leaked, earned: earned,
      towers: towers.map(function (t) {
        return { type: t.type, cx: t.cx, cy: t.cy, lvl: t.lvl, cd: t.cd, spent: t.spent, angle: t.angle, target: t.target, kills: t.kills };
      }),
      enemies: enemies.map(function (e) {
        return { type: e.type, hp: e.hp, max: e.max, d: e.d, speed: e.speed, reward: e.reward, slowT: e.slowT, slowK: e.slowK, r: e.r, color: e.color, wob: e.wob };
      }),
      shots: shots.map(function (s) {
        return { type: s.type, x: s.x, y: s.y, last: s.last, speed: s.speed, dmg: s.dmg, splash: s.splash, target: enemies.indexOf(s.target) };
      })
    });
    refreshContinue();
  }
  function loadSave() {
    var s = storeGet('save', null);
    if (!s || !s.towers || typeof s.wave !== 'number') return false;
    mapIdx = clamp(s.map | 0, 0, 2); mode = clamp(s.mode | 0, 0, 2);
    buildPath();
    gold = s.gold; lives = s.lives; wave = s.wave; waveActive = !!s.waveActive;
    spawnQueue = s.spawnQueue || []; spawnT = s.spawnT || 0;
    speed = clamp(s.speed | 0, 1, 3) || 1;
    kills = s.kills || 0; leaked = s.leaked || 0; earned = s.earned || 0;
    towers = s.towers; enemies = s.enemies || [];
    shots = (s.shots || []).map(function (sh) {
      return { type: sh.type, x: sh.x, y: sh.y, last: sh.last, speed: sh.speed, dmg: sh.dmg, splash: sh.splash, target: sh.target >= 0 ? enemies[sh.target] : null, from: null };
    });
    effects = []; particles = []; floaters = [];
    selected = null; buildType = null; hover = null;
    return true;
  }
  function refreshContinue() {
    var s = storeGet('save', null), btn = $('btn-continue');
    if (s && s.towers && typeof s.wave === 'number') {
      btn.textContent = 'Continue defense — ' + MAPS[clamp(s.map | 0, 0, 2)].name + ', ' +
        MODES[clamp(s.mode | 0, 0, 2)].name + ', wave ' + Math.max(1, s.wave) + '/' + WAVES;
      btn.classList.remove('hidden');
    } else btn.classList.add('hidden');
  }

  // ── flow ──────────────────────────────────────────────────────
  function showPlayUI(on) {
    hudMode.classList.toggle('hidden', !on);
    scoreboard.classList.toggle('hidden', !on);
    toolbar.classList.toggle('hidden', !on);
    $('btn-pause').classList.toggle('hidden', !on);
  }
  function newGame() {
    buildPath();
    towers = []; enemies = []; shots = []; effects = []; particles = []; floaters = [];
    gold = M().gold; lives = M().lives; wave = 0; waveActive = false;
    spawnQueue = []; spawnT = 0; speed = 1;
    selected = null; buildType = null; hover = null; cursorShown = false;
    cursor = { cx: 7, cy: 4 };
    kills = 0; leaked = 0; earned = 0; time = 0; shake = 0;
    storeSet('map', mapIdx); storeSet('mode', mode);
    storeSet('played', (storeGet('played', 0) || 0) + 1);
    state = 'play'; overKind = null;
    startEl.classList.add('hidden'); overlay.classList.add('hidden');
    showPlayUI(true); layout(); refreshUI(); save();
    showMsg('Pick a tower, tap grass to build, then start wave 1');
    announce(MAPS[mapIdx].name + ', ' + M().name + '. ' + gold + ' gold, ' + lives + ' lives. Build towers, then start wave 1.');
  }
  function continueGame() {
    if (!loadSave()) { refreshContinue(); return; }
    state = 'play'; overKind = null;
    startEl.classList.add('hidden'); overlay.classList.add('hidden');
    showPlayUI(true); layout(); refreshUI();
    showMsg('Defense resumed — wave ' + Math.max(1, wave) + '/' + WAVES);
  }
  function pauseGame() {
    if (state !== 'play') return;
    state = 'pause'; save();
    $('ov-title').textContent = 'Paused';
    $('ov-name').textContent = MAPS[mapIdx].name + ' · ' + M().name;
    $('ov-text').textContent = 'Wave ' + wave + '/' + WAVES + ' · ♥ ' + lives + ' · ● ' + gold +
      (waveActive ? ' · ' + (enemies.length + spawnQueue.length) + ' enemies to go' : ' · build, then start the next wave');
    $('ov-stats').innerHTML = '';
    $('ov-primary').textContent = 'Resume';
    $('ov-secondary').textContent = 'Main menu';
    overlay.classList.remove('hidden');
    $('ov-primary').focus();
  }
  function resumeGame() {
    if (state !== 'pause') return;
    state = 'play';
    overlay.classList.add('hidden');
    canvas.focus();
  }
  function showOver(title, text, stats) {
    $('ov-title').textContent = overKind === 'win' ? 'All 20 waves stopped' : 'Game over';
    $('ov-name').textContent = title;
    $('ov-text').textContent = text;
    $('ov-stats').innerHTML = stats.map(function (s) {
      return '<div class="ov-stat"><b>' + s[1] + '</b><span>' + s[0] + '</span></div>';
    }).join('');
    $('ov-primary').textContent = 'Play again';
    $('ov-secondary').textContent = 'Main menu';
    overlay.classList.remove('hidden');
    announce(title + '. ' + text);
    $('ov-primary').focus();
    refreshRecord();
  }
  function toMenu() {
    if (state === 'play' || state === 'pause') save();
    state = 'menu';
    overlay.classList.add('hidden');
    showPlayUI(false);
    startEl.classList.remove('hidden');
    buildPath();
    refreshStart(); refreshContinue(); refreshRecord();
  }
  function refreshRecord() {
    var parts = [];
    for (var i = 0; i < 3; i++) {
      var b = best(1, i);
      if (b) parts.push(MAPS[i].name + ' best ' + b);
    }
    var played = storeGet('played', 0) || 0, wins = storeGet('wins', 0) || 0;
    if (played) parts.push(played + (played === 1 ? ' defense' : ' defenses'));
    if (wins) parts.push(wins + (wins === 1 ? ' victory' : ' victories'));
    $('record').textContent = parts.join(' · ');
  }
  function refreshStart() {
    for (var i = 0; i < 3; i++) {
      $('map-' + i).setAttribute('aria-pressed', String(i === mapIdx));
      $('mode-' + i).setAttribute('aria-pressed', String(i === mode));
    }
    $('btn-play').textContent = 'Defend ' + MAPS[mapIdx].name + ' — ' + M().name +
      (M().mult > 1 ? ' ×' + M().mult : '');
    var b = best(mode, mapIdx);
    $('mode-text').textContent =
      (mode === 0 ? 'Gentle: 260 gold, 30 lives, softer waves.' :
       mode === 2 ? 'Onslaught: 240 gold against tougher waves, score ×1.5.' :
       'Classic: the original defense, 200 gold and 20 lives.') +
      (b ? ' Best on ' + MAPS[mapIdx].name + ' (' + M().name + '): ' + b + '.' : '');
  }
  function refreshUI() {
    hudModeName.textContent = MAPS[mapIdx].name + ' · ' + M().name;
    sbWave.textContent = wave;
    sbLives.textContent = lives;
    sbGold.textContent = gold;
    sbScore.textContent = score();
    toolbar.classList.toggle('has-sel', !!selected);
    TKEYS.forEach(function (k) {
      var btn = $('tb-' + k);
      btn.setAttribute('aria-pressed', String(buildType === k));
      btn.querySelector('.tb-cost').textContent = '● ' + TOWERS[k].cost[0];
      btn.setAttribute('aria-label', TOWERS[k].name + ' tower, ' + TOWERS[k].cost[0] + ' gold, ' + TOWERS[k].blurb);
    });
    buildPanel.classList.toggle('hidden', !!selected);
    selPanel.classList.toggle('hidden', !selected);
    if (selected) {
      var T = TOWERS[selected.type];
      selInfo.textContent = T.glyph + ' ' + T.name + ' L' + (selected.lvl + 1) +
        ' · dmg ' + T.dmg[selected.lvl] + ' · range ' + T.range[selected.lvl] +
        ' · ' + selected.kills + ' kills' +
        (selected.lvl < 2 ? ' · next dmg ' + T.dmg[selected.lvl + 1] + ', range ' + T.range[selected.lvl + 1] : '');
      var up = $('btn-upgrade');
      if (selected.lvl >= 2) {
        up.textContent = 'Max level'; up.disabled = true;
      } else {
        up.textContent = 'Upgrade ● ' + T.cost[selected.lvl + 1];
        up.disabled = gold < T.cost[selected.lvl + 1];
      }
      $('btn-target').textContent = 'Target: ' + TARGET_LABEL[selected.target];
      $('btn-sell').textContent = 'Sell +' + Math.floor(selected.spent * 0.7);
      tbInfo.textContent = selected.target === 'strong' ? 'Shoots the toughest enemy in range.' :
        selected.target === 'close' ? 'Shoots the nearest enemy in range.' :
        'Shoots the enemy closest to the castle.';
    } else if (buildType) {
      var B = TOWERS[buildType];
      tbInfo.textContent = B.glyph + ' ' + B.name + ' ● ' + B.cost[0] + ' — ' + B.blurb +
        ', dmg ' + B.dmg[0] + ', range ' + B.range[0] + '. Tap grass to build.';
    } else if (waveActive) {
      tbInfo.textContent = 'Wave ' + wave + ': ' + (enemies.length + spawnQueue.length) +
        ' enemies to go. You can still build and upgrade.';
    } else if (wave >= WAVES) {
      tbInfo.textContent = 'All waves stopped.';
    } else {
      tbInfo.textContent = 'Next wave ' + (wave + 1) + ': ' + wavePreview(wave + 1) +
        (wave === 0 ? '. Pick a tower to build.' : '.');
    }
    var bw = $('btn-wave');
    bw.textContent = waveActive ? 'Wave ' + wave + ' marching…' :
      wave >= WAVES ? 'Done' : 'Start wave ' + (wave + 1);
    bw.disabled = waveActive || wave >= WAVES;
    $('btn-speed').textContent = 'Speed ×' + speed;
    updateSoundBtn();
  }
  function updateSoundBtn() {
    var b = $('btn-sound');
    b.setAttribute('aria-pressed', String(!muted));
    b.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }

  // ── input ─────────────────────────────────────────────────────
  function cellAction(cx, cy) {
    if (state !== 'play') return;
    cursor = { cx: cx, cy: cy };
    var t = towerAt(cx, cy);
    if (t) { selectTower(t); sfx.click(); return; }
    if (buildType) { build(cx, cy, buildType); return; }
    if (pathCells[cx + ',' + cy]) { showMsg('That is the path — build on the grass beside it'); return; }
    selected = null; refreshUI();
  }
  canvas.addEventListener('pointermove', function (e) {
    if (e.pointerType !== 'mouse') return;
    var r = canvas.getBoundingClientRect();
    hover = cellAtScreen(e.clientX - r.left, e.clientY - r.top);
  });
  canvas.addEventListener('pointerdown', function (e) {
    audio();
    if (state !== 'play') return;
    e.preventDefault();
    var r = canvas.getBoundingClientRect();
    var c = cellAtScreen(e.clientX - r.left, e.clientY - r.top);
    hover = c;
    if (e.button === 2) { buildType = null; selected = null; refreshUI(); return; }
    if (c) cellAction(c.cx, c.cy);
  });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  document.addEventListener('keydown', function (e) {
    if (e.code === 'Escape' && fsElement()) return; // Esc leaves fullscreen, no pause
    if (state === 'menu' || state === 'over') return;
    var onButton = e.target && e.target.tagName === 'BUTTON';
    if (e.code === 'Escape' && !e.repeat) {
      e.preventDefault();
      if (state === 'pause') resumeGame();
      else if (buildType || selected) { buildType = null; selected = null; refreshUI(); }
      else pauseGame();
      return;
    }
    if (e.code === 'KeyP' && !e.repeat) {
      e.preventDefault();
      if (state === 'pause') resumeGame(); else pauseGame();
      return;
    }
    if (state !== 'play') return;
    var dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (dirs[e.code]) {
      e.preventDefault();
      if (!cursor) cursor = { cx: 7, cy: 4 };
      var d = dirs[e.code];
      // screen direction -> canonical delta (axes swap in portrait)
      var dcx = geo.rot ? d[1] : d[0], dcy = geo.rot ? d[0] : d[1];
      cursor = {
        cx: clamp(cursor.cx + dcx, 0, COLS - 1),
        cy: clamp(cursor.cy + dcy, 0, ROWS - 1)
      };
      cursorShown = true; hover = null;
      var t = towerAt(cursor.cx, cursor.cy);
      announce('Tile ' + (cursor.cx + 1) + ',' + (cursor.cy + 1) +
        (pathCells[cursor.cx + ',' + cursor.cy] ? ', path' :
         t ? ', ' + TOWERS[t.type].name + ' tower level ' + (t.lvl + 1) : ', grass'));
      return;
    }
    if (e.code === 'Enter' && !onButton) {
      e.preventDefault();
      if (cursor) { cursorShown = true; cellAction(cursor.cx, cursor.cy); }
      return;
    }
    if (e.code === 'Space' && !onButton) { e.preventDefault(); startWave(); return; }
    var ti = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
    if (ti >= 0) { chooseBuild(TKEYS[ti]); return; }
    if (e.code === 'KeyF') { cycleSpeed(); return; }
    if (e.code === 'KeyU' && selected) upgrade(selected);
    if (e.code === 'KeyS' && selected) sell(selected);
    if (e.code === 'KeyT' && selected) cycleTarget();
  });
  function cycleSpeed() {
    speed = speed >= 3 ? 1 : speed + 1;
    sfx.click(); refreshUI();
    announce('Speed ×' + speed);
  }
  function cycleTarget() {
    if (!selected) return;
    var i = TARGETS.indexOf(selected.target);
    selected.target = TARGETS[(i + 1) % TARGETS.length];
    sfx.click(); save(); refreshUI();
    announce(TOWERS[selected.type].name + ' now targets: ' + TARGET_LABEL[selected.target]);
  }
  TKEYS.forEach(function (k) {
    $('tb-' + k).addEventListener('click', function () { audio(); chooseBuild(k); });
  });
  $('btn-upgrade').addEventListener('click', function () { audio(); upgrade(selected); });
  $('btn-sell').addEventListener('click', function () { audio(); sell(selected); });
  $('btn-target').addEventListener('click', function () { audio(); cycleTarget(); });
  $('btn-close').addEventListener('click', function () { selected = null; refreshUI(); });
  $('btn-wave').addEventListener('click', function () { audio(); startWave(); });
  $('btn-speed').addEventListener('click', function () { audio(); cycleSpeed(); });
  $('btn-pause').addEventListener('click', function () { audio(); pauseGame(); });
  $('btn-sound').addEventListener('click', function () {
    muted = !muted;
    storeSet('muted', muted);
    if (master) master.gain.value = muted ? 0 : 0.5;
    updateSoundBtn();
    if (!muted) sfx.click();
  });
  for (var mi = 0; mi < 3; mi++) {
    (function (i) {
      $('map-' + i).addEventListener('click', function () {
        mapIdx = i; storeSet('map', i); buildPath(); refreshStart(); sfx.click();
      });
      $('mode-' + i).addEventListener('click', function () {
        mode = i; storeSet('mode', i); refreshStart(); sfx.click();
      });
    })(mi);
  }
  $('btn-play').addEventListener('click', function () { audio(); newGame(); });
  $('btn-continue').addEventListener('click', function () { audio(); continueGame(); });
  $('ov-primary').addEventListener('click', function () {
    audio();
    if (state === 'pause') resumeGame();
    else if (state === 'over') newGame();
  });
  $('ov-secondary').addEventListener('click', function () { audio(); toMenu(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'play') pauseGame();
  });
  window.addEventListener('blur', function () {
    if (state === 'play') pauseGame();
  });

  // ── demo states for screenshots / tests ──────────────────────
  function arrange(n) {
    var setups = [
      { map: 0, mode: 1, gold: 145, lives: 18, wave: 6,
        towers: [[3, 3, 'arrow', 1], [5, 4, 'cannon', 0], [8, 6, 'frost', 1], [10, 5, 'arrow', 0], [12, 4, 'sniper', 0], [5, 6, 'arrow', 2]],
        foes: ['grunt', 'runner', 'grunt', 'grunt', 'runner', 'tank'] },
      { map: 1, mode: 1, gold: 320, lives: 12, wave: 15,
        towers: [[3, 2, 'cannon', 2], [6, 3, 'arrow', 2], [9, 2, 'sniper', 1], [11, 5, 'frost', 2], [4, 5, 'cannon', 1], [8, 6, 'arrow', 1], [12, 3, 'sniper', 2], [6, 5, 'frost', 0]],
        foes: ['grunt', 'tank', 'runner', 'grunt', 'boss', 'runner', 'tank', 'grunt'] },
      { map: 2, mode: 2, gold: 210, lives: 16, wave: 11,
        towers: [[3, 8, 'arrow', 1], [6, 8, 'frost', 1], [12, 8, 'cannon', 1], [12, 2, 'sniper', 0], [2, 2, 'arrow', 2], [10, 6, 'cannon', 0], [6, 4, 'frost', 0]],
        foes: ['runner', 'grunt', 'tank', 'grunt', 'runner', 'grunt', 'tank'] }
    ];
    var s = setups[clamp(n | 0, 0, 2)];
    mapIdx = s.map; mode = s.mode;
    buildPath();
    towers = []; enemies = []; shots = []; effects = []; particles = []; floaters = [];
    gold = 99999; lives = s.lives; wave = s.wave; waveActive = true;
    spawnQueue = []; spawnT = 0; speed = 1;
    selected = null; buildType = null; hover = null; cursorShown = false;
    kills = 0; leaked = 0; earned = 0;
    s.towers.forEach(function (t) {
      var tw = build(t[0], t[1], t[2], true);
      if (tw) { tw.lvl = t[3]; tw.spent = TOWERS[t[2]].cost.slice(0, t[3] + 1).reduce(function (a, b) { return a + b; }, 0); }
    });
    gold = s.gold;
    s.foes.forEach(function (type, i) {
      spawn(type);
      var e = enemies[enemies.length - 1];
      e.d = 3 + i * 2.1;
      if (i % 2) { e.hp = Math.round(e.hp * 0.55); }
      if (i % 4 === 1) { e.slowT = 1; e.slowK = 0.5; }
    });
    towers.forEach(function (t) {
      var tg = null;
      enemies.forEach(function (e) {
        var p = posAt(e.d);
        if (Math.hypot(p.x - t.cx - 0.5, p.y - t.cy - 0.5) < TOWERS[t.type].range[t.lvl]) tg = e;
      });
      if (tg) {
        var p = posAt(tg.d);
        t.angle = Math.atan2(p.y - t.cy - 0.5, p.x - t.cx - 0.5);
        if (t.type === 'frost' || t.type === 'sniper') {
          effects.push({ type: 'beam', a: { x: t.cx + 0.5, y: t.cy + 0.5 }, b: p, t: 0.15, life: 0.18, color: TOWERS[t.type].color });
        }
      }
    });
    if (n === 0 && towers[1]) selected = towers[1];
    state = 'play'; overKind = null;
    startEl.classList.add('hidden'); overlay.classList.add('hidden');
    showPlayUI(true); layout(); refreshUI();
    msgEl.classList.add('hidden');
  }

  // ── main loop: fixed-step simulation, frozen in pause ────────
  var last = performance.now(), acc = 0;
  function loop(now) {
    var dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (state === 'play') {
      acc += dt * speed;
      var guard = 0;
      while (acc >= STEP && state === 'play' && guard++ < 60) {
        step(STEP);
        acc -= STEP;
      }
      if (guard >= 60) acc = 0;
      saveTimer += dt;
      if (saveTimer > 3) { saveTimer = 0; save(); }
    } else {
      acc = 0;
    }
    draw();
    requestAnimationFrame(loop);
  }

  // ── fullscreen: red button inside the game, menu included.
  // iPhone Safari has no element fullscreen: the button stays
  // hidden. If the request is refused it hides too. ────────────
  var btnFs = $('btn-fullscreen');
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', function () { syncFs(); resize(); });
  document.addEventListener('webkitfullscreenchange', function () { syncFs(); resize(); });
  btnFs.addEventListener('click', function () {
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
      btnFs.blur();
    } catch (err) { btnFs.classList.add('hidden'); }
  });

  // ── boot ──────────────────────────────────────────────────────
  buildPath();
  resize();
  refreshStart(); refreshContinue(); refreshRecord(); updateSoundBtn();
  requestAnimationFrame(loop);

  // hooks for headless tests and screenshots
  window.__towerDefense = {
    state: function () {
      return {
        state: state, map: mapIdx, mode: mode, gold: gold, lives: lives,
        wave: wave, waveActive: waveActive, speed: speed,
        towers: towers.length, enemies: enemies.length, queue: spawnQueue.length,
        kills: kills, leaked: leaked, earned: earned, score: score(),
        buildType: buildType,
        selected: selected ? { type: selected.type, lvl: selected.lvl, target: selected.target } : null,
        cursor: cursor, rot: geo.rot, pathLen: pathLen
      };
    },
    start: function (map, m) {
      if (typeof map === 'number') mapIdx = clamp(map | 0, 0, 2);
      if (typeof m === 'number') mode = clamp(m | 0, 0, 2);
      newGame();
    },
    arrange: arrange,
    step: function (seconds) {
      var n = Math.round(seconds / STEP);
      for (var i = 0; i < n && state === 'play'; i++) step(STEP);
      refreshUI();
    },
    buildAt: function (cx, cy, type) { return !!build(cx, cy, type); },
    chooseBuild: chooseBuild,
    cellAction: cellAction,
    selectAt: function (cx, cy) { selectTower(towerAt(cx, cy)); },
    upgrade: function () { upgrade(selected); },
    sell: function () { sell(selected); },
    cycleTarget: cycleTarget,
    startWave: startWave,
    setGold: function (g) { gold = g; refreshUI(); },
    setLives: function (l) { lives = l; refreshUI(); },
    setWave: function (w) { wave = w; waveActive = false; spawnQueue = []; enemies = []; refreshUI(); },
    spawnAt: function (type, d) { spawn(type); enemies[enemies.length - 1].d = d || 0; return enemies.length; },
    towers: function () { return towers; },
    enemies: function () { return enemies; },
    canBuild: canBuild,
    composeWave: composeWave,
    save: save,
    pause: pauseGame,
    resume: resumeGame,
    toMenu: toMenu,
    geo: function () { return geo; },
    cellScreen: function (cx, cy) { return toScreen(cx + 0.5, cy + 0.5); }
  };
})();
