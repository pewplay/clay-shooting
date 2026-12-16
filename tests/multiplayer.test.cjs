// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// clay-shooting online relay, finto Firebase semantica RTDB vera, diretto off.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 700 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => {
    delete window.RTCPeerConnection;
    try { localStorage.setItem('clay-shooting:muted', 'true'); localStorage.setItem('clay-shooting:mode', '0'); } catch (e) {}
  });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logs.push(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logs.push(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');
  await sleep(2500);

  const state = p => p.evaluate(() => window.__clayShooting.state());
  const panel = p => p.evaluate(() => ({
    open: !document.getElementById('overlay').classList.contains('hidden'),
    name: document.getElementById('ov-name').textContent,
    text: document.getElementById('ov-text').textContent,
    sr: document.getElementById('sr-status').textContent,
  }));
  async function clickCanvas(p, fx, fy) {
    const box = await p.$eval('#game', e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    await p.mouse.click(box.x + box.w * fx, box.y + box.h * fy);
  }
  // drive one page: shoot own throws at the clay, tap-skip replays
  async function drive(p, mySlot, stop) {
    let lastShotKey = '';
    while (!stop.done) {
      const s = await state(p).catch(() => null);
      if (!s) { await sleep(200); continue; }
      if (s.over && s.phase === 'over') return s;
      if (s.phase === 'replay') { await clickCanvas(p, 0.5, 0.85); await sleep(250); continue; }
      if (s.phase === 'fly' && s.curSlot === mySlot && s.claysAlive > 0 && s.shotsLeft > 0) {
        const key = s.r + ':' + s.turnPos + ':' + s.shotsLeft;
        if (key !== lastShotKey) {
          const c = await p.evaluate(() => window.__clayShooting.clayScreen());
          if (c) { lastShotKey = key; await clickCanvas(p, c.x, c.y); }
        }
      }
      await sleep(120);
    }
    return null;
  }
  async function playMatch(label, timeoutMs) {
    const stop = { done: false };
    const t0 = Date.now();
    const both = Promise.all([drive(host, 0, stop), drive(guest, 1, stop)]);
    let timedOut = false;
    const res = await Promise.race([both, sleep(timeoutMs).then(() => { timedOut = true; return null; })]);
    stop.done = true;
    const h = await state(host), g = await state(guest);
    const hp = await panel(host), gp = await panel(guest);
    console.log(label, 'ms', Date.now() - t0, 'timeout', timedOut);
    console.log(label, 'HOST', JSON.stringify(h), '| panel', hp.open, hp.name, '|', hp.text);
    console.log(label, 'GUEST', JSON.stringify(g), '| panel', gp.open, gp.name, '|', gp.text);
    const mirrored = h && g && h.over && g.over
      && h.hits.join() === g.hits.join() && h.scores.join() === g.scores.join()
      && h.logs[0].length === 25 && h.logs[1].length === 25
      && g.logs[0].length === 25 && g.logs[1].length === 25
      && hp.open && gp.open;
    console.log(label, 'mirrored complete:', !!mirrored);
    return { ok: !!mirrored && !timedOut, h, g, hp, gp };
  }

  const jh = await state(host), jg = await state(guest);
  console.log('join HOST', JSON.stringify(jh));
  console.log('join GUEST', JSON.stringify(jg), '| sr', (await panel(guest)).sr);

  const m1 = await playMatch('match1', +(process.env.MATCH_TIMEOUT||240000));
  let ok2 = false, rematchFirst = null;
  if (m1.ok) {
    await guest.click('#ov-primary');
    await sleep(600);
    await host.click('#ov-primary');
    // wait rematch start: guest shoots first (first shooter swapped), logs reset
    let started = false;
    for (let i = 0; i < 60 && !started; i++) {
      const h = await state(host), g = await state(guest);
      started = h && g && !h.over && !g.over && h.r === 0 && g.r === 0
        && h.logs[0].length === 0 && g.logs[0].length === 0
        && g.curSlot === 1 && h.curSlot === 1;
      if (!started) await sleep(250);
    }
    console.log('rematch started guest-first:', started);
    rematchFirst = started;
    if (started) {
      const m2 = await playMatch('match2', +(process.env.MATCH_TIMEOUT||240000));
      ok2 = m2.ok;
    }
  }
  console.log('--- ERROR LOGS (' + logs.length + ') ---');
  logs.slice(0, 15).forEach(l => console.log(l));
  await browser.close(); server.close();
  process.exit(logs.length || !m1.ok || !ok2 ? 2 : 0);
})().catch(e => { console.error('SCRIPT FAIL', e.message); logs.slice(0, 15).forEach(l => console.log(l)); process.exit(1); });
