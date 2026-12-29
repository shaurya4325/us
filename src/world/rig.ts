// The two characters: Blender-sculpted, skinned bodies (tools/blender/make_characters.py) driven by a procedural
// animator. Nothing is a canned clip. Every pose is a set of targets (hips, spine, head, two hands, two feet, face);
// each target runs through its own critically damped spring, and arms and legs are solved with two-bone IK. So any
// pose flows into any other, feet plant instead of sliding, and hands really land on the other person's back,
// head or palm. Hair and scarf tails are small physics chains (gravity, inertia, body collision).
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { inject, labelSprite, pbr, sheen } from './gfx';
import { Q, chooseTier } from './quality';
import { toolGeo, TIER_HEAD, type Anim } from './chibi';
import type { Who } from '../config/people';
import type { ToolId } from './catalog';

type V3 = [number, number, number];
const models: Partial<Record<string, THREE.Group>> = {}, jobs: Partial<Record<string, Promise<void>>> = {};
/** both bodies, in a light version (about 13k triangles, normal play and weak phones) and the full one for close-ups */
export function loadCharacters() {
  chooseTier();
  const get = (k: string) => (jobs[k] ??= new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/${k}.glb`).then((g) => { models[k] = g.scene; }, (e) => { delete jobs[k]; throw e; }));
  return Promise.all(['shaurya', 'arushi'].flatMap((w) => (Q.tier === 'low' ? [`${w}-lo`] : [`${w}-lo`, w])).map(get)).then(() => undefined);
}

const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR',
  'eyeL', 'eyeR', 'lidL', 'lidR', 'browL', 'browR', 'mouth', 'hairA', 'hairB', 'scarfA', 'scarfB'] as const;
type BoneName = (typeof BONES)[number];
interface B { o: THREE.Object3D; R: THREE.Quaternion; Ri: THREE.Quaternion; P: THREE.Vector3; parent: BoneName | null; W: THREE.Quaternion; p: THREE.Vector3; off: THREE.Vector3; up: 'x' | 'y' | 'z'; lp: THREE.Vector3 }

/** a bundle of critically damped springs */
class Springs {
  x: Float32Array; v: Float32Array; t: Float32Array; w: Float32Array;
  constructor(n: number) { this.x = new Float32Array(n); this.v = new Float32Array(n); this.t = new Float32Array(n); this.w = new Float32Array(n).fill(12); }
  step(dt: number) {
    for (let i = 0; i < this.x.length; i++) {
      const w = this.w[i], d = this.x[i] - this.t[i], e = Math.exp(-w * dt), k = (this.v[i] + w * d) * dt;
      this.x[i] = this.t[i] + (d + k) * e; this.v[i] = (this.v[i] - w * k) * e;
    }
  }
  snap() { this.x.set(this.t); this.v.fill(0); }
}
// channel layout
const C = { hip: 0, hipR: 3, spine: 6, head: 9, hL: 12, hR: 15, wL: 18, wR: 21, fL: 24, fR: 27, pL: 30, pR: 31, eye: 32, smile: 33, brow: 34, elL: 35, elR: 36, N: 37 };

const sat = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => { x = sat(x); return x * x * x * (x * (x * 6 - 15) + 10); };
const ramp = (a: number, b: number, x: number) => ease((x - a) / (b - a));
const mixv = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), e1 = new THREE.Euler(0, 0, 0, 'YXZ');
const a1 = new THREE.Vector3(), a2 = new THREE.Vector3(), a3 = new THREE.Vector3(), a4 = new THREE.Vector3(), a5 = new THREE.Vector3(), m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4();

interface Strand { bone: BoneName; rest: THREE.Vector3; len: number; tip: THREE.Vector3; prev: THREE.Vector3; stiff: number; back: number; live: boolean }

export class Character {
  root = new THREE.Group(); private body = new THREE.Group();
  label: THREE.Sprite;
  anim: Anim = 'idle'; animT = 0; speed = 0; handSide: 'L' | 'R' = 'R'; stepTick = false;
  /** world position the head turns to (partner, a point of interest); null = look ahead */
  lookAt: THREE.Vector3 | null = null;
  /** where the partner stands in my own space during a shared moment (x right-hand side = my left) */
  mate: { x: number; z: number } | null = null;
  /** I started the moment (I pat / whisper / blow; the partner receives) */
  private b = {} as Record<BoneName, B>;
  private s = new Springs(C.N); private first = true; private t = Math.random() * 10; private phase = 0; private lastU = 0;
  private swingT = 0; private swingLen = 0.36; private blinkT = 2; private blinkK = 0; private land = 0; private wasAir = false; private yawPrev = 0; private lean = 0; private glance = 0; private glanceT = 0;
  private strands: Strand[] = []; private scarfMat: any = null; private mats: THREE.Material[] = [];
  private toolHold = new THREE.Group(); private toolMesh: THREE.Mesh | null = null; private tool = 'none'; private toolMat = pbr('plain', { roughness: 0.55 });
  readonly size: number; private girl: boolean;

  constructor(who: Who, name: string, color: string) {
    this.girl = who === 'arushi'; this.size = this.girl ? 0.95 : 1;
    const src = models[`${who}-lo`]; if (!src) throw new Error('characters are not loaded yet');
    const g = this.clone(src, Q.tier === 'low' ? null : models[who] ?? null); this.body.add(g); this.body.scale.setScalar(this.size); this.root.add(this.body);
    g.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.body.matrixWorld).invert();
    const names = new Set<string>(BONES);
    for (const n of BONES) {
      const o = g.getObjectByName(n)!; m1.multiplyMatrices(inv, o.matrixWorld);
      const P = new THREE.Vector3(), R = new THREE.Quaternion(), S = new THREE.Vector3(); m1.decompose(P, R, S);
      let par: BoneName | null = null; for (let q = o.parent; q; q = q.parent) if (names.has(q.name)) { par = q.name as BoneName; break; }
      const upv = a1.copy(Y).applyQuaternion(q1.copy(R).invert()), ax = Math.abs(upv.x), ay = Math.abs(upv.y), az = Math.abs(upv.z);
      this.b[n] = { o, R, Ri: R.clone().invert(), P, parent: par, W: new THREE.Quaternion(), p: P.clone(), off: new THREE.Vector3(), up: ax > ay && ax > az ? 'x' : ay > az ? 'y' : 'z', lp: o.position.clone() };
    }
    for (const n of BONES) { const b = this.b[n]; b.off.copy(b.P); if (b.parent) b.off.sub(this.b[b.parent].P); }
    // a slightly larger head, set a touch lower: cute without losing natural proportions
    const h = this.b.head; h.o.scale.setScalar(1.13); h.lp.add(a1.set(0, -0.03, 0).applyQuaternion(this.b.neck.Ri)); h.o.position.copy(h.lp);
    for (const [bone, tip, stiff, back] of [['hairA', 'hairB', 7, 0.13], ['hairB', null, 3.2, 0.13], ['scarfA', 'scarfB', 9, -0.12], ['scarfB', null, 4, -0.13]] as [BoneName, BoneName | null, number, number][]) {
      const rest = tip ? this.b[tip].P.clone().sub(this.b[bone].P) : new THREE.Vector3(0, -0.17, bone === 'hairB' ? -0.01 : 0.01), len = rest.length();
      this.strands.push({ bone, rest: rest.normalize(), len, tip: new THREE.Vector3(), prev: new THREE.Vector3(), stiff, back, live: false });
    }
    // tools sit in the right palm, pointing forward when the arm hangs
    this.toolHold.position.copy(a1.set(-0.035, -0.045, 0.012).applyQuaternion(this.b.handR.Ri)); this.toolHold.quaternion.copy(this.b.handR.Ri).multiply(q1.setFromAxisAngle(X, Math.PI / 2.1));
    this.b.handR.o.add(this.toolHold);
    this.label = labelSprite(name, color, 0.84); this.label.position.y = 1.86; this.root.add(this.label);
    this.yawPrev = this.root.rotation.y;
  }

  /** a private copy: shared geometry, own skeleton and materials */
  private lod: { m: THREE.SkinnedMesh; lo: THREE.BufferGeometry; hi: THREE.BufferGeometry }[] = []; private full = false;
  /** full = the detailed body (cutscenes); both share one skeleton, so the swap is invisible at game distance */
  detail(full: boolean) { if (full !== this.full) { this.full = full; for (const l of this.lod) l.m.geometry = full ? l.hi : l.lo; } }
  private clone(src: THREE.Group, full: THREE.Group | null) {
    const hi = new Map<string, THREE.BufferGeometry>(); full?.traverse((o: any) => { if (o.isSkinnedMesh) hi.set(o.material.name, o.geometry); });
    const map = new Map<THREE.Object3D, THREE.Object3D>(), out = src.clone(true);
    const walk = (a: THREE.Object3D, b: THREE.Object3D) => { map.set(a, b); a.children.forEach((c, i) => walk(c, b.children[i])); }; walk(src, out);
    out.traverse((o: any) => {
      if (!o.isSkinnedMesh) return;
      const from = [...map.entries()].find(([, v]) => v === o)![0] as THREE.SkinnedMesh;
      o.bind(new THREE.Skeleton(from.skeleton.bones.map((x) => map.get(x) as THREE.Bone), from.skeleton.boneInverses.map((x) => x.clone())), from.bindMatrix.clone());
      const k = String((Array.isArray(from.material) ? from.material[0] : from.material).name || o.name);
      const m = k.startsWith('skin') ? pbr('skin') : k.startsWith('hair') ? sheen(pbr('plain', { roughness: 0.44, side: THREE.DoubleSide })) : k.startsWith('face') ? pbr('plain', { roughness: 0.28 })
        : pbr('knit', { side: THREE.DoubleSide });
      if (k.startsWith('scarf')) this.scarfMat = m;
      if (Q.pbr) inject(m, 'fill', (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `outgoingLight += diffuseColor.rgb * ${k.startsWith('skin') ? '0.24' : '0.12'} * (0.6 + 0.4 * normal.z);\n#include <opaque_fragment>`); });   // a soft light from the camera side, like a reflector on a film set
      const h = hi.get(from.material instanceof THREE.Material ? from.material.name : ''); if (h) this.lod.push({ m: o, lo: o.geometry, hi: h });
      this.mats.push(m); o.material = m; o.frustumCulled = false; o.castShadow = Q.shadows && !k.startsWith('face'); o.receiveShadow = Q.shadows;
    });
    return out;
  }

  setCape(c: number) { this.scarfMat?.color.set(c); }
  setTool(id: ToolId | 'none', tier = 0) {
    const key = id + tier; if (key === this.tool) return; this.tool = key;
    if (this.toolMesh) { this.toolHold.remove(this.toolMesh); this.toolMesh.geometry.dispose(); this.toolMesh = null; }
    const g = toolGeo(id, id === 'hatchet' && tier === 0 ? 0xf2b8a0 : id === 'pickaxe' && tier === 0 ? 0xd9e4ff : TIER_HEAD[Math.min(4, tier)]);
    if (g) { this.toolMesh = new THREE.Mesh(g, this.toolMat); this.toolMesh.castShadow = Q.shadows; this.toolHold.add(this.toolMesh); }
  }
  play(a: Anim) { if (a !== this.anim) { this.anim = a; this.animT = 0; } }
  swing(speed = 1) { this.swingLen = 0.42 / speed; this.swingT = this.swingLen; }
  /** world position of a hand (used to line up effects) */
  handWorld(side: 'L' | 'R', out: THREE.Vector3) { return this.b[side === 'L' ? 'handL' : 'handR'].o.getWorldPosition(out); }
  headWorld(out: THREE.Vector3) { return this.b.head.o.getWorldPosition(out).add(a5.set(0, 0.16 * this.size, 0)); }

  /** a point fixed to the upper body → root space, using the current torso pose */
  private onChest(p: V3): V3 { a1.set(p[0], p[1], p[2]).sub(this.b.chest.P).applyQuaternion(this.b.chest.W).add(this.b.chest.p); return [a1.x, a1.y, a1.z]; }

  update(dt: number, airborne: boolean) {
    this.t += dt; this.animT += dt;
    const S = this.s, T = S.t, t = this.t, a = this.anim, at = this.animT, v = this.speed, mate = this.mate, g = mate ? Math.max(0.2, mate.z) / this.size : 0.5, mx = mate ? mate.x / this.size : 0;
    const set3 = (i: number, x: number, y: number, z: number) => { T[i] = x; T[i + 1] = y; T[i + 2] = z; };
    // ---- resting stance: breathing, weight drifting from foot to foot, small glances around
    const br = Math.sin(t * 1.75), sway = Math.sin(t * 0.55) * 0.014;
    set3(C.hip, sway, -0.012 + br * 0.0025, 0); set3(C.hipR, 0, 0, sway * 1.4); set3(C.spine, 0.02 + br * 0.012, 0, -sway * 1.6); set3(C.head, 0, 0, 0);
    let hL: V3 = this.onChest([0.215, 0.70, 0.035]), hR: V3 = this.onChest([-0.215, 0.70, 0.035]);
    set3(C.wL, 0, 0, 0); set3(C.wR, 0, 0, 0); set3(C.fL, 0.078, 0.075, 0.0); set3(C.fR, -0.078, 0.075, 0.022); T[C.pL] = T[C.pR] = 0; T[C.eye] = 1; T[C.smile] = 1; T[C.brow] = 0; T[C.elL] = T[C.elR] = 0;
    for (let i = 0; i < C.N; i++) S.w[i] = 13;
    for (let i = C.fL; i < C.pR + 1; i++) S.w[i] = 20;
    const moving = v > 0.25 && !airborne;
    if ((this.glanceT -= dt) < 0) { this.glanceT = 2 + Math.random() * 4; this.glance = Math.random() < 0.45 ? 0 : (Math.random() - 0.5) * 0.9; }
    if (moving) this.gait(dt, v, (l, r) => { hL = l; hR = r; });
    const fast = (w: number) => { for (let i = C.hL; i < C.wR + 3; i++) S.w[i] = w; };

    if (airborne) {
      const up = 0.5;
      set3(C.hip, 0, 0.0, 0); T[C.spine] = 0.12; set3(C.fL, 0.085, 0.24, 0.12 * up); set3(C.fR, -0.085, 0.13, -0.12); T[C.pL] = 0.35; T[C.pR] = 0.6;
      hL = this.onChest([0.40, 1.02, 0.10]); hR = this.onChest([-0.40, 1.02, 0.10]); T[C.brow] = 0.6;
    } else if (a === 'swim') {
      const k = t * 3.4; set3(C.hip, 0, -0.30 + Math.sin(t * 2.2) * 0.02, 0); set3(C.hipR, v > 0.3 ? 0.95 : 0.25, 0, Math.sin(k) * 0.12); T[C.head] = v > 0.3 ? -0.75 : -0.1;
      const c = v > 0.3 ? 1 : 0.35;
      hL = [0.24, 0.95 + Math.sin(k) * 0.22 * c, 0.32 + Math.cos(k) * 0.24 * c]; hR = [-0.24, 0.95 - Math.sin(k) * 0.22 * c, 0.32 - Math.cos(k) * 0.24 * c];
      set3(C.fL, 0.08, 0.10 + Math.sin(k * 2) * 0.07, v > 0.3 ? -0.42 : 0.02); set3(C.fR, -0.08, 0.10 - Math.sin(k * 2) * 0.07, v > 0.3 ? -0.42 : -0.02); T[C.pL] = T[C.pR] = 0.8;
    } else if (a === 'hug') {
      // step in, arms open, wrap (one over the shoulders, one round the back), heads side by side, sway together
      const open = ramp(0, 0.4, at), wrap = ramp(0.32, 0.95, at), sw = Math.sin(at * 1.9) * 0.035 * wrap, over = this.girl;
      set3(C.hip, 0.095 * wrap + sw, -0.012 + (this.girl ? 0.02 * wrap : -0.018 * wrap), 0.02 * wrap); set3(C.hipR, 0.05 * wrap, 0, -sw * 1.1); set3(C.spine, 0.16 * wrap, 0, -0.10 * wrap); set3(C.head, 0.10 * wrap, 0.16 * wrap, -0.10 * wrap);
      const oL: V3 = [0.44, 1.06, 0.18], oR: V3 = [-0.44, 1.06, 0.18];
      const cL: V3 = over ? [0.115, 1.10, g + 0.07] : [0.13, 0.99, g + 0.09], cR: V3 = over ? [-0.115, 1.02, g + 0.08] : [-0.12, 0.89, g + 0.09];
      const rub = Math.sin(at * 3.1) * 0.018 * wrap;
      hL = mixv(mixv(hL, oL, open), [cL[0] + mx, cL[1] + rub, cL[2]], wrap); hR = mixv(mixv(hR, oR, open), [cR[0] + mx, cR[1], cR[2]], wrap);
      set3(C.wL, -0.85 * wrap, 0, 0); set3(C.wR, -0.85 * wrap, 0, 0); T[C.elL] = T[C.elR] = wrap; T[C.eye] = at > 0.8 ? 0 : 1; T[C.smile] = 1.35; T[C.brow] = 0.4; fast(11);
    } else if (a === 'kiss') {
      // blow a kiss: fingertips to the lips, a little lean, then the palm opens and sends it across
      const up = ramp(0.0, 0.42, at), out = ramp(0.78, 1.18, at), back = ramp(1.9, 2.5, at), k = up * (1 - back), wink = at > 0.95 && at < 1.9;
      const lips: V3 = this.onHead([-0.012, 1.285, 0.215]), send: V3 = [-0.075, 1.21, 0.42];
      hR = mixv(hR, mixv(lips, send, out), k); set3(C.wR, (-0.9 + out * 0.2) * k, 0.2 * k, (1.1 - out * 0.9) * k); T[C.elR] = 0.35 * k;
      hL = mixv(hL, this.onChest([0.09, 0.80, 0.16]), 0.8 * k);
      set3(C.spine, (-0.03 + out * 0.15) * k, 0.10 * (1 - out) * k, 0.05 * k); set3(C.hip, 0.018 * k, -0.012, 0.03 * out * k); set3(C.head, (0.09 * (1 - out) - 0.03) * k, 0, 0.13 * k);
      T[C.smile] = up > 0.4 && out < 0.35 ? 0.5 : 1.4; T[C.eye] = wink ? 0 : up > 0.5 && out < 0.3 ? 0.55 : 1; T[C.brow] = 0.5 * k; set3(C.fR, -0.078, 0.075 + 0.02 * out * k, 0.022 - 0.07 * out * k); T[C.pR] = 0.5 * out * k; fast(15);
    } else if (a === 'caught') {
      // it flies over: notice, catch it with both hands, hold it to the heart, melt a little
      const see = ramp(0.7, 1.05, at), grab = ramp(1.35, 1.62, at), hold = ramp(1.7, 2.15, at), melt = Math.sin(at * 2.4) * 0.03 * hold;
      const reach: V3 = [0.05, 1.14, 0.33], heart: V3 = this.onChest([0.035, 1.02, 0.145]);
      hL = mixv(mixv(hL, [reach[0] + 0.05, reach[1], reach[2]], grab), [heart[0] + 0.03, heart[1], heart[2]], hold); hR = mixv(mixv(hR, [reach[0] - 0.05, reach[1], reach[2]], grab), [heart[0] - 0.02, heart[1] - 0.03, heart[2] + 0.012], hold);
      set3(C.wL, 0, 0.7 * hold, -0.3 * hold); set3(C.wR, 0, -0.7 * hold, 0.3 * hold); T[C.elL] = T[C.elR] = 0.4 * hold;
      set3(C.hip, melt, -0.012 + 0.014 * see, 0); set3(C.hipR, 0, 0, -melt * 1.2); set3(C.spine, 0.03 - 0.05 * grab + 0.05 * hold, 0, -melt); set3(C.head, 0.12 * hold, 0, (this.girl ? 0.17 : -0.15) * hold);
      T[C.eye] = hold > 0.4 ? 0 : 1; T[C.brow] = see; T[C.smile] = 1 + 0.45 * see; fast(17);
    } else if (a === 'dance') {
      // both hands joined, stepping round each other; the engine carries the pair around the circle
      const k = ramp(0, 0.5, at), b2 = at * 4.6, s2 = Math.sin(b2);
      set3(C.hip, s2 * 0.045 * k, -0.02 + Math.abs(Math.cos(b2)) * 0.028 * k, 0); set3(C.hipR, 0, s2 * 0.12 * k, s2 * 0.07 * k); set3(C.spine, 0.02, -s2 * 0.10 * k, -s2 * 0.09 * k); set3(C.head, -0.04 * k, 0, s2 * 0.10 * k);
      const hy = 1.0 + 0.05 * Math.sin(b2 * 0.5); hL = mixv(hL, [0.27 + mx / 2, hy + s2 * 0.03, g / 2 - 0.03], k); hR = mixv(hR, [-0.27 + mx / 2, hy - s2 * 0.03, g / 2 - 0.03], k); T[C.elL] = T[C.elR] = 0.4 * k;
      set3(C.fL, 0.09 + 0.02 * k, 0.075 + Math.max(0, s2) * 0.075 * k, 0.02 * k); set3(C.fR, -0.09 - 0.02 * k, 0.075 + Math.max(0, -s2) * 0.075 * k, -0.01); T[C.pL] = Math.max(0, s2) * 0.5; T[C.pR] = Math.max(0, -s2) * 0.5; T[C.smile] = 1.45; T[C.brow] = 0.5;
      if (Math.sin(at * 1.3) > 0.55) T[C.eye] = 0; fast(15);
    } else if (a === 'pat' && !mate) {                       // petting a companion, picking up, tending: crouch and reach low
      const k = ramp(0, 0.3, at); set3(C.hip, 0, -0.30 * k, -0.05 * k); set3(C.spine, 0.42 * k, 0, 0); T[C.head] = 0.15 * k; hR = mixv(hR, [-0.08 + Math.sin(at * 7) * 0.05, 0.34, 0.44], k); hL = mixv(hL, [0.17, 0.42, 0.20], k);
      set3(C.fL, 0.10, 0.075, 0.12 * k); set3(C.fR, -0.10, 0.075, -0.12 * k); T[C.pR] = 0.5 * k; T[C.smile] = 1.3; fast(16);
    } else if (a === 'pat') {
      // reach up onto their hair and stroke gently side to side
      const k = ramp(0.05, 0.55, at), st = Math.sin(at * 5.2) * 0.05 * k;
      set3(C.hip, 0, -0.012 + (this.girl ? 0.055 : 0.02) * k, 0.03 * k); set3(C.spine, 0.12 * k, 0.10 * k, 0); set3(C.head, 0.02 * k, 0, 0.09 * k); hR = mixv(hR, [-0.02 + st + mx, (this.girl ? 1.50 : 1.40) + Math.abs(st) * 0.15, g - 0.09], k); set3(C.wR, 0.75 * k, 0, 0.1 * k);
      T[C.pL] = T[C.pR] = this.girl ? 0.5 * k : 0; if (this.girl) { T[C.fL + 1] = T[C.fR + 1] = 0.075 + 0.04 * k; } T[C.smile] = 1.35; T[C.brow] = 0.3; hL = mixv(hL, this.onChest([0.16, 0.86, 0.13]), 0.5 * k); T[C.elR] = 0.3 * k; fast(18);
    } else if (a === 'patted') {
      const k = ramp(0.25, 0.8, at), st = Math.sin(at * 5.2 - 0.5);
      set3(C.hip, st * 0.006 * k, -0.012 - 0.05 * k, 0.015 * k); T[C.spine] = 0.06 * k; set3(C.head, 0.26 * k, st * 0.05 * k, st * 0.07 * k); T[C.eye] = at > 0.7 ? 0 : 1; T[C.smile] = 1.5; T[C.brow] = 0.6 * k;
      hL = mixv(hL, this.onChest([0.07, 0.83, 0.15]), k); hR = mixv(hR, this.onChest([-0.07, 0.83, 0.15]), k); T[C.elL] = T[C.elR] = 0.25 * k;
    } else if (a === 'whisper') {
      const k = ramp(0, 0.55, at), talk = Math.sin(at * 9) * Math.sin(at * 2.3);
      set3(C.hip, 0.03 * k, -0.012 + (this.girl ? 0.035 : 0) * k, 0.05 * k); set3(C.spine, 0.20 * k, 0, -0.12 * k); set3(C.head, 0.0, -0.18 * k, -0.10 * k); hR = mixv(hR, this.onHead([-0.085, 1.30, 0.25]), k); set3(C.wR, -0.8 * k, 0.5 * k, 0.5 * k); T[C.elR] = 0.5 * k; T[C.smile] = 0.8 + talk * 0.35; T[C.eye] = 0.75; fast(15);
    } else if (a === 'listen') {
      const k = ramp(0.1, 0.6, at), gig = at > 1.5 ? Math.sin(at * 11) * 0.012 * (1 - ramp(2.2, 2.8, at)) : 0;
      set3(C.hip, -0.02 * k, -0.012 + Math.abs(gig), 0.02 * k); T[C.spine] = 0.04 * k + gig; set3(C.head, 0.05 * k, 0.42 * k, 0.12 * k); T[C.smile] = at > 1.2 ? 1.5 : 1.1; T[C.eye] = at > 1.6 ? 0 : 1; T[C.brow] = 0.7 * k; if (at > 1.2) hL = mixv(hL, this.onHead([0.03, 1.27, 0.235]), ramp(1.2, 1.7, at));
    } else if (a === 'hands') {
      const L = this.handSide === 'L', p: V3 = mate ? [mx / 2, 0.72, mate.z / 2 / this.size] : [L ? 0.30 : -0.30, 0.735, moving ? Math.sin(this.phase * 0.5) * 0.06 : 0.02];
      if (L) hL = p; else hR = p;
      if (!moving) { T[C.smile] = 1.25; set3(C.head, 0, (L ? 0.30 : -0.30) * (Math.sin(t * 0.7) > -0.2 ? 1 : 0), 0); }
    } else if (a === 'wave') {
      const k = ramp(0, 0.28, at); hR = mixv(hR, [-0.30 + Math.sin(at * 9) * 0.075, 1.40, 0.13], k); set3(C.wR, -0.2 * k, 0, Math.sin(at * 9 - 0.7) * 0.4 * k); T[C.elR] = 0.2; set3(C.spine, 0, 0, 0.05 * k); T[C.head + 2] = 0.10 * k; T[C.smile] = 1.45; T[C.brow] = 0.6; fast(18);
    } else if (a === 'sit') {
      set3(C.hip, 0, -0.40, -0.02); T[C.spine] = 0.05; set3(C.fL, 0.10, 0.075, 0.33); set3(C.fR, -0.10, 0.075, 0.36); hL = [0.12, 0.50, 0.24]; hR = [-0.12, 0.50, 0.24]; T[C.smile] = 1.2;
    } else if (a === 'cast') {
      const k = ramp(0, 0.3, at), fl = Math.sin(at * 2) * 0.015; hR = [-0.13, 0.93 + fl, 0.30]; hL = mixv(hL, [0.02, 0.86 + fl, 0.22], k); T[C.spine] = 0.05; set3(C.wR, -0.25 + fl, 0, 0);
    } else if (a === 'give') {                                // hold the flowers out with both hands, then clasp them, pleased
      const k = ramp(0.1, 0.6, at) * (1 - ramp(2.1, 2.6, at)); hL = mixv(hL, [0.07, 1.0, 0.36], k); hR = mixv(hR, [-0.07, 1.0, 0.36], k); T[C.spine] = 0.10 * k; T[C.head] = 0.08 * k; T[C.smile] = 1.4; T[C.brow] = 0.5; fast(12);
    } else if (a === 'take') {                                // surprise, take them, bring them up and smell them
      const k = ramp(1.3, 1.8, at), up = ramp(2.4, 3.0, at); hL = mixv(mixv(hL, [0.06, 1.0, 0.34], k), [0.06, 1.12, 0.22], up); hR = mixv(mixv(hR, [-0.06, 1.0, 0.34], k), [-0.06, 1.08, 0.22], up);
      T[C.head] = 0.16 * up; T[C.eye] = up > 0.5 ? 0 : 1; T[C.smile] = 1 + 0.5 * k; T[C.brow] = ramp(0.4, 0.8, at); fast(12);
    } else if (a === 'eat') {
      const k = ramp(0, 0.25, at) * (1 - ramp(0.6, 0.85, at)); hR = mixv(hR, this.onHead([-0.02, 1.26, 0.22]), k); T[C.smile] = 0.7 + Math.abs(Math.sin(at * 12)) * 0.6; T[C.eye] = at > 0.35 ? 0 : 1; fast(20);
    }
    // the tool swing: wind up over the shoulder, whip down, follow through; the whole torso turns with it
    if (this.swingT > 0) {
      this.swingT -= dt; const k = 1 - this.swingT / this.swingLen, w = ramp(0, 0.34, k), hit = ramp(0.34, 0.62, k), r = ramp(0.72, 1, k);
      hR = mixv(mixv(mixv(hR, [-0.26, 1.42, -0.03], w), [-0.05, 0.66, 0.38], hit), hR, r); hL = mixv(hL, mixv([0.02, 1.22, 0.18], [0.03, 0.72, 0.30], hit), w * (1 - r) * 0.85); set3(C.wR, (-0.7 * w + 1.1 * hit) * (1 - r), 0, 0);
      set3(C.spine, (-0.16 * w + 0.52 * hit) * (1 - r), (-0.40 * w + 0.62 * hit) * (1 - r), 0); T[C.hip + 1] -= 0.05 * hit * (1 - r); T[C.hipR] += 0.10 * hit * (1 - r); T[C.eye] = hit > 0.3 && r < 0.3 ? 0.5 : 1; fast(38); for (let i = C.hip; i < C.head; i++) S.w[i] = 26;
    }
    // landing: knees soak it up
    if (this.wasAir && !airborne) this.land = 1; this.wasAir = airborne; this.land = Math.max(0, this.land - dt * 3.6); if (this.land > 0) { const l = Math.sin(this.land * Math.PI) * 0.11; T[C.hip + 1] -= l; T[C.spine] += l * 1.6; S.w[C.hip + 1] = 24; }
    // lean into turns
    const wy = this.root.rotation.y, dy = Math.atan2(Math.sin(wy - this.yawPrev), Math.cos(wy - this.yawPrev)) / Math.max(dt, 1e-3); this.yawPrev = wy;
    this.lean += ((moving ? THREE.MathUtils.clamp(-dy * v * 0.011, -0.16, 0.16) : 0) - this.lean) * (1 - Math.exp(-7 * dt)); T[C.hipR + 2] += this.lean;
    // eyes and head follow whoever they care about
    if (!['hug', 'patted', 'listen', 'whisper', 'swim'].includes(a) && this.swingT <= 0) {
      let ly = this.glance * (moving ? 0.35 : 1), lp = 0;
      if (this.lookAt) { a1.copy(this.lookAt); this.root.worldToLocal(a1); const yaw = Math.atan2(a1.x, a1.z), d = Math.hypot(a1.x, a1.z); if (Math.abs(yaw) < 1.9) { ly = THREE.MathUtils.clamp(yaw, -0.95, 0.95); lp = THREE.MathUtils.clamp(-(a1.y - 1.42) / Math.max(d, 0.5), -0.4, 0.4); } }
      T[C.head + 1] += ly; T[C.head] += lp * 0.7; T[C.spine + 1] += ly * 0.16; for (let i = 0; i < 3; i++) S.w[C.head + i] = 8;
    }
    T[C.hL] = hL[0]; T[C.hL + 1] = hL[1]; T[C.hL + 2] = hL[2]; T[C.hR] = hR[0]; T[C.hR + 1] = hR[1]; T[C.hR + 2] = hR[2];
    if (this.first || dt > 0.5) { this.first = false; S.snap(); } else S.step(dt);
    this.solve(dt);
    this.label.position.y = 1.86 * this.size + S.x[C.hip + 1] * 0.8;
  }
  private onHead(p: V3): V3 { const h = this.b.head; a1.set(p[0], p[1] - 0.03, p[2]).sub(h.P).multiplyScalar(1.13).applyQuaternion(h.W).add(h.p); return [a1.x, a1.y, a1.z]; }

  /** walk → jog: the stride is measured in metres, so planted feet stay put on the ground */
  private gait(dt: number, v: number, out: (l: V3, r: V3) => void) {
    const S = this.s, T = S.t, vs = v / this.size, r = ramp(2.0, 3.9, vs), cyc = (0.86 + vs * 0.27), st = 0.60 - 0.22 * r;
    this.phase += (vs * dt / cyc) * Math.PI * 2; const u = this.phase / (Math.PI * 2), A = Math.min(0.34, (cyc * st) / 2);
    const foot = (o: number, i: number, p: number, x: number) => {
      const c = (u + o) % 1; let z: number, y = 0.075, pitch = 0;
      if (c < st) { const q = c / st; z = A - 2 * A * q; pitch = q < 0.15 ? -0.28 * (1 - q / 0.15) : q > 0.7 ? 0.75 * ((q - 0.7) / 0.3) ** 1.5 : 0; y += Math.max(0, pitch) * 0.075; }
      else { const q = (c - st) / (1 - st), e = q * q * (3 - 2 * q); z = -A + 2 * A * e; y += Math.sin(Math.PI * Math.min(1, q * 1.05)) * (0.085 + 0.13 * r) + (1 - q) * 0.05; pitch = (1 - q) * (0.75 + 0.45 * r) - 0.28 * q * q; }
      T[i] = x; T[i + 1] = y; T[i + 2] = z - 0.02; T[p] = pitch;
    };
    const w = this.girl ? 0.052 : 0.066; foot(0, C.fL, C.pL, w); foot(0.5, C.fR, C.pR, -w); for (let i = C.fL; i <= C.pR; i++) S.w[i] = 42;
    // footfall for the step sounds
    const uL = Math.floor(u * 2); if (uL !== this.lastU) { this.lastU = uL; this.stepTick = true; }
    const ph = u * Math.PI * 2, s = Math.cos(ph - 0.25);            // +1 when the left foot is forward
    T[C.hip] = Math.sin(ph + 0.6) * (0.020 - 0.006 * r); T[C.hip + 1] = -0.03 - 0.018 * r + (0.016 + 0.022 * r) * Math.cos(ph * 2 + 1.6 + r); T[C.hip + 2] = 0; for (let i = 0; i < C.head; i++) S.w[i] = 24;
    T[C.hipR] = 0.05 + 0.13 * r; T[C.hipR + 1] = -s * 0.13; T[C.hipR + 2] = Math.sin(ph + 0.6) * 0.045; T[C.spine] = 0.02 + 0.05 * r; T[C.spine + 1] = s * (0.20 + 0.10 * r); T[C.spine + 2] = -Math.sin(ph + 0.6) * 0.05; T[C.head] = -0.05 - 0.09 * r; T[C.head + 1] = -s * 0.06;
    const swing = (k: number, sx: number): V3 => this.onChest([sx * (0.215 - 0.035 * r - 0.02 * Math.max(0, k)), 0.71 + 0.17 * r + Math.max(0, k) * (0.05 + 0.09 * r), 0.03 + 0.07 * r + k * (0.17 + 0.05 * r)]);
    for (let i = C.hL; i < C.wL; i++) S.w[i] = 26; T[C.smile] = 1.05; out(swing(-s, 1), swing(s, -1));
  }

  /* ---------- from targets to bones ---------- */
  private put(n: BoneName, D?: THREE.Quaternion) {                        // D: rotation relative to the parent, in body axes
    const b = this.b[n], p = b.parent ? this.b[b.parent] : null;
    if (p) { b.p.copy(b.off).applyQuaternion(p.W).add(p.p); b.W.copy(p.W); } else { b.p.copy(b.P); b.W.identity(); }
    if (D) b.W.multiply(D);
  }
  private write(n: BoneName) { const b = this.b[n]; if (b.parent) { const p = this.b[b.parent]; b.o.quaternion.copy(p.Ri).multiply(q1.copy(p.W).invert()).multiply(b.W).multiply(b.R); } else b.o.quaternion.copy(b.W).multiply(b.R); }
  private euler(i: number, k = 1) { const x = this.s.x; return q2.setFromEuler(e1.set(x[i] * k, x[i + 1] * k, x[i + 2] * k)); }
  private basis(dir: THREE.Vector3, pole: THREE.Vector3, m: THREE.Matrix4) { a4.crossVectors(pole, dir).normalize(); a5.crossVectors(dir, a4).normalize(); return m.makeBasis(a4, dir, a5); }
  /** two-bone IK: upper → lower → end reaches `target`, the joint bends toward `pole` */
  private limb(up: BoneName, lo: BoneName, end: BoneName, target: THREE.Vector3, pole: THREE.Vector3, restPole: THREE.Vector3) {
    const U = this.b[up], L = this.b[lo], E = this.b[end]; this.put(up);
    const l1 = L.off.length(), l2 = E.off.length(), d = a1.subVectors(target, U.p), D = THREE.MathUtils.clamp(d.length(), Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.998); d.normalize();
    const ca = THREE.MathUtils.clamp((l1 * l1 + D * D - l2 * l2) / (2 * l1 * D), -1, 1), sa = Math.sqrt(1 - ca * ca);
    const n = a2.copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
    const d1 = new THREE.Vector3().copy(d).multiplyScalar(ca).addScaledVector(n, sa), knee = new THREE.Vector3().copy(U.p).addScaledVector(d1, l1), wrist = new THREE.Vector3().copy(U.p).addScaledVector(d, D), d2 = wrist.clone().sub(knee).normalize();
    const turn = (b: B, rest: THREE.Vector3, dir: THREE.Vector3) => { this.basis(a3.copy(rest).normalize(), restPole, m1); this.basis(dir, n, m2); b.W.setFromRotationMatrix(m2.multiply(m1.transpose())); };
    turn(U, L.off, d1); L.p.copy(knee); turn(L, E.off, d2); E.p.copy(wrist);
  }
  private solve(dt: number) {
    const x = this.s.x, b = this.b;
    this.put('hips', this.euler(C.hipR)); b.hips.p.set(b.hips.P.x + x[C.hip], b.hips.P.y + x[C.hip + 1], b.hips.P.z + x[C.hip + 2]);
    this.put('spine', this.euler(C.spine, 0.45)); this.put('chest', this.euler(C.spine, 0.55)); this.put('neck', this.euler(C.head, 0.38)); this.put('head', this.euler(C.head, 0.62));
    const T = new THREE.Vector3(), pole = new THREE.Vector3(), rp = new THREE.Vector3(0, 0, -1);
    for (const [s, sx] of [['L', 1], ['R', -1]] as ['L' | 'R', number][]) {
      const i = s === 'L' ? C.hL : C.hR, w = s === 'L' ? C.wL : C.wR, el = x[s === 'L' ? C.elL : C.elR];
      T.set(x[i], x[i + 1], x[i + 2]); pole.set(sx * (0.35 + el * 0.9), -0.55 + el * 0.25, -0.75 + el * 0.45).normalize().applyQuaternion(b.chest.W);
      this.limb(('arm' + s) as BoneName, ('fore' + s) as BoneName, ('hand' + s) as BoneName, T, pole, rp);
      const h = b[('hand' + s) as BoneName]; h.W.copy(b[('fore' + s) as BoneName].W).multiply(this.euler(w));
      const f = s === 'L' ? C.fL : C.fR; T.set(x[f], x[f + 1], x[f + 2]); pole.set(sx * 0.06, 0, 1).applyQuaternion(b.hips.W); this.limb(('thigh' + s) as BoneName, ('shin' + s) as BoneName, ('foot' + s) as BoneName, T, pole, Z);
      b[('foot' + s) as BoneName].W.setFromAxisAngle(X, x[s === 'L' ? C.pL : C.pR]).premultiply(q1.setFromAxisAngle(Y, sx * 0.10));
    }
    b.hips.o.position.copy(b.hips.lp).add(a1.set(x[C.hip], x[C.hip + 1], x[C.hip + 2]).applyQuaternion(q1.copy((b.hips.o.parent as THREE.Object3D).quaternion).invert()));
    for (const n of BONES.slice(0, 17)) this.write(n);
    // face: blink, happy closed eyes, smile, brows
    if ((this.blinkT -= dt) < 0) { this.blinkT = 1.8 + Math.random() * 3.6; this.blinkK = 1; } this.blinkK = Math.max(0, this.blinkK - dt * 6.5);
    const open = sat(x[C.eye]) * (1 - Math.sin(this.blinkK * Math.PI)), shut = 1 - ramp(0.04, 0.22, open);
    for (const s of ['L', 'R']) { const e = b[('eye' + s) as BoneName], l = b[('lid' + s) as BoneName], w = b[('brow' + s) as BoneName]; e.o.scale[e.up] = Math.max(0.04, open); e.o.visible = true; l.o.scale.setScalar(Math.max(0.001, shut)); w.o.position.copy(w.lp).add(a1.set(0, x[C.brow] * 0.008, 0).applyQuaternion(b.head.Ri)); }
    const mo = b.mouth.o, sm = x[C.smile]; mo.scale.set(0.55 + sm * 0.45, 0.55 + sm * 0.45, 0.55 + sm * 0.45); mo.scale[b.mouth.up] = Math.max(0.6, sm * 1.15);
    this.physics(dt);
  }
  /** hair and scarf: one swinging point per bone, pulled by gravity and its rest direction, kept off the body */
  private physics(dt: number) {
    this.root.updateMatrixWorld(true);
    const h = Math.min(dt, 1 / 30), sc = this.root.getWorldScale(a1).x * this.size, rootQ = this.root.getWorldQuaternion(new THREE.Quaternion());
    for (const s of this.strands) {
      const b = this.b[s.bone], o = b.o, par = o.parent!, org = o.getWorldPosition(new THREE.Vector3()), pq = par.getWorldQuaternion(new THREE.Quaternion()), P = this.b[b.parent!];
      const rest = s.rest.clone().applyQuaternion(P.Ri).applyQuaternion(pq), len = s.len * sc;       // rest direction carried by the parent bone
      const goal = org.clone().addScaledVector(rest, len);
      if (!s.live || s.tip.distanceTo(org) > 1.2) { s.tip.copy(goal); s.prev.copy(goal); s.live = true; }
      const vel = s.tip.clone().sub(s.prev).multiplyScalar(Math.exp(-3.2 * h)); s.prev.copy(s.tip);
      s.tip.add(vel).addScaledVector(goal.sub(s.tip), Math.min(1, s.stiff * s.stiff * h * h * 2.2 + 0.02)); s.tip.y -= 5.5 * h * h;
      // keep hair behind the back and the scarf in front of the chest (a soft plane that leans with the body)
      a2.copy(s.tip); this.root.worldToLocal(a2); const cz = (this.b.chest.p.z + (a2.y / this.size - this.b.chest.p.y) * 0.1) * this.size, lim = cz - s.back * this.size; if (s.back > 0 ? a2.z > lim : a2.z < lim) { a2.z = lim; s.tip.copy(this.root.localToWorld(a2)); }
      const dir = s.tip.clone().sub(org).normalize(); s.tip.copy(org).addScaledVector(dir, len);
      const turn = new THREE.Quaternion().setFromUnitVectors(rest, dir);                               // world turn on top of the carried rest pose
      o.quaternion.copy(pq.clone().invert()).multiply(turn).multiply(pq).multiply(P.Ri).multiply(b.R); o.updateMatrixWorld(true);
    }
    void rootQ;
  }
  dispose() {
    this.root.traverse((o: any) => { if (o.isSkinnedMesh) o.skeleton.dispose(); });
    this.toolMesh?.geometry.dispose(); this.toolMat.dispose(); this.mats.forEach((m) => m.dispose());
    (this.label.material as THREE.SpriteMaterial).map?.dispose(); this.label.material.dispose();
  }
}
