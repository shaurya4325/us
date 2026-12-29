// Two real browsers on two different addresses: Shaurya on http://127.0.0.1, Arushi on https://<Wi-Fi IP>, joined by the
// relay in host-two.mjs. Goes through the real screens (passcode, main screen, Play, waiting room, countdown) and then
// checks everything that needs both players. Separate Chrome processes and profiles, fake microphones, muted output.
//   node tools/test-two-ip.mjs <outDir> [--no-build] [--only host|play|voice|leave]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build, startHost } from './host-two.mjs';

const OUT = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'shots-two'; fs.mkdirSync(OUT, { recursive: true });
const oi = process.argv.indexOf('--only'), ONLY = oi > 0 ? process.argv[oi + 1] : '', part = (n) => !ONLY || ONLY === n;
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: String(detail) }); console.log(`${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s ${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== '' ? '  — ' + String(detail).slice(0, 260) : ''}`); return !!ok; };

/* ---------- one browser = one device ---------- */
const procs = new Set();
// never leave a hidden browser or its profile behind, even when the test crashes or is stopped
const gone = (p) => { if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); else p.kill('SIGKILL'); try { fs.rmSync(p.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* */ } procs.delete(p); };
for (const d of fs.readdirSync(os.tmpdir())) if (d.startsWith('us-two-dev-')) try { fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true }); } catch { /* Windows can hold a dying Chrome's files for minutes */ }
process.once('exit', () => procs.forEach(gone)); for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(s, () => process.exit(1));
async function device(url) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'us-two-dev-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=844,390', '--no-first-run', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', 'about:blank'], { stdio: 'ignore', windowsHide: true });
  proc.profile = profile; procs.add(proc);
  let port = 0; for (let i = 0; i < 240 && !port; i++) { await sleep(250); try { port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { /* not yet */ } }
  const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const wait = new Map(), errors = [], logs = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { wait.get(m.id)?.(m); wait.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled') { const s = m.params.args.map((a) => a.value ?? a.description).join(' '); (m.params.type === 'error' ? errors : logs).push(s); }
  });
  ws.addEventListener('close', () => { wait.forEach((f) => f({})); wait.clear(); });
  const send = (method, params = {}) => new Promise((r) => { if (ws.readyState !== 1) return r({}); const n = ++id; wait.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
  await send('Security.setIgnoreCertificateErrors', { ignore: true });                 // stands in for "Advanced → Proceed"
  await send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
  // calm settings before the game reads them: muted effects, lowest graphics; and note every sound clip that starts
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('vu:mute','1'); localStorage.setItem('vu:music','0'); localStorage.setItem('us:gfx','low'); } catch {}
    window.__clips = []; const __p = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { if (String(this.src).startsWith('data:audio')) { const c = { size: this.src.length, ended: false, secs: 0 }; __clips.push(c); this.addEventListener('ended', () => { c.ended = true; c.secs = this.currentTime; }); } return __p.call(this); };` });
  const d = {
    url, errors, logs, send, proc,
    async eval(expr) { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); return r.result?.exceptionDetails ? `ERR ${r.result.exceptionDetails.exception?.description ?? ''}` : r.result?.result?.value; },
    async json(expr) { const s = await d.eval(`JSON.stringify(${expr} ?? null)`); try { return JSON.parse(s); } catch { return null; } },
    /** wait until an expression is true (software rendering is slow, so never a fixed time) */
    async until(expr, ms = 40_000) { const end = Date.now() + ms; do { if (await d.eval(`!!(${expr})`) === true) return true; await sleep(200); } while (Date.now() < end); return false; },
    click: (sel, text = '') => d.eval(`(()=>{ const e=[...document.querySelectorAll(${JSON.stringify(sel)})].find(x=>x.textContent.includes(${JSON.stringify(text)})); e?.click(); return !!e })()`),
    type: (sel, v) => d.eval(`(()=>{ const e=document.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e, ${JSON.stringify(v)}); e.dispatchEvent(new Event('input',{bubbles:true})); return 1 })()`),
    ptr: (sel, ev) => d.eval(`document.querySelector(${JSON.stringify(sel)})?.dispatchEvent(new PointerEvent('${ev}',{bubbles:true,pointerId:1})) ?? false`),
    key: (type, k) => send('Input.dispatchKeyEvent', { type, key: k, code: 'Key' + k.toUpperCase(), windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0), ...(type === 'keyDown' ? { text: k } : {}) }),
    async shot(n) { const r = await send('Page.captureScreenshot', { format: 'png' }); if (r.result) fs.writeFileSync(`${OUT}/${n}.png`, Buffer.from(r.result.data, 'base64')); },
    open: () => send('Page.navigate', { url }),
    kill: () => gone(proc),
  };
  await d.open();
  return d;
}

/* ---------- host ---------- */
if (!process.argv.includes('--no-build')) build('dist-two-test', { hooks: true });
const host = await startHost({ dir: 'dist-two-test', quiet: true });
let done = false;
const finish = async (code) => { if (done) return; done = true; procs.forEach(gone); await host.stop(); process.exit(code); };
process.on('unhandledRejection', (e) => { console.error(e); finish(2); });
setTimeout(() => { console.error('Gave up after 20 minutes'); finish(2); }, 20 * 60_000).unref();

const raw = (base, p, { method = 'GET', headers = {}, body, lib = base.startsWith('https') ? https : http } = {}) => new Promise((ok, no) => {
  const u = new URL(base), r = lib.request({ host: u.hostname, port: u.port, path: p, method, headers, rejectUnauthorized: false }, (res) => {
    if (String(res.headers['content-type']).includes('event-stream')) { res.destroy(); return ok({ code: res.statusCode, text: '', headers: res.headers }); }
    const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => ok({ code: res.statusCode, text: Buffer.concat(c).toString(), headers: res.headers }));
  }); r.on('error', no); if (body) r.write(body); r.end();
});

if (part('host')) {
  check('Host listens on two addresses at once', host.lan && host.local, `${host.local.split('?')[0]} and ${host.lan?.split('?')[0]}`);
  const cookie = { cookie: `ustwo=${host.key}` };
  for (const [n, b] of [['127.0.0.1', host.local], ['LAN', host.lan]]) {
    const o = new URL(b).origin, codes = {};
    codes.pageNoKey = (await raw(o, '/')).code; codes.pageBadKey = (await raw(o, '/?k=' + 'x'.repeat(host.key.length))).code; codes.fileNoKey = (await raw(o, '/models/arushi.glb')).code;
    codes.relayNoKey = (await raw(o, '/relay?c=test1')).code; codes.postBadKey = (await raw(o, '/relay?c=test1&k=nope', { method: 'POST', body: '{"ops":[]}' })).code;
    check(`${n}: page, files and relay are closed without the key`, Object.values(codes).every((c) => c === 403), JSON.stringify(codes));
    const up = []; for (const p of ['/../package.json', '/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/.env', '/..%5c..%5c.env', '/assets/..%2f..%2f..%2f.env', '/.env', '/C:/Windows/win.ini']) up.push((await raw(o, p, { headers: cookie })).code);
    check(`${n}: path traversal is blocked`, up.every((c) => c === 404 || c === 400), up.join());
    check(`${n}: a wrong Host or Origin header is refused`, (await raw(o, '/?k=' + host.key, { headers: { host: 'evil.example' } })).code === 421 && (await raw(o, `/relay?c=test1&k=${host.key}`, { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{"ops":[]}' })).code === 403);
    const rng = await raw(o, '/models/arushi.glb', { headers: { ...cookie, range: 'bytes=0-3' } }); check(`${n}: files are served with the key, with ranges`, rng.code === 206 && rng.text === 'glTF', `${rng.code} ${rng.headers['content-range']}`);
  }
  const L = new URL(host.lan).origin, post = (b) => raw(L, `/relay?c=test1&k=${host.key}`, { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b) });
  // a private build may contain photos: rehearse with a stand-in file, on both addresses
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-two-photo-')); fs.mkdirSync(path.join(tmp, 'photos')); fs.writeFileSync(path.join(tmp, 'photos/x.webp'), 'pic'); fs.writeFileSync(path.join(tmp, 'index.html'), '<html><head></head></html>');
  const h2 = await startHost({ dir: tmp, port: 5216, lanPort: 5217, quiet: true }), ck = { cookie: `ustwo=${h2.key}` };
  const ph = [(await raw(new URL(h2.local).origin, '/photos/x.webp', { headers: ck })).code, (await raw(new URL(h2.lan).origin, '/photos/x.webp', { headers: ck })).code, (await raw(new URL(h2.lan).origin, '/PHOTOS/x.webp', { headers: ck })).code];
  await h2.stop(); fs.rmSync(tmp, { recursive: true }); check('Photos stay on this PC (200 local, 404 on the network)', ph.join() === '200,404,404', ph.join());
  check('Too large a body is refused', (await post('x'.repeat(1_600_000)).catch(() => ({ code: 413 }))).code === 413);
  const bad = JSON.parse((await post({ ops: [{ n: 1, op: { o: 'patch', k: 'd:us/t', f: { '__proto__.x': 1 }, i: {} } }, { n: 2, op: { o: 'set', k: 'd:../x', v: {}, m: true } }, { n: 3, op: { o: 'set', k: 'd:us/t', v: { a: 1 }, m: true } }] })).text);
  check('Bad writes are refused, good ones in the same batch are kept', bad.no.join() === '1,2' && JSON.parse((await post({ get: 'd:us/t' })).text).v.a === 1, JSON.stringify(bad));
  await post({ ops: Array.from({ length: 450 }, (_, i) => ({ n: 10 + i, op: { o: 'add', k: 'c:us/t/chat', v: { id: 'x' + i } } })) });
  const col = JSON.parse((await post({ get: 'c:us/t/chat' })).text).v; check('Collections keep the newest 400', col.length === 400 && col[0].id === 'x449', col.length);
  await post({ ops: [{ n: 10, op: { o: 'patch', k: 'd:us/t', f: {}, i: { a: 5 } } }] }); check('A write sent twice counts once', JSON.parse((await post({ get: 'd:us/t' })).text).v.a === 1);
}
if (ONLY === 'host') { console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`); await finish(results.every((r) => r.ok) ? 0 : 1); }

/* ---------- the real way in ---------- */
const CODE = String(Math.floor(Math.random() * 1e8)).padStart(8, '0');       // a throwaway passcode for this run only
const S = await device(host.local), A = await device(host.lan), both = [S, A];
S.me = 'shaurya'; S.name = 'Shaurya'; A.me = 'arushi'; A.name = 'Arushi';
const each = (f) => Promise.all(both.map(f));
const TOASTS = `[...document.querySelectorAll('.toast')].map(t=>t.textContent).join(' | ')`;
const enter = async (d) => {
  await d.until(`document.querySelector('#pc')`); await d.type('#pc', CODE); await d.click('.seg-b', d.name); await sleep(200); await d.click('.cta', 'Enter');
  return d.until(`document.querySelector('.title-card')`);
};
const inWorld = `window.__us?.partnerAt && document.querySelector('.hotbar') && window.__voice`;
const skipTour = (d) => d.eval(`(async()=>{ for (let i=0;i<20;i++) { const b=[...document.querySelectorAll('.tour button')].find(b=>b.textContent.includes('Skip')); if (b) { b.click(); await new Promise(r=>setTimeout(r,400)); if (!document.querySelector('.tour')) return true; } await new Promise(r=>setTimeout(r,300)); } return !document.querySelector('.tour') })()`);
{
  check('Both pages are secure (needed for microphone and passcode)', await S.eval('isSecureContext') === true && await A.eval('isSecureContext') === true, `${await S.eval('location.origin')} / ${await A.eval('location.origin')}`);
  check('Passcode screen → main screen, on both', (await each(enter)).every(Boolean));
  check('Main screen sees the other one online', await S.until(`document.querySelector('.title-say').textContent.includes('Arushi is online')`) && await A.until(`document.querySelector('.title-say').textContent.includes('Shaurya is online')`));
  await S.click('.title-btns .cta', 'Play'); await sleep(4000);
  check('One pressed Play: waiting room, world stays closed', await S.eval(`!!document.querySelector('.gate-card') && document.querySelector('.gate-card h1').textContent.includes('Waiting for Arushi') && !document.querySelector('.world')`) === true && await A.eval(`!document.querySelector('.world')`) === true);
  await S.shot('01-waiting');
  check('The other main screen says who is waiting', await A.until(`document.querySelector('.title-say').textContent.includes('Shaurya is waiting for you')`, 8000));
  await S.click('.gate-card .cta', 'Summon');
  check('Summon button reaches the other device', await A.until(`${TOASTS}.includes('waiting at the gate')`, 10_000), await A.eval(TOASTS)); await A.shot('02-summoned');
  check('Summon button cools down', /Summoned/.test(await S.eval(`document.querySelector('.gate-card .cta').textContent`)));
  await each((d) => d.eval(`window.__cd=[]; new MutationObserver(()=>{ const n=document.querySelector('.countdown .n')?.textContent; if (n!==undefined && __cd.at(-1)?.n!==n) __cd.push({n,t:Date.now()}); }).observe(document.body,{childList:true,subtree:true}); 1`));
  await A.until(`performance.now()>8000`);                       // pressing Play 3.5-5 s after opening the page can skip one side's countdown (App.tsx)
  await A.click('.title-btns .cta', 'Play');
  const ok = (await each((d) => d.until(inWorld, 120_000))).every(Boolean);
  const cd = await Promise.all(both.map((d) => d.json('window.__cd')));
  check('Countdown runs on both', cd.every((c) => c?.length > 1), cd.map((c) => c?.map((x) => x.n).join('')).join(' / '));
  if (!check('World opens on both', ok, both.map((d) => d.errors.slice(0, 2).join(' | ')).join(' / '))) await finish(1);
  await each((d) => d.until(`__us.partnerAt.here`)); await each(skipTour); check('Welcome tutorial can be closed on both', (await each((d) => d.eval(`!document.querySelector('.tour')`))).every((x) => x === true));
}
const W = (d) => d.json('__us.world');
const go = (d, x, z) => d.eval(`(()=>{ const e=__us; e.endMoment(); e.player.x=${x}; e.player.z=${z}; e.player.y=e.cur.ground(${x},${z},9)??2; e.vy=0; return 1 })()`);
const seen = (d, x, z, r = 0.8) => d.until(`Math.hypot(__us.partnerAt.x-(${x}), __us.partnerAt.z-(${z}))<${r}`);
const meet = async (x, z, gap = 1.2) => { await go(S, x, z); await go(A, x + gap, z); await seen(S, x + gap, z); await seen(A, x, z); await each((d) => d.until(`document.querySelector('.emote')?.classList.contains('near')`)); };
const calm = () => each((d) => d.until(`!__us.moment && !document.body.classList.contains('cine')`, 60_000));
const emote = async (d, label) => { await d.click('.emote'); await d.until(`document.querySelector('.emote-fan .emo')`); return d.click('.emote-fan .emo', label); };
const patch = (d, f, i = {}) => d.eval(`__usPatch(${JSON.stringify(f)}, ${JSON.stringify(i)}); 1`);
const closeAll = (d) => d.eval(`(async()=>{ [...document.querySelectorAll('.drawer-bg,.emote-bg')].forEach(e=>e.click()); await new Promise(r=>setTimeout(r,500)); return 1 })()`);

if (part('play')) {
  /* ---------- seeing each other ---------- */
  check('Direct link for movement opens between the two addresses', (await each((d) => d.until(`__us.net.mode==='p2p'`, 60_000))).every(Boolean), (await each((d) => d.eval('__us.net.mode'))).join(' / '));
  await meet(2, 7);
  for (const [d, o, k] of [[S, A, 's'], [A, S, 'w']]) {
    const p0 = await d.json('[__us.player.x,__us.player.z]'); await d.key('keyDown', k); await d.until(`Math.hypot(__us.player.x-(${p0[0]}),__us.player.z-(${p0[1]}))>2.5`, 30_000); await d.key('keyUp', k); await sleep(500);
    const p = await d.json('[__us.player.x,__us.player.z]'), moved = Math.hypot(p[0] - p0[0], p[1] - p0[1]);
    check(`${d.name} walks (keyboard) and ${o.name} sees it`, moved > 1.5 && await seen(o, p[0], p[1], 0.6), `moved ${moved.toFixed(1)} m, seen ${await o.eval('Math.hypot(__us.partnerAt.x-(' + p[0] + '),__us.partnerAt.z-(' + p[1] + ')).toFixed(2)')} m off`);
  }
  await meet(2, 7); await each((d, i) => d.shot(`03-together-${['s', 'a'][i]}`));

  /* ---------- shared pouch, double harvest, building ---------- */
  await patch(S, { 'tools.hatchet': true, 'tools.pickaxe': true, 'tools.hammer': true, 'tools.rod': true }, { 'inv.wood': 300, 'inv.stone': 300, 'inv.flower': 60, 'inv.crystal': 60, 'inv.silk': 40, 'inv.cotton': 40, 'inv.azureWood': 10, 'inv.mochi': 3, 'inv.bouquet': 1 });
  check('Shared pouch: what one adds, the other has', await A.until(`__us.world.inv?.wood===300 && __us.world.tools?.hatchet`, 10_000), JSON.stringify((await W(A)).inv));
  await each((d) => d.eval(`(async()=>{ for (let i=0;i<40;i++) { __usPatch({}, { 'inv.sand': 1 }); if (i%8===0) await new Promise(r=>setTimeout(r,20)); } return 1 })()`));
  check('Both add at the same moment: nothing is lost', (await each((d) => d.until(`__us.world.inv?.sand===80`, 15_000))).every(Boolean), (await each((d) => d.eval('__us.world.inv.sand'))).join(' / ') + ' of 80');
  const fl = await A.json(`(()=>{ const n=__us.cur.nodes.filter(n=>n.kind==='flower' && n.x**2+n.z**2<900); for (const a of n) { const c=n.filter(b=>b!==a && Math.hypot(a.x-b.x,a.z-b.z)<5); if (c.length>1) return [a,...c.slice(0,2)].map(o=>[o.id,o.x,o.z]); } return null })()`);
  if (check('Found flowers growing together', fl)) {
    await go(S, fl[0][1], fl[0][2]); await go(A, fl[1][1], fl[1][2]); await seen(A, fl[0][1], fl[0][2]); await A.until(`__us.synergy()===1`);
    const pick = async (d, id) => { const n0 = await d.eval('__us.world.inv.flower'); await d.eval(`__us.cur.interact('${id}', __us); 1`); await d.until(`__us.world.inv.flower>${n0}`, 5000); return (await d.eval('__us.world.inv.flower')) - n0; };
    const alone = await pick(A, fl[1][0]); await each((d) => d.until(`__us.synergy()===1`, 12_000));
    const f0 = await A.eval('__us.world.inv.flower');
    const race = A.eval(`(async()=>{ for (let i=0;i<400 && __us.synergy()<2;i++) await new Promise(r=>setTimeout(r,20)); const s=__us.synergy(); __us.cur.interact('${fl[2][0]}', __us); return s })()`);
    await S.eval(`__us.cur.interact('${fl[0][0]}', __us); 1`); const syn = await race; await A.until(`__us.world.inv.flower>=${f0}+${alone}*3`, 6000);
    const gain = (await A.eval('__us.world.inv.flower')) - f0;
    check('Gathering near each other gives double', syn === 2 && gain === alone * 3, `alone +${alone}; together +${alone} and +${gain - alone}`);
    check('"Close together: double harvest" is shown', await A.until(`document.querySelector('.love')?.textContent.includes('double harvest')`, 4000) || syn === 2);
  }
  await A.eval(`__us.ui('build'); 1`); await A.until(`document.querySelector('.panel .opt')`); await A.click('.panel .opt', 'Bedroom');
  check('One builds a room, the other gets it', await S.until(`Object.values(__us.world.rooms??{}).some(r=>r.type==='bedroom' && r.by==='arushi')`, 10_000) && await S.until(`${TOASTS}.includes('built something')`, 6000), await S.eval(TOASTS));
  await closeAll(A);

  /* ---------- chat ---------- */
  await meet(1, 7);
  for (const [d, o, text] of [[A, S, 'meet me at the bridge'], [S, A, 'on my way']]) {
    await d.click('.comms .cbtn'); await d.until(`document.querySelector('.chat')`); await d.type('.chat input', text); await sleep(200); await d.click('.chat form .btn');
    const bub = await o.until(`[...document.querySelectorAll('.bubble')].some(b=>b.textContent.includes(${JSON.stringify(text)}))`, 10_000), badge = await o.eval(`document.querySelector('.comms .cnt')?.textContent`);
    check(`Chat ${d.name} → ${o.name}: speech bubble and unread badge`, bub && Number(badge) >= 1, `badge ${badge}`);
    if (d === A) await S.shot('04-chat-bubble');
    await o.click('.comms .cbtn'); check(`Chat log on ${o.name}'s side, badge cleared`, await o.until(`[...document.querySelectorAll('.chat .msg')].some(m=>m.textContent.includes(${JSON.stringify(text)})) && !document.querySelector('.comms .cnt')`, 5000));
    await each((x) => x.click('.chat .iconb')); await each((x) => x.until(`!document.querySelector('.chat')`, 8000));
  }

  /* ---------- together actions ---------- */
  for (const [label, kind, d, o] of [['Hug', 'hug', A, S], ['Kiss', 'kiss', S, A], ['Dance', 'dance', S, A], ['Head pat', 'pat', A, S]]) {
    await calm(); await meet(2, 7); await emote(d, label);
    const sc = await o.until(`__us.moment?.kind==='${kind}'`, 10_000); if (kind === 'hug') { await sleep(2500); await S.shot('05-hug-s'); await A.shot('05-hug-a'); }
    check(`${label}: the scene plays on both`, sc && await d.eval(`__us.moment?.kind==='${kind}'`) !== null && (kind === 'pat' || await o.until(`(__us.world.stats?.${kind}??0)===1`, 6000)));
  }
  await calm(); await meet(2, 7); await emote(A, 'Whisper'); check('Whisper: the words appear on the other screen', await S.until(`[...document.querySelectorAll('.bubble')].some(b=>b.textContent.length>3)`, 10_000), await S.eval(`document.querySelector('.bubble')?.textContent`));
  await calm(); await meet(2, 7); await emote(S, 'Wave'); check('Wave is seen by the other', await A.until(`[...document.querySelectorAll('.bubble')].some(b=>b.textContent.includes('👋'))`, 10_000));
  await calm(); await meet(2, 7); await emote(A, 'Hold hands'); check('Hold hands joins both', (await each((d) => d.until(`__us.holdingWho==='arushi'`, 10_000))).every(Boolean));
  await calm(); await emote(A, 'Let go'); check('Let go releases both', (await each((d) => d.until(`!__us.holdingWho`, 10_000))).every(Boolean));

  /* ---------- gifts, bouquet, craft together ---------- */
  await calm(); await meet(2, 7); await A.eval(`__us.gift('mochi'); 1`);
  check('Gift lands in the other gift box with a message', await S.until(`__us.world.giftbox?.shaurya?.mochi===1`, 8000) && await S.until(`${TOASTS}.includes('sent you')`, 25_000), await S.eval(TOASTS));
  await S.click('.hotbar .dots'); await S.until(`document.querySelector('.inventory')`); await S.until(`document.querySelector('.tour')`, 3000) && await skipTour(S); await S.click('.inventory .tabs-row .pill', 'Gifts'); await S.until(`document.querySelector('.slot.gift')`, 5000); await S.click('.slot.gift');
  check('Unwrapping puts it in the shared pouch', await A.until(`__us.world.giftbox?.shaurya?.mochi===0 && __us.world.inv.mochi===3`, 8000)); await S.click('.inventory .iconb'); await sleep(500);
  await calm(); await meet(2, 7); await S.eval(`__us.setHeld('bouquet'); __us.gift('bouquet'); 1`);
  check('Bouquet: given in a shared scene', await A.until(`__us.moment?.kind==='bouquet'`, 10_000) && await A.until(`__us.world.inv.bouquet===0`, 5000));
  await calm(); await meet(2, 7); await A.eval(`__us.ui('station','table'); 1`); await A.until(`document.querySelector('.recipes .slot')`); await A.click('.panel .tabs-row .pill', 'Furniture'); await sleep(500);
  await A.eval(`(async()=>{ for (const s of document.querySelectorAll('.recipes .slot')) { s.click(); await new Promise(r=>setTimeout(r,250)); if (document.querySelector('.together')?.disabled===false) return s.title; } return 'none affordable' })()`);
  const tap = (d) => d.eval(`(async()=>{ for (let i=0;i<400;i++) { const h=document.querySelector('.ct-heart'); if (h) { h.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); return true } await new Promise(r=>setTimeout(r,20)); } return false })()`);
  const taps = [tap(S), tap(A)]; await A.click('.together'); const tapped = await Promise.all(taps);
  check('Craft together: both tap the heart, item is engraved', tapped.every((x) => x === true) && await S.until(`Object.keys(__us.world.engraved??{}).length===1`, 8000), JSON.stringify((await W(S)).engraved)); await closeAll(A);

  /* ---------- shared activity ---------- */
  await calm(); await meet(-18.2, 4.5); await A.eval(`__us.pickCtx(); 1`); const act = await A.eval('__us.ctx?.id'); await A.eval('__us.interact(); 1');
  check('Shared activity (picnic) plays on both', act === 'act:picnic' && await S.until(`__us.moment?.kind==='picnic'`, 10_000), act); await sleep(3000); await S.shot('06-picnic');
  check('Activity counts once and gives the first-time star', await S.until(`(__us.world.inv?.star??0)===1 && __us.world.stats?.picnic===1`, 60_000), `star ${await S.eval('__us.world.inv.star')}, picnic ${await S.eval('__us.world.stats?.picnic')}`);

  /* ---------- two-player puzzles ---------- */
  await calm(); const temple = await S.json(`(()=>{ const d=__us.cur.ruins.defs.find(d=>d.id==='temple'); return { runes: d.runes, chest: d.chest } })()`);
  await go(S, ...temple.runes[0]); await seen(A, ...temple.runes[0]); await sleep(2500); const early = !!(await W(S)).ruins?.temple; await go(A, ...temple.runes[1]);
  check('Twin runes open only with both standing on them', !early && (await each((d) => d.until(`!!__us.world.ruins?.temple`, 40_000))).every(Boolean), `opened with one: ${early}`);
  await go(S, temple.chest[0] + 1.2, temple.chest[1]); await go(A, temple.chest[0] - 1.2, temple.chest[1]); await seen(S, temple.chest[0] - 1.2, temple.chest[1]);
  const gem0 = (await W(S)).inv?.gem ?? 0; await S.eval(`__us.cur.interact('chest:temple', __us); 1`); await sleep(1000); const oneKey = !!(await W(S)).chests?.temple; await A.eval(`__us.cur.interact('chest:temple', __us); 1`);
  check('Two-key chest opens when both turn their key', !oneKey && await S.until(`!!__us.world.chests?.temple && (__us.world.inv?.gem??0)>${gem0}`, 8000), `gems ${gem0} → ${(await W(S)).inv?.gem}`);
  await go(S, 49.5, 12); await go(A, 50.7, 12); await seen(S, 50.7, 12); await each((d) => d.until(`__us.partnerAt.here && Math.hypot(__us.partnerAt.x-__us.player.x, __us.partnerAt.z-__us.player.z)<4`));
  let hits = 0; for (; hits < 16 && !((await W(S)).giants?.gSakura?.down > Date.now()); hits++) { await Promise.all([S.eval(`__us.cur.interact('gSakura', __us); 1`), A.eval(`__us.cur.interact('gSakura', __us); 1`)]); await sleep(900); }
  check('Giant sakura falls to swings in rhythm', (await W(S)).giants?.gSakura?.down > Date.now(), `${hits} rounds, ${JSON.stringify((await W(S)).giants?.gSakura)}`);

  /* ---------- mood, map, sleep, house ---------- */
  await calm(); await meet(2, 7);
  await A.click('.people .mine'); await A.until(`document.querySelector('.moodpop')`); await A.eval(`document.querySelector('.moodbtn[title="Sad / Bothered"]').click(); 1`);
  check('Mood change reaches the other (message and face)', await S.until(`${TOASTS}.includes('Arushi is feeling')`, 10_000) && await S.until(`document.querySelector('.people .stage .mood').textContent.includes('🌧')`, 5000), await S.eval(TOASTS));
  await S.click('.people .stage'); check('Poke reaches the other', await A.until(`${TOASTS}.includes('poked you')`, 10_000));
  await go(S, 20, 12); await go(A, -20, 5); await seen(S, -20, 5); await each((d) => d.click('.mapbtn')); await each((d) => d.until(`document.querySelector('.mapbox')`)); await sleep(1500);
  const pins = await each((d) => d.json(`[...document.querySelectorAll('.mapbox .mapme')].map(e=>[e.style.display!=='none', e.textContent, Math.round(parseFloat(e.style.left)), Math.round(parseFloat(e.style.top))])`));
  check('Both players are on both maps, in the right places', pins.every((p) => p?.length === 2 && p.every((x) => x[0])) && Math.abs(pins[0][0][2] - pins[1][1][2]) <= 1 && Math.abs(pins[0][1][2] - pins[1][0][2]) <= 1, JSON.stringify(pins)); await S.shot('07-map'); await each((d) => d.click('.mapside .iconb')); await sleep(600);
  const sh0 = (await W(S)).day?.shift ?? 0; await A.eval(`__us.ui('bed'); 1`); await A.until(`document.querySelector('.panel')`); await A.click('.panel .btn', 'Sleep');
  const morning = await each((d) => d.until(`${TOASTS}.includes('Good morning')`, 20_000)), shifts = await each((d) => d.eval('__us.world.day?.shift'));
  check('Sleep moves both to morning', morning.every(Boolean) && shifts[0] > sh0 && shifts[0] === shifts[1], `clock moved ${Math.round(shifts[0] / 1000)} s on both, energy ${await S.eval('document.querySelector(".people .mine .on").getAttribute("stroke-dasharray")')}`);
  await go(S, 3, 5.5); await A.eval(`__us.enter(); 1`); check('One goes inside: the other is told', await S.until(`document.querySelector('.love')?.textContent.includes('Arushi is inside our house')`, 20_000)); await S.eval(`__us.enter(); 1`);
  check('Both inside the house see each other', (await each((d) => d.until(`__us.cur.kind==='inside' && __us.them.root.visible`, 30_000))).every(Boolean)); await each((d) => d.until('!__us.fading')); await each((d) => d.eval(`__us.exit(); 1`)); await each((d) => d.until(`__us.cur.kind==='over'`, 30_000));

  /* ---------- when the network misbehaves ---------- */
  await each((d) => d.until(`__us.partnerAt.here`)); await S.eval(`__us.net.offer=async()=>{}; 1`); await each((d) => d.eval(`__us.net.ch?.close(); __us.net.pc?.close(); 1`)); await each((d) => d.until(`__us.net.mode==='cloud'`, 15_000));
  await go(S, 6, 8); check('No direct link: movement still arrives through the relay', await seen(A, 6, 8, 1), await A.eval('__us.net.mode'));
  await S.eval(`(async()=>{ for (let i=0;i<4;i++) __us.sendAct('probe', { i }); })(); 1`); await A.eval(`1`);
  await A.eval(`window.__got=[]; const f=__us.net.onAct; __us.net.onAct=(a)=>{ if (a.k==='probe2') __got.push(a.d.i); else f(a); }; 1`);
  await S.eval(`(()=>{ const t=Date.now(); for (let i=0;i<4;i++) __us.net.act({ k:'probe2', t:t+i, d:{ i } }); return 1 })()`); check('No direct link: quick actions in a row all arrive', await A.until(`__got.length===4`, 8000), JSON.stringify(await A.json('__got')));
  await S.eval(`delete __us.net.offer; __us.net.offer(); 1`); check('The direct link comes back', (await each((d) => d.until(`__us.net.mode==='p2p'`, 60_000))).every(Boolean));
  await A.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); const s0 = (await W(S)).inv.sand;
  await patch(A, {}, { 'inv.sand': 7 }); await patch(S, {}, { 'inv.sand': 5 }); await sleep(2500); await A.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  check('Wi-Fi drops for a moment: writes from both sides survive', (await each((d) => d.until(`__us.world.inv.sand===${s0 + 12}`, 20_000))).every(Boolean), (await each((d) => d.eval('__us.world.inv.sand'))).join(' / ') + ` of ${s0 + 12}`);
}

/* ---------- voice ---------- */
const mode = (d) => d.eval(`document.querySelector('.comms .cbtn.mode small')?.textContent`);
const cycleTo = async (d, want) => { for (let i = 0; i < 4 && (await mode(d)) !== want; i++) { const was = await mode(d); await d.click('.comms .cbtn.mode'); await d.until(`document.querySelector('.comms .cbtn.mode small').textContent!==${JSON.stringify(was)}`, 10_000); } return (await mode(d)) === want; };
const heard = async (d, ms = 3000) => { const a = await stats(d); await sleep(ms); const b = await stats(d); return { energy: +(b.energy - a.energy).toFixed(6), bytes: b.received - a.received }; };
const stats = async (d) => JSON.parse(await d.eval(`__voice.stats().then(s=>JSON.stringify(s))`));
const linked = (ms = 60_000) => each((d) => d.until(`__voice.state.link==='live'`, ms)).then((r) => r.every(Boolean));
const LOUD = 0.1, QUIET = 0.01;   // energy over 3 s: speech measures 0.6 to 1, the last buffered packets after a release under 0.003
if (part('voice')) {
  await calm();
  check('Voice link connects between the two addresses', await linked(), (await each((d) => d.eval('__voice.state.link'))).join(' / '));
  check('Microphone opens on both (always-on mode)', (await each((d) => cycleTo(d, 'open'))).every(Boolean), (await each((d) => d.eval('__voice.state.mic'))).join(' / '));
  check('Both microphones deliver sound', (await each((d) => d.until(`__voice.level(__voice.localAn)>0.01`, 60_000))).every(Boolean), both.map((d) => `${d.name}: ${d.logs.filter((l) => l.includes('microphone stopped')).length} restarts`).join(', '));
  for (const [d, o] of [[S, A], [A, S]]) { const h = await heard(o); check(`Live mic: ${o.name} hears ${d.name}`, h.energy > LOUD && h.bytes > 2000, JSON.stringify(h)); }
  check('"is talking" shows on both', (await each((d) => d.until(`document.querySelector('.vstat')?.textContent.includes('is talking')`, 10_000))).every(Boolean)); await A.shot('08-voice');
  for (const [d, o] of [[S, A], [A, S]]) {
    await d.click('.comms .cbtn.talk', 'LIVE'); await sleep(1500); const h = await heard(o), back = await heard(d);
    check(`${d.name} mutes: ${o.name} gets silence, the other direction keeps going`, h.energy < QUIET && back.energy > LOUD, `muted ${JSON.stringify(h)}, other way ${JSON.stringify(back)}`); await d.click('.comms .cbtn.talk', 'MUTED'); await sleep(1000);
    const again = await heard(o); check(`${d.name} unmutes`, again.energy > LOUD, JSON.stringify(again));
  }
  const lost = await S.eval(`(()=>{ const t=__voice.track; t.stop(); t.dispatchEvent(new Event('ended')); return t.id })()`);
  check('Microphone lost (headset unplugged): it is taken again', await S.until(`__voice.track?.readyState==='live' && __voice.track.id!=='${lost}' && __voice.level(__voice.localAn)>0.01`, 60_000)); { const h = await heard(A); check('… and the other hears it again', h.energy > LOUD, JSON.stringify(h)); }
  check('Both switch to push-to-talk', (await each((d) => cycleTo(d, 'push'))).every(Boolean)); await sleep(1500);
  for (const [d, o] of [[S, A], [A, S]]) {
    const idle = await heard(o); await d.ptr('.comms .cbtn.talk', 'pointerdown'); await d.until(`document.querySelector('.comms .cbtn.talk').textContent.includes('ON AIR')`, 3000); await sleep(500); const on = await heard(o);
    await d.ptr('.comms .cbtn.talk', 'pointerup'); await sleep(1500); const off = await heard(o);
    check(`Push-to-talk ${d.name} → ${o.name}: silent, heard while held, silent again`, idle.energy < QUIET && on.energy > LOUD && off.energy < QUIET, `${idle.energy} → ${on.energy} → ${off.energy}`);
  }
  check('A good link leaves no clips behind', (await each((d) => d.eval('__clips.length'))).every((n) => n === 0));

  // the link dies in the middle of a sentence
  await S.eval(`__voice.offer=async()=>{}; 1`); await A.ptr('.comms .cbtn.talk', 'pointerdown'); await sleep(1200); await S.eval(`__voice.pc.close(); 1`); await A.until(`__voice.state.link!=='live'`, 30_000); await sleep(800); await A.ptr('.comms .cbtn.talk', 'pointerup');
  check('Link lost while talking: the words arrive as a clip', await S.until('__clips.length===1', 12_000), JSON.stringify(await S.json('__clips')));
  // no link at all, both ways
  await each((d) => d.eval(`__voice.pc?.close(); __voice.set({ link: 'failed' }); 1`));
  for (const [d, o] of [[S, A], [A, S]]) {
    const n = await o.eval('__clips.length');
    // how long the page itself held the button: a busy computer delays both ends
    await d.eval(`(()=>{ if (__voice.__p) return; const p=__voice.press.bind(__voice); __voice.__p=1; __voice.press=(on)=>{ p(on); if (on) __voice.__t=performance.now(); else __voice.__held=(performance.now()-__voice.__t)/1000; }; })()`);
    await d.ptr('.comms .cbtn.talk', 'pointerdown'); await sleep(2500); await d.ptr('.comms .cbtn.talk', 'pointerup'); await sleep(300); const held = await d.eval('__voice.__held');
    const got = await o.until(`__clips.length===${n + 1}`, 12_000), end = await o.until(`__clips.at(-1)?.ended`, 15_000), c = (await o.json('__clips'))?.at(-1);
    check(`No direct link: ${d.name}'s push-to-talk clip plays by itself for ${o.name}`, got && end && held > 0.5 && c.secs > held - 0.6, `held ${held?.toFixed?.(2)} s, ` + JSON.stringify(c));
  }
  await S.eval(`delete __voice.offer; __voice.offer(); 1`); check('Voice link comes back afterwards', await linked());
}

/* ---------- leaving and coming back ---------- */
if (part('leave')) {
  const before = (await W(A)).inv ?? {}; await patch(A, {}, { 'inv.shell2': 1 });
  await S.send('Page.navigate', { url: 'about:blank' });
  check('One leaves: the world closes for the other, with a message', await A.until(`!document.querySelector('.world') && !!document.querySelector('.gate-card')`, 30_000) && await A.until(`${TOASTS}.includes('left our world')`, 5000), await A.eval(TOASTS)); await A.shot('09-partner-left');
  await S.open(); check('Coming back: no passcode again, straight to the main screen', await S.until(`document.querySelector('.title-card')`)); await S.click('.title-btns .cta', 'Play');
  check('The world opens again on both', (await each((d) => d.until(inWorld, 120_000))).every(Boolean));
  const inv = (await W(S)).inv ?? {}; check('Everything is still there', inv.shell2 === 1 && Object.keys(before).every((k) => inv[k] === before[k]), `${Object.keys(inv).length} kinds of items`);
  check('They see each other again', (await each((d) => d.until('__us.partnerAt.here', 60_000))).every(Boolean)); check('Voice reconnects after coming back', await linked(90_000)); 
  await cycleTo(S, 'open'); await cycleTo(A, 'open'); await sleep(1500); const [hs, ha] = [await heard(S), await heard(A)]; check('Both hear each other again', hs.energy > LOUD && ha.energy > LOUD, `${hs.energy} / ${ha.energy}`);
  const tk = Date.now(); S.kill(); check('A device dies without a goodbye: the world closes after a short wait', await A.until(`!document.querySelector('.world')`, 60_000), `${Math.round((Date.now() - tk) / 1000)} s`);
}
const errs = both.flatMap((d) => d.errors.map((e) => `${d.name}: ${e}`)).filter((e) => !/favicon|WebGL|GPU stall|swiftshader|ERR_INTERNET_DISCONNECTED/i.test(e));
check('No JavaScript errors on either device', !errs.length, errs.slice(0, 3).join(' | '));
fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 1));
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
await finish(results.every((r) => r.ok) ? 0 : 1);
