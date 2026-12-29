// Graphics quality tiers. Every effect asks Q before it builds anything, so a phone only pays for what its tier allows.
//   low    : MatCap + baked lighting (vertex AO and sun), blob shadows, no post. Optimisations always on.
//   medium : PBR materials with procedural normal / roughness / AO maps, sun + sky light, subsurface foliage and skin,
//            caustics under water, emissive bloom + colour grading.
//   high   : + soft directional shadows, volumetric shadows, ambient occlusion, reflections on the nearest water.
// "auto" picks high on computers with a real GPU and on strong phones, medium on most phones, low on weak GPUs,
// and the engine steps down by itself if the frame rate can't keep up.
export type Tier = 'low' | 'medium' | 'high';
export type TierPref = Tier | 'auto';
const KEY = 'us:gfx', DOWN = 'us:gfxDown';

export const tierPref = (): TierPref => { try { const v = localStorage.getItem(KEY); return v === 'low' || v === 'medium' || v === 'high' ? v : 'auto'; } catch { return 'auto'; } };
export const setTierPref = (p: TierPref) => { try { localStorage.setItem(KEY, p); sessionStorage.removeItem(DOWN); } catch { /* */ } };

let gpu = '';
/** strong enough for shadows, ambient occlusion and volumetrics without being asked */
function strongGpu() {
  const phone = /Android|iPhone|iPad/i.test(navigator.userAgent);
  if (phone) return /Adreno \(TM\) (7[3-9]|8)[0-9]|Mali-G(71[05]|720|9)|Immortalis|Apple/i.test(gpu);
  // only separate graphics cards: chips built into the processor (Intel UHD / Iris, Radeon Graphics) run Medium well but not High
  return /NVIDIA|GeForce|RTX|GTX|Quadro|Radeon (RX|Pro)|Arc\(TM\)|Apple M/i.test(gpu) && (navigator.hardwareConcurrency ?? 4) >= 4;
}
function weakGpu() {
  try {
    const c = document.createElement('canvas'), g = c.getContext('webgl2') as WebGL2RenderingContext | null;
    if (!g) return true;
    const ext = g.getExtension('WEBGL_debug_renderer_info'), r = String(ext ? g.getParameter(ext.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER));
    gpu = r; g.getExtension('WEBGL_lose_context')?.loseContext();
    if (/swiftshader|llvmpipe|software/i.test(r)) return true;
    if (/Mali-(4|T[0-9]|G3|G5[0-7])|Adreno \(TM\) ([1-5][0-9]{2})|PowerVR|SGX|Vivante/i.test(r)) return true;
    if (/(^|[^U])HD Graphics|UHD Graphics 6\d\d/i.test(r)) return true;
    if (/Android/i.test(navigator.userAgent) && !/Adreno \(TM\) (6[1-9]|7|8)\d|Mali-G(5[7-9]|6[18]|7[1-9]|[67]\d\d)|Immortalis|Xclipse/i.test(r)) return true;
    const mem = (navigator as any).deviceMemory as number | undefined;
    return (mem !== undefined && mem <= 4) || (navigator.hardwareConcurrency ?? 8) < 4;
  } catch { return true; }
}

export interface Quality {
  tier: Tier; pbr: boolean; post: boolean; bloom: boolean; grade: boolean; shafts: boolean; shadows: boolean; reflections: boolean;
  sss: boolean; caustics: boolean; maps: boolean; shadowSize: number; reflectScale: number; lodNear: number; blades: number; grass: number; minDpr: number; maxDpr: number;
}
export const Q: Quality = make('medium');
function make(t: Tier): Quality {
  const hi = t === 'high', med = t !== 'low';
  return { tier: t, pbr: med, post: med, bloom: med, grade: med, shafts: hi, shadows: hi, reflections: hi, sss: med, caustics: med, maps: med,
    shadowSize: 2048, reflectScale: 0.5, lodNear: hi ? 20 : med ? 13 : 8, blades: hi ? 8 : med ? 5 : 3, grass: hi ? 1 : med ? 0.85 : 0.6, minDpr: hi ? 1 : med ? 0.8 : 0.6, maxDpr: hi ? 1.5 : med ? 1.25 : 1 };
}
/** decide the tier for this world mount (call before building scenes) */
export function chooseTier(): Tier {
  const p = tierPref();
  let t: Tier = p === 'auto' ? (weakGpu() ? 'low' : strongGpu() ? 'high' : 'medium') : p;
  try { const d = sessionStorage.getItem(DOWN) as Tier | null; if (p === 'auto' && d && rank(d) < rank(t)) t = d; } catch { /* */ }
  Object.assign(Q, make(t));
  return t;
}
const rank = (t: Tier) => (t === 'low' ? 0 : t === 'medium' ? 1 : 2);
/** remember a step down for the rest of this session (auto mode only) */
export function rememberDown(t: Tier) { try { if (tierPref() === 'auto') sessionStorage.setItem(DOWN, t); } catch { /* */ } }
export const lower = (t: Tier): Tier => (t === 'high' ? 'medium' : 'low');
