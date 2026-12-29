// Zone streaming for the overworld: the terrain is split into chunks and each biome's dressing (grass, flowers,
// clouds, water, GPU petals/fireflies/motes) lives in its own group. Only the biome you stand in and its immediate
// neighbours are drawn; everything else is hidden (and frustum culled), which keeps draw calls well under 80.
import * as THREE from 'three';
import {
  BIOMES, BIOME_IDS, FOOTBRIDGES, KNOLL, LAGOON, POND, PLOT, SHRINE, SKY, STREAM, TIDE_POOLS, WATER,
  biomeAt, heightAt, landInfo, sampleTerrain, waterAt, type BiomeId,
} from '../data/biomes';
import { InstanceCuller, inView, upload } from './cull';
import { ACTIVITIES } from '../data/activities';
import { Kit, LIGHT, basic, cloudMat, driftField, inject, mat, pbr, petalTex, rand, seeThrough, softDot, waterMaterial, windy } from './gfx';
import { Q } from './quality';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { maps } from './textures';

const X0 = -84, Z0 = -98, CH = 28, NX = 6, NZ = 7, SEG = 35;
type ChunkData = { pos: Int16Array; nor: Int8Array; col: Uint8Array; uv: Uint16Array; idx: Uint32Array; hc: number; hs: number };
const CHUNKS = new Map<string, ChunkData | null>();           // CPU-side cache: rebuilding after the house is instant
const SCATTER = new Map<string, Float32Array>();

const C = new THREE.Color(), C2 = new THREE.Color();
function terrainColor(x: number, z: number, h: number, L: number, w: Record<BiomeId, number>, sum: number, out: THREE.Color) {
  out.setRGB(0, 0, 0);
  const n = 0.5 + 0.5 * Math.sin(x * 0.4 + z * 0.3) * Math.cos(z * 0.2) + (Math.sin(x * 2.1 + z * 1.7) * 0.5) * 0.15;
  for (const id of BIOME_IDS) {
    if (w[id] < 0.001) continue;
    const B = BIOMES[id];
    C.set(B.grass[0]).lerp(C2.set(B.grass[1]), THREE.MathUtils.clamp(n, 0, 1));
    out.r += C.r * w[id]; out.g += C.g * w[id]; out.b += C.b * w[id];
  }
  if (sum > 0.001) out.multiplyScalar(1 / sum); else out.set(0xd7c3a8);
  const wl = waterAt(x, z);
  if (wl !== null && h < wl + 0.35) out.lerp(C.set(w.lagoon > 0.5 ? 0xbfe9dc : 0xf3e3b5), THREE.MathUtils.smoothstep(wl + 0.35 - h, 0, 0.45));
  if (w.sakura > 0.5 && Math.sin(x * 0.9) * Math.cos(z * 0.8) > 0.55) out.lerp(C.set(0xffd1e3), 0.45);   // fallen-petal patches
  if (L < 0) out.lerp(C.set(BIOMES[biomeAt(x, z)[0]].edge), Math.min(1, -L / 2.2));
  return out;
}

function buildChunk(ix: number, iz: number): ChunkData | null {
  const key = `${ix},${iz},${Q.pbr ? 1 : 0}`;
  if (CHUNKS.has(key)) return CHUNKS.get(key)!;
  const x0 = X0 + ix * CH, z0 = Z0 + iz * CH, step = CH / SEG, G = SEG + 3;
  // skip chunks that are pure sky
  let any = false;
  for (let i = 0; i <= 6 && !any; i++) for (let j = 0; j <= 6 && !any; j++) if (landInfo(x0 + (i / 6) * CH, z0 + (j / 6) * CH).L > -9) any = true;
  if (!any) { CHUNKS.set(key, null); return null; }
  const hs = new Float32Array(G * G);
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) hs[j * G + i] = heightAt(x0 + (i - 1) * step, z0 + (j - 1) * step);
  // mesh quantization: positions as Int16 in chunk space (the mesh's position/scale restore world units), normals Int8,
  // colours Uint8, uv Uint16; light baking: valley ambient occlusion always, plus the sun on the low tier (no lights there)
  let lo = 1e9, hi = -1e9; for (const h of hs) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
  const hc = (lo + hi) / 2, hsz = Math.max(0.5, (hi - lo) / 2), half = CH / 2, sun = LIGHT.sunDir.value;
  const V = (SEG + 1) ** 2, pos = new Int16Array(V * 3), nor = new Int8Array(V * 3), col = new Uint8Array(V * 3), uv = new Uint16Array(V * 2), c = new THREE.Color(), nv = new THREE.Vector3();
  const q16 = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 32767);
  for (let j = 0; j <= SEG; j++) for (let i = 0; i <= SEG; i++) {
    const v = j * (SEG + 1) + i, x = x0 + i * step, z = z0 + j * step, gi = (j + 1) * G + (i + 1), h = hs[gi];
    pos[v * 3] = q16((x - x0 - half) / half); pos[v * 3 + 1] = q16((h - hc) / hsz); pos[v * 3 + 2] = q16((z - z0 - half) / half);
    nv.set(hs[gi - 1] - hs[gi + 1], 2 * step, hs[gi - G] - hs[gi + G]).normalize();      // shared normals: no seams between chunks
    const lambert = Math.max(0, nv.dot(sun));
    const nl = new THREE.Vector3(nv.x * half, nv.y * hsz, nv.z * half).normalize();    // pre-scaled so the mesh scale restores it
    nor[v * 3] = Math.round(nl.x * 127); nor[v * 3 + 1] = Math.round(nl.y * 127); nor[v * 3 + 2] = Math.round(nl.z * 127);
    const s = sampleTerrain(x, z);
    terrainColor(x, z, h, s.L, s.w, s.sum, c);
    // baked AO: how far this point sits below its neighbourhood (sampled on the height grid)
    let around = 0, nn = 0;
    for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) { const ii = i + 1 + di, jj = j + 1 + dj; if (ii >= 0 && jj >= 0 && ii < G && jj < G) { around += hs[jj * G + ii]; nn++; } }
    const ao = THREE.MathUtils.clamp(1 - (around / nn - h) * 1.6, 0.72, 1);
    c.multiplyScalar(Q.pbr ? ao : ao * (0.82 + lambert * 0.3));
    col[v * 3] = Math.round(Math.min(1, c.r) * 255); col[v * 3 + 1] = Math.round(Math.min(1, c.g) * 255); col[v * 3 + 2] = Math.round(Math.min(1, c.b) * 255);
    uv[v * 2] = Math.round((i / SEG) * 65535); uv[v * 2 + 1] = Math.round((j / SEG) * 65535);
  }
  const idx = new Uint32Array(SEG * SEG * 6);
  let k = 0;
  for (let j = 0; j < SEG; j++) for (let i = 0; i < SEG; i++) {
    const a = j * (SEG + 1) + i, b = a + 1, d = a + SEG + 1, e = d + 1;
    idx[k++] = a; idx[k++] = d; idx[k++] = b; idx[k++] = b; idx[k++] = d; idx[k++] = e;
  }
  const data = { pos, nor, col, uv, idx, hc, hs: hsz };
  CHUNKS.set(key, data);
  return data;
}

/** random points inside one biome (dry land, away from the given exclusions), cached by key */
function scatter(key: string, biome: BiomeId, n: number, seed: number, ok: (x: number, z: number, h: number) => boolean = () => true, minW = 0.65) {
  if (SCATTER.has(key)) return SCATTER.get(key)!;
  const B = BIOMES[biome], r = rand(seed), out: number[] = [];
  const R = biome === 'prairie' ? 30 : B.r + 2;
  for (let tries = 0; out.length < n * 3 && tries < n * 6; tries++) {
    const x = B.cx + (r() - 0.5) * 2 * R, z = B.cz + (r() - 0.5) * 2 * R;
    const { L, w } = landInfo(x, z);
    if (L < 0.8) continue;
    let sum = 0; for (const id of BIOME_IDS) sum += w[id];
    if (w[biome] / sum < minW) continue;
    const h = heightAt(x, z), wl = waterAt(x, z);
    if (wl !== null && h < wl + 0.08) continue;
    if (!ok(x, z, h)) continue;
    out.push(x, h, z);
  }
  const a = new Float32Array(out); SCATTER.set(key, a); return a;
}

/** the water shader again, now mixing in the mirrored world (rippled), more of it at grazing angles */
function mirrorShader(uTime: { value: number }, deep: string, light: string, alpha: number) {
  return {
    name: 'WaterMirror',
    uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, uTime, cDeep: { value: new THREE.Color(deep) }, cLight: { value: new THREE.Color(light) }, uA: { value: alpha }, uDay: LIGHT.day, uSunD: LIGHT.sunDir },
    vertexShader: `uniform mat4 textureMatrix; varying vec4 vR; varying vec2 vP; varying vec2 vU; varying vec3 vW;
      void main(){ vU = uv; vR = textureMatrix * vec4(position, 1.0); vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xz; vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uDay, uSunD; uniform sampler2D tDiffuse; uniform float uTime; uniform vec3 cDeep; uniform vec3 cLight; uniform float uA; varying vec4 vR; varying vec2 vP; varying vec2 vU; varying vec3 vW;
      void main(){
        float d = length(vU - 0.5) * 2.0;
        float s = sin(vP.x * 2.3 + uTime * 1.3) * sin(vP.y * 2.1 - uTime * 1.1) + sin((vP.x + vP.y) * 3.7 + uTime * 2.0) * 0.5;
        vec3 c = mix(cLight, cDeep, smoothstep(0.0, 0.9, d) * 0.6 + 0.25);
        c += smoothstep(0.9, 1.4, s) * 0.10;
        vec4 r = vR; r.xy += vec2(sin(vP.y * 3.1 + uTime * 1.6), cos(vP.x * 2.7 - uTime * 1.3)) * 0.018 * r.w;
        vec3 refl = texture2DProj(tDiffuse, r).rgb;
        float fres = 0.12 + 0.25 * pow(1.0 - clamp(normalize(cameraPosition - vW).y, 0.0, 1.0), 2.0);
        c = mix(c, refl * mix(vec3(1.0), cDeep * 1.6, 0.45), fres);
        c = mix(c, vec3(1.0), smoothstep(0.9, 1.0, d) * 0.35) * uDay;
        vec3 Nw = normalize(vec3(cos(vP.x * 5.1 + uTime * 1.9) * 0.05 + sin(vP.y * 9.0 - uTime * 2.3) * 0.04, 1.0, cos(vP.y * 4.3 - uTime * 1.6) * 0.05 + sin(vP.x * 8.0 + uTime * 2.1) * 0.04));
        c += uDay * pow(max(dot(reflect(normalize(vW - cameraPosition), Nw), uSunD), 0.0), 260.0) * 2.2;
        gl_FragColor = vec4(c, uA * (1.0 - smoothstep(0.97, 1.0, d) * 0.6));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  };
}

/* ---------- the grass field: height + density + biome for the whole world, baked once per session ---------- */
const GRID = 72, SP = 0.55, FX0 = -84, FZ0 = -98, FW = 168, FH = 182, FRES = 0.5;
let FIELD: THREE.DataTexture | null = null, FD: Uint8Array | null = null, FW_ = 0, FH_ = 0;
/** cheap height lookup from the baked field (one array read): used for occlusion rays, where exactness doesn't matter */
export function fastHeight(x: number, z: number) {
  if (!FD) grassField();
  const i = Math.floor((x - FX0) / FRES), j = Math.floor((z - FZ0) / FRES);
  if (i < 0 || j < 0 || i >= FW_ || j >= FH_) return -8;
  const o = (j * FW_ + i) * 4; return ((FD![o] << 8) | FD![o + 1]) / 65535 * 20 - 8;
}
function grassField() {
  if (FIELD) return FIELD;
  const W = Math.round(FW / FRES), Hh = Math.round(FH / FRES), d = new Uint8Array(W * Hh * 4);
  const dens: Record<BiomeId, number> = { prairie: 0.62, sakura: 0.48, azure: 0.48, cliffs: 0.42, lagoon: 0.16, amber: 0.5, frost: 0.12 };
  for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
    const x = FX0 + (i + 0.5) * FRES, z = FZ0 + (j + 0.5) * FRES, o = (j * W + i) * 4;
    const t = sampleTerrain(x, z);
    let best: BiomeId = 'prairie', bw = -1; for (const id of BIOME_IDS) if (t.w[id] > bw) { bw = t.w[id]; best = id; }
    let k = t.L < 0.8 ? 0 : dens[best];
    const wl = waterAt(x, z); if (wl !== null && t.h < wl + 0.1) k = 0;
    if (best === 'prairie' && Math.hypot(x - POND.x, z - POND.z) < POND.r + 0.5) k = 0;
    if (best === 'sakura' && (Math.abs(z - STREAM.z(x)) < 2.6 || Math.hypot(x - SHRINE.x, z - SHRINE.z) < SHRINE.r + 1)) k = 0;
    if (best === 'lagoon' && (t.h < 0.3 || Math.hypot(x - LAGOON.x, z - LAGOON.z) < LAGOON.r + 2.5)) k = 0;
    const hq = Math.round(THREE.MathUtils.clamp((t.h + 8) / 20, 0, 1) * 65535);
    d[o] = hq >> 8; d[o + 1] = hq & 255; d[o + 2] = Math.round(k * 255); d[o + 3] = BIOME_IDS.indexOf(best) * 36;
  }
  FW_ = W; FH_ = Hh; FD = d;
  FIELD = new THREE.DataTexture(d, W, Hh, THREE.RGBAFormat); FIELD.magFilter = FIELD.minFilter = THREE.NearestFilter; FIELD.needsUpdate = true;
  return FIELD;
}

interface Bob { mesh: THREE.InstancedMesh; base: { x: number; y: number; z: number; s: number; p: number }[] }

export class BiomeStreamer {
  groups = {} as Record<BiomeId, THREE.Group>;
  private chunks: THREE.Mesh[] = [];
  private clouds: Bob[] = [];
  private koi: { mesh: THREE.InstancedMesh; path: (t: number, i: number) => [number, number, number, number] }[] = [];
  private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private s3 = new THREE.Vector3(); private e = new THREE.Euler();

  constructor(private scene: THREE.Scene, private uTime: { value: number }) {
    const ground = pbr('ground');
    // meadow greens become deeper and earthier; sand, petals and moss keep their own colour
    if (Q.pbr) inject(ground, 'earth', (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      diffuseColor.rgb *= mix(vec3(0.84, 0.82, 0.82), vec3(0.62, 0.66, 0.5), smoothstep(0.0, 0.14, vColor.g - vColor.r));`); });
    if (Q.maps) { const M = maps('ground')!; for (const t of [M.detail, M.normal, M.orm]) t.repeat.set(CH / 4, CH / 4); }
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
      const d = buildChunk(ix, iz); if (!d) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(d.pos, 3, true)); g.setAttribute('normal', new THREE.BufferAttribute(d.nor, 3, true));
      g.setAttribute('color', new THREE.BufferAttribute(d.col, 3, true)); g.setAttribute('uv', new THREE.BufferAttribute(d.uv, 2, true));
      g.setIndex(new THREE.BufferAttribute(d.idx, 1)); g.computeBoundingSphere();
      const m = new THREE.Mesh(g, ground); m.userData.c = [X0 + (ix + 0.5) * CH, Z0 + (iz + 0.5) * CH];
      m.position.set(X0 + (ix + 0.5) * CH, d.hc, Z0 + (iz + 0.5) * CH); m.scale.set(CH / 2, d.hs, CH / 2); m.receiveShadow = Q.shadows;
      this.chunks.push(m); scene.add(m);
    }
    this.buildGrass(scene);
    for (const id of BIOME_IDS) { const g = new THREE.Group(); g.name = id; this.groups[id] = g; scene.add(g); }
    this.dressPrairie(); this.dressSakura(); this.dressAzure(); this.dressCliffs(); this.dressLagoon(); this.dressAmber(); this.dressFrost();
    for (const id of BIOME_IDS) this.buildClouds(id);
    this.update(0, 0, 0);
    for (const id of BIOME_IDS) BiomeStreamer.bound(this.groups[id], id);
  }
  /** particles/clouds/fish skip three's default culling (their positions move), so give them the biome's sphere */
  static bound(g: THREE.Object3D, id: BiomeId) {
    const B = BIOMES[id], sph = new THREE.Sphere(new THREE.Vector3(B.cx, id === 'cliffs' ? 4 : 1, B.cz + (id === 'cliffs' ? -10 : 0)), (id === 'prairie' ? 31 : B.r + 5) + (id === 'cliffs' ? 12 : 0));
    g.traverse((o: any) => {
      if (o.frustumCulled !== false) return;
      if (o.isInstancedMesh) o.boundingSphere = sph.clone(); else if (o.geometry) o.geometry.boundingSphere = sph.clone();
      o.frustumCulled = true;
    });
  }

  /* ---------- shared dressing helpers ---------- */
  /* ---------- procedural GPU instancing: one draw of grass that follows the camera ----------
     A baked field texture holds height (16 bit), grass density and biome for the whole world; the vertex shader
     places every tuft from gl_InstanceID + a hash, so there are no per-blade matrices and no CPU work per frame. */
  private grassMesh: THREE.Mesh | null = null; private grassC = { value: new THREE.Vector2() };
  private buildGrass(scene: THREE.Scene) {
    // a tuft: slim curved blades, dark at the root and light at the tip, lit like the ground they grow from
    const tuft = new Kit(), rg = rand(31), gp: number[] = [], gn: number[] = [], N = Q.blades;
    for (let k = 0; k < N; k++) {
      const a = k * 2.4, ox = Math.cos(a) * (0.02 + rg() * 0.16), oz = Math.sin(a) * (0.02 + rg() * 0.16), h = 0.13 + rg() * 0.15, w = 0.011 + rg() * 0.006, f = a + rg() * 2, bend = 0.05 + rg() * 0.1, px = Math.cos(f), pz = Math.sin(f);
      const at = (t: number, s: number) => { const ww = w * (1 - t * t) * s, l = bend * t * t; return [ox - pz * ww + px * l, h * t * (1 - 0.18 * t), oz + px * ww + pz * l]; };
      const S = [0, 0.4, 0.75, 1]; for (let i = 0; i < 3; i++) { const q = [at(S[i], -1), at(S[i], 1), at(S[i + 1], 1), at(S[i + 1], -1)]; for (const j of i === 2 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3]) { gp.push(...q[j]); gn.push(px * 0.25, 0.95, pz * 0.25); } }
    }
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3)); tg.setAttribute('normal', new THREE.Float32BufferAttribute(gn, 3)); tuft.add(tg, 0xffffff);
    const geo = new THREE.InstancedBufferGeometry().copy(tuft.build() as any) as THREE.InstancedBufferGeometry;
    geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Int8Array(GRID * GRID * 2), 2)); geo.instanceCount = 0; this.grassGeo = geo;
    const F = grassField(), A: THREE.Vector3[] = [], Bc: THREE.Vector3[] = [], c = new THREE.Color();
    for (const id of BIOME_IDS) { const [h, sat, l] = BIOMES[id].tuft; c.setHSL(h, sat, l); A.push(new THREE.Vector3(c.r, c.g, c.b)); c.setHSL(h + 0.03, sat, l + 0.14); Bc.push(new THREE.Vector3(c.r, c.g, c.b)); }
    const m = inject(pbr('foliage', { roughness: 0.9, side: THREE.DoubleSide }), 'gpugrass', (sh) => {
      Object.assign(sh.uniforms, { uField: { value: F }, uRect: { value: new THREE.Vector4(FX0, FZ0, FW, FH) }, uCenter: this.grassC, uGA: { value: A }, uGB: { value: Bc }, uGT: this.uTime });
      sh.vertexShader = `uniform sampler2D uField; uniform vec4 uRect; uniform vec2 uCenter; uniform vec3 uGA[${BIOME_IDS.length}]; uniform vec3 uGB[${BIOME_IDS.length}]; uniform float uGT; attribute vec2 aCell;
        float gh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        vec2 gCell; vec4 gF;
` + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        { gCell = floor(uCenter / ${SP.toFixed(2)}) + aCell;
          vec2 wp = (gCell + vec2(gh(gCell), gh(gCell + 17.3))) * ${SP.toFixed(2)};
          vec2 fuv = (wp - uRect.xy) / uRect.zw;
          gF = texture2D(uField, fuv);
          float hgt = (gF.r * 65280.0 + gF.g * 255.0) / 65535.0 * 20.0 - 8.0;
          float inside = step(0.0, fuv.x) * step(fuv.x, 1.0) * step(0.0, fuv.y) * step(fuv.y, 1.0);
          float sc = (0.7 + gh(gCell + 9.1) * 0.8) * step(gh(gCell + 5.1), gF.b) * inside;
          float a = gh(gCell + 3.7) * 6.2831, ca = cos(a), sa = sin(a);
          vec3 p = vec3(ca * transformed.x - sa * transformed.z, transformed.y, sa * transformed.x + ca * transformed.z) * sc;
          float sw = sin(uGT * 1.7 + wp.x * 0.6 + wp.y * 0.45) * 0.35 * max(position.y, 0.0) * sc;
          transformed = p + vec3(wp.x + sw, hgt, wp.y + sw * 0.6); }`).replace('#include <color_vertex>', `#include <color_vertex>
        { int bi = int(gF.a * 255.0 / 36.0 + 0.5); vec3 ga = uGA[0], gb = uGB[0];
          for (int k = 1; k < ${BIOME_IDS.length}; k++) if (k == bi) { ga = uGA[k]; gb = uGB[k]; }
          vColor.rgb = mix(ga, gb, gh(gCell + 2.3)) * mix(vec3(0.5, 0.56, 0.42), vec3(1.0, 0.99, 0.74), smoothstep(0.0, 0.2, position.y)); }`);
    });
    const mesh = new THREE.Mesh(geo, m); mesh.frustumCulled = false; mesh.renderOrder = 0;
    scene.add(mesh); this.grassMesh = mesh;
  }
  /** which grass cells the camera can see: worked out once per screen shape and put first in the buffer, so normal play
   *  draws only those; cutscenes (any camera angle) draw the whole patch */
  private grassGeo: THREE.InstancedBufferGeometry | null = null; private grassSeen = 0; private grassAll = 0; private grassKey = '';
  private sortGrass(cam: THREE.PerspectiveCamera, target: THREE.Vector3) {
    const key = `${cam.aspect.toFixed(2)}:${Math.round(cam.position.distanceTo(target))}`; if (key === this.grassKey || !this.grassGeo) return; this.grassKey = key;
    const f = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorld.clone().invert())), s = new THREE.Sphere(new THREE.Vector3(), 1), seen: number[] = [], rest: number[] = [], r = rand(77);
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      if (r() > Q.grass) continue;
      const x = i - GRID / 2, z = j - GRID / 2;
      ([-2.2, 0, 1.6].some((dy) => { s.center.set(target.x + x * SP, target.y - 0.6 + dy, target.z + z * SP); return f.intersectsSphere(s); }) ? seen : rest).push(x, z);
    }
    const a = this.grassGeo.attributes.aCell as THREE.InstancedBufferAttribute; (a.array as Int8Array).set([...seen, ...rest]); a.needsUpdate = true;
    this.grassSeen = seen.length / 2; this.grassAll = (seen.length + rest.length) / 2;
  }
  private culler = new InstanceCuller();
  /** after the camera moved: grass follows it, off-screen instances are dropped */
  view(cam: THREE.PerspectiveCamera, target: THREE.Vector3, scene: boolean, moved: boolean) {
    this.grassC.value.set(target.x, target.z);
    if (!scene) this.sortGrass(cam, target);
    if (this.grassGeo) this.grassGeo.instanceCount = scene ? this.grassAll : this.grassSeen;
    if (moved) this.culler.run();
  }
  private flowers(id: BiomeId, n: number, seed: number, cols: number[], ok?: (x: number, z: number, h: number) => boolean, glow = 0.22) {
    const fl = new Kit().cyl(0.012, 0.012, 0.22, 0x5aa86a, 0, 0, 0, 4).ball(0.06, 0xffffff, 0, 0.24, 0, 1, 0.7, 1, 0).build();
    const pts = scatter(`flower:${id}`, id, n, seed, ok), cnt = pts.length / 3;
    const mesh = new THREE.InstancedMesh(fl, windy(mat(), this.uTime, 0.25), Math.max(1, cnt)), r = rand(seed + 2), c = new THREE.Color();
    const gp: number[] = [], gc: number[] = [];
    for (let i = 0; i < cnt; i++) {
      const s = 0.8 + r() * 0.7, x = pts[i * 3], y = pts[i * 3 + 1], z = pts[i * 3 + 2], fc = cols[Math.floor(r() * cols.length)];
      this.m4.compose(this.v.set(x, y, z), this.q.identity(), this.s3.set(s, s, s));
      mesh.setMatrixAt(i, this.m4); mesh.setColorAt(i, c.set(fc));
      if (r() < glow) { gp.push(x, y + 0.3 * s, z); c.set(fc); gc.push(c.r, c.g, c.b); }
    }
    mesh.count = cnt; this.groups[id].add(mesh); if (cnt) this.culler.add(mesh, 0.4);
    if (gp.length) {
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3)); gg.setAttribute('color', new THREE.Float32BufferAttribute(gc, 3));
      this.groups[id].add(new THREE.Points(gg, new THREE.PointsMaterial({ size: 0.5, map: softDot(), vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending })));
    }
  }
  /** water: the caustic shader everywhere; on high, flat water also gets a planar-reflection twin (only the nearest
   *  one renders its mirror, at half resolution, so reflections cost one extra scene pass at most) */
  private mirrors: { mirror: Reflector; plain: THREE.Mesh; x: number; z: number; id: BiomeId }[] = [];
  water(id: BiomeId, geo: THREE.BufferGeometry, y: number, x: number, z: number, deep?: string, light?: string, strip = false, alpha = 0.9) {
    const w = new THREE.Mesh(geo, waterMaterial(this.uTime, deep, light, strip, alpha));
    if (!strip) w.rotation.x = -Math.PI / 2;
    w.position.set(x, y, z); w.renderOrder = 2; this.groups[id].add(w);
    if (Q.reflections && !strip) {
      const px = Math.round(innerWidth * Math.min(devicePixelRatio, 1.5) * Q.reflectScale), py = Math.round(innerHeight * Math.min(devicePixelRatio, 1.5) * Q.reflectScale);
      const mirror = new Reflector(geo, { textureWidth: px, textureHeight: py, clipBias: 0.01, shader: mirrorShader(this.uTime, deep ?? '#2fb8c9', light ?? '#9ef0ea', alpha) });
      const m = mirror.material as THREE.ShaderMaterial; m.transparent = true; m.depthWrite = false;
      mirror.rotation.x = -Math.PI / 2; mirror.position.set(x, y + 0.002, z); mirror.renderOrder = 2; mirror.visible = false;
      this.groups[id].add(mirror); this.mirrors.push({ mirror, plain: w, x, z, id });
    }
    return w;
  }
  private statics(id: BiomeId, k: Kit, g?: Kit) {
    if (k.parts.length) { const m = new THREE.Mesh(k.build(), seeThrough(pbr('trim'))); m.castShadow = m.receiveShadow = Q.shadows; this.groups[id].add(m); }
    if (g?.parts.length) this.groups[id].add(new THREE.Mesh(g.build(), basic(0xffffff, { vertexColors: true })));
  }
  private koiIn(id: BiomeId, n: number, path: (t: number, i: number) => [number, number, number, number]) {
    const k = new Kit().ball(0.12, 0xff8a3d, 0, 0, 0, 0.7, 0.45, 1.6).add(new THREE.ConeGeometry(0.08, 0.14, 4), 0xffffff, 0, 0, -0.22, Math.PI / 2);
    const mesh = new THREE.InstancedMesh(k.build(), mat(), n), c = new THREE.Color();
    for (let i = 0; i < n; i++) mesh.setColorAt(i, c.set([0xffffff, 0xffd2b0, 0xff9a6a][i % 3]));
    mesh.frustumCulled = false; this.groups[id].add(mesh); this.koi.push({ mesh, path });
  }

  /* ---------- the five biomes ---------- */
  private dressPrairie() {
    const clear = (x: number, z: number) => Math.hypot(x - POND.x, z - POND.z) > POND.r + 0.5;
    this.flowers('prairie', 950, 9, [0xfff07a, 0xff9ec4, 0xffffff, 0xffc94a, 0xff6fa8], (x, z) => clear(x, z) && Math.hypot(x - PLOT.x, z - PLOT.z) > 5);
    this.groups.prairie.add(driftField(70, this.uTime, { x: 0, z: 0, r: 24, y0: 0.4, y1: 3.2, colors: [0xffffff, 0xfff6d8], size: 0.16, speed: 0.6, mode: 1 }));   // dandelion fluff
    // garden lamps along the paths: they come on by themselves at dusk (the light shafts are real now, see post.ts)
    const k = new Kit(true), g = new Kit(false, true);
    for (const [x, z] of [[-1.9, 8.2], [3.4, 5.0], [8.5, 1.8], [-6.2, 7.6], [-9, -2.2], [1.8, -8.5], [-1.6, 13.4], [14.5, 2.2]]) {
      if (!clear(x, z)) continue; const y = heightAt(x, z);
      k.strip('bricks').cyl(0.15, 0.19, 0.14, 0xd8cfcf, x, y - 0.03, z, 14).strip('metal').cyl(0.03, 0.042, 1.5, 0x54434d, x, y + 0.1, z, 10).cyl(0.13, 0.09, 0.05, 0x54434d, x, y + 1.56, z, 14).add(new THREE.ConeGeometry(0.19, 0.15, 14), 0x54434d, x, y + 1.98, z).ball(0.035, 0x54434d, x, y + 2.08, z);
      for (let i = 0; i < 4; i++) k.cyl(0.009, 0.009, 0.34, 0x54434d, x + Math.cos(i * 1.571 + 0.78) * 0.12, y + 1.59, z + Math.sin(i * 1.571 + 0.78) * 0.12, 5);
      g.ball(0.085, 0xffc98a, x, y + 1.75, z, 1, 1.35, 1, 2);
    }
    this.statics('prairie', k, g);
  }

  private dressSakura() {
    const B = BIOMES.sakura, r = rand(51);
    const dry = (x: number, z: number) => Math.abs(z - STREAM.z(x)) > 2.6 && Math.hypot(x - SHRINE.x, z - SHRINE.z) > SHRINE.r + 1;
    this.flowers('sakura', 650, 17, [0xffc8dc, 0xffffff, 0xff9ec4, 0xffe0ec], dry, 0.3);
    this.groups.sakura.add(driftField(460, this.uTime, { x: B.cx, z: B.cz, r: B.r + 3, y0: 0, y1: 7.5, colors: [0xffc0d6, 0xffd8e6, 0xffa8c8, 0xfff0f5], size: 0.32, speed: 1, wind: 0.55, mode: 0, tex: petalTex(), spin: true }));
    // the koi stream (a ribbon of water following the stream curve)
    const pts: number[] = [], uvs: number[] = [], idx: number[] = [], N = 60;
    for (let i = 0; i <= N; i++) {
      const x = STREAM.x0 - 1 + ((STREAM.x1 - STREAM.x0 + 2) * i) / N, z = STREAM.z(x), dz = STREAM.z(x + 0.1) - z, l = Math.hypot(0.1, dz), nx = -dz / l, nz = 0.1 / l;
      const half = 2.15 - Math.max(0, (STREAM.x0 + 1 - x) * 0.6, (x - STREAM.x1 + 1) * 0.6);
      pts.push(x + nx * half, 0, z + nz * half, x - nx * half, 0, z - nz * half); uvs.push(i / N, 0, i / N, 1);
      if (i < N) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); sg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); sg.setIndex(idx);
    this.water('sakura', sg, WATER.stream, 0, 0, '#3cc0c8', '#b8f4ee', true, 0.82);
    this.water('sakura', new THREE.CircleGeometry(SHRINE.r + 0.3, 40), WATER.stream, SHRINE.x, SHRINE.z, '#2fb0c4', '#a8efe8');
    this.koiIn('sakura', 7, (t, i) => {
      if (i < 4) { const a = t * (0.28 + i * 0.05) + i * 1.6, rr = 1.6 + i * 0.6; return [SHRINE.x + Math.cos(a) * rr, -0.26, SHRINE.z + Math.sin(a) * rr, -a]; }
      const u = ((t * 0.03 + i * 0.31) % 1), x = STREAM.x0 + (STREAM.x1 - STREAM.x0) * u, z = STREAM.z(x) + Math.sin(t + i) * 0.4;
      return [x, -0.28, z, Math.atan2(0.2, STREAM.z(x + 0.2) - STREAM.z(x))];
    });
    // static dressing: rosy moss boulders, stone lanterns (toro), stream rim stones, the two lantern footbridges
    const k = new Kit(true), g = new Kit(false, true);
    for (let i = 0; i < 14; i++) {
      const x = B.cx + (r() - 0.5) * 34, z = B.cz + (r() - 0.5) * 34;
      if (!dry(x, z) || landInfo(x, z).L < 2 || biomeAt(x, z)[0] !== 'sakura') continue;
      const y = heightAt(x, z), s = 0.4 + r() * 0.5;
      k.add(new THREE.DodecahedronGeometry(s, 1), 0xd9b8c4, x, y + s * 0.4, z, r(), r(), 0, 1.3, 0.75, 1).add(new THREE.SphereGeometry(s * 0.9, 8, 4, 0, 6.29, 0, 1.1), 0x8fc98a, x, y + s * 0.62, z, 0, 0, 0, 1.4, 0.6, 1.1);
    }
    for (let x = STREAM.x0 + 1; x < STREAM.x1; x += 1.7) for (const side of [-1, 1]) {
      const z = STREAM.z(x) + side * (2.25 + r() * 0.3);
      if (r() < 0.55) k.add(new THREE.DodecahedronGeometry(0.16 + r() * 0.1, 0), 0xe7e0ee, x, heightAt(x, z) + 0.03, z, r(), r(), 0, 1, 0.6, 1);
    }
    const toro = (x: number, z: number) => {
      const y = heightAt(x, z);
      k.strip('bricks').box(0.5, 0.12, 0.5, 0xcfc6d6, x, y, z).cyl(0.09, 0.12, 0.7, 0xcfc6d6, x, y + 0.12, z).box(0.42, 0.34, 0.42, 0xcfc6d6, x, y + 0.82, z)
        .add(new THREE.ConeGeometry(0.42, 0.3, 4), 0xbfb6c8, x, y + 1.3, z, 0, Math.PI / 4).ball(0.07, 0xcfc6d6, x, y + 1.5, z);
      g.box(0.3, 0.22, 0.44, 0xffd9a0, x, y + 0.88, z);
    };
    [[B.cx - 9, B.cz + 8], [B.cx + 3, B.cz - 4], [B.cx + 12, B.cz + 12], [B.cx - 12, B.cz - 4], [SHRINE.x - 3, SHRINE.z + 6.2], [SHRINE.x + 3, SHRINE.z + 6.2]].forEach(([x, z]) => toro(x, z));
    for (const fb of FOOTBRIDGES) {
      const N2 = 9;
      for (let i = 0; i < N2; i++) {
        const t = (i + 0.5) / N2, z = fb.z - fb.hl! + t * fb.hl! * 2, y = fb.h0 + Math.sin(t * Math.PI) * fb.arc! - 0.08;
        k.strip('planks').box(fb.hw! * 2 + 0.1, 0.08, (fb.hl! * 2) / N2 - 0.04, 0xc98f6a, fb.x, y, z);
      }
      for (const sx of [-1, 1]) {
        for (let i = 0; i <= 4; i++) { const t = i / 4, z = fb.z - fb.hl! + t * fb.hl! * 2, y = fb.h0 + Math.sin(t * Math.PI) * fb.arc!; k.cyl(0.035, 0.035, 0.55, 0xb06a4a, fb.x + sx * (fb.hw! + 0.02), y, z); }
        k.add(new THREE.TorusGeometry(fb.hl!, 0.035, 4, 16, Math.PI), 0xd9485f, fb.x + sx * (fb.hw! + 0.02), fb.h0 + 0.5, fb.z, 0, Math.PI / 2, 0, 1, 0.42, 1);
        g.ball(0.1, 0xffc27a, fb.x + sx * (fb.hw! + 0.02), fb.h0 + 0.62, fb.z - fb.hl!, 1, 1.3, 1, 0).ball(0.1, 0xffc27a, fb.x + sx * (fb.hw! + 0.02), fb.h0 + 0.62, fb.z + fb.hl!, 1, 1.3, 1, 0);
      }
    }
    this.statics('sakura', k, g);
  }

  private dressAzure() {
    const B = BIOMES.azure, r = rand(61);
    this.flowers('azure', 300, 29, [0x9ad8ff, 0xb6a6ff, 0x7fe8ff, 0xffffff], undefined, 0.6);
    // glowing mushroom clusters (decor) + fireflies + low blue mist
    const ms = new Kit().cyl(0.025, 0.035, 0.16, 0xe8f0ff).ball(0.09, 0xffffff, 0, 0.17, 0, 1, 0.55, 1).build();
    const mp = scatter('mush:azure', 'azure', 320, 31), mc = mp.length / 3;
    const mm = new THREE.InstancedMesh(ms, basic(0xffffff), Math.max(1, mc)), c = new THREE.Color();
    for (let i = 0; i < mc; i++) {
      const s = 0.6 + r() * 1.1;
      this.m4.compose(this.v.set(mp[i * 3], mp[i * 3 + 1], mp[i * 3 + 2]), this.q.identity(), this.s3.setScalar(s));
      mm.setMatrixAt(i, this.m4); mm.setColorAt(i, c.set([0x6ff0ff, 0x9ad8ff, 0xb6a6ff, 0x7fffd4][i % 4]));
    }
    mm.count = mc; this.groups.azure.add(mm); if (mc) this.culler.add(mm, 0.4);
    this.groups.azure.add(driftField(260, this.uTime, { x: B.cx, z: B.cz, r: B.r + 1, y0: 0.4, y1: 3.6, colors: [0xbfffff, 0xfff0a0, 0x9ad8ff], size: 0.2, speed: 0.7, mode: 2, additive: true }));
    this.groups.azure.add(driftField(34, this.uTime, { x: B.cx, z: B.cz, r: B.r, y0: 0.2, y1: 1.0, colors: [0xdfefff, 0xcfe0ff], size: 6, speed: 0.15, mode: 1, opacity: 0.28 }));
    // ancient stone stairways up the knoll + mossy standing stones
    const k = new Kit(true), g = new Kit(false, true);
    for (const a of [0.4, 2.5, 4.3]) {
      for (let s = 0; s < 9; s++) {
        const d = 9.2 - s * 0.85, x = KNOLL.x + Math.cos(a) * d, z = KNOLL.z + Math.sin(a) * d, y = heightAt(x, z);
        k.strip('bricks').add(new THREE.BoxGeometry(1.5, 0.16, 0.7), 0x9aa0c4, x, y + 0.02, z, 0, -a + Math.PI / 2, 0);
      }
    }
    for (let i = 0; i < 10; i++) {
      const a = r() * 6.28, d = 6 + r() * 12, x = B.cx + Math.cos(a) * d, z = B.cz + Math.sin(a) * d;
      if (landInfo(x, z).L < 2 || biomeAt(x, z)[0] !== 'azure') continue;
      const y = heightAt(x, z), h = 0.8 + r() * 1.2;
      k.add(new THREE.BoxGeometry(0.5, h, 0.4), 0x7d84b0, x, y + h / 2 - 0.1, z, 0, r() * 3, (r() - 0.5) * 0.2).add(new THREE.SphereGeometry(0.3, 6, 3, 0, 6.29, 0, 1.2), 0x3f9a8a, x, y + h - 0.12, z, 0, 0, 0, 1, 0.5, 0.9);
      g.ball(0.05, 0x7fe8ff, x + 0.26, y + h * 0.6, z, 1, 1, 1, 0);
    }
    this.statics('azure', k, g);
  }

  private dressCliffs() {
    const B = BIOMES.cliffs, r = rand(71);
    this.flowers('cliffs', 520, 41, [0xd9c6ff, 0xfff0a0, 0xffffff, 0xf3c6ff], undefined, 0.3);
    this.groups.cliffs.add(driftField(220, this.uTime, { x: B.cx, z: B.cz - 6, r: B.r + 8, y0: 5, y1: 10, colors: [0xfff0a0, 0xe6dcff, 0xffffff], size: 0.22, speed: 0.5, mode: 2, additive: true }));
    const k = new Kit(true), g = new Kit(false, true);
    // rainbow mist bridges: soft arcs of six colours over the clifftops
    const bows = new Kit();
    for (const [x, z, a, R] of [[B.cx - 8, B.cz + 2, 0.7, 6], [B.cx + 9, B.cz - 9, 2.2, 5]]) {
      [0xff9ec4, 0xffc27a, 0xfff07a, 0x9fe0a0, 0x9ad8ff, 0xc9a6ff].forEach((col, i) => bows.add(new THREE.TorusGeometry(R - i * 0.18, 0.09, 4, 28, Math.PI), col, x, heightAt(x, z) - 0.3, z, 0, a, 0));
    }
    this.groups.cliffs.add(new THREE.Mesh(bows.build(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.45, depthWrite: false })));
    // singing wind-chimes on little posts, weathered stone pillars
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * 6.28 + 0.4, d = 9 + r() * 6, x = B.cx + Math.cos(a) * d, z = B.cz + Math.sin(a) * d;
      if (landInfo(x, z).L < 2.5) continue;
      const y = heightAt(x, z);
      k.cyl(0.05, 0.06, 1.9, 0xb98a63, x, y, z).box(0.7, 0.06, 0.06, 0xb98a63, x, y + 1.85, z);
      for (let j = 0; j < 4; j++) g.cyl(0.03, 0.03, 0.45 - j * 0.07, [0xfff0a0, 0xe6dcff, 0xffffff, 0xffd1e3][j], x - 0.27 + j * 0.18, y + 1.35 + j * 0.035, z);
    }
    for (let i = 0; i < 9; i++) {
      const x = B.cx + (r() - 0.5) * 30, z = B.cz + (r() - 0.5) * 30;
      if (landInfo(x, z).L < 2 || biomeAt(x, z)[0] !== 'cliffs') continue;
      const y = heightAt(x, z), h = 0.6 + r() * 1.8;
      k.cyl(0.32, 0.38, h, 0xd8cfe8, x, y - 0.1, z, 8).cyl(0.4, 0.4, 0.14, 0xe6dff0, x, y + h - 0.1, z, 8);
    }
    this.statics('cliffs', k, g);
  }

  private dressLagoon() {
    const B = BIOMES.lagoon, r = rand(81);
    const beach = (x: number, z: number, h: number) => h > 0.15;
    this.flowers('lagoon', 280, 47, [0xffb3c6, 0xffffff, 0xffd6e0], (x, z, h) => h > 0.25 && Math.hypot(x - LAGOON.x, z - LAGOON.z) > LAGOON.r + 2, 0.15);
    this.water('lagoon', new THREE.CircleGeometry(LAGOON.r + 0.7, 56), WATER.lagoon, LAGOON.x, LAGOON.z, '#16b3c2', '#a6f5ec', false, 0.86);
    for (const [x, z] of TIDE_POOLS) this.water('lagoon', new THREE.CircleGeometry(1.5, 18), -0.18, x, z, '#43c6cf', '#c8faf2');
    this.groups.lagoon.add(driftField(150, this.uTime, { x: LAGOON.x, z: LAGOON.z, r: LAGOON.r, y0: -0.25, y1: 0.35, colors: [0xffffff, 0xd8fff8], size: 0.2, speed: 0.4, mode: 2, additive: true }));
    // shells & starfish (instanced decor), sea-stones, palms, a beach umbrella with two towels
    const sh = new Kit().add(new THREE.ConeGeometry(0.07, 0.1, 6), 0xffffff, 0, 0.04, 0, Math.PI / 2.4).build();
    const sp = scatter('shells:lagoon', 'lagoon', 170, 53, beach), sc = sp.length / 3;
    const sm = new THREE.InstancedMesh(sh, mat(), Math.max(1, sc)), c = new THREE.Color();
    for (let i = 0; i < sc; i++) {
      this.m4.compose(this.v.set(sp[i * 3], sp[i * 3 + 1], sp[i * 3 + 2]), this.q.setFromEuler(this.e.set(0, r() * 6, 0)), this.s3.setScalar(0.8 + r() * 0.8));
      sm.setMatrixAt(i, this.m4); sm.setColorAt(i, c.set([0xffd6e0, 0xfff1e0, 0xffb3a0, 0xe8d6ff][i % 4]));
    }
    sm.count = sc; this.groups.lagoon.add(sm); if (sc) this.culler.add(sm, 0.3);
    const k = new Kit(true);
    for (let i = 0; i < 16; i++) {
      const a = r() * 6.28, d = LAGOON.r + 0.5 + r() * 3, x = LAGOON.x + Math.cos(a) * d, z = LAGOON.z + Math.sin(a) * d, s = 0.25 + r() * 0.35;
      if (ACTIVITIES.some((q) => Math.hypot(q.x - x, q.z - z) < 2.4)) continue;
      k.add(new THREE.DodecahedronGeometry(s, 1), [0xd8d2de, 0xe8d6dc, 0xc9d6dc][i % 3], x, heightAt(x, z) + s * 0.3, z, r(), r(), 0, 1.3, 0.6, 1);
    }
    const palm = (x: number, z: number, lean: number) => {
      const y = heightAt(x, z);
      for (let s = 0; s < 6; s++) k.add(new THREE.CylinderGeometry(0.11 - s * 0.008, 0.13 - s * 0.008, 0.5, 7), 0xc9a27e, x + Math.sin(lean) * s * 0.12, y + s * 0.46 + 0.25, z, 0, 0, -lean * 0.4);
      const tx = x + Math.sin(lean) * 0.75, ty = y + 2.9;
      for (let l = 0; l < 6; l++) { const a = (l / 6) * 6.28; k.add(new THREE.SphereGeometry(0.9, 6, 3, 0, 1.2, 0, 3.14), 0x7fcf8a, tx + Math.cos(a) * 0.5, ty - 0.1, z + Math.sin(a) * 0.5, 0.4, -a, 0.3, 1, 0.25, 0.8); }
      k.ball(0.12, 0x8a5a3c, tx + 0.1, ty - 0.2, z + 0.05).ball(0.12, 0x8a5a3c, tx - 0.1, ty - 0.22, z - 0.06);
    };
    palm(B.cx - 14, B.cz - 6, 0.5); palm(B.cx + 13, B.cz - 3, -0.4); palm(B.cx - 10, B.cz + 14, 0.3); palm(B.cx + 15, B.cz + 10, -0.6);
    const ux = B.cx + 7, uz = B.cz - 12, uy = heightAt(ux, uz);
    k.cyl(0.04, 0.04, 2.1, 0xffffff, ux, uy, uz).add(new THREE.ConeGeometry(1.4, 0.55, 8), 0xff9ec4, ux, uy + 2.1, uz)
      .box(0.8, 0.03, 1.6, 0xfff1f6, ux - 0.6, heightAt(ux - 0.6, uz + 1) + 0.02, uz + 1).box(0.8, 0.03, 1.6, 0x9ad8ff, ux + 0.6, heightAt(ux + 0.6, uz + 1) + 0.02, uz + 1);
    this.statics('lagoon', k);
  }

  private dressAmber() {
    const B = BIOMES.amber, r = rand(121), k = new Kit(true);
    this.flowers('amber', 420, 61, [0xff9a4a, 0xffc94a, 0xd9542f, 0xfff0c8], undefined, 0.1);
    this.groups.amber.add(driftField(160, this.uTime, { x: B.cx, z: B.cz, r: B.r, y0: 0.4, y1: 6, colors: [0xe8722f, 0xf2b040, 0xc9482c], size: 0.26, speed: 0.7, mode: 0, map: petalTex() } as any));
    for (let i = 0; i < 12; i++) {                              // mossy logs and stones
      const x = B.cx + (r() - 0.5) * 28, z = B.cz + (r() - 0.5) * 28; if (landInfo(x, z).L < 2 || biomeAt(x, z)[0] !== 'amber') continue;
      const y = heightAt(x, z);
      if (i % 3) k.add(new THREE.DodecahedronGeometry(0.3 + r() * 0.3, 1), 0xb8a894, x, y + 0.12, z, r(), r(), 0, 1.3, 0.7, 1);
      else k.add(new THREE.CylinderGeometry(0.2, 0.24, 1.7, 9), 0x8a5f42, x, y + 0.18, z, 0, r() * 6, Math.PI / 2);
    }
    this.statics('amber', k);
  }

  private dressFrost() {
    const B = BIOMES.frost, r = rand(131), k = new Kit(true), g = new Kit(false, true);
    this.groups.frost.add(driftField(260, this.uTime, { x: B.cx, z: B.cz, r: B.r + 2, y0: 0.3, y1: 7, colors: [0xffffff, 0xeaf4ff], size: 0.17, speed: 0.8, mode: 0 } as any));
    for (let i = 0; i < 16; i++) {                              // drifts and small ice spires
      const x = B.cx + (r() - 0.5) * 30, z = B.cz + (r() - 0.5) * 30; if (landInfo(x, z).L < 2 || biomeAt(x, z)[0] !== 'frost') continue;
      const y = heightAt(x, z);
      if (i % 4) k.ball(0.7 + r() * 0.7, 0xf6fbff, x, y - 0.05, z, 1.4, 0.32, 1.1, 2);
      else g.add(new THREE.OctahedronGeometry(0.3, 0), 0xbfe4ff, x, y + 0.45, z, 0, r() * 3, 0.15, 0.7, 2.2, 0.7);
    }
    this.statics('frost', k, g);
  }

  /** cloud sea: puffs along each biome's shore, below the cliffs */
  private buildClouds(id: BiomeId) {
    const B = BIOMES[id], r = rand(91 + id.length * 13), base: Bob['base'] = [];
    const N = id === 'prairie' ? 150 : 96, R0 = id === 'prairie' ? 20 : B.r - 4;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2 + r() * 0.05, dx = Math.cos(a), dz = Math.sin(a);
      let d = R0;
      while (d < R0 + 22 && landInfo(B.cx + dx * d, B.cz + dz * d).L > -0.5) d += 0.7;
      if (d >= R0 + 22) continue;
      const far = d + 0.5 + r() * 6, x = B.cx + dx * far, z = B.cz + dz * far;
      if (landInfo(x, z).L > -1.5) continue;                       // a land bridge continues here
      // keep every cloud under the line of sight from the fixed camera to any land behind it
      const s = 1.6 + r() * 2.6; let y = (id === 'cliffs' ? 1.5 : -2.6) + r() * 2.2;
      for (let k = 1; k <= 16; k += 1.5) for (const o of [-s, 0, s]) { const lx = x - k + o * 0.7, lz = z - k - o * 0.7; if (landInfo(lx, lz).L > -0.3) y = Math.min(y, heightAt(lx, lz) + k * 1.286 - s * 1.7); }
      base.push({ x, y, z, s, p: r() * 6 });
    }
    if (id === 'cliffs') for (let i = 0; i < 22; i++) { const a = (i / 22) * 6.28; base.push({ x: SKY.x + Math.cos(a) * (SKY.r + 2 + r() * 3), y: 1 + r() * 2.5, z: SKY.z + Math.sin(a) * (SKY.r + 2 + r() * 3), s: 1.5 + r() * 2, p: r() * 6 }); }
    const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, Q.tier === 'low' ? 1 : 2), cloudMat(), Math.max(1, base.length));
    mesh.frustumCulled = false; this.groups[id].add(mesh); this.clouds.push({ mesh, base });
  }

  /** stream: show the biome you stand in + neighbours within reach; animate only what is visible */
  update(px: number, pz: number, t: number) {
    if (this.mirrors.length) {                     // only the nearest visible water mirrors the world
      let best = -1, bd = 26;
      this.mirrors.forEach((m, i) => { const d = Math.hypot(px - m.x, pz - m.z); if (this.groups[m.id].visible && d < bd) { bd = d; best = i; } });
      this.mirrors.forEach((m, i) => { m.mirror.visible = i === best; m.plain.visible = i !== best; });
    }
    for (const id of BIOME_IDS) {
      const B = BIOMES[id], d = Math.hypot(px - B.cx, pz - B.cz) - (id === 'prairie' ? 27 : B.r + (id === 'cliffs' ? 12 : 0));
      this.groups[id].visible = d < 26;
    }
    for (const c of this.chunks) c.visible = Math.hypot(px - c.userData.c[0], pz - c.userData.c[1]) < 52;
    for (const c of this.clouds) {
      if (!c.mesh.parent?.visible) continue;
      let n = 0;
      for (let i = 0; i < c.base.length; i++) {
        const b = c.base[i]; if (!inView(b.x, b.y, b.z, b.s * 1.3 + 0.5)) continue;
        this.m4.compose(this.v.set(b.x + Math.sin(t * 0.1 + b.p) * 0.4, b.y + Math.sin(t * 0.35 + b.p) * 0.25, b.z), this.q.identity(), this.s3.set(b.s * 1.25, b.s * 0.75, b.s));
        c.mesh.setMatrixAt(n++, this.m4);
      }
      upload(c.mesh, n);
    }
    for (const k of this.koi) {
      if (!k.mesh.parent?.visible) continue;
      for (let i = 0; i < k.mesh.count; i++) { const [x, y, z, yaw] = k.path(t, i); this.m4.compose(this.v.set(x, y, z), this.q.setFromEuler(this.e.set(0, yaw, 0)), this.s3.setScalar(1)); k.mesh.setMatrixAt(i, this.m4); }
      k.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
