// One tiny data layer for the app + admin: Firestore when .env has keys, otherwise localStorage + BroadcastChannel
// (so two browser tabs act as two phones in demo mode). A demo copy served by tools/host-two.mjs uses that host's relay
// instead, so two real devices on two addresses share one world.
import { initializeApp } from 'firebase/app';
import {
  getFirestore, doc, increment, collection, onSnapshot, setDoc as fsSet, addDoc, getDoc as fsGet, query, orderBy, limit as fsLimit, deleteDoc,
} from 'firebase/firestore';

export type Doc = Record<string, any>;
type Unsub = () => void;
export type SyncStatus = 'live' | 'demo' | 'denied';

const env = import.meta.env;
export const FB = env.VITE_FB_API_KEY
  ? { apiKey: env.VITE_FB_API_KEY, authDomain: env.VITE_FB_AUTH_DOMAIN, projectId: env.VITE_FB_PROJECT_ID, appId: env.VITE_FB_APP_ID }
  : null;

let status: SyncStatus = FB ? 'live' : 'demo';
const statusSubs = new Set<(s: SyncStatus) => void>();
export const getStatus = () => status;
export const onStatus = (cb: (s: SyncStatus) => void) => (statusSubs.add(cb), () => void statusSubs.delete(cb));
const fail = (e: any) => {
  console.warn('[sync]', e?.code || e);
  if (String(e?.code).includes('permission')) { status = 'denied'; statusSubs.forEach((f) => f(status)); }
};

export const ROOT = 'us';
export async function roomIdFor(code: string) {
  const norm = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('us!!:' + norm));
  return Array.from(new Uint8Array(buf)).slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---------------- Firestore backend ---------------- */
const db = FB ? getFirestore(initializeApp(FB)) : null;

/* ---------------- local demo backend ---------------- */
const subs = new Map<string, Set<() => void>>();
const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('us-app') : null;
// Chrome copies localStorage between windows lazily, so a window told "key changed" could re-read a stale copy.
// The new value therefore travels inside the message and is kept in `mem`, which reads prefer.
const mem = new Map<string, any>();
const ping = (key: string, v: any, fromRemote = false) => {
  subs.get(key)?.forEach((f) => f());
  if (!fromRemote) bc?.postMessage({ k: key, v });
};
bc && (bc.onmessage = (e) => { const { k, v } = e.data ?? {}; if (typeof k !== 'string') return; mem.set(k, v); ping(k, v, true); });
const lsGet = (k: string, d: any) => {
  if (mem.has(k)) return mem.get(k) ?? d;
  try { return JSON.parse(localStorage.getItem('us:' + k) ?? 'null') ?? d; } catch { return d; }
};
const lsSet = (k: string, v: any) => { mem.set(k, v); try { localStorage.setItem('us:' + k, JSON.stringify(v)); } catch (e) { console.warn(e); } ping(k, v); };
const sub = (k: string, f: () => void): Unsub => {
  if (!subs.has(k)) subs.set(k, new Set());
  subs.get(k)!.add(f); f();
  return () => void subs.get(k)!.delete(f);
};
const isObj = (v: any) => v && typeof v === 'object' && !Array.isArray(v);
export function deepMerge(a: Doc, b: Doc): Doc {
  const out: Doc = { ...a };
  for (const k in b) out[k] = isObj(b[k]) && isObj(a?.[k]) ? deepMerge(a[k], b[k]) : b[k];
  return out;
}

/** dotted keys → nested object */
const nest = (o: Doc, k: string, v: any) => { const ks = k.split('.'); let c = o; ks.slice(0, -1).forEach((x) => (c = c[x] ??= {})); c[ks[ks.length - 1]] = v; };
const at = (o: any, k: string) => k.split('.').reduce((c: any, x) => c?.[x], o);
/** a patch applied to a plain document (demo and relay) */
const patched = (cur: Doc, fields: Doc, incs: Record<string, number>) => {
  const out: Doc = {};
  for (const k in fields) nest(out, k, fields[k]);
  for (const k in incs) nest(out, k, (at(cur, k) ?? 0) + incs[k]);
  return deepMerge(cur, out);
};

/* ---------------- two-address relay (demo builds served by tools/host-two.mjs only) ----------------
   The host keeps the documents and puts every write in one order; each page replays the same writes. My own writes show
   at once and are replayed on top of the host's state until the host confirms them, so increments never get lost. */
type Op = { o: 'set'; k: string; v: Doc; m: boolean } | { o: 'del'; k: string } | { o: 'add'; k: string; v: Doc } | { o: 'patch'; k: string; f: Doc; i: Record<string, number> };
const COL_MAX = 400;
function applyOp(cur: any, op: Op): any {   // keep in step with applyOp in tools/host-two.mjs
  if (op.o === 'set') return op.m ? deepMerge(cur ?? {}, op.v) : op.v;
  if (op.o === 'del') return null;
  if (op.o === 'add') return [op.v, ...(cur ?? [])].slice(0, COL_MAX);
  return patched(cur ?? {}, op.f, op.i);
}
function makeRelay(key: string) {
  const cid = Math.random().toString(36).slice(2, 12), url = `relay?k=${encodeURIComponent(key)}&c=${cid}`;
  const host = new Map<string, any>(), view = new Map<string, any>(), rsubs = new Map<string, Set<() => void>>();
  let mine: { n: number; op: Op }[] = [], sent = 0, n = 0, ready = false, leaving = false, busy: Promise<void> | null = null;
  const show = (k: string) => {
    view.set(k, mine.reduce((v, m) => (m.op.k === k ? applyOp(v, m.op) : v), host.get(k) ?? null));
    if (ready) rsubs.get(k)?.forEach((f) => f());
  };
  const post = (body: any, keepalive = false) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive });
  const drop = (ns: number[]) => { const gone = mine.filter((m) => ns.includes(m.n)); mine = mine.filter((m) => !ns.includes(m.n)); new Set(gone.map((m) => m.op.k)).forEach(show); };
  const flush = (): Promise<void> => (busy ??= (async () => {
    await null;                              // so `busy` is set before it can be cleared below
    for (let wait = 300; ;) {
      const ops: typeof mine = [];
      for (let size = 0, i = 0; i < mine.length && size < 400_000; i++) if (mine[i].n > sent) { ops.push(mine[i]); size += JSON.stringify(mine[i].op).length; }
      if (!ops.length) break;
      try {
        const r = await post({ ops });
        if (r.status === 403) { console.warn('[relay] this link has expired, open the new one'); break; }
        if (r.status >= 500) throw new Error(String(r.status));
        const no: number[] = r.ok ? (await r.json()).no : ops.map((o) => o.n);      // refused (too big, bad path): retrying cannot help
        if (no.length) { console.warn('[relay] refused', r.status, no.length); drop(no); }
        sent = Math.max(sent, ops[ops.length - 1].n); wait = 300;
      } catch { await new Promise((ok) => setTimeout(ok, wait)); wait = Math.min(wait * 2, 4000); }   // Wi-Fi blip: keep the order, try again
    }
    busy = null;
  })());
  const es = new EventSource(url);
  es.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.all) {                             // first connect, or back after a drop
      const keys = new Set([...host.keys(), ...Object.keys(m.all), ...mine.map((x) => x.op.k), ...rsubs.keys()]);
      host.clear(); for (const k in m.all) host.set(k, m.all[k]);
      mine = mine.filter((x) => x.n > m.ack); ready = true; keys.forEach(show);
      return;
    }
    if (!ready) return;
    host.set(m.op.k, applyOp(host.get(m.op.k) ?? null, m.op));
    if (m.c === cid) mine = mine.filter((x) => x.n !== m.n);
    show(m.op.k);
  };
  // the goodbye written while the page closes must leave before the page does (the host ignores anything it already has)
  addEventListener('pagehide', () => { leaving = true; });
  addEventListener('pageshow', () => { leaving = false; });
  return {
    write(op: Op): Promise<void> {
      mine.push({ n: ++n, op }); show(op.k);
      if (leaving) { post({ ops: mine }, true).catch(() => {}); return Promise.resolve(); }
      return flush();
    },
    watch(k: string, f: () => void): Unsub {
      if (!rsubs.has(k)) rsubs.set(k, new Set());
      const s = rsubs.get(k)!; s.add(f); if (ready) f();     // like Firestore: silent until the first real state is here
      return () => void s.delete(f);
    },
    read: (k: string) => view.get(k),
    async fetch(k: string) { await flush(); const r = await post({ get: k }); if (!r.ok) throw new Error('Could not reach the host. Open the link it printed again.'); return (await r.json()).v; },
  };
}
// a real build has the Firebase key inlined here, so the whole relay drops out of it
const relayKey = import.meta.env.VITE_FB_API_KEY ? '' : ((window as any).__US_RELAY__ as string | undefined);
const relay = import.meta.env.VITE_FB_API_KEY || !relayKey ? null : makeRelay(relayKey);

/* ---------------- public API ---------------- */
export function watchDoc(path: string, cb: (d: Doc | null) => void): Unsub {
  if (db) return onSnapshot(doc(db, path), (s) => cb(s.exists() ? s.data() : null), fail);
  if (relay) return relay.watch('d:' + path, () => cb(relay.read('d:' + path) ?? null));
  return sub('d:' + path, () => cb(lsGet('d:' + path, null)));
}
export async function getDoc(path: string): Promise<Doc | null> {
  if (db) { const s = await fsGet(doc(db, path)); return s.exists() ? s.data() : null; }
  if (relay) return relay.fetch('d:' + path);
  return lsGet('d:' + path, null);
}
export async function setDoc(path: string, data: Doc, merge = true) {
  if (db) return fsSet(doc(db, path), data, { merge }).catch(fail);
  if (relay) return relay.write({ o: 'set', k: 'd:' + path, v: data, m: merge });
  lsSet('d:' + path, merge ? deepMerge(lsGet('d:' + path, {}), data) : data);
}
export async function removeDoc(path: string) {
  if (db) return deleteDoc(doc(db, path)).catch(fail);
  if (relay) return relay.write({ o: 'del', k: 'd:' + path });
  mem.set('d:' + path, null);
  try { localStorage.removeItem('us:d:' + path); } catch { /* ignore */ }
  ping('d:' + path, null);
}
export async function addTo(col: string, data: Doc): Promise<string> {
  if (db) return addDoc(collection(db, col), data).then((r) => r.id).catch((e) => (fail(e), ''));
  const id = Math.random().toString(36).slice(2, 12);
  if (relay && col.endsWith('/blobs')) { await relay.write({ o: 'set', k: `d:${col}/${id}`, v: data, m: false }); return id; }   // read back one by one, as in Firestore
  if (relay) { await relay.write({ o: 'add', k: 'c:' + col, v: { id, ...data } }); return id; }
  lsSet('c:' + col, [{ id, ...data }, ...lsGet('c:' + col, [])].slice(0, 400));
  return id;
}
/** newest first */
export function watchCol(col: string, n: number, cb: (rows: Doc[]) => void): Unsub {
  if (db) return onSnapshot(query(collection(db, col), orderBy('at', 'desc'), fsLimit(n)), (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }))), fail);
  if (relay) return relay.watch('c:' + col, () => cb((relay.read('c:' + col) ?? []).slice(0, n)));
  return sub('c:' + col, () => cb(lsGet('c:' + col, []).slice(0, n)));
}

/** dotted-key patch with numeric increments, e.g. patch(p, { 'nodes.t3': 123 }, { 'inv.wood': 2 }) — safe when both phones write at once */
export async function patch(path: string, fields: Doc = {}, incs: Record<string, number> = {}) {
  if (db) {
    const out: Doc = {};
    for (const k in fields) nest(out, k, fields[k]);
    for (const k in incs) nest(out, k, increment(incs[k]));
    return fsSet(doc(db, path), out, { merge: true }).catch(fail);
  }
  if (relay) return relay.write({ o: 'patch', k: 'd:' + path, f: fields, i: incs });
  lsSet('d:' + path, patched(lsGet('d:' + path, {}), fields, incs));
}
