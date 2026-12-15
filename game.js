/* ================================================================
   CLAY SHOOTING — PewPlay original
   First-person clay pigeon shooting over the countryside: orange
   clays fly in true 3D (perspective + gravity), tap to shoot.
   Trap: singles flying away. Skeet: crossing pairs from the high
   and low houses. Two shots per throw, 25 clays per round.

   Revision 14/12/2026: common pp-start/pp-panel shell, light/dark
   theme, and the two-player duel asked for by the owner — both
   shooters face exactly the same clays (common seed), taking turns
   throw by throw: vs Computer, 2 players passing the device, and
   Online with the common lobby (host arbitrates, guest sends the
   throw as an intent and the host re-simulates it). Turn-based, so
   no pewplay-net.js / latency rule 4a and no lag-test: inside a
   throw only your own screen matters. Every relay event carries
   k: type in the payload. Original physics/scoring numbers kept;
   old save keys (best0/best1, score0/score1, mode, played, muted)
   preserved. Graphics and sounds generated from code.
   ================================================================ */
(function () {
  'use strict';
  var GAME_ID = 'clay-shooting';
  var ROUNDS = 25, GRAV = 9.8;
  var LW = 960, LH = 540;                 // logical field, scaled to fit
  var GEO = { f: Math.max(LW, LH * 1.3) * 0.9, cx: LW / 2, hy: LH * 0.62 };
  var LEVELS = ['Easy', 'Normal', 'Hard'];
  var CPU = [                              // aim error sigma (logical px), reaction window
    { sigma: 52, react: [0.60, 1.00] },
    { sigma: 38, react: [0.50, 0.85] },
    { sigma: 27, react: [0.45, 0.75] }
  ];

  /* ---------- seeded throws: the same clays for both shooters ---------- */
  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function makeThrows(seed, discipline) {
    var rnd = mulberry(seed), out = [], clays = 0;
    function rr(a, b) { return a + rnd() * (b - a); }
    while (clays < ROUNDS) {
      var cs = [];
      if (discipline === 0) {                       // Trap: single away
        var a = rr(-0.5, 0.5), v = rr(24, 29);
        cs.push({ x: 0, y: 0.6, z: 14, vx: Math.sin(a) * v * 0.55, vy: rr(8, 11), vz: Math.cos(a) * v, delay: 0 });
      } else {                                      // Skeet: pairs and singles
        var L = { x: -11, y: 4.5, z: 24, vx: rr(13, 16), vy: rr(4, 6), vz: rr(-1, 2), delay: 0 };
        var R = { x: 11, y: 1.2, z: 24, vx: -rr(13, 16), vy: rr(7, 9), vz: rr(-1, 2), delay: 0.15 };
        var pair = out.length % 2 === 0 && clays + 2 <= ROUNDS;
        if (pair) cs.push(L, R); else cs.push(rnd() < 0.5 ? L : R);
      }
      clays += cs.length;
      out.push({ clays: cs });
    }
    return out;
  }
  function proj(x, y, z) {
    var s = GEO.f / Math.max(0.5, z);
    return { x: GEO.cx + x * s, y: GEO.hy - (y - 1.6) * s, s: s };
  }
  function spreadAt(z) { return Math.max(20, 0.75 * GEO.f / z) + GEO.f * 0.01; }
  function stepClay(c, dt) {
    c.vy -= GRAV * dt * 0.75;
    c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt; c.rot += dt * 14;
  }
  /* Re-simulate a throw with recorded shots (host validation online).
     Returns { hits, points, log } with the original scoring. */
  function simulateThrow(params, shots, streakIn) {
    var cs = params.clays.map(function (p) {
      return { x: p.x, y: p.y, z: p.z, vx: p.vx, vy: p.vy, vz: p.vz, delay: p.delay, alive: true, rot: 0, counted: false };
    });
    var streak = streakIn, hits = 0, points = 0, log = [], si = 0, t = 0, dt = 1 / 120;
    var sorted = shots.slice().sort(function (a, b) { return a.t - b.t; });
    while (t < 5.2) {
      t += dt;
      cs.forEach(function (c) {
        if (!c.alive || c.counted || t < c.delay) return;
        stepClay(c, dt);
        if (c.y < 0 || t - c.delay > 4.5) { c.alive = false; c.counted = true; streak = 0; log.push(0); }
      });
      while (si < sorted.length && sorted[si].t <= t) {
        var sh = sorted[si++], shotsLeftAfter = 2 - si;
        cs.forEach(function (c) {
          if (!c.alive || c.counted || t < c.delay) return;
          var q = proj(c.x, c.y, c.z);
          if (Math.hypot(q.x - sh.x, q.y - sh.y) < spreadAt(c.z)) {
            c.alive = false; c.counted = true; hits++; streak++;
            points += 10 + Math.min(10, streak - 1) * 2 + (shotsLeftAfter === 1 ? 5 : 0);
            log.push(1);
          }
        });
      }
      if (cs.every(function (c) { return c.counted; })) break;
      if (si >= sorted.length && sorted.length >= 2) break;
    }
    cs.forEach(function (c) { if (!c.counted) { log.push(0); streak = 0; } });
    return { hits: hits, points: points, log: log, streak: streak };
  }

  /* ---------- DOM ---------- */
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var startEl = document.getElementById('start');
  var overlayEl = document.getElementById('overlay');
  var cornerEl = document.getElementById('corner');
  var recordEl = document.getElementById('record');
  var srEl = document.getElementById('sr-status');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
  function announce(t) { srEl.textContent = t; }

  /* ---------- storage (original keys and JSON formats) ---------- */
  function store(k, v) {
    try {
      if (v === undefined) { var s = localStorage.getItem(GAME_ID + ':' + k); return s === null ? null : JSON.parse(s); }
      localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---------- sound (generated, no files) ---------- */
  var audio = null, muted = store('muted') === true;
  function beep(freq, dur, type, vol, slideTo) {
    if (muted) return;
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      var o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
      o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(vol || 0.1, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* no audio */ }
  }
  function noise(dur, vol, freq) {
    if (muted) return;
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      var n = Math.floor(audio.sampleRate * dur), buf = audio.createBuffer(1, n, audio.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
      var src = audio.createBufferSource(); src.buffer = buf;
      var f = audio.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 800;
      var g = audio.createGain(); g.gain.value = vol;
      src.connect(f); f.connect(g); g.connect(audio.destination); src.start();
    } catch (e) { /* no audio */ }
  }
  var sClick = function () { beep(520, 0.06, 'triangle', 0.06); };
  var sPull = function () { noise(0.25, 0.08, 500); beep(160, 0.08, 'square', 0.04); };
  var sShot = function () { noise(0.25, 0.35, 120); noise(0.6, 0.12, 1400); beep(60, 0.25, 'sine', 0.2); };
  var sHit = function () { beep(900, 0.05, 'triangle', 0.05); noise(0.15, 0.1, 2400); };
  var sWin = function () { [523, 659, 784, 1047].forEach(function (f, i) { setTimeout(function () { beep(f, 0.22, 'triangle', 0.09); }, i * 110); }); };
  var sLose = function () { beep(330, 0.32, 'triangle', 0.09, 196); };

  /* ---------- state ---------- */
  var mode = 'solo';                    // solo | cpu | duo | online
  var discipline = store('mode') === 1 ? 1 : 0;   // 0 Trap, 1 Skeet (old key)
  var level = clamp(store('level') === null ? 1 : store('level'), 0, 2);
  var playing = false, paused = false, panelOpen = false, panelKind = '';
  var S = null, timers = [], counted = false;

  /* online */
  var room = null, mySlot = 0, stateSeq = 0, appliedSeq = 0;
  var againMe = false, againPeer = false, replayedKey = '';
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;

  function after(sec, fn) { timers.push({ t: sec, fn: fn }); }
  function slotName(slot) {
    if (mode === 'solo') return 'You';
    if (mode === 'cpu') return slot === 0 ? 'You' : 'Computer';
    if (mode === 'duo') return slot === 0 ? 'Player 1' : 'Player 2';
    return slot === mySlot ? 'You' : 'Rival';
  }
  function slotMark(slot) { return slot === 0 ? '●' : '■'; }
  function curSlot() { return mode === 'solo' ? 0 : S.order[S.turnPos]; }
  function isCpuTurn() { return mode === 'cpu' && curSlot() === 1; }
  function isMyTurn() {
    if (!playing || !S || S.over) return false;
    if (mode === 'solo' || mode === 'duo') return true;
    if (mode === 'cpu') return curSlot() === 0;
    return curSlot() === mySlot;
  }
  function gauss() {
    var u = 0, v = 0;
    while (!u) u = Math.random();
    while (!v) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /* ---------- match flow ---------- */
  function newMatch(seed, first) {
    S = {
      seed: seed, throws: makeThrows(seed, discipline),
      r: 0, order: [first, 1 - first], turnPos: 0,
      phase: 'wait', waitT: 1.1, simT: 0, endT: 0,
      clays: [], shotsLeft: 2, shotsRec: [], frags: [], puffs: [],
      aim: { x: LW / 2, y: LH * 0.42 }, kick: 0, flash: 0,
      msg: '', msgT: 0, msgCol: '#fff',
      scores: [0, 0], hits: [0, 0], logs: [[], []], streak: [0, 0], bestStreak: [0, 0],
      over: false, winner: -1, cpuAt: 0, replayShots: null, replayIdx: 0, replaySlot: 0, replayR: 0
    };
    counted = false; timers = [];
    announceTurn();
  }
  function announceTurn() {
    if (!S || S.over) return;
    if (mode === 'solo') announce('Clay ' + Math.min(ROUNDS, S.logs[0].length + 1) + ' of 25. Pull!');
    else announce(slotName(curSlot()) + ' to shoot, throw ' + (S.r + 1) + ' of ' + S.throws.length + '.');
  }
  function say(t, c, d) { S.msg = t; S.msgT = d || 0.9; S.msgCol = c || '#fff3c0'; }

  function launchThrow() {
    var params = S.throws[S.r];
    S.clays = params.clays.map(function (p) {
      return { x: p.x, y: p.y, z: p.z, vx: p.vx, vy: p.vy, vz: p.vz, delay: p.delay, alive: true, counted: false, rot: 0 };
    });
    S.shotsLeft = 2; S.shotsRec = []; S.simT = 0; S.endT = 0;
    S.phase = 'fly';
    sPull();
    if (isCpuTurn()) {
      var c = CPU[level];
      S.cpuAt = c.react[0] + Math.random() * (c.react[1] - c.react[0]);
    }
  }
  function startReplay(slot, r, shots) {
    S.replaySlot = slot; S.replayR = r;
    S.replayShots = (shots || []).slice().sort(function (a, b) { return a.t - b.t; });
    S.replayIdx = 0;
    var params = S.throws[r];
    S.clays = params.clays.map(function (p) {
      return { x: p.x, y: p.y, z: p.z, vx: p.vx, vy: p.vy, vz: p.vz, delay: p.delay, alive: true, counted: false, rot: 0 };
    });
    S.shotsLeft = 2; S.simT = 0; S.endT = 0;
    S.phase = 'replay';
    say(slotName(slot) + ' shoots…', '#fff', 1.1);
    sPull();
  }
  function shootAt(p, scoring) {
    if (!S || S.shotsLeft <= 0 || S.over) return false;
    S.shotsLeft--; S.kick = 1; S.flash = 0.08;
    S.aim = { x: p.x, y: p.y };
    if (scoring) S.shotsRec.push({ t: Math.round(S.simT * 1000) / 1000, x: Math.round(p.x), y: Math.round(p.y) });
    sShot();
    S.puffs.push({ x: p.x, y: p.y, t: 0, k: 'shot' });
    var slot = scoring ? curSlot() : S.replaySlot, any = false;
    S.clays.forEach(function (c) {
      if (!c.alive || c.counted || S.simT < c.delay) return;
      var q = proj(c.x, c.y, c.z);
      if (Math.hypot(q.x - p.x, q.y - p.y) < spreadAt(c.z)) {
        c.alive = false; c.counted = true; any = true;
        for (var k = 0; k < 14; k++) {
          S.frags.push({ x: c.x, y: c.y, z: c.z, vx: c.vx * 0.4 + (Math.random() * 12 - 6), vy: c.vy * 0.4 + (Math.random() * 9 - 2), vz: c.vz * 0.4 + (Math.random() * 8 - 4), t: 1.2, r: Math.random() * 6, s: 0.02 + Math.random() * 0.03 });
        }
        S.puffs.push({ x: q.x, y: q.y, t: 0, k: 'dust', s: q.s });
        if (scoring) {
          S.hits[slot]++; S.streak[slot]++;
          S.bestStreak[slot] = Math.max(S.bestStreak[slot], S.streak[slot]);
          S.scores[slot] += 10 + Math.min(10, S.streak[slot] - 1) * 2 + (S.shotsLeft === 1 ? 5 : 0);
          S.logs[slot].push(1);
          say(S.streak[slot] >= 5 ? S.streak[slot] + ' in a row!' : 'Hit!', '#fff3c0');
          announce('Hit! ' + slotName(slot) + ' ' + S.hits[slot] + ' of ' + S.logs[slot].length + '.');
        }
        sHit();
      }
    });
    if (scoring && !any) announce('Miss. ' + S.shotsLeft + (S.shotsLeft === 1 ? ' shot' : ' shots') + ' left.');
    return any;
  }
  function markLost(c, scoring) {
    c.alive = false; c.counted = true;
    if (scoring) {
      var slot = curSlot();
      S.streak[slot] = 0; S.logs[slot].push(0);
      say('Lost', '#ffd0c0');
      announce('Clay lost. ' + slotName(slot) + ' ' + S.hits[slot] + ' of ' + S.logs[slot].length + '.');
    }
  }
  function cpuShoot() {
    var alive = S.clays.filter(function (c) { return c.alive && !c.counted && S.simT >= c.delay; });
    if (!alive.length || S.shotsLeft <= 0) return;
    alive.sort(function (a, b) { return a.z - b.z; });
    var c = alive[0], q = proj(c.x, c.y, c.z);
    var sigma = CPU[level].sigma * (discipline === 1 ? 1.15 : 1) * (S.shotsLeft === 1 ? 0.85 : 1);
    shootAt({ x: q.x + gauss() * sigma, y: q.y + gauss() * sigma }, true);
    if (S.shotsLeft > 0) S.cpuAt = S.simT + 0.38 + Math.random() * 0.2;
  }
  function stepSim(dt) {
    S.msgT -= dt; S.kick = Math.max(0, S.kick - dt * 5); S.flash = Math.max(0, S.flash - dt);
    S.puffs.forEach(function (p) { p.t += dt; });
    S.puffs = S.puffs.filter(function (p) { return p.t < (p.k === 'dust' ? 1.4 : 0.3); });
    S.frags.forEach(function (f) { f.t -= dt; f.vy -= GRAV * dt; f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt; f.r += dt * 10; });
    S.frags = S.frags.filter(function (f) { return f.t > 0 && f.y > -1; });
    if (S.phase === 'wait') {
      S.waitT -= dt;
      if (S.waitT <= 0) launchThrow();
      return;
    }
    if (S.phase !== 'fly' && S.phase !== 'replay') return;
    var scoring = S.phase === 'fly';
    var steps = Math.max(1, Math.round(dt / (1 / 120))), h = dt / steps;
    for (var i = 0; i < steps; i++) {
      S.simT += h;
      S.clays.forEach(function (c) {
        if (!c.alive || c.counted || S.simT < c.delay) return;
        stepClay(c, h);
        if (c.y < 0 || S.simT - c.delay > 4.5) markLost(c, scoring);
      });
    }
    if (S.phase === 'replay') {
      while (S.replayIdx < S.replayShots.length && S.replayShots[S.replayIdx].t <= S.simT) {
        var sh = S.replayShots[S.replayIdx++];
        shootAt({ x: sh.x, y: sh.y }, false);
      }
    } else if (isCpuTurn() && S.shotsLeft > 0 && S.simT >= S.cpuAt) {
      cpuShoot();
    }
    var unresolved = S.clays.some(function (c) { return !c.counted; });
    if (!unresolved || S.shotsLeft <= 0 || S.replayIdx >= (S.replayShots || []).length && S.phase === 'replay' && !unresolved) {
      if (!S.endT) S.endT = S.phase === 'replay' ? 0.65 : 0.8;
    }
    if (S.phase === 'replay' && S.replayIdx >= S.replayShots.length && !S.endT) S.endT = 0.65;
    if (S.endT) {
      S.endT -= dt;
      if (S.endT <= 0) {
        S.clays.forEach(function (c) { if (!c.counted) markLost(c, scoring); });
        finishThrow();
      }
    }
  }
  function finishThrow() {
    S.clays = [];
    if (S.phase === 'replay') { afterReplay(); return; }
    if (mode === 'online') { onlineThrowDone(); return; }
    advanceTurn();
  }
  function advanceTurn() {
    if (mode === 'solo') {
      S.r++;
      if (S.r >= S.throws.length) return finishMatch();
      S.phase = 'wait'; S.waitT = discipline === 0 ? 1.1 : 1.4;
      announceTurn();
      return;
    }
    if (S.turnPos === 0) {
      S.turnPos = 1;
    } else {
      S.turnPos = 0; S.r++;
      if (S.r >= S.throws.length) return finishMatch();
    }
    announceTurn();
    if (mode === 'duo') {
      S.phase = 'pass';
      showPanel('Duel', slotName(curSlot()) + ' ' + slotMark(curSlot()) + ' — your throw',
        'Pass the device. Same clays, throw ' + (S.r + 1) + ' of ' + S.throws.length +
        '. Score: ' + S.hits[0] + '–' + S.hits[1] + ' clays, ' + S.scores[0] + '–' + S.scores[1] + ' points.',
        "I'm ready — Pull!", function () { hidePanel(); S.phase = 'wait'; S.waitT = 0.9; },
        'Main menu', openMenu, 'pass');
    } else {
      S.phase = 'wait'; S.waitT = isCpuTurn() ? 0.9 : 1.1;
    }
  }
  function finishMatch() {
    S.over = true; S.phase = 'over';
    if (mode === 'solo') {
      var bk = 'best' + discipline, sk = 'score' + discipline;
      var best = store(bk) || 0, rec = S.hits[0] > best;
      if (rec) store(bk, S.hits[0]);
      if (S.scores[0] > (store(sk) || 0)) store(sk, S.scores[0]);
      if (S.hits[0] >= 20) sWin(); else sLose();
      showPanel(discipline ? 'Skeet' : 'Trap',
        S.hits[0] === 25 ? 'Perfect 25!' : S.hits[0] >= 20 ? 'Great shooting!' : 'Round complete',
        S.hits[0] + '/25 clays · ' + S.scores[0] + ' points · best streak ' + S.bestStreak[0] +
        (rec && best > 0 ? ' · new record!' : ' · best ' + Math.max(best, S.hits[0]) + '/25'),
        'Shoot again', function () { hidePanel(); startLocal('solo'); },
        'Main menu', openMenu, 'over');
      announce('Round complete. ' + S.hits[0] + ' of 25 clays.');
      return;
    }
    S.winner = S.hits[0] !== S.hits[1] ? (S.hits[0] > S.hits[1] ? 0 : 1)
      : S.scores[0] !== S.scores[1] ? (S.scores[0] > S.scores[1] ? 0 : 1) : -1;
    if (mode === 'cpu' && !counted) {
      counted = true;
      var st = store('cpuStats') || { w: 0, l: 0, d: 0 };
      if (S.winner === 0) st.w++; else if (S.winner === 1) st.l++; else st.d++;
      store('cpuStats', st);
    }
    var youWon = mode === 'duo' ? S.winner === 0 : S.winner === (mode === 'online' ? mySlot : 0);
    if (S.winner < 0 || youWon) sWin(); else sLose();
    gameOverPanel();
  }
  function gameOverPanel() {
    var title = S.winner < 0 ? 'Dead heat!' : slotName(S.winner) + ' ' + slotMark(S.winner) + ' wins!';
    var text = slotName(0) + ' ' + S.hits[0] + '/25 (' + S.scores[0] + ' pts) · ' +
      slotName(1) + ' ' + S.hits[1] + '/25 (' + S.scores[1] + ' pts). Same clays for both.';
    if (mode === 'online') {
      showPanel('Duel over', title, text, 'Rematch', requestRematch, 'Leave match', openMenu, 'over');
    } else {
      showPanel('Duel over', title, text, 'Rematch', function () {
        hidePanel();
        newMatch((Math.random() * 1e9) | 0, 1 - S.order[0]);
        if (mode === 'duo') advancePassOnly();
      }, 'Main menu', openMenu, 'over');
    }
    announce(title + ' ' + text);
  }
  function advancePassOnly() {
    // duo rematch: first shooter swapped, ask them to take the device
    if (mode !== 'duo') return;
    S.phase = 'pass';
    showPanel('Duel', slotName(curSlot()) + ' ' + slotMark(curSlot()) + ' — you start',
      'Pass the device. Same clays for both, throw 1 of ' + S.throws.length + '.',
      "I'm ready — Pull!", function () { hidePanel(); S.phase = 'wait'; S.waitT = 0.9; },
      'Main menu', openMenu, 'pass');
  }

  /* ---------- online: host arbitrates, turn-based ---------- */
  function sendToHost(msg) {
    if (!room.sendDirect(msg, { reliable: true })) room.send(msg.k, msg);
  }
  function snapshot(lastThrow) {
    return {
      seq: ++stateSeq, seed: S.seed, discipline: discipline, first: S.order[0],
      r: S.r, turnPos: S.turnPos, scores: S.scores, hits: S.hits, logs: S.logs,
      streak: S.streak, bestStreak: S.bestStreak,
      over: S.over, winner: S.winner, lastThrow: lastThrow || null
    };
  }
  function broadcast(lastThrow) { if (room) room.replaceState(snapshot(lastThrow)); }
  /* Host-side turn advance, valid for either first shooter (rematch swaps
     it): first of the pair hands over, second closes the throw round. */
  function hostAdvance() {
    if (S.turnPos === 0) { S.turnPos = 1; return; }
    S.turnPos = 0; S.r++;
    if (S.r >= S.throws.length) {
      S.over = true;
      S.winner = S.hits[0] !== S.hits[1] ? (S.hits[0] > S.hits[1] ? 0 : 1)
        : S.scores[0] !== S.scores[1] ? (S.scores[0] > S.scores[1] ? 0 : 1) : -1;
    }
  }
  function onlineThrowDone() {
    var shots = S.shotsRec.slice(), r = S.r;
    if (room.isHost) {
      // host shot: hand the same throw to the guest (or close the duel)
      hostAdvance();
      broadcast({ slot: 0, r: r, shots: shots });
      if (S.over) { S.phase = 'over'; gameOverPanel(); }
      else {
        S.phase = 'waitpeer';
        announce('Your throw is done. Rival shoots the same clays.');
      }
    } else {
      S.phase = 'waitpeer';
      sendToHost({ k: 'throw', r: r, shots: shots });
      announce('Throw sent. Waiting for your rival.');
    }
  }
  /* RTDB relay: Firebase deletes null/empty arrays and returns sparse
     arrays as numeric-keyed objects, so every received snapshot/payload
     is normalized on receipt (logs [[],[]] would otherwise vanish). */
  function asArray(v) {
    if (Array.isArray(v)) return v.slice();
    if (v && typeof v === 'object') {
      var out = [];
      Object.keys(v).forEach(function (k) { if (/^\d+$/.test(k)) out[+k] = v[k]; });
      return out;
    }
    return [];
  }
  function asPair(v) {
    var a = asArray(v);
    return [isFinite(a[0]) ? a[0] : 0, isFinite(a[1]) ? a[1] : 0];
  }
  function asLog(v) {
    return asArray(v).map(function (x) { return x ? 1 : 0; });
  }
  function asShots(v) {
    return asArray(v).filter(function (s) {
      return s && isFinite(s.t) && isFinite(s.x) && isFinite(s.y);
    }).map(function (s) { return { t: s.t, x: s.x, y: s.y }; });
  }
  function normalizeSnapshot(snap) {
    var logs = asArray(snap.logs);
    var lt = snap.lastThrow;
    return {
      seq: isFinite(snap.seq) ? snap.seq : 0,
      seed: isFinite(snap.seed) ? snap.seed : 1,
      discipline: snap.discipline === 1 ? 1 : 0,
      first: snap.first === 1 ? 1 : 0,
      r: isFinite(snap.r) ? snap.r : 0,
      turnPos: snap.turnPos === 1 ? 1 : 0,
      scores: asPair(snap.scores), hits: asPair(snap.hits),
      logs: [asLog(logs[0]), asLog(logs[1])],
      streak: asPair(snap.streak), bestStreak: asPair(snap.bestStreak),
      over: snap.over === true,
      winner: isFinite(snap.winner) ? snap.winner : -1,
      lastThrow: lt && (lt.slot === 0 || lt.slot === 1) && isFinite(lt.r)
        ? { slot: lt.slot, r: lt.r, shots: asShots(lt.shots) } : null
    };
  }
  function hostReceive(msg) {
    if (!room || !room.isHost || !S) return;
    if (msg.k === 'throw') {
      if (S.over || curSlot() !== 1 || msg.r !== S.r) return;      // out of turn / stale
      var shots = asArray(msg.shots).slice(0, 2).filter(function (s) {
        return s && isFinite(s.t) && isFinite(s.x) && isFinite(s.y) && s.t >= 0 && s.t <= 5.2 &&
          s.x >= -80 && s.x <= LW + 80 && s.y >= -80 && s.y <= LH + 80;
      });
      var res = simulateThrow(S.throws[S.r], shots, S.streak[1]);
      // replace the guest's locally-counted throw with the re-simulated one:
      // the host never counted it, so just add the validated result
      S.hits[1] += res.hits; S.scores[1] += res.points;
      S.logs[1] = S.logs[1].concat(res.log);
      S.streak[1] = res.streak;
      var run = 0;
      S.logs[1].forEach(function (v) { run = v ? run + 1 : 0; S.bestStreak[1] = Math.max(S.bestStreak[1], run); });
      var guestR = S.r;
      hostAdvance();
      broadcast({ slot: 1, r: guestR, shots: shots });
      startReplay(1, guestR, shots);          // watch the rival's throw, then shoot / finish
    } else if (msg.k === 'again') { againPeer = true; checkRematch(); }
  }
  function guestReceive(msg) {
    if (!room || room.isHost || !S) return;
    if (msg.k === 'again') { againPeer = true; checkRematch(); }
  }
  function applySnapshot(raw) {
    if (!raw) return;
    var snap = normalizeSnapshot(raw);
    if (snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }
    appliedSeq = snap.seq;
    if (!S || snap.seed !== S.seed || snap.discipline !== discipline) {
      discipline = snap.discipline;
      newMatch(snap.seed, snap.first);
      replayedKey = '';
    }
    S.r = snap.r; S.turnPos = snap.turnPos; S.order = [snap.first, 1 - snap.first];
    S.scores = snap.scores.slice(); S.hits = snap.hits.slice();
    S.logs = [snap.logs[0].slice(), snap.logs[1].slice()];
    S.streak = snap.streak.slice(); S.bestStreak = snap.bestStreak.slice();
    S.over = snap.over; S.winner = snap.winner;
    var lt = snap.lastThrow;
    if (lt && lt.slot === 0 && replayedKey !== lt.r + ':0') {
      replayedKey = lt.r + ':0';
      startReplay(0, lt.r, lt.shots);         // watch the host, then shoot the same clays
      return;
    }
    if (S.over) { S.phase = 'over'; gameOverPanel(); return; }
    if (curSlot() === mySlot) {
      if (panelKind === 'again-wait') hidePanel();
      againMe = false; againPeer = false;
      S.phase = 'wait'; S.waitT = 1.0;
      announceTurn();
    } else {
      S.phase = 'waitpeer';
      announce('Rival is shooting.');
    }
  }
  function afterReplay() {
    S.clays = [];
    if (S.over) { S.phase = 'over'; gameOverPanel(); return; }
    if (mode === 'online' && curSlot() === mySlot) {
      S.phase = 'wait'; S.waitT = 1.0;
      announceTurn();
    } else if (mode === 'online') {
      S.phase = 'waitpeer';
    }
  }
  function requestRematch() {
    againMe = true;
    if (room) { if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' }); }
    showPanel('Duel over', 'Waiting for your rival', 'Waiting for your rival to accept the rematch…',
      'Waiting…', function () {}, 'Leave match', openMenu, 'again-wait');
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel();
    var first = 1 - S.order[0];               // first shooter swaps
    newMatch((Math.random() * 1e9) | 0, first);
    replayedKey = '';
    broadcast(null);
    if (curSlot() === mySlot) { S.phase = 'wait'; S.waitT = 1.0; announceTurn(); }
    else S.phase = 'waitpeer';
  }
  function startOnline(r) {
    room = r; mode = 'online'; mySlot = r.isHost ? 0 : 1;
    playing = true; paused = false; againMe = false; againPeer = false;
    stateSeq = 0; appliedSeq = 0; waitingShown = false; replayedKey = '';
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    store('played', (store('played') || 0) + 1);
    startEl.classList.add('hidden');
    cornerEl.classList.remove('hidden');
    hidePanel();
    newMatch(r.isHost ? (Math.random() * 1e9) | 0 : 1, 0);   // host shoots first
    if (r.isHost) { S.phase = 'wait'; S.waitT = 1.1; broadcast(null); }
    else S.phase = 'waitpeer';
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    r.on('event', function (e) {
      if (e.mine) return;
      lastPeerSeen = performance.now();
      var msg = e.d || {}; msg.k = msg.k || e.type;
      if (r.isHost) hostReceive(msg); else guestReceive(msg);
    });
    r.on('direct-message', function (msg) {
      lastPeerSeen = performance.now();
      if (r.isHost) hostReceive(msg); else guestReceive(msg);
    });
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', text, text, 'Main menu', openMenu, 'Main menu', openMenu, 'left');
  }
  function leaveOnline() {
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- drawing (logical 960x540, scaled to fit) ---------- */
  var view = { s: 1, ox: 0, oy: 0, w: 0, h: 0 };
  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    view.s = Math.min(w / LW, h / LH);
    view.ox = (w - LW * view.s) / 2; view.oy = (h - LH * view.s) / 2;
    view.w = w; view.h = h; view.dpr = dpr;
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () { setTimeout(resize, 120); });

  function rr(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function text(t, x, y, size, col, align, weight) {
    ctx.font = (weight || 800) + ' ' + size + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = col; ctx.fillText(t, x, y);
  }
  var landCache = null, landKey = '';
  function landscape() {
    var dark = isDark(), key = discipline + (dark ? 'd' : 'l');
    if (landCache && landKey === key) { ctx.drawImage(landCache, 0, 0, LW, LH); return; }
    landCache = document.createElement('canvas');
    landCache.width = LW; landCache.height = LH;
    var c = landCache.getContext('2d'), hy = GEO.hy;
    var sky = c.createLinearGradient(0, 0, 0, hy);
    if (dark) { sky.addColorStop(0, '#1c2c50'); sky.addColorStop(1, '#5a6a94'); }
    else { sky.addColorStop(0, '#4a86c8'); sky.addColorStop(1, '#d8eaf4'); }
    c.fillStyle = sky; c.fillRect(0, 0, LW, LH);
    var rnd = mulberry(7);
    for (var i = 0; i < 6; i++) {
      var x = rnd() * LW, y = hy * (0.1 + rnd() * 0.55), s = 50 + rnd() * 90;
      for (var k = 0; k < 4; k++) {
        var g = c.createRadialGradient(x + k * s * 0.45, y, 0, x + k * s * 0.45, y, s * 0.6);
        var a = dark ? 0.35 : 0.9;
        g.addColorStop(0, 'rgba(255,255,255,' + a + ')');
        g.addColorStop(0.6, 'rgba(255,255,255,' + a * 0.6 + ')');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = g; c.beginPath();
        c.ellipse(x + k * s * 0.45, y + Math.sin(k * 2) * s * 0.15, s * 0.6, s * 0.38, 0, 0, 7); c.fill();
      }
    }
    var hills = dark
      ? [['#3a4a66', hy - 30, 36, 0.004], ['#2c4a34', hy - 6, 22, 0.007], ['#24402a', hy + 6, 14, 0.012]]
      : [['#8aaac0', hy - 30, 36, 0.004], ['#6a9a6a', hy - 6, 22, 0.007], ['#5a8a4a', hy + 6, 14, 0.012]];
    hills.forEach(function (hh) {
      c.fillStyle = hh[0]; c.beginPath(); c.moveTo(0, LH);
      for (var x2 = 0; x2 <= LW; x2 += 6) {
        c.lineTo(x2, hh[1] - hh[2] * (0.5 + 0.5 * Math.sin(x2 * hh[3] + hh[1])) - hh[2] * 0.3 * Math.sin(x2 * hh[3] * 3.1));
      }
      c.lineTo(LW, LH); c.fill();
    });
    for (var tx = -10; tx < LW + 10; tx += 14 + rnd() * 10) {
      var th = 18 + rnd() * 22;
      c.fillStyle = dark ? '#16301c' : ['#2a5a2a', '#3a6a30', '#24502a'][Math.floor(rnd() * 3)];
      c.beginPath(); c.ellipse(tx, hy + 4 - th * 0.6, 10 + rnd() * 8, th * 0.6, 0, 0, 7); c.fill();
    }
    var gg = c.createLinearGradient(0, hy, 0, LH);
    if (dark) { gg.addColorStop(0, '#2c5230'); gg.addColorStop(1, '#18301c'); }
    else { gg.addColorStop(0, '#6aa04a'); gg.addColorStop(1, '#3a7030'); }
    c.fillStyle = gg; c.fillRect(0, hy + 6, LW, LH);
    for (var si = -8; si < 8; si++) {
      c.fillStyle = si % 2 ? 'rgba(255,255,255,.04)' : 'rgba(0,0,0,.04)';
      c.beginPath();
      c.moveTo(LW / 2 + si * 30, hy + 6); c.lineTo(LW / 2 + (si + 1) * 30, hy + 6);
      c.lineTo(LW / 2 + (si + 1) * 400, LH); c.lineTo(LW / 2 + si * 400, LH); c.fill();
    }
    function house(x, y, s, tall) {
      c.fillStyle = dark ? '#8a8272' : '#e8e0d0';
      c.fillRect(x - s, y - s * (tall ? 2.6 : 1.2), s * 2, s * (tall ? 2.6 : 1.2));
      c.fillStyle = '#8a3a2a'; c.beginPath();
      c.moveTo(x - s * 1.2, y - s * (tall ? 2.6 : 1.2));
      c.lineTo(x, y - s * (tall ? 3.3 : 1.8));
      c.lineTo(x + s * 1.2, y - s * (tall ? 2.6 : 1.2)); c.fill();
      c.fillStyle = '#2a2a2a';
      c.fillRect(x - s * 0.35, y - s * (tall ? 1.9 : 0.8), s * 0.7, s * 0.4);
    }
    if (discipline === 0) {
      var p = proj(0, 0.3, 14);
      c.fillStyle = '#7a7a72'; c.fillRect(p.x - 40 * p.s / 60, p.y - 6, 80 * p.s / 60, 10);
      c.fillStyle = '#5a5a54'; c.fillRect(p.x - 40 * p.s / 60, p.y + 4, 80 * p.s / 60, 4);
    } else {
      var pa = proj(-11, 0, 24), pb = proj(11, 0, 24);
      house(pa.x, pa.y, pa.s * 1.2, true);
      house(pb.x, pb.y, pb.s * 1.2, false);
    }
    c.fillStyle = dark ? '#4a3826' : '#8a6a4a';
    for (var fx = 0; fx < LW; fx += 60) c.fillRect(fx, LH - 60, 8, 60);
    c.fillRect(0, LH - 52, LW, 6); c.fillRect(0, LH - 30, LW, 6);
    landKey = key;
    ctx.drawImage(landCache, 0, 0, LW, LH);
  }
  function drawClay(c) {
    var q = proj(c.x, c.y, c.z), r = Math.max(4, 0.2 * q.s);
    ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(Math.sin(c.rot) * 0.3);
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.beginPath(); ctx.ellipse(1, 2, r, r * 0.42, 0, 0, 7); ctx.fill();
    var g = ctx.createLinearGradient(0, -r * 0.4, 0, r * 0.4);
    g.addColorStop(0, '#ffa040'); g.addColorStop(1, '#c84a10');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.42, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#1a1a1a';
    ctx.beginPath(); ctx.ellipse(0, r * 0.12, r * 0.92, r * 0.3, 0, 0, Math.PI); ctx.fill();
    ctx.fillStyle = 'rgba(255,230,180,.6)';
    ctx.beginPath(); ctx.ellipse(-r * 0.2, -r * 0.12, r * 0.4, r * 0.1, 0, 0, 7); ctx.fill();
    ctx.restore();
  }
  function drawGun() {
    var k = S ? S.kick : 0;
    var bx = LW * 0.64 + k * 10, by = LH + 26 + k * 30;
    var aim = S ? S.aim : { x: LW / 2, y: LH * 0.45 };
    var ang = Math.atan2(aim.y - by, aim.x - bx);
    ctx.save(); ctx.translate(bx, by); ctx.rotate(ang);
    var L = 260;
    ctx.fillStyle = '#6a3a1a';                                   // calcio
    ctx.beginPath();
    ctx.moveTo(-120, -30); ctx.lineTo(80, -30); ctx.lineTo(110, 0);
    ctx.lineTo(80, 38); ctx.lineTo(-120, 38); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,220,170,.25)'; ctx.fillRect(-120, -30, 200, 8);
    var g = ctx.createLinearGradient(0, -17, 0, 17);             // canne
    g.addColorStop(0, '#c8ccd4'); g.addColorStop(0.5, '#7a7e88'); g.addColorStop(1, '#2a2a30');
    ctx.fillStyle = g;
    ctx.fillRect(0, -17, L, 15); ctx.fillRect(0, 2, L, 15);
    ctx.fillStyle = '#1a1a1e'; ctx.fillRect(L - 6, -17, 6, 34);
    if (S && S.flash > 0) {
      ctx.globalCompositeOperation = 'lighter';
      var fg = ctx.createRadialGradient(L + 24, 0, 0, L + 24, 0, 80);
      fg.addColorStop(0, 'rgba(255,208,112,.9)'); fg.addColorStop(1, 'rgba(255,208,112,0)');
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(L + 24, 0, 80, 0, 7); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
  }
  function drawHud() {
    if (!S) return;
    var rows = mode === 'solo' ? [0] : [0, 1];
    var w = 452, h = rows.length === 1 ? 56 : 86;
    ctx.fillStyle = 'rgba(20,34,20,.88)';
    rr(12, 10, w, h, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 1.5; ctx.stroke();
    rows.forEach(function (slot, i) {
      var y = 30 + i * 30;
      var active = !S.over && curSlot() === slot && S.phase !== 'waitpeer';
      text(slotMark(slot) + ' ' + slotName(slot), 24, y, 15, slot === 0 ? '#ffb59d' : '#9fe8e0', 'left', 900);
      text(S.hits[slot] + '/' + S.logs[slot].length, 150, y, 15, '#fff', 'left', 900);
      text(S.scores[slot] + ' pts', 196, y, 12, 'rgba(255,255,255,.75)', 'left', 750);
      for (var d = 0; d < ROUNDS; d++) {
        var v = S.logs[slot][d], x = 258 + d * 7.4;
        ctx.fillStyle = v === undefined ? 'rgba(255,255,255,.18)' : v ? '#f2902a' : '#5a5a5a';
        ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill();
        if (v === 0) {
          ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x - 2.4, y - 2.4); ctx.lineTo(x + 2.4, y + 2.4);
          ctx.moveTo(x + 2.4, y - 2.4); ctx.lineTo(x - 2.4, y + 2.4); ctx.stroke();
        }
      }
      if (active) {
        ctx.fillStyle = '#ffd27a';
        ctx.beginPath();
        ctx.moveTo(14, y - 6); ctx.lineTo(20, y); ctx.lineTo(14, y + 6); ctx.fill();
      }
    });
    for (var i2 = 0; i2 < 2; i2++) {
      var cx = LW - 34 - i2 * 22, cy = LH - 40;
      ctx.globalAlpha = i2 < S.shotsLeft ? 1 : 0.25;
      ctx.fillStyle = '#c8302a'; rr(cx - 6, cy - 16, 12, 24, 3); ctx.fill();
      ctx.fillStyle = '#d8a83a'; ctx.fillRect(cx - 6, cy + 4, 12, 8);
      ctx.globalAlpha = 1;
    }
    if (S.msgT > 0) {
      ctx.globalAlpha = clamp(S.msgT * 2, 0, 1);
      text(S.msg, LW / 2, LH * 0.2, 26, S.msgCol, 'center', 900);
      ctx.globalAlpha = 1;
    }
    if (S.phase === 'wait' && !S.over) {
      var who = mode === 'solo' ? 'Pull!' : slotName(curSlot()) + ' — Pull!';
      text(who, LW / 2, LH * 0.3, 22, 'rgba(255,255,255,.92)', 'center', 900);
      if (mode === 'solo' && S.r === 0) {
        text('Tap a clay to shoot it · two shots per throw', LW / 2, LH * 0.3 + 30, 15, '#fff', 'center', 800);
      }
    }
    if (S.phase === 'waitpeer') {
      text('Waiting for your rival…', LW / 2, LH * 0.3, 20, 'rgba(255,255,255,.9)', 'center', 900);
    }
    if (S.phase === 'replay') {
      text('Replay — tap to skip', LW / 2, LH - 24, 13, 'rgba(255,255,255,.85)', 'center', 800);
    }
  }
  function draw() {
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = isDark() ? '#1c2c50' : '#6aa0d0';
    ctx.fillRect(0, 0, view.w, view.h);
    ctx.fillStyle = isDark() ? '#18301c' : '#3a7030';
    ctx.fillRect(0, view.oy + LH * view.s, view.w, view.h);
    ctx.translate(view.ox, view.oy);
    ctx.scale(view.s, view.s);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, LW, LH); ctx.clip();
    if (S && S.kick > 0 && !reduced) ctx.translate((Math.random() * 2 - 1) * S.kick * 6, S.kick * 8);
    landscape();
    if (S) {
      var items = [];
      S.clays.forEach(function (c) {
        if (c.alive && S.simT >= c.delay) items.push({ z: c.z, f: function () { drawClay(c); } });
      });
      S.frags.forEach(function (f) {
        items.push({ z: f.z, f: function () {
          var q = proj(f.x, f.y, f.z), r = Math.max(1.5, f.s * q.s);
          ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(f.r);
          ctx.fillStyle = '#e8702a'; ctx.globalAlpha = clamp(f.t, 0, 1);
          ctx.beginPath(); ctx.moveTo(-r, 0); ctx.lineTo(0, -r * 0.6); ctx.lineTo(r, r * 0.3); ctx.fill();
          ctx.restore();
        } });
      });
      items.sort(function (a, b) { return b.z - a.z; }).forEach(function (i) { i.f(); });
      S.puffs.forEach(function (p) {
        if (p.k !== 'dust') return;
        var r = (8 + p.t * 40) * Math.max(0.5, p.s / 40);
        ctx.fillStyle = 'rgba(240,140,60,' + (0.5 * (1 - p.t / 1.4)) + ')';
        ctx.beginPath(); ctx.arc(p.x, p.y - p.t * 10, r, 0, 7); ctx.fill();
      });
    }
    ctx.restore();
    drawGun();
    if (S && playing && !S.over && S.phase !== 'replay' && isMyTurn()) {
      var a = S.aim, r2 = 18;
      ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(a.x, a.y, r2, 0, 7);
      ctx.moveTo(a.x - r2 - 6, a.y); ctx.lineTo(a.x - 6, a.y);
      ctx.moveTo(a.x + 6, a.y); ctx.lineTo(a.x + r2 + 6, a.y);
      ctx.moveTo(a.x, a.y - r2 - 6); ctx.lineTo(a.x, a.y - 6);
      ctx.moveTo(a.x, a.y + 6); ctx.lineTo(a.x, a.y + r2 + 6);
      ctx.stroke();
    }
    drawHud();
  }

  /* ---------- screens ---------- */
  var primaryFn = null, secondaryFn = null;
  function showPanel(eyebrow, title, txt, primary, pf, secondary, sf, kind) {
    document.getElementById('ov-title').textContent = eyebrow;
    document.getElementById('ov-name').textContent = title;
    document.getElementById('ov-text').textContent = txt;
    var p = document.getElementById('ov-primary'), s = document.getElementById('ov-secondary');
    p.textContent = primary; s.textContent = secondary;
    primaryFn = pf; secondaryFn = sf; panelKind = kind || '';
    overlayEl.classList.remove('hidden'); panelOpen = true;
    p.focus();
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; panelKind = ''; paused = false; }
  document.getElementById('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  document.getElementById('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function startLocal(m) {
    leaveOnline();
    mode = m; playing = true; paused = false;
    store('mode', discipline);
    store('played', (store('played') || 0) + 1);
    startEl.classList.add('hidden');
    cornerEl.classList.remove('hidden');
    hidePanel();
    newMatch((Math.random() * 1e9) | 0, 0);
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; timers = [];
    hidePanel();
    cornerEl.classList.add('hidden');
    startEl.classList.remove('hidden');
    updateRecord();
  }
  function updateRecord() {
    var best = store('best' + discipline) || 0;
    var st = store('cpuStats') || { w: 0, l: 0, d: 0 };
    var parts = [];
    if (best) parts.push((discipline ? 'Skeet' : 'Trap') + ' solo best ' + best + '/25');
    if (st.w + st.l + st.d) parts.push('vs Computer (' + LEVELS[level] + '): ' + st.w + ' wins · ' + st.l + ' losses' + (st.d ? ' · ' + st.d + ' draws' : ''));
    recordEl.textContent = parts.join('  ·  ');
  }
  function pauseGame() {
    if (!playing || panelOpen || (S && S.over)) return;
    if (mode === 'online') {
      showPanel('Paused', 'Clay Shooting', 'Online duels keep going — clays will not wait for you.',
        'Resume', hidePanel, 'Leave game', openMenu, 'pause');
    } else {
      paused = true;
      showPanel('Paused', 'Clay Shooting',
        (discipline ? 'Skeet' : 'Trap') + ' · ' + slotName(0) + ' ' + S.hits[0] + '/' + S.logs[0].length +
        (mode === 'solo' ? '' : ' · ' + slotName(1) + ' ' + S.hits[1] + '/' + S.logs[1].length),
        'Resume', hidePanel, 'Main menu', openMenu, 'pause');
    }
  }

  /* ---------- input ---------- */
  function toLogical(e) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: clamp((e.clientX - rect.left - view.ox) / view.s, 0, LW),
      y: clamp((e.clientY - rect.top - view.oy) / view.s, 0, LH)
    };
  }
  canvas.addEventListener('pointermove', function (e) {
    if (!S || panelOpen) return;
    if (e.pointerType === 'mouse') S.aim = toLogical(e);
  });
  canvas.addEventListener('pointerdown', function (e) {
    if (!playing || !S || panelOpen || paused) return;
    e.preventDefault();
    var p = toLogical(e);
    S.aim = p;
    if (S.phase === 'replay') {          // tap skips the rival replay
      S.replayIdx = S.replayShots.length;
      S.clays.forEach(function (c) { c.counted = true; c.alive = false; });
      finishThrow();
      return;
    }
    if (S.phase !== 'fly' || !isMyTurn()) return;
    shootAt(p, true);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.key.toLowerCase() === 'p') {
      if (panelOpen && panelKind === 'pause') { hidePanel(); e.preventDefault(); return; }
      if (playing && !panelOpen) { pauseGame(); e.preventDefault(); }
      return;
    }
    if (!playing || !S || panelOpen || paused) return;
    var step = e.shiftKey ? 6 : 18, moved = true;
    if (e.key === 'ArrowLeft') S.aim.x = clamp(S.aim.x - step, 0, LW);
    else if (e.key === 'ArrowRight') S.aim.x = clamp(S.aim.x + step, 0, LW);
    else if (e.key === 'ArrowUp') S.aim.y = clamp(S.aim.y - step, 0, LH);
    else if (e.key === 'ArrowDown') S.aim.y = clamp(S.aim.y + step, 0, LH);
    else moved = false;
    if (moved) { e.preventDefault(); return; }
    if (e.key === ' ' && S.phase === 'fly' && isMyTurn()) {
      e.preventDefault();
      shootAt({ x: S.aim.x, y: S.aim.y }, true);
    }
  });

  function segGroup(selector, attr, current, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      var val = +b.dataset[attr];
      b.setAttribute('aria-pressed', String(val === current));
      b.classList.toggle('on', val === current);
      b.addEventListener('click', function () {
        apply(val); sClick();
        document.querySelectorAll(selector).forEach(function (x) {
          var xv = +x.dataset[attr];
          x.classList.toggle('on', xv === val);
          x.setAttribute('aria-pressed', String(xv === val));
        });
        b.blur();
      });
    });
  }
  segGroup('.seg-btn.disc', 'disc', discipline, function (v) { discipline = v; store('mode', v); landCache = null; updateRecord(); });
  segGroup('.seg-btn.lvl', 'level', level, function (v) { level = v; store('level', v); updateRecord(); });
  document.getElementById('btn-solo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('solo'); });
  document.getElementById('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  document.getElementById('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  document.getElementById('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Clay Shooting', onReady: startOnline, onCancel: openMenu });
  });
  document.getElementById('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  var soundBtn = document.getElementById('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  soundBtn.addEventListener('click', function (e) {
    e.currentTarget.blur(); muted = !muted; store('muted', muted); syncSound();
    if (!muted) sClick();
  });
  syncSound(); updateRecord();

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen && !(S && S.over)) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);
  window.addEventListener('pewplay-theme', function () { landCache = null; });

  /* Screenshot/test hook: arrange(n) puts a live throw on screen with
     a partly filled scorecard (0 solo Trap, 1 duo Skeet, 2 cpu Trap). */
  function arrange(n) {
    discipline = n === 1 ? 1 : 0;
    mode = n === 1 ? 'duo' : n === 2 ? 'cpu' : 'solo';
    playing = true; paused = false;
    startEl.classList.add('hidden');
    cornerEl.classList.remove('hidden');
    hidePanel();
    newMatch(1234567 + n * 999, 0);
    var pre = [[1, 1, 0, 1, 1, 1, 0, 1], [1, 0, 1, 1, 1, 0], [1, 1, 1, 0, 1, 1]];
    S.logs[0] = pre[n].slice();
    S.hits[0] = pre[n].filter(Boolean).length;
    S.scores[0] = S.hits[0] * 14;
    if (n > 0) {
      S.logs[1] = [1, 0, 1, 0, 1, 1].slice(0, pre[n].length - 1);
      S.hits[1] = S.logs[1].filter(Boolean).length;
      S.scores[1] = S.hits[1] * 13;
      S.r = 4;
    } else S.r = 4;
    S.phase = 'wait'; S.waitT = 0;
    launchThrow();
    for (var i = 0; i < 20; i++) stepSim(1 / 60);
    S.aim = S.clays[0] ? (function () { var q = proj(S.clays[0].x, S.clays[0].y, S.clays[0].z); return { x: q.x + 26, y: q.y - 8 }; })() : S.aim;
    draw();
  }
  window.__clayShooting = {
    arrange: arrange,
    state: function () {
      return S ? {
        mode: mode, discipline: discipline, phase: S.phase, r: S.r, turnPos: S.turnPos,
        curSlot: curSlot(), hits: S.hits.slice(), scores: S.scores.slice(),
        logs: [S.logs[0].slice(), S.logs[1].slice()], shotsLeft: S.shotsLeft,
        claysAlive: S.clays.filter(function (c) { return c.alive && !c.counted; }).length,
        over: S.over, winner: S.winner, panel: panelKind
      } : null;
    },
    clayScreen: function () {
      if (!S) return null;
      var c = S.clays.filter(function (x) { return x.alive && !x.counted && S.simT >= x.delay; })[0];
      if (!c) return null;
      var q = proj(c.x, c.y, c.z);
      return { x: (view.ox + q.x * view.s) / view.w, y: (view.oy + q.y * view.s) / view.h };
    },
    simulateThrow: simulateThrow, makeThrows: makeThrows
  };

  /* ---------- main loop (timers + online heartbeat) ---------- */
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online') && (!panelOpen || mode === 'online')) {
      for (var i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) { var fn = timers[i].fn; timers.splice(i, 1); fn(); }
      }
      if (S && (!S.over || S.phase === 'replay')) stepSim(dt);
      else if (S) { S.msgT -= dt; S.kick = Math.max(0, S.kick - dt * 5); }
    }
    if (mode === 'online' && room && playing) {
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} }
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && S && !S.over) { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && S && !S.over && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting…', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu, 'waiting');
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
    draw();
  }
  resize();
  newMatch(987654, 0);
  playing = false;
  requestAnimationFrame(frame);
})();
