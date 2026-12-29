// Graphics quality tiers. Every effect asks Q before it builds anything, so a phone only pays for what its tier allows.
//   low    : MatCap + baked lighting (vertex AO and sun), blob shadows, no post. Optimisations always on.
//   medium : PBR materials with procedural normal / roughness / AO maps, sun + sky light, subsurface foliage and skin,
//            caustics under water, emissive bloom + colour grading.
//   high   : + soft directional shadows, planar reflections on the nearest water, volumetric light shafts.
// "auto" picks medium (low on weak GPUs) and the engine steps down by itself if the frame rate can't keep up.
export type Tier = 'low' | 'medium' | 'high';
export type TierPref = Tier | 'auto';
const KEY = 'us:gfx', DOWN = 'us:gfxDown';

export const tierPref = (): TierPref => { try { const v = localStorage.getItem(KEY); return v === 'low' || v === 'medium' || v === 'high' ? v : 'auto'; } catch { return 'auto'; } };
export const setTierPref = (p: TierPref) => { try { localStorage.setItem(KEY, p); sessionStorage.removeItem(DOWN); } catch { /* */ } };

function weakGpu() {
  try {
    const c = document.createElement('canvas'), g = c.getContext('webgl2') as WebGL2RenderingContext | null;
    if (!g) return true;
    const ext = g.getExtension('WEBGL_debug_renderer_info'), r = String(ext ? g.getParameter(ext.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER));
    g.getExtension('WEBGL_lose_context')?.loseContext();
    if (/swiftshader|llvmpipe|software/i.test(r)) return true;
    if (/Mali-(4|T[0-9]|G3|G5[0-7])|Adreno \(TM\) ([1-5][0-9]{2})|PowerVR|SGX|Vivante/i.test(r)) return true;
    const mem = (navigator as any).deviceMemory as number | undefined;
    return (mem !== undefined && mem < 3) || (navigator.hardwareConcurrency ?? 8) < 4;
  } catch { return true; }
}

export interface Quality {
  tier: Tier; pbr: boolean; post: boolean; bloom: boolean; grade: boolean; shafts: boolean; shadows: boolean; reflections: boolean;
  sss: boolean; caustics: boolean; maps: boolean; shadowSize: number; reflectScale: number; lodNear: number; impostorFar: number;
}
export const Q: Quality = make('medium');
function make(t: Tier): Quality {
  const hi = t === 'high', med = t !== 'low';
  return { tier: t, pbr: med, post: med, bloom: med, grade: med, shafts: hi, shadows: hi, reflections: hi, sss: med, caustics: med, maps: med,
    shadowSize: 1024, reflectScale: 0.5, lodNear: med ? 22 : 16, impostorFar: med ? 34 : 26 };
}
/** decide the tier for this world mount (call before building scenes) */
export function chooseTier(): Tier {
  const p = tierPref();
  let t: Tier = p === 'auto' ? (weakGpu() ? 'low' : 'medium') : p;
  try { const d = sessionStorage.getItem(DOWN) as Tier | null; if (p === 'auto' && d && rank(d) < rank(t)) t = d; } catch { /* */ }
  Object.assign(Q, make(t));
  return t;
}
const rank = (t: Tier) => (t === 'low' ? 0 : t === 'medium' ? 1 : 2);
/** remember a step down for the rest of this session (auto mode only) */
export function rememberDown(t: Tier) { try { if (tierPref() === 'auto') sessionStorage.setItem(DOWN, t); } catch { /* */ } }
export const lower = (t: Tier): Tier => (t === 'high' ? 'medium' : 'low');
