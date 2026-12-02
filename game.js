// ================================================================
//  CLAY SHOOTING — PewPlay
//  @bg #6aa0d0
//  @accent #e8762a
//  @files art.js
//  Tiro al piattello in prima persona su un campo di campagna:
//  i piattelli arancioni volano in 3D (prospettiva vera, gravità),
//  si tocca il punto in cui sparare. Fossa: piattelli che si
//  allontanano; Skeet: coppie che si incrociano dalle due casette.
//  Due colpi per lancio, 25 piattelli a serie.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, rand } = PP;
  const A = PP.art;
  const GAME_ID = 'clay-shooting';
  const ROUNDS = 25, F = 1.0, GRAV = 9.8;

  let mode = 0, frozen = false, auto = false;
  let G = null, geo = {};

  function newGame() { G = { n: 0, hits: 0, streak: 0, best: 0, score: 0, clays: [], frags: [], puffs: [], shots: 2, wait: 1.2, aim: null, kick: 0, flash: 0, msg: '', msgT: 0, over: false, log: [] }; }
  function prep() { newGame(); }
  function start() { prep(); store.set('played', store.get('played', 0) + 1); }
  function say(t, c, d = 0.9) { G.msg = t; G.msgT = d; G.msgCol = c; }

  // coordinate di mondo: x a destra, y in alto, z in profondità (metri). Occhio a (0, 1.6, 0).
  function launch() {
    G.shots = 2; G.clays = [];
    if (mode === 0) {
      const a = rand(-0.5, 0.5), v = rand(24, 29);
      G.clays.push({ x: 0, y: 0.6, z: 14, vx: Math.sin(a) * v * 0.55, vy: rand(8, 11), vz: Math.cos(a) * v, alive: true, rot: 0, t: 0 });
      G.n++;
    } else {
      const pair = G.n % 2 === 0 || G.n >= ROUNDS - 1;
      const L = { x: -11, y: 4.5, z: 24, vx: rand(13, 16), vy: rand(4, 6), vz: rand(-1, 2), alive: true, rot: 0, t: 0 };
      const R = { x: 11, y: 1.2, z: 24, vx: -rand(13, 16), vy: rand(7, 9), vz: rand(-1, 2), alive: true, rot: 0, t: 0, delay: 0.15 };
      if (pair && G.n < ROUNDS - 1) { G.clays.push(L, R); G.n += 2; } else { G.clays.push(Math.random() < 0.5 ? L : R); G.n++; }
    }
    sfx.noise(0.25, 0.08, 500); sfx.tone(160, 0.08, 'square', 0.04);
  }
  function proj(x, y, z) { const s = geo.f / Math.max(0.5, z); return { x: geo.cx + x * s, y: geo.hy - (y - 1.6) * s, s }; }
  function shoot(p) {
    if (G.shots <= 0 || G.over) return;
    G.shots--; G.kick = 1; G.flash = 0.08;
    sfx.noise(0.25, 0.35, 120); sfx.noise(0.6, 0.12, 1400); sfx.tone(60, 0.25, 'sine', 0.2);
    G.puffs.push({ x: p.x, y: p.y, t: 0, k: 'shot' });
    let any = false;
    for (const c of G.clays) {
      if (!c.alive || c.delay > 0) continue;
      const q = proj(c.x, c.y, c.z), spread = Math.max(20, 0.75 * geo.f / c.z) + geo.f * 0.01;
      if (Math.hypot(q.x - p.x, q.y - p.y) < spread) {
        c.alive = false; any = true; G.hits++; G.streak++; G.best = Math.max(G.best, G.streak);
        const pts = 10 + Math.min(10, G.streak - 1) * 2 + (G.shots === 1 ? 5 : 0); G.score += pts;
        for (let k = 0; k < 14; k++) G.frags.push({ x: c.x, y: c.y, z: c.z, vx: c.vx * 0.4 + rand(-6, 6), vy: c.vy * 0.4 + rand(-2, 7), vz: c.vz * 0.4 + rand(-4, 4), t: 1.2, r: rand(0, 6), s: rand(0.02, 0.05) });
        G.puffs.push({ x: q.x, y: q.y, t: 0, k: 'dust', s: q.s });
        say(G.streak >= 5 ? `${G.streak} in a row!` : 'Hit!', '#fff3c0');
        sfx.tone(900, 0.05, 'triangle', 0.05);
        G.log.push(1);
      }
    }
    if (!any) { G.missT = 0.3; }
  }
  function update(dt) {
    if (!G) return;
    G.msgT -= dt; G.kick = Math.max(0, G.kick - dt * 5); G.flash = Math.max(0, G.flash - dt);
    for (const p of G.puffs) p.t += dt; G.puffs = G.puffs.filter(p => p.t < (p.k === 'dust' ? 1.4 : 0.3));
    for (const f of G.frags) { f.t -= dt; f.vy -= GRAV * dt; f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt; f.r += dt * 10; } G.frags = G.frags.filter(f => f.t > 0 && f.y > -1);
    if (frozen || G.over) return;
    dt = Math.min(dt, 1 / 30);
    if (!G.clays.length || G.clays.every(c => !c.alive && !c.flying)) {
      G.wait -= dt;
      if (G.wait <= 0) { if (G.n >= ROUNDS) return finish(); launch(); }
      return;
    }
    let active = false;
    for (const c of G.clays) {
      if (c.delay > 0) { c.delay -= dt; active = true; continue; }
      if (!c.alive) continue;
      c.t += dt; c.vy -= GRAV * dt * 0.75; c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt; c.rot += dt * 14;
      if (c.y < 0 || c.t > 4.5) { c.alive = false; G.streak = 0; G.log.push(0); say('Lost', '#ffd0c0'); }
      else active = true;
      if (auto && c.alive && c.t > 0.5 + Math.random() * 0.4 && G.shots > 0 && Math.random() < dt * 4) { const q = proj(c.x, c.y, c.z); shoot({ x: q.x + rand(-8, 8), y: q.y + rand(-8, 8) }); }
    }
    if (!active) { G.clays = []; G.wait = mode === 0 ? 1.1 : 1.4; }
  }
  function finish() {
    G.over = true;
    const k = `best${mode}`, best = store.get(k, 0), rec = G.hits > best; if (rec) store.set(k, G.hits);
    const hs = store.get(`score${mode}`, 0); if (G.score > hs) store.set(`score${mode}`, G.score);
    G.hits >= 20 ? sfx.win() : sfx.lose(); PP.game.overDelay = 400;
    PP.result({ title: G.hits === 25 ? 'Perfect 25!' : G.hits >= 20 ? 'Great shooting!' : 'Round complete', score: `${G.hits}/25`, label: mode ? 'Skeet' : 'Trap', record: rec && best > 0, best: `${Math.max(best, G.hits)}/25`, stats: [{ label: 'Points', value: G.score }, { label: 'Best streak', value: G.best }] });
  }

  // ── DISEGNO ─────────────────────────────────────
  function layout() { const W = PP.W, H = PP.H; geo = { W, H, f: Math.max(W, H * 1.3) * 0.9, cx: W / 2, hy: H * 0.62 }; }
  function landscape(ctx, W, H) {
    A.drawSprite(ctx, `clayland${mode}`, 0, 0, W, H, (c, w, h) => {
      const hy = geo.hy;
      const sky = c.createLinearGradient(0, 0, 0, hy); sky.addColorStop(0, '#4a86c8'); sky.addColorStop(1, '#d8eaf4'); c.fillStyle = sky; c.fillRect(0, 0, w, h);
      const r = A.rng(7);
      for (let i = 0; i < 6; i++) { const x = r() * w, y = hy * (0.1 + r() * 0.55), s = 50 + r() * 90; for (let k = 0; k < 4; k++) { const g = c.createRadialGradient(x + k * s * 0.45, y, 0, x + k * s * 0.45, y, s * 0.6); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(0.6, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.beginPath(); c.ellipse(x + k * s * 0.45, y + Math.sin(k * 2) * s * 0.15, s * 0.6, s * 0.38, 0, 0, 7); c.fill(); } }
      // colline lontane
      for (const [col, base, amp, fq] of [['#8aaac0', hy - 30, 36, 0.004], ['#6a9a6a', hy - 6, 22, 0.007], ['#5a8a4a', hy + 6, 14, 0.012]]) { c.fillStyle = col; c.beginPath(); c.moveTo(0, h); for (let x = 0; x <= w; x += 6) c.lineTo(x, base - amp * (0.5 + 0.5 * Math.sin(x * fq + base)) - amp * 0.3 * Math.sin(x * fq * 3.1)); c.lineTo(w, h); c.fill(); }
      // filare di alberi
      for (let x = -10; x < w + 10; x += 14 + r() * 10) { const th = 18 + r() * 22, y = hy + 4; c.fillStyle = ['#2a5a2a', '#3a6a30', '#24502a'][Math.floor(r() * 3)]; c.beginPath(); c.ellipse(x, y - th * 0.6, 10 + r() * 8, th * 0.6, 0, 0, 7); c.fill(); }
      // prato del campo con strisce di falciatura
      const gg = c.createLinearGradient(0, hy, 0, h); gg.addColorStop(0, '#6aa04a'); gg.addColorStop(1, '#3a7030'); c.fillStyle = gg; c.fillRect(0, hy + 6, w, h);
      c.fillStyle = A.pat(c, 'grass', { color: '#5a9040', scale: 0.7 }); c.globalAlpha = 0.5; c.fillRect(0, hy + 6, w, h); c.globalAlpha = 1;
      for (let i = -8; i < 8; i++) { c.fillStyle = i % 2 ? 'rgba(255,255,255,.04)' : 'rgba(0,0,0,.04)'; c.beginPath(); c.moveTo(w / 2 + i * 30, hy + 6); c.lineTo(w / 2 + (i + 1) * 30, hy + 6); c.lineTo(w / 2 + (i + 1) * 400, h); c.lineTo(w / 2 + i * 400, h); c.fill(); }
      // casette di lancio
      const house = (x, y, s, tall) => { c.fillStyle = '#e8e0d0'; c.fillRect(x - s, y - s * (tall ? 2.6 : 1.2), s * 2, s * (tall ? 2.6 : 1.2)); c.fillStyle = '#8a3a2a'; c.beginPath(); c.moveTo(x - s * 1.2, y - s * (tall ? 2.6 : 1.2)); c.lineTo(x, y - s * (tall ? 3.3 : 1.8)); c.lineTo(x + s * 1.2, y - s * (tall ? 2.6 : 1.2)); c.fill(); c.fillStyle = '#2a2a2a'; c.fillRect(x - s * 0.35, y - s * (tall ? 1.9 : 0.8), s * 0.7, s * 0.4); };
      if (mode === 0) { const p = proj(0, 0.3, 14); c.fillStyle = '#7a7a72'; c.fillRect(p.x - 40 * p.s / 60, p.y - 6, 80 * p.s / 60, 10); c.fillStyle = '#5a5a54'; c.fillRect(p.x - 40 * p.s / 60, p.y + 4, 80 * p.s / 60, 4); }
      else { const a = proj(-11, 0, 24), b = proj(11, 0, 24); house(a.x, a.y, a.s * 1.2, true); house(b.x, b.y, b.s * 1.2, false); }
      // staccionata in primo piano
      c.fillStyle = '#8a6a4a'; for (let x = 0; x < w; x += 60) c.fillRect(x, h - 60, 8, 60); c.fillRect(0, h - 52, w, 6); c.fillRect(0, h - 30, w, 6);
      c.fillStyle = A.pat(c, 'wood', { color: '#8a6a4a', scale: 0.4 }); c.globalAlpha = 0.5; c.fillRect(0, h - 52, w, 6); c.fillRect(0, h - 30, w, 6); c.globalAlpha = 1;
    });
  }
  function clay(ctx, c) {
    const q = proj(c.x, c.y, c.z), r = Math.max(4, 0.2 * q.s);
    ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(Math.sin(c.rot) * 0.3);
    ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(1, 2, r, r * 0.42, 0, 0, 7); ctx.fill();
    const g = ctx.createLinearGradient(0, -r * 0.4, 0, r * 0.4); g.addColorStop(0, '#ffa040'); g.addColorStop(1, '#c84a10'); ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.42, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#1a1a1a'; ctx.beginPath(); ctx.ellipse(0, r * 0.12, r * 0.92, r * 0.3, 0, 0, Math.PI); ctx.fill();
    ctx.fillStyle = 'rgba(255,230,180,.6)'; ctx.beginPath(); ctx.ellipse(-r * 0.2, -r * 0.12, r * 0.4, r * 0.1, 0, 0, 7); ctx.fill();
    ctx.restore();
  }
  function gun(ctx, W, H, aim) {
    // canne del fucile sovrapposto in basso a destra, puntate verso il mirino
    const k = G.kick, bx = W * 0.62 + k * 10, by = H + 30 + k * 30, ax = aim ? aim.x : W / 2, ay = aim ? aim.y : H * 0.45, ang = Math.atan2(ay - by, ax - bx);
    ctx.save(); ctx.translate(bx, by); ctx.rotate(ang);
    const L = Math.min(W, H) * 0.55;
        const g = ctx.createLinearGradient(0, -14, 0, 14); g.addColorStop(0, '#5a5a64'); g.addColorStop(0.4, '#b8bcc4'); g.addColorStop(1, '#2a2a30'); ctx.fillStyle = g;
    ctx.fillRect(0, -12, L, 11); ctx.fillRect(0, 1, L, 11);
    ctx.fillStyle = '#1a1a1e'; ctx.fillRect(L - 4, -12, 4, 24);
    ctx.fillStyle = A.pat(ctx, 'wood', { color: '#6a3a1a', scale: 0.4 }); ctx.beginPath(); ctx.roundRect(-L * 0.6, -16, L * 0.72, 34, 8); ctx.fill();
    ctx.fillStyle = 'rgba(255,220,170,.2)'; ctx.fillRect(-L * 0.6, -16, L * 0.72, 6);
    if (G.flash > 0) { ctx.globalCompositeOperation = 'lighter'; A.glow(ctx, L + 20, 0, 70, '#ffd070', 1); ctx.globalCompositeOperation = 'source-over'; }
    ctx.restore();
  }
  function draw(ctx, W, H) {
    if (!G) prep();
    layout();
    ctx.save(); if (G.kick > 0) ctx.translate(rand(-1, 1) * G.kick * 6, G.kick * 8);
    landscape(ctx, W, H);
    const items = [...G.clays.filter(c => c.alive && !(c.delay > 0)).map(c => ({ z: c.z, f: () => clay(ctx, c) })), ...G.frags.map(f => ({ z: f.z, f: () => { const q = proj(f.x, f.y, f.z), r = Math.max(1.5, f.s * q.s); ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(f.r); ctx.fillStyle = Math.random() < 0.3 ? '#1a1a1a' : '#e8702a'; ctx.globalAlpha = clamp(f.t, 0, 1); ctx.beginPath(); ctx.moveTo(-r, 0); ctx.lineTo(0, -r * 0.6); ctx.lineTo(r, r * 0.3); ctx.fill(); ctx.restore(); } }))];
    items.sort((a, b) => b.z - a.z).forEach(i => i.f());
    for (const p of G.puffs) { if (p.k === 'dust') { const r = (8 + p.t * 40) * Math.max(0.5, p.s / 40); ctx.fillStyle = `rgba(240,140,60,${0.5 * (1 - p.t / 1.4)})`; ctx.beginPath(); ctx.arc(p.x, p.y - p.t * 10, r, 0, 7); ctx.fill(); } }
    ctx.restore();
    gun(ctx, W, H, G.aim);
    if (G.aim && !auto) { const a = G.aim, r = 18; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(a.x, a.y, r, 0, 7); ctx.moveTo(a.x - r - 6, a.y); ctx.lineTo(a.x - 6, a.y); ctx.moveTo(a.x + 6, a.y); ctx.lineTo(a.x + r + 6, a.y); ctx.moveTo(a.x, a.y - r - 6); ctx.lineTo(a.x, a.y - 6); ctx.moveTo(a.x, a.y + 6); ctx.lineTo(a.x, a.y + r + 6); ctx.stroke(); }
    // HUD: cartellino dei risultati
    A.panel(ctx, 12, 10, Math.min(W - 24 - 110, 25 * 14 + 30), 58, 12, '#1a2a1a', { depth: 3 });
    PP.text(`${G.hits}/${Math.min(G.n, ROUNDS)}`, 26, 30, 18, '#fff', 'left', 900); PP.text(`${G.score} pts`, 26, 52, 11, 'rgba(255,255,255,.7)', 'left', 750);
    const cols = Math.min(25, Math.floor((Math.min(W - 24 - 110, 25 * 14 + 30) - 100) / 11));
    for (let i = 0; i < Math.min(cols, 25); i++) { const v = G.log[i], x = 100 + i * 11, y = 36; ctx.fillStyle = v === undefined ? 'rgba(255,255,255,.18)' : v ? '#f2902a' : '#5a5a5a'; ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill(); }
    for (let i = 0; i < 2; i++) { const x = W - 34 - i * 22, y = H - 40; ctx.globalAlpha = i < G.shots ? 1 : 0.25; ctx.fillStyle = '#c8302a'; ctx.beginPath(); ctx.roundRect(x - 6, y - 16, 12, 24, 3); ctx.fill(); ctx.fillStyle = '#d8a83a'; ctx.fillRect(x - 6, y + 4, 12, 8); ctx.globalAlpha = 1; }
    if (G.msgT > 0) { ctx.globalAlpha = clamp(G.msgT * 2, 0, 1); PP.text(G.msg, W / 2, H * 0.2, 26, G.msgCol, 'center', 900); ctx.globalAlpha = 1; }
    if (G.n <= 1 && !frozen && !auto && !G.clays.length) PP.text('Tap a clay to shoot it · two shots per throw', W / 2, H * 0.3, 15, '#fff', 'center', 850);
    if (!G.clays.length && G.wait > 0 && G.n < ROUNDS && G.n > 0 && !frozen) PP.text('Pull!', W / 2, H * 0.3, 20, 'rgba(255,255,255,.8)', 'center', 900);
  }

  function pointerDown(p) { if (!G || frozen || auto) return; G.aim = { x: p.x, y: p.y }; shoot(p); }
  function pointerMove(p) { if (G && p.type === 'mouse') G.aim = { x: p.x, y: p.y }; }
  function keyDown(code) { if (code === 'Space' && G && G.aim) shoot(G.aim); }

  function demo(n) {
    mode = n === 2 ? 1 : 0; start(); auto = true; frozen = false;
    for (let k = 0; k < [0, 230, 300, 250][n]; k++) update(1 / 60);
    G.log = [1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1].slice(0, [0, 6, 9, 11][n]); G.hits = G.log.filter(Boolean).length; G.n = G.log.length + 1;
    if (!G.clays.length) launch(); for (let k = 0; k < 25; k++) update(1 / 60);
    auto = false; G.aim = G.clays[0] ? (() => { const q = proj(G.clays[0].x, G.clays[0].y, G.clays[0].z); return { x: q.x + 30, y: q.y - 10 }; })() : null; frozen = true;
  }
  function icon(c, S) {
    const g = c.createLinearGradient(0, 0, 0, S); g.addColorStop(0, '#4a86c8'); g.addColorStop(0.7, '#d8eaf4'); g.addColorStop(0.71, '#5a9040'); g.addColorStop(1, '#3a7030'); c.fillStyle = g; c.fillRect(0, 0, S, S);
    const g2 = geo, G2 = G; geo = { f: S, cx: S / 2, hy: S * 0.5 }; G = {};
    clay(c, { x: 0, y: 1.6, z: 3.2, rot: 0 });
    for (let k = 0; k < 8; k++) { const a = k * 0.8; c.fillStyle = '#e8702a'; c.fillRect(S / 2 + Math.cos(a) * S * 0.3, S * 0.5 + Math.sin(a) * S * 0.2, S * 0.04, S * 0.025); }
    c.strokeStyle = '#fff'; c.lineWidth = S * 0.02; c.beginPath(); c.arc(S / 2, S / 2, S * 0.12, 0, 7); c.stroke();
    geo = g2; G = G2;
  }

  PP.run({
    id: GAME_ID,
    title: 'Clay Shooting',
    intro: 'Pull! Orange clays fly out over the countryside. Tap them to shoot.\nYou have two shots per throw and twenty-five clays per round.',
    stats: () => [{ label: 'Best', value: `${store.get(`best${mode}`, 0)}/25`, hi: true }, { label: 'Top points', value: store.get(`score${mode}`, 0) }],
    choices: () => [{ label: 'Discipline', style: 'cards', value: mode, onChange: i => { mode = i; PP.showMain(); }, options: [{ label: 'Trap', desc: 'Single clays flying away from you' }, { label: 'Skeet', desc: 'Pairs crossing from the high and low houses' }] }],
    playLabel: 'Pull!',
    pauseText: () => `${G.hits} of ${G.n} clays`,
    init() { mode = store.get('mode', 0); },
    start() { auto = false; frozen = false; store.set('mode', mode); start(); },
    update, draw, pointerDown, pointerMove, keyDown, demo, icon,
  });
})();
