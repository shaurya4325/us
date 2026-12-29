// PBR texture sets. Ground, stone, bark, knit and the trim sheet are photo scans (loadScans); the rest, and any scan that
// fails to load, is generated once at start-up from tileable noise:
//   detail  : a near-white albedo detail map (vertex colours stay the real colour)
//   normal  : tangent-space normal map from the height field
//   orm     : glTF-style packed map, R = ambient occlusion, G = roughness, B = metalness (one texture feeds both maps)
// Surfaces: ground, sand, stone, bark, foliage, skin, plus a TRIM SHEET: one 256px atlas of 8 horizontal strips (planks,
// stone bricks, roof tiles, bark, plaster, velvet, metal, moss) that every building and piece of furniture maps into.
import * as THREE from 'three';

export type Surface = 'ground' | 'stone' | 'bark' | 'foliage' | 'skin' | 'knit' | 'trim' | 'plain';
export const STRIPS = ['planks', 'bricks', 'tiles', 'bark', 'plaster', 'velvet', 'metal', 'moss'] as const;
export type Strip = (typeof STRIPS)[number];
export interface Maps { detail: THREE.Texture; normal: THREE.Texture; orm: THREE.Texture; repeat: number }

const cache = new Map<string, Maps>();
/** photo-scanned surfaces (CC0, packed by tools/make_textures.py). Anything that fails to load keeps its generated map. */
let scans: Promise<void> | null = null;
export function loadScans() {
  const L = new THREE.TextureLoader(), one = (n: string, srgb: boolean) => L.loadAsync(`${import.meta.env.BASE_URL}tex/${n}.jpg`).then((t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; return t; });
  return (scans ??= Promise.all((['ground', 'stone', 'bark', 'trim', 'knit'] as Surface[]).map(async (k) => { try { const [detail, normal, orm] = await Promise.all([one(k + '-d', true), one(k + '-n', false), one(k + '-o', false)]); cache.set(k, { detail, normal, orm, repeat: 1 }); } catch { /* generated map */ } })).then(() => undefined));
}
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

/** tileable value noise: lattice with period p over size n */
function lattice(n: number, p: number) {
  const g = new Float32Array(p * p); for (let i = 0; i < g.length; i++) g[i] = rnd();
  const out = new Float32Array(n * n), s = n / p;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const fx = x / s, fy = y / s, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = g[(y0 % p) * p + (x0 % p)], b = g[(y0 % p) * p + ((x0 + 1) % p)], c = g[((y0 + 1) % p) * p + (x0 % p)], d = g[((y0 + 1) % p) * p + ((x0 + 1) % p)];
    out[y * n + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }
  return out;
}
function fbm(n: number, periods: number[], weights: number[]) {
  const out = new Float32Array(n * n);
  periods.forEach((p, k) => { const l = lattice(n, p); for (let i = 0; i < out.length; i++) out[i] += l[i] * weights[k]; });
  let lo = 1e9, hi = -1e9; for (const v of out) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo || 1);
  return out;
}

/** height (0..1) + roughness (0..1) + metal for one surface, size n */
function surface(kind: string, n: number): { h: Float32Array; r: Float32Array; m: number; tone: Float32Array } {
  seed = [...kind].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 2147483647 || 3;
  const h = new Float32Array(n * n), r = new Float32Array(n * n), tone = new Float32Array(n * n);
  const base = fbm(n, [4, 8, 16, 32], [0.45, 0.28, 0.17, 0.1]), fine = fbm(n, [32, 64], [0.6, 0.4]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, u = x / n, v = y / n;
    let hh = base[i], rr = 0.85, t = 0.9 + base[i] * 0.1;
    switch (kind) {
      case 'ground': hh = base[i] * 0.6 + fine[i] * 0.4; rr = 0.92 - fine[i] * 0.08; t = 0.86 + hh * 0.14; break;
      case 'sand': hh = fine[i] * 0.7 + base[i] * 0.3; rr = 0.96; t = 0.92 + fine[i] * 0.08; break;
      case 'stone': { const cr = Math.abs(base[i] - 0.5) < 0.035 ? 0 : 1; hh = base[i] * 0.7 + fine[i] * 0.3 - (1 - cr) * 0.5; rr = 0.78 + fine[i] * 0.16; t = 0.82 + hh * 0.18; break; }
      case 'bark': { const s = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 9 + base[i] * 6); hh = s * 0.7 + fine[i] * 0.3; rr = 0.9; t = 0.78 + s * 0.22; break; }
      case 'foliage': hh = fine[i]; rr = 0.7; t = 0.9 + fine[i] * 0.1; break;
      case 'skin': hh = fine[i] * 0.15; rr = 0.62; t = 0.98 + fine[i] * 0.02; break;
      case 'planks': { const row = Math.floor(v * 4), seam = Math.min(v * 4 - row, 1 - (v * 4 - row)) < 0.04 ? 0 : 1, grain = 0.5 + 0.5 * Math.sin(u * 60 + base[i] * 10 + row * 7);
        hh = seam * (0.6 + grain * 0.3); rr = 0.72 + grain * 0.1; t = (0.82 + grain * 0.14) * (seam ? 1 : 0.7); break; }
      case 'bricks': { const row = Math.floor(v * 4), off = row % 2 ? 0.125 : 0, bx = ((u + off) * 4) % 1, by = (v * 4) % 1, mort = bx < 0.05 || by < 0.08 ? 0 : 1;
        hh = mort * (0.7 + base[i] * 0.3); rr = mort ? 0.82 : 0.95; t = mort ? 0.86 + base[i] * 0.14 : 0.72; break; }
      case 'tiles': { const row = Math.floor(v * 6), bx = ((u + (row % 2) * 0.1) * 5) % 1, by = (v * 6) % 1; hh = (1 - by) * 0.8 * (bx < 0.04 ? 0.3 : 1); rr = 0.6; t = 0.8 + (1 - by) * 0.2; break; }
      case 'plaster': hh = base[i] * 0.4 + fine[i] * 0.2; rr = 0.94; t = 0.94 + fine[i] * 0.06; break;
      case 'velvet': hh = fine[i] * 0.3; rr = 0.98; t = 0.9 + fine[i] * 0.1; break;
      case 'metal': hh = fine[i] * 0.15; rr = 0.38 + fine[i] * 0.1; t = 0.95; break;
      case 'moss': hh = fine[i] * 0.8; rr = 0.95; t = 0.85 + fine[i] * 0.15; break;
    }
    h[i] = hh; r[i] = rr; tone[i] = t;
  }
  return { h, r, m: kind === 'metal' ? 0.6 : 0, tone };
}

function toTextures(n: number, h: Float32Array, r: Float32Array, m: Float32Array | number, tone: Float32Array, strength: number, repeat: number): Maps {
  const det = new Uint8ClampedArray(n * n * 4), nor = new Uint8ClampedArray(n * n * 4), orm = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, l = h[y * n + ((x + n - 1) % n)], rt = h[y * n + ((x + 1) % n)], up = h[((y + n - 1) % n) * n + x], dn = h[((y + 1) % n) * n + x];
    let nx = (l - rt) * strength, ny = (dn - up) * strength, nz = 1; const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
    const ao = Math.min(1, 0.55 + h[i] * 0.6 - ((l + rt + up + dn) / 4 - h[i]) * 1.5);
    const t = Math.round(tone[i] * 255);
    det.set([t, t, t, 255], i * 4);
    nor.set([(nx * 0.5 + 0.5) * 255, (ny * 0.5 + 0.5) * 255, (nz * 0.5 + 0.5) * 255, 255], i * 4);
    orm.set([Math.max(0.35, ao) * 255, r[i] * 255, (typeof m === 'number' ? m : m[i]) * 255, 255], i * 4);
  }
  const tex = (data: Uint8ClampedArray, srgb: boolean) => {
    const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 2; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.needsUpdate = true; return t;
  };
  return { detail: tex(det, true), normal: tex(nor, false), orm: tex(orm, false), repeat };
}

/** the maps for one surface (cached; 256px tiles and trim sheet) */
export function maps(kind: Surface): Maps | null {
  if (kind === 'plain') return null;
  if (cache.has(kind)) return cache.get(kind)!;
  let out: Maps;
  if (kind === 'trim') {
    const n = 256, sh = n / STRIPS.length, H = new Float32Array(n * n), R = new Float32Array(n * n), M = new Float32Array(n * n), T = new Float32Array(n * n);
    STRIPS.forEach((s, k) => {
      const f = surface(s, n);
      for (let y = 0; y < sh; y++) for (let x = 0; x < n; x++) {
        const src = Math.floor((y / sh) * n) * n + x, dst = (k * sh + y) * n + x;
        H[dst] = f.h[src]; R[dst] = f.r[src]; M[dst] = f.m; T[dst] = f.tone[src];
      }
    });
    out = toTextures(n, H, R, M, T, 2.5, 1);
  } else {
    const n = 256, f = surface(kind, n);
    out = toTextures(n, f.h, f.r, f.m, f.tone, kind === 'stone' ? 5 : kind === 'bark' ? 4 : kind === 'ground' ? 2.2 : 1.5, kind === 'ground' ? 0.25 : 1);
  }
  cache.set(kind, out);
  return out;
}
/** v-range (in uv) of a trim-sheet strip, with a small inset so mipmaps don't bleed between strips */
export const stripRange = (s: Strip): [number, number] => { const k = STRIPS.indexOf(s), h = 1 / STRIPS.length; return [k * h + h * 0.08, (k + 1) * h - h * 0.08]; };   // DataTexture row 0 = v 0
