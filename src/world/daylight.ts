// Time of day. One day lasts 16 minutes and is read from the clock, so both phones always see the same sky.
// It drives the sun (direction, colour, strength), the sky light, the fog and sky tint, and how bright the lamps burn.
// The lamps are real point lights: a small pool follows you and sits on the nearest glowing things.
import * as THREE from 'three';
import { LIGHT } from './gfx';
import { Q } from './quality';

interface Key { t: number; sun: number; sunI: number; sky: number; ground: number; hemi: number; env: number; tint: [number, number, number]; mix: number; lamp: number; az: number; el: number; haze: number }
const K: Key[] = [
  { t: 0.0, sun: 0xffc9a0, sunI: 2.6, sky: 0xf0dcf0, ground: 0x9a8f8a, hemi: 0.75, env: 0.5, tint: [0xa9b8ec, 0xffd3c8, 0xffe9cf], mix: 0.55, lamp: 0.45, az: -1.35, el: 0.42, haze: 1.5 },
  { t: 0.12, sun: 0xffeccf, sunI: 3.3, sky: 0xe6eeff, ground: 0x9db08a, hemi: 0.85, env: 0.6, tint: [0x9fd9f2, 0xfff0e4, 0xfff6e8], mix: 0.12, lamp: 0.0, az: -0.95, el: 0.72, haze: 0.9 },
  { t: 0.32, sun: 0xfff4e2, sunI: 3.3, sky: 0xe4efff, ground: 0xa2b48c, hemi: 0.8, env: 0.65, tint: [0x9fd9f2, 0xffffff, 0xffffff], mix: 0.0, lamp: 0.0, az: -0.6, el: 1.0, haze: 0.6 },
  { t: 0.5, sun: 0xffe9c8, sunI: 3.4, sky: 0xe8ecff, ground: 0xa8ac86, hemi: 0.85, env: 0.6, tint: [0x9fcdf2, 0xffeedd, 0xfff2dc], mix: 0.1, lamp: 0.05, az: -0.3, el: 0.78, haze: 0.9 },
  { t: 0.63, sun: 0xffc494, sunI: 3.7, sky: 0xe2ccf0, ground: 0x9a8a8c, hemi: 0.95, env: 0.48, tint: [0x8f9be0, 0xffb8a0, 0xffd9a0], mix: 0.62, lamp: 0.6, az: -0.12, el: 0.4, haze: 1.8 },
  { t: 0.71, sun: 0xe58aa0, sunI: 1.5, sky: 0xb9a6dc, ground: 0x6f6484, hemi: 0.7, env: 0.36, tint: [0x5a5ba8, 0xc98ab8, 0xf0a8a0], mix: 0.8, lamp: 1.0, az: -0.12, el: 0.4, haze: 1.3 },
  { t: 0.79, sun: 0xaebfff, sunI: 1.35, sky: 0x8c96d6, ground: 0x3c4470, hemi: 0.75, env: 0.28, tint: [0x1b2350, 0x3a4585, 0x6a6aa8], mix: 0.9, lamp: 1.15, az: -1.6, el: 0.8, haze: 0.8 },
  { t: 0.92, sun: 0xaebfff, sunI: 1.35, sky: 0x8c96d6, ground: 0x3c4470, hemi: 0.75, env: 0.28, tint: [0x1b2350, 0x3a4585, 0x6a6aa8], mix: 0.9, lamp: 1.15, az: -1.45, el: 0.7, haze: 0.8 },
];
const DAY = 16 * 60;
const forced = () => { const w = (window as any).__tod; if (typeof w === 'number') return w; const q = new URLSearchParams(location.search).get('tod'); return q === null ? null : parseFloat(q); };

/** what moves the clock: sleeping shifts it for both phones, a scene may borrow its own time */
export const CLOCK = { shift: 0, scene: null as number | null };
export const MORNING = 0.1;
/** how far to move the shared clock so it becomes morning */
export const untilMorning = () => { const t = (((Date.now() + CLOCK.shift) / 1000) % DAY) / DAY; return ((MORNING - t + 1) % 1) * DAY * 1000; };
/** the current mood of the light (updated once per frame) */
export const SKY = { t: 0.3, lamp: 0, mix: 0, haze: 1, env: 0.6, sunI: 3.4, hemiI: 0.9, sun: new THREE.Color(), hemi: new THREE.Color(), ground: new THREE.Color(), tint: [new THREE.Color(), new THREE.Color(), new THREE.Color()], night: 0 };
const c1 = new THREE.Color();
export function tickDay() {
  const f = forced(), t = CLOCK.scene ?? f ?? (((Date.now() + CLOCK.shift) / 1000) % DAY) / DAY;
  let i = K.length - 1; while (i > 0 && K[i].t > t) i--;
  const a = K[i], b = K[(i + 1) % K.length], span = (b.t > a.t ? b.t : 1) - a.t; let k = (t - a.t) / span; k = k * k * (3 - 2 * k);
  const L = (x: number, y: number) => x + (y - x) * k, S = SKY;
  S.t = t; S.lamp = L(a.lamp, b.lamp); S.mix = L(a.mix, b.mix); S.haze = L(a.haze, b.haze); S.env = L(a.env, b.env); S.sunI = L(a.sunI, b.sunI); S.hemiI = L(a.hemi, b.hemi);
  S.sun.set(a.sun).lerp(c1.set(b.sun), k); S.hemi.set(a.sky).lerp(c1.set(b.sky), k); S.ground.set(a.ground).lerp(c1.set(b.ground), k);
  S.tint.forEach((c, j) => c.set(a.tint[j]).lerp(c1.set(b.tint[j]), k)); S.night = THREE.MathUtils.clamp((S.lamp - 0.6) / 0.5, 0, 1);
  const az = L(a.az, b.az), el = L(a.el, b.el); LIGHT.sunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
}
/** push the mood into a scene's sun and sky light */
export function applyDay(scene: THREE.Scene, indoor: boolean) {
  const L = scene.userData.light as { hemi: THREE.HemisphereLight; sun: THREE.DirectionalLight } | null; if (!L) return;
  L.sun.color.copy(SKY.sun); L.sun.intensity = SKY.sunI * (indoor ? 0.62 : 1);
  L.hemi.color.copy(SKY.hemi); L.hemi.groundColor.copy(SKY.ground); L.hemi.intensity = SKY.hemiI;
  if (indoor) { L.hemi.color.lerp(c1.set(0xfff0e6), 0.6); L.hemi.groundColor.lerp(c1.set(0x8d6474), 0.6); }
  // things with their own unlit shaders (water, far billboards) follow the light too
  const D = LIGHT.day.value; if (indoor) D.set(0xffffff); else { D.copy(SKY.sun).multiplyScalar((SKY.sunI / 3.5) * 0.68).add(c1.copy(SKY.hemi).multiplyScalar(SKY.hemiI * 0.38)); D.multiplyScalar(1 - 0.62 * SKY.night); D.r = Math.min(1, D.r); D.g = Math.min(1, D.g); D.b = Math.min(1, D.b); }
  scene.environmentIntensity = SKY.env * (indoor ? 0.8 : 1);
}

/** a soft sky dome baked for reflections, so glossy things (hair, eyes, wet stone) have something to mirror */
export function skyEnvironment(r: THREE.WebGLRenderer) {
  const s = new THREE.Scene(), g = new THREE.SphereGeometry(10, 24, 16), col = new Float32Array(g.attributes.position.count * 3), p = g.attributes.position, top = new THREE.Color(0xa9cdf5), mid = new THREE.Color(0xfff0ea), low = new THREE.Color(0x8c9a80), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 10; c.copy(mid); if (y > 0) c.lerp(top, Math.min(1, y * 1.4)); else c.lerp(low, Math.min(1, -y * 4)); col.set([c.r, c.g, c.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide }); s.add(new THREE.Mesh(g, m));
  const key = new THREE.Mesh(new THREE.SphereGeometry(1.6, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 8.2, 7) })); key.position.set(-4, 7, 3); s.add(key);
  const pm = new THREE.PMREMGenerator(r), rt = pm.fromScene(s, 0.03); pm.dispose(); g.dispose(); m.dispose(); return rt;
}

/** the pool of real lamp lights */
export class Lamps {
  lights: THREE.PointLight[] = []; private at: { p: THREE.Vector3; c: number; k: number; key: string }[] = []; private slot: (string | null)[] = []; private scan = 0; private v = new THREE.Vector3();
  constructor(n = Q.tier === 'high' ? 6 : 3) { if (!Q.pbr) n = 0; for (let i = 0; i < n; i++) { const l = new THREE.PointLight(0xffc27a, 0, 7.5, 1.5); this.lights.push(l); this.slot.push(null); } }
  reset() { this.scan = 0; this.slot.fill(null); this.at = []; this.lights.forEach((l) => (l.intensity = 0)); }
  update(dt: number, t: number, scene: THREE.Scene, near: THREE.Vector3, indoor: boolean) {
    if (!this.lights.length) return;
    if ((this.scan -= dt) <= 0) {
      this.scan = 0.6; this.at = [];
      scene.traverseVisible((o: any) => { const L = o.geometry?.userData?.lamps as [number, number, number, number, number][] | undefined; if (!L) return;
        L.forEach(([x, y, z, c, k], i) => { this.v.set(x, y, z).applyMatrix4(o.matrixWorld); if (this.v.distanceToSquared(near) < 400) this.at.push({ p: this.v.clone(), c, k, key: o.uuid + i }); }); });
      this.at.sort((a, b) => a.p.distanceToSquared(near) - b.p.distanceToSquared(near)); this.at.length = Math.min(this.at.length, this.lights.length);
    }
    const power = indoor ? 0.9 + SKY.lamp * 0.8 : SKY.lamp;
    this.slot.forEach((s, i) => { if (s && !this.at.some((a) => a.key === s) && this.lights[i].intensity < 0.05) this.slot[i] = null; });
    for (const a of this.at) if (!this.slot.includes(a.key)) { const i = this.slot.findIndex((s) => s === null); if (i >= 0) { this.slot[i] = a.key; this.lights[i].position.copy(a.p); this.lights[i].position.y += 0.15; this.lights[i].color.set(a.c); } }
    this.lights.forEach((l, i) => { const a = this.at.find((q) => q.key === this.slot[i]), want = a ? power * (5 + 3 * Math.min(2, a.k)) * (0.94 + 0.06 * Math.sin(t * 9 + i * 2.1) * Math.sin(t * 5.3 + i)) : 0; l.intensity += (want - l.intensity) * (1 - Math.exp(-5 * dt)); });
  }
}
