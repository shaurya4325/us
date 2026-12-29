// Host us!! for two devices on two addresses at once, without Firebase:
//   http://127.0.0.1:5214      this PC
//   https://<Wi-Fi IP>:5215    a phone or another PC on the same Wi-Fi
// Serves a BUILT demo copy (dist-two) plus a tiny relay that keeps the shared documents in memory and puts every write
// in one order (Server-Sent Events down, POST up; the client half is makeRelay in src/lib/sync.ts).
//
//   node tools/host-two.mjs                 build, then host (Ctrl+C stops it; the shared world lives only while it runs)
//   node tools/host-two.mjs --no-build      host the last build again
//   node tools/host-two.mjs --ip 192.168.1.20 --port 5214 --lan-port 5215
//
// Safety: only files of the build are served, the photos folder never leaves this PC, and everything needs the random
// key that is made fresh on every start and is part of the printed links. The network address uses HTTPS with a
// certificate made on every start (browsers allow the microphone and the passcode check only on a secure page), so
// each device shows a "not private" warning once: Advanced → Proceed. Nothing is added to any certificate store.
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_BODY = 1_500_000, MAX_DOC = 1_000_000, MAX_DOCS = 1500, MAX_TOTAL = 60_000_000, MAX_BLOBS = 60, COL_MAX = 400, MAX_PAGES = 12;
const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', ico: 'image/x-icon', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', glb: 'model/gltf-binary', wasm: 'application/wasm', woff2: 'font/woff2', woff: 'font/woff' };

/* ---------- build ---------- */
/** a demo build in its own folder; `hooks` keeps the __us/__voice test handles (tests only, never for real play) */
export function build(outDir, { hooks = false } = {}) {
  const env = { ...process.env }; delete env.NODE_ENV; if (hooks) env.NODE_ENV = 'development';
  const r = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'demo', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'], { cwd: ROOT, env, stdio: 'inherit', windowsHide: true });
  if (r.status !== 0) throw new Error('The build failed');
  if (process.env.VITE_PHOTOS !== '1') fs.rmSync(path.resolve(ROOT, outDir, 'photos'), { recursive: true, force: true });
}

/* ---------- network address and certificate ---------- */
const isLan = (a) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a);
export function lanAddress() {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, l]) => l.filter((a) => a.family === 'IPv4' && !a.internal && isLan(a.address)).map((a) => ({ name, ip: a.address })));
  const score = (x) => (/wi-?fi|wlan|wireless/i.test(x.name) ? 0 : /vpn|virtual|vethernet|wsl|docker|vmware|vbox/i.test(x.name) ? 2 : 1);
  return all.sort((a, b) => score(a) - score(b))[0]?.ip ?? null;
}
function certificate(ip) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'us-two-'));
  const cnf = path.join(dir, 'c.cnf'), key = path.join(dir, 'k.pem'), crt = path.join(dir, 'c.pem');
  try {
    fs.writeFileSync(cnf, `[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=us two local\n[ext]\nsubjectAltName=IP:${ip}\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n`);
    for (const exe of ['openssl', 'C:/Program Files/Git/usr/bin/openssl.exe', 'C:/Program Files/Git/mingw64/bin/openssl.exe']) {
      try { execFileSync(exe, ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '30', '-config', cnf, '-keyout', key, '-out', crt], { stdio: 'pipe', windowsHide: true }); return { key: fs.readFileSync(key), cert: fs.readFileSync(crt) }; }
      catch (e) { if (e.code !== 'ENOENT') console.warn('[host] openssl:', String(e.stderr || e.message).trim().split('\n').pop()); }
    }
    return null;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }   // the private key only ever lives in memory after this
}

/* ---------- the shared documents (same rules as src/lib/sync.ts) ---------- */
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const deepMerge = (a, b) => { const out = { ...a }; for (const k in b) out[k] = isObj(b[k]) && isObj(a?.[k]) ? deepMerge(a[k], b[k]) : b[k]; return out; };
const nest = (o, k, v) => { const ks = k.split('.'); let c = o; ks.slice(0, -1).forEach((x) => (c = c[x] ??= {})); c[ks.at(-1)] = v; };
export function applyOp(cur, op) {
  if (op.o === 'set') return op.m ? deepMerge(cur ?? {}, op.v) : op.v;
  if (op.o === 'del') return null;
  if (op.o === 'add') return [op.v, ...(cur ?? [])].slice(0, COL_MAX);
  const out = {}; cur ??= {};
  for (const k in op.f) nest(out, k, op.f[k]);
  for (const k in op.i) nest(out, k, (k.split('.').reduce((c, x) => c?.[x], cur) ?? 0) + op.i[k]);
  return deepMerge(cur, out);
}
const BAD = new Set(['__proto__', 'constructor', 'prototype']);
const clean = (v, deep = 0) => deep < 20 && (!v || typeof v !== 'object' || Object.entries(v).every(([k, x]) => !k.split('.').some((p) => BAD.has(p)) && clean(x, deep + 1)));
const goodKey = (k) => typeof k === 'string' && /^[dc]:[\w-]{1,80}(\/[\w-]{1,80}){0,8}$/.test(k) && !k.split(/[:/]/).some((p) => BAD.has(p));
const goodOp = (op) => isObj(op) && goodKey(op.k) && clean(op) && (
  op.o === 'del' ? op.k[0] === 'd' : op.o === 'set' ? op.k[0] === 'd' && isObj(op.v) && typeof op.m === 'boolean'
    : op.o === 'add' ? op.k[0] === 'c' && isObj(op.v) : op.o === 'patch' && op.k[0] === 'd' && isObj(op.f) && isObj(op.i) && Object.values(op.i).every(Number.isFinite));

function makeStore() {
  const docs = new Map(), size = new Map(), pages = new Map(), ack = new Map(); let total = 0;
  const isBlob = (k) => /^d:.*\/blobs\//.test(k);
  const put = (k, v) => {
    const s = v === null ? 0 : Buffer.byteLength(JSON.stringify(v));
    if (s > (k[0] === 'c' ? MAX_DOC * 4 : MAX_DOC) || total - (size.get(k) ?? 0) + s > MAX_TOTAL || (v !== null && !docs.has(k) && docs.size >= MAX_DOCS)) return false;
    total += s - (size.get(k) ?? 0);
    if (v === null) { docs.delete(k); size.delete(k); } else { docs.set(k, v); size.set(k, s); }
    if (isBlob(k)) { const b = [...docs.keys()].filter(isBlob); while (b.length > MAX_BLOBS) { const old = b.shift(); total -= size.get(old); docs.delete(old); size.delete(old); } }
    return true;
  };
  const tell = (m) => { const s = `data: ${JSON.stringify(m)}\n\n`; for (const res of pages.values()) { if (res.writableLength > 20_000_000) res.destroy(); else res.write(s); } };
  return {
    pages, get: (k) => docs.get(k) ?? null,
    /** apply a page's writes in order; returns the ones that were refused */
    apply(c, ops) {
      const no = [];
      for (const { n, op } of ops) {
        if (!Number.isSafeInteger(n) || n <= (ack.get(c) ?? 0)) continue;      // sent twice after a network blip
        ack.set(c, n);
        let v; try { v = goodOp(op) ? applyOp(docs.get(op.k) ?? null, op) : undefined; } catch { /* a number where a map was, or the like */ }
        if (v === undefined || !put(op.k, v)) { no.push(n); continue; }
        // clips and pictures are fetched when they are opened, so the stream only confirms them
        tell(isBlob(op.k) ? { c, n, op: { o: 'del', k: op.k } } : { c, n, op });
      }
      if (ack.size > 200) ack.delete(ack.keys().next().value);
      return no;
    },
    join(c, res) {
      pages.get(c)?.end(); pages.set(c, res);
      res.write(`retry: 1000\ndata: ${JSON.stringify({ all: Object.fromEntries([...docs].filter(([k]) => !isBlob(k))), ack: ack.get(c) ?? 0 })}\n\n`);
      const beat = setInterval(() => res.write(': \n\n'), 15_000);
      res.on('close', () => { clearInterval(beat); if (pages.get(c) === res) pages.delete(c); });
    },
  };
}

/* ---------- the two listeners ---------- */
export async function startHost({ dir, ip = lanAddress(), port = 5214, lanPort = 5215, quiet = false } = {}) {
  const root = path.resolve(ROOT, dir), files = new Map();
  if (!fs.existsSync(path.join(root, 'index.html'))) throw new Error(`No build in ${root}. Run without --no-build first.`);
  // the exact list of files that may leave: no path from a request ever touches the disk
  for (const f of fs.readdirSync(root, { recursive: true, withFileTypes: true })) if (f.isFile()) { const p = path.join(f.parentPath, f.name); files.set('/' + path.relative(root, p).split(path.sep).join('/'), p); }
  const key = crypto.randomBytes(18).toString('base64url'), store = makeStore();
  const good = (k) => typeof k === 'string' && k.length === key.length && crypto.timingSafeEqual(Buffer.from(k.padEnd(64).slice(0, 64)), Buffer.from(key.padEnd(64)));
  const page = fs.readFileSync(files.get('/index.html'), 'utf8').replace('<head>', `<head><script>window.__US_RELAY__=${JSON.stringify(key)}</script>`);
  if (!page.includes('__US_RELAY__')) throw new Error('index.html has no <head> to put the relay key in');

  const handler = (lan, origin) => (req, res) => {
    const say = (code, body = '', type = 'text/plain; charset=utf-8') => { if (!res.headersSent) { res.writeHead(code, { 'content-type': type, 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' }); res.end(req.method === 'HEAD' ? '' : body); } };
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer'); res.setHeader('x-frame-options', 'DENY');
    if (req.headers.host !== new URL(origin).host) return say(421, 'Wrong address');                // DNS rebinding
    if (req.headers.origin && req.headers.origin !== origin) return say(403, 'Wrong origin');
    let u, p; try { u = new URL(req.url, origin); p = decodeURIComponent(u.pathname); } catch { return say(400, 'Bad request'); }
    if (p === '/relay') {
      const c = u.searchParams.get('c') ?? '';
      if (!good(u.searchParams.get('k'))) return say(403, 'Wrong key');
      if (!/^\w{4,20}$/.test(c)) return say(400, 'Bad client');
      if (req.method === 'GET') {
        if (store.pages.size >= MAX_PAGES && !store.pages.has(c)) return say(429, 'Too many pages');
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        return store.join(c, res);
      }
      if (req.method !== 'POST') return say(405);
      const parts = []; let size = 0, big = false;
      req.on('data', (d) => { size += d.length; if (size > MAX_BODY) { if (!big) { big = true; parts.length = 0; res.setHeader('connection', 'close'); say(413, 'Too big'); } } else parts.push(d); });
      req.on('end', () => {
        if (big) return;
        let b; try { b = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return say(400, 'Bad JSON'); }
        if (typeof b?.get === 'string') return say(200, JSON.stringify({ v: goodKey(b.get) ? store.get(b.get) : null }), 'application/json');
        if (!Array.isArray(b?.ops) || b.ops.length > 5000 || !b.ops.every(isObj)) return say(400, 'Bad request');
        say(200, JSON.stringify({ no: store.apply(c, b.ops) }), 'application/json');
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return say(405);
    if (p === '/' || p === '/index.html') {
      if (!good(u.searchParams.get('k'))) return say(403, 'Open the full link that host-two printed, including the ?k=... part.');
      res.setHeader('set-cookie', `ustwo=${key}; Path=/; HttpOnly; SameSite=Strict${lan ? '; Secure' : ''}`);
      return say(200, page, MIME.html);
    }
    // everything else needs the cookie the page set, so the network cannot browse the build without the link
    if (!good(/(?:^|;\s*)ustwo=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1])) return say(403, 'Open the full link first');
    const f = files.get(p);
    if (!f || (lan && /^\/photos(\/|$)/i.test(p))) return say(404, 'Not found');
    const { size } = fs.statSync(f), head = { 'content-type': MIME[path.extname(f).slice(1).toLowerCase()] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': p.startsWith('/assets/') ? 'private, max-age=86400' : 'no-cache' };
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    let a = 0, z = size - 1, code = 200;
    if (r && (r[1] || r[2])) {
      if (r[1]) { a = Number(r[1]); if (r[2]) z = Math.min(z, Number(r[2])); } else a = Math.max(0, size - Number(r[2]));
      if (a > z) { res.setHeader('content-range', `bytes */${size}`); return say(416); }
      code = 206; head['content-range'] = `bytes ${a}-${z}/${size}`;
    }
    res.writeHead(code, { ...head, 'content-length': size ? z - a + 1 : 0 });
    if (req.method === 'HEAD' || !size) return res.end();
    fs.createReadStream(f, { start: a, end: z }).on('error', () => res.destroy()).pipe(res);
  };

  const servers = [], listen = (s, p, h) => new Promise((ok, no) => { s.once('error', no); s.listen(p, h, () => { s.off('error', no); servers.push(s); ok(); }); });
  const stop = () => Promise.all(servers.map((s) => new Promise((ok) => { s.close(ok); s.closeAllConnections(); })));
  const out = { key, ip, stop, local: `http://127.0.0.1:${port}/?k=${key}`, lan: null };
  try {
    await listen(http.createServer(handler(false, `http://127.0.0.1:${port}`)), port, '127.0.0.1');
    const cert = ip && certificate(ip);
    if (cert) { await listen(https.createServer({ ...cert, minVersion: 'TLSv1.2' }, handler(true, `https://${ip}:${lanPort}`)), lanPort, ip); out.lan = `https://${ip}:${lanPort}/?k=${key}`; }
  } catch (e) { await stop(); throw e; }
  if (!quiet) {
    console.log(`\nus!! is hosted for two. Keep this window open; the shared world is kept only while it runs.\n`);
    console.log(`  This PC:       ${out.local}`);
    if (out.lan) console.log(`  Other device:  ${out.lan}\n\n  Same Wi-Fi, full link including ?k=... On the "not private" page choose Advanced → Proceed (the certificate was\n  made just now by this PC). Type the same 8 digits on both and pick different names; any 8 digits work here.\n  If the other device cannot load it, Windows Firewall is blocking Node.js on port ${lanPort}.`);
    else console.log(ip ? '  Other device:  not available, openssl was not found (it comes with Git for Windows).' : '  Other device:  not available, this PC has no Wi-Fi/LAN address right now.');
    console.log('\n  Anyone with these links can join, so share them only with each other. Ctrl+C stops the host.\n');
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
  try {
    if (!process.argv.includes('--no-build')) { console.log('Building the demo copy into dist-two …'); build('dist-two'); }
    const h = await startHost({ dir: 'dist-two', ip: arg('ip'), port: Number(arg('port') ?? 5214), lanPort: Number(arg('lan-port') ?? 5215) });
    process.on('SIGINT', async () => { await h.stop(); process.exit(0); });
  } catch (e) { console.error(e.code === 'EADDRINUSE' ? `Port ${e.port} is already in use. Is the host running in another window?` : e.message); process.exit(1); }
}
