// Shared graphics: tier-aware materials (MatCap on low, PBR with procedural maps above), shader injections
// (wind, see-through, subsurface scattering, caustics), vertex-coloured merged + quantized geometry, trim-sheet UVs,
// canvas textures, blob shadows and pooled particles.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!] as const; };

let _matcap: THREE.Texture | null = null;
/** soft "sunlit pastel" MatCap: warm top-left key, lavender underside, rosy rim glow */
export function matcap() {
  if (_matcap) return _matcap;
  const [c, g] = canvas(256, 256);
  const base = g.createLinearGradient(0, 0, 0, 256);
  base.addColorStop(0, '#ffffff'); base.addColorStop(0.55, '#f1eaf0'); base.addColorStop(1, '#a99bc4');
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  const key = g.createRadialGradient(92, 78, 4, 92, 78, 150);
  key.addColorStop(0, 'rgba(255,252,240,1)'); key.addColorStop(1, 'rgba(255,240,230,0)');
  g.fillStyle = key; g.fillRect(0, 0, 256, 256);
  const rim = g.createRadialGradient(128, 128, 96, 128, 128, 128);
  rim.addColorStop(0, 'rgba(255,225,240,0)'); rim.addColorStop(1, 'rgba(255,214,236,0.85)');
  g.fillStyle = rim; g.fillRect(0, 0, 256, 256);
  _matcap = new THREE.CanvasTexture(c);
  _matcap.colorSpace = THREE.SRGBColorSpace;
  return _matcap;
}

import { Q } from './quality';
import { BIOMES, LAGOON, POND, SHRINE, STREAM, TIDE_POOLS } from '../data/biomes';
import { maps, stripRange, type Strip, type Surface } from './textures';

/* ---------------- materials: MatCap on the low tier, physically based (PBR) on medium/high ---------------- */
/** chain a shader injection onto a material (keeps earlier injections and gives each combination its own program) */
export function inject<T extends THREE.Material>(m: T, key: string, fn: (sh: THREE.WebGLProgramParametersWithUniforms) => void): T {
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey ? m.customProgramCacheKey.bind(m) : null;
  m.onBeforeCompile = (sh, r) => { prev?.call(m, sh, r); fn(sh); };
  m.customProgramCacheKey = () => (prevKey ? prevKey() : '') + '|' + key;
  return m;
}
/** the sun (shared by lights, subsurface scattering, the volumetric shafts and the grading pass) */
export const LIGHT = { sunDir: { value: new THREE.Vector3(-0.55, 0.78, 0.18).normalize() }, caustT: { value: 0 }, day: { value: new THREE.Color(1, 1, 1) } };

/** a surface material: MatCap (low) or MeshStandard with the surface's procedural normal / roughness / AO maps */
export function pbr(kind: Surface = 'plain', opts: THREE.MeshStandardMaterialParameters & THREE.MeshMatcapMaterialParameters = {}) {
  if (!Q.pbr) { const { roughness, metalness, ...rest } = opts as any; void roughness; void metalness; return new THREE.MeshMatcapMaterial({ matcap: matcap(), vertexColors: true, ...rest }); }
  const M = Q.maps ? maps(kind) : null;
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: M ? 1 : kind === 'skin' ? 0.52 : 0.86, metalness: 0,
    ...(M ? { map: M.detail, normalMap: M.normal, normalScale: new THREE.Vector2(kind === 'foliage' ? 0.4 : 0.9, kind === 'foliage' ? 0.4 : 0.9), roughnessMap: M.orm, aoMap: M.orm, aoMapIntensity: 0.85 } : {}),
    ...opts,
  });
  if (Q.sss && (kind === 'foliage' || kind === 'skin')) subsurface(m, kind === 'skin' ? new THREE.Color(0xff8a7a) : new THREE.Color(0xfff2b8), kind === 'skin' ? 0.55 : 0.8);
  if (Q.caustics && (kind === 'ground' || kind === 'trim')) caustics(m, kind === 'ground');
  return m;
}
export const mat = (opts: THREE.MeshMatcapMaterialParameters & THREE.MeshStandardMaterialParameters = {}) => pbr('plain', opts);
/** unlit colour; on tiers with bloom, glowing (vertex-coloured) kits are pushed past 1.0 so they bloom */
export const basic = (color: number, opts: THREE.MeshBasicMaterialParameters = {}) => {
  const m = new THREE.MeshBasicMaterial({ color, ...opts });
  if (Q.bloom && opts.vertexColors) m.color.multiplyScalar(1.6);
  return m;
};

/** hair: two soft bands of light that slide along the strands as the head or the camera moves */
export function sheen<T extends THREE.Material>(m: T): T {
  if (!Q.pbr) return m;
  return inject(m, 'sheen', (sh) => {
    sh.uniforms.uSunDir = LIGHT.sunDir;
    sh.fragmentShader = 'uniform vec3 uSunDir;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', `
      { vec3 L = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz), V = normalize(-vViewPosition), H = normalize(L + V), up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        vec3 T = normalize(up - normal * dot(up, normal) + 1e-4); float a = dot(normalize(T + normal * 0.12), H), b = dot(normalize(T - normal * 0.14), H), li = 0.35 + 0.65 * clamp(dot(normal, L) * 0.6 + 0.4, 0.0, 1.0);
        outgoingLight += (vec3(1.0, 0.92, 0.84) * pow(max(0.0, 1.0 - a * a), 48.0) * 0.05 + diffuseColor.rgb * vec3(1.5, 1.1, 0.9) * pow(max(0.0, 1.0 - b * b), 14.0) * 0.34) * li; }
      #include <opaque_fragment>`);
  });
}

/** subsurface scattering (cheap): light that passes through leaves, petals and skin when the sun is behind them */
export function subsurface<T extends THREE.Material>(m: T, tintC: THREE.Color, amount: number): T {
  return inject(m, 'sss', (sh) => {
    sh.uniforms.uSunDir = LIGHT.sunDir; sh.uniforms.uSssC = { value: tintC }; sh.uniforms.uSss = { value: amount };
    sh.fragmentShader = 'uniform vec3 uSunDir; uniform vec3 uSssC; uniform float uSss;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', `
      { vec3 sv = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz); vec3 vv = normalize(-vViewPosition);
        float back = pow(clamp(dot(vv, -sv), 0.0, 1.0), 3.0), wrap = clamp(0.5 - 0.5 * dot(normal, sv), 0.0, 1.0);
        outgoingLight += diffuseColor.rgb * uSssC * (back * 0.55 + wrap * 0.18) * uSss; }
      #include <opaque_fragment>`);
  });
}
/** caustics: rippling light patterns on everything under water (pond, streams, lagoon floor, the indoor pool) */
export function caustics<T extends THREE.Material>(m: T, outdoors = false): T {
  // outdoors, dry hollows also dip below the waterline, so the ground checks where the water really is
  const f = (n: number) => n.toFixed(3), wet = !outdoors ? '1.0' : `max(${[[POND.x, POND.z, POND.r], [SHRINE.x, SHRINE.z, SHRINE.r], [LAGOON.x, LAGOON.z, LAGOON.r], ...TIDE_POOLS.map(([x, z]) => [x, z, 1.3])]
    .map(([x, z, r]) => `step(distance(vCW.xz, vec2(${f(x)}, ${f(z)})), ${f(r + 0.3)})`).reduce((a, b) => `max(${a}, ${b})`)}, step(abs(vCW.z - ${f(BIOMES.sakura.cz)} - 5.5 * sin((vCW.x - ${f(BIOMES.sakura.cx)}) * 0.16 + 0.5)), 2.6) * step(${f(STREAM.x0 - 2)}, vCW.x) * step(vCW.x, ${f(STREAM.x1 + 2)}))`;
  return inject(m, 'caustic' + (outdoors ? 'Out' : ''), (sh) => {
    sh.uniforms.uCT = LIGHT.caustT; sh.uniforms.uDay = LIGHT.day;
    sh.vertexShader = 'varying vec3 vCW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vCW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'uniform float uCT; uniform vec3 uDay; varying vec3 vCW;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', `
      { float under = smoothstep(-0.1, -0.42, vCW.y) * (1.0 - smoothstep(-2.2, -3.0, vCW.y)) * step(vCW.y, 2.0) * ${wet};
        if (under > 0.0) {
          vec2 p = vCW.xz * 1.6; float t = uCT;
          vec2 w = vec2(sin(p.y * 1.3 + t * 1.1), cos(p.x * 1.1 - t * 0.9)) * 0.6;
          float c1 = abs(sin(p.x + w.x + t * 0.7) + sin(p.y + w.y - t * 0.6)), c2 = abs(sin((p.x + p.y) * 0.8 - w.y + t * 0.5) + sin((p.x - p.y) * 0.9 + w.x - t * 0.4));
          float c = pow(clamp(1.0 - min(c1, c2) * 0.7, 0.0, 1.0), 6.0);
          outgoingLight = outgoingLight * mix(1.0, 0.78, under) + vec3(0.75, 0.97, 1.0) * uDay * c * 0.65 * under; } }
      #include <opaque_fragment>`);
  });
}

/** sky + sun for a scene on the PBR tiers (the sun casts soft shadows on high) */
export function addLights(scene: THREE.Scene, indoor = false) {
  if (!Q.pbr) return null;
  const hemi = new THREE.HemisphereLight(indoor ? 0xfff0f5 : 0xf8f4ff, indoor ? 0x8d6474 : 0x9cc79a, indoor ? 1.7 : 1.85);
  const sun = new THREE.DirectionalLight(indoor ? 0xffe0c4 : 0xfff0da, indoor ? 1.5 : 2.5);
  sun.position.copy(LIGHT.sunDir.value).multiplyScalar(40);
  if (Q.shadows) {
    sun.castShadow = true; sun.shadow.mapSize.set(Q.shadowSize, Q.shadowSize);
    const c = sun.shadow.camera; c.left = -17; c.right = 17; c.top = 17; c.bottom = -17; c.near = 1; c.far = 100;
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; sun.shadow.radius = 2.5;
  }
  scene.add(hemi, sun, sun.target);
  return { hemi, sun };
}
/** clouds: soft and bright on every tier */
export const cloudMat = () => (Q.pbr ? Object.assign(new THREE.MeshStandardMaterial({ color: 0xe9e4ee, roughness: 1, emissiveIntensity: 0.34 }), { emissive: LIGHT.day.value })   // shared colour: clouds dim with the sky
  : new THREE.MeshMatcapMaterial({ matcap: matcap(), color: 0xffffff }));

/** wind sway for grass/flowers/foliage: bends vertices by height, per-instance phase */
export function windy(m: THREE.Material, uTime: { value: number }, amount = 0.12) {
  return inject(m, 'windy' + amount.toFixed(3), (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 ip = instanceMatrix[3].xyz;
      #else
        vec3 ip = vec3(0.0);
      #endif
      float sw = sin(uTime * 1.7 + ip.x * 0.6 + ip.z * 0.45) * ${amount.toFixed(3)} * max(position.y, 0.0);
      transformed.x += sw; transformed.z += sw * 0.6;`);
  });
}

/** see-through: anything between the camera and your character dissolves into a soft pixel dither,
 *  so tree canopies, pillars and roofs never hide you. The engine updates these uniforms every frame. */
export const SEE = { uP: { value: new THREE.Vector2(-9999, -9999) }, uR: { value: 0 }, uZ: { value: 0 } };
export function seeThrough<T extends THREE.Material>(m: T): T {
  return inject(m, 'see', (sh) => {
    sh.uniforms.uSeeP = SEE.uP; sh.uniforms.uSeeR = SEE.uR; sh.uniforms.uSeeZ = SEE.uZ;
    sh.fragmentShader = 'uniform vec2 uSeeP; uniform float uSeeR; uniform float uSeeZ;\n' + sh.fragmentShader.replace('void main() {', `void main() {
      { float sd = distance(gl_FragCoord.xy, uSeeP) / max(uSeeR, 1.0);
        if (sd < 1.0 && gl_FragCoord.z < uSeeZ) { float ck = mod(floor(gl_FragCoord.x * 0.5) + floor(gl_FragCoord.y * 0.5), 2.0); if (sd < 0.55 || ck > 0.5) discard; } }`);
  });
}

/** give a geometry a flat vertex colour and normalise attributes so anything can be merged */
export function tint(geo: THREE.BufferGeometry, color: number | THREE.Color, jitter = 0) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  const col = new Float32Array(n * 3), c = new THREE.Color(color);
  for (let i = 0; i < n; i++) {
    const j = jitter ? 1 + (Math.random() - 0.5) * jitter : 1;
    col[i * 3] = c.r * j; col[i * 3 + 1] = c.g * j; col[i * 3 + 2] = c.b * j;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** tiny builder: add tinted primitives with transforms, then merge into one geometry (one draw call).
 *  A trim kit (new Kit(true)) maps every part into a strip of the trim sheet: kit.strip('planks') before adding. */
export class Kit {
  parts: THREE.BufferGeometry[] = [];
  private cur: Strip = 'plaster';
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler(); private s = new THREE.Vector3(); private p = new THREE.Vector3(); private bb = new THREE.Box3(); private sz = new THREE.Vector3();
  /** trim: map parts into the trim sheet. lamps: remember where the parts are, so real lights can sit on them */
  constructor(public trim = false, private lamps = false) {}
  private marks: [number, number, number, number, number][] = [];
  /** choose the trim-sheet strip for the parts added next */
  strip(s: Strip) { this.cur = s; return this; }
  add(geo: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx, jitter = 0) {
    const g = tint(geo, color, jitter);
    if (this.lamps) {                                 // cluster nearby glowing parts into one lamp
      const m = this.marks.find((q) => Math.hypot(q[0] - x, q[1] - y, q[2] - z) < 1.6); if (m) m[4] = Math.min(2, m[4] + 0.15); else this.marks.push([x, y, z, color, 0.7]);
    }
    if (this.trim) {                                   // remap uv into the strip, tiled along u by the part's real size
      g.computeBoundingBox(); this.bb.copy(g.boundingBox!).getSize(this.sz);
      const [v0, v1] = stripRange(this.cur), uv = g.attributes.uv as THREE.BufferAttribute, rep = Math.max(1, Math.round(Math.max(this.sz.x * sx, this.sz.z * sz, this.sz.y * sy) / 1.2));
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * rep, v0 + (v1 - v0) * Math.min(1, Math.max(0, uv.getY(i))));
    }
    this.m.compose(this.p.set(x, y, z), this.q.setFromEuler(this.e.set(rx, ry, rz)), this.s.set(sx, sy, sz));
    g.applyMatrix4(this.m);
    this.parts.push(g);
    return this;
  }
  box(w: number, h: number, d: number, c: number, x = 0, y = 0, z = 0, ry = 0) { return this.add(new THREE.BoxGeometry(w, h, d), c, x, y + h / 2, z, 0, ry); }
  cyl(rt: number, rb: number, h: number, c: number, x = 0, y = 0, z = 0, seg = 10) { return this.add(new THREE.CylinderGeometry(rt, rb, h, seg), c, x, y + h / 2, z); }
  ball(r: number, c: number, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx, det = 1) { return this.add(new THREE.IcosahedronGeometry(r, det), c, x, y, z, 0, 0, 0, sx, sy, sz); }
  build() { const g = mergeGeometries(this.parts, false)!; this.parts.forEach((p) => p.dispose()); this.parts = []; g.computeBoundingSphere(); if (this.lamps) { g.userData.lamps = this.marks; this.marks = []; } return quantize(g); }
}

/** mesh quantization: colours as normalized Uint8, normals as normalized Int8 (positions stay float for precision);
 *  roughly halves the GPU memory of every merged mesh */
export function quantize(g: THREE.BufferGeometry) {
  const c = g.attributes.color as THREE.BufferAttribute | undefined;
  if (c && c.array instanceof Float32Array) { const q = new Uint8Array(c.count * c.itemSize); for (let i = 0; i < q.length; i++) q[i] = Math.round(Math.min(1, Math.max(0, c.array[i])) * 255); g.setAttribute('color', new THREE.BufferAttribute(q, c.itemSize, true)); }
  const n = g.attributes.normal as THREE.BufferAttribute | undefined;
  if (n && n.array instanceof Float32Array) { const q = new Int8Array(n.count * 3); for (let i = 0; i < q.length; i++) q[i] = Math.round(Math.min(1, Math.max(-1, n.array[i])) * 127); g.setAttribute('normal', new THREE.BufferAttribute(q, 3, true)); }
  return g;
}

export function skyTexture(top = '#9fd9f2', mid = '#ffe3ef', bottom = '#fff6e8') {
  const [c, g] = canvas(4, 256);
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, top); gr.addColorStop(0.6, mid); gr.addColorStop(1, bottom);
  g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

let _blob: THREE.Texture | null = null;
export function blobTex() {
  if (_blob) return _blob;
  const [c, g] = canvas(64, 64);
  const r = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  r.addColorStop(0, 'rgba(40,30,60,0.42)'); r.addColorStop(1, 'rgba(40,30,60,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return (_blob = new THREE.CanvasTexture(c));
}

let _soft: THREE.Texture | null = null;
export function softDot() {
  if (_soft) return _soft;
  const [c, g] = canvas(64, 64);
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.3, 'rgba(255,255,255,0.7)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return (_soft = new THREE.CanvasTexture(c));
}
let _heart: THREE.Texture | null = null;
export function heartTex() {
  if (_heart) return _heart;
  const [c, g] = canvas(64, 64);
  g.fillStyle = '#fff'; g.font = '52px serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('♥', 32, 36);
  return (_heart = new THREE.CanvasTexture(c));
}

/** blob shadows for many movers in ONE instanced draw */
export class Shadows {
  mesh: THREE.InstancedMesh; private n = 0; private m = new THREE.Matrix4();
  constructor(max: number) {
    const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ map: blobTex(), transparent: true, depthWrite: false }), max);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
  }
  begin() { this.n = 0; }
  put(x: number, y: number, z: number, s: number) {
    if (this.n >= this.mesh.count) return;
    this.m.makeScale(s, 1, s).setPosition(x, y + 0.02, z);
    this.mesh.setMatrixAt(this.n++, this.m);
  }
  end() { for (let i = this.n; i < this.mesh.count; i++) this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0)); this.mesh.instanceMatrix.needsUpdate = true; }
}

/** pooled additive particles (sparkles, leaves, hearts): ONE draw per pool, zero allocations per frame */
export class Particles {
  points: THREE.Points; private pos: Float32Array; private col: Float32Array; private size: Float32Array;
  private vel: Float32Array; private life: Float32Array; private max: number; private next = 0; private c = new THREE.Color();
  constructor(max: number, tex: THREE.Texture, additive = true) {
    this.max = max;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3); this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3); this.life = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, scale: { value: 300 } }, transparent: true, depthWrite: false, vertexColors: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `attribute float size; varying vec3 vC; uniform float scale;
        void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D map; varying vec3 vC; void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC, 1.0) * t; if (gl_FragColor.a < 0.02) discard; }`,
    });
    this.points = new THREE.Points(g, m); this.points.frustumCulled = false; this.points.renderOrder = 5;
  }
  burst(x: number, y: number, z: number, n: number, color: number, spread = 1.6, up = 2.2, size = 0.35, life = 0.9, gravity = true) {
    this.c.set(color);
    for (let k = 0; k < n; k++) {
      const i = this.next; this.next = (this.next + 1) % this.max;
      this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
      const a = Math.random() * Math.PI * 2, r = Math.random() * spread;
      this.vel[i * 3] = Math.cos(a) * r; this.vel[i * 3 + 1] = up * (0.5 + Math.random()); this.vel[i * 3 + 2] = Math.sin(a) * r;
      if (!gravity) this.vel[i * 3 + 1] = up * (0.3 + Math.random() * 0.5);
      const j = 0.85 + Math.random() * 0.3;
      this.col[i * 3] = this.c.r * j; this.col[i * 3 + 1] = this.c.g * j; this.col[i * 3 + 2] = this.c.b * j;
      this.size[i] = size * (0.6 + Math.random() * 0.8); this.life[i] = life * (0.7 + Math.random() * 0.6) * (gravity ? 1 : -1);
    }
  }
  update(dt: number) {
    for (let i = 0; i < this.max; i++) {
      let l = this.life[i]; if (l === 0) continue;
      const grav = l > 0; l = Math.abs(l) - dt;
      if (l <= 0) { this.life[i] = 0; this.size[i] = 0; continue; }
      this.life[i] = grav ? l : -l;
      if (grav) this.vel[i * 3 + 1] -= 6 * dt; else { this.vel[i * 3] *= 0.97; this.vel[i * 3 + 2] *= 0.97; }
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (l < 0.25) this.size[i] *= 0.9;
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = true; a.color.needsUpdate = true; a.size.needsUpdate = true;
  }
}

/** soft rounded label for name plates, signs and room names */
export function labelSprite(text: string, color = '#c2416f', scale = 1, heart = true) {
  const [c, g] = canvas(512, 128), F = '"Nunito Variable", Nunito, system-ui, sans-serif';
  g.font = `800 44px ${F}`;
  const tw = Math.min(400, g.measureText(text).width), w = tw + (heart ? 92 : 56), x0 = (512 - w) / 2;
  g.shadowColor = 'rgba(58,35,48,0.28)'; g.shadowBlur = 12; g.shadowOffsetY = 4;
  g.fillStyle = 'rgba(255,250,252,0.94)'; g.beginPath(); g.roundRect(x0, 28, w, 72, 36); g.fill(); g.shadowColor = 'transparent';
  if (heart) { g.fillStyle = color; g.beginPath(); const hx = x0 + 38, hy = 66, r = 11; g.moveTo(hx, hy + 14); g.bezierCurveTo(hx - 26, hy - 2, hx - 14, hy - 22, hx, hy - 9); g.bezierCurveTo(hx + 14, hy - 22, hx + 26, hy - 2, hx, hy + 14); g.fill(); void r; }
  g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = '#3a2330'; g.fillText(text, x0 + (heart ? 62 : 28), 66, 400);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, toneMapped: false }));
  s.scale.set(2.5 * scale, 0.625 * scale, 1); s.renderOrder = 10;
  return s;
}

/** the world's water: turquoise with drifting caustic shimmer, one cheap shader. strip = a ribbon (streams). */
export function waterMaterial(uTime: { value: number }, deep = '#2fb8c9', light = '#9ef0ea', strip = false, alpha = 0.9) {
  return new THREE.ShaderMaterial({
    uniforms: { uDay: LIGHT.day, uTime, cDeep: { value: new THREE.Color(deep) }, cLight: { value: new THREE.Color(light) }, uA: { value: alpha } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vP; varying vec2 vU; void main(){ vU = uv; vec4 w = modelMatrix * vec4(position,1.0); vP = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform vec3 uDay; uniform float uTime; uniform vec3 cDeep; uniform vec3 cLight; uniform float uA; varying vec2 vP; varying vec2 vU;
      void main(){
        float d = ${strip ? 'abs(vU.y - 0.5) * 2.0' : 'length(vU - 0.5) * 2.0'};
        float s = sin(vP.x * 2.3 + uTime * 1.3) * sin(vP.y * 2.1 - uTime * 1.1) + sin((vP.x + vP.y) * 3.7 + uTime * 2.0) * 0.5;
        float s2 = sin(vP.x * 0.9 - uTime * 0.6) * sin(vP.y * 0.8 + uTime * 0.5);
        vec3 c = mix(cLight, cDeep, smoothstep(0.0, 0.9, d) * 0.6 + 0.25 + s2 * 0.08);
        c += smoothstep(0.9, 1.4, s) * 0.32;
        c = mix(c, vec3(1.0), smoothstep(0.84, 1.0, d) * 0.6);
        gl_FragColor = vec4(c * uDay, uA * (1.0 - smoothstep(0.97, 1.0, d) * 0.6));
      }`,
  });
}

let _petal: THREE.Texture | null = null;
export function petalTex() {
  if (_petal) return _petal;
  const [c, g] = canvas(64, 64);
  const r = g.createRadialGradient(28, 26, 2, 32, 32, 30);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.7, 'rgba(255,255,255,0.85)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.beginPath(); g.ellipse(32, 32, 26, 15, 0.5, 0, Math.PI * 2); g.fill();
  g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(56, 20, 7, 0, Math.PI * 2); g.fill();
  return (_petal = new THREE.CanvasTexture(c));
}

/** GPU-animated drifting particles (sakura petals, fireflies, star motes, sea sparkles): zero CPU per frame.
 *  mode 0 = falling with wind, 1 = floating, 2 = floating + twinkle */
export function driftField(n: number, uTime: { value: number }, o: { x: number; z: number; r: number; y0: number; y1: number; colors: number[]; size: number; speed?: number; wind?: number; mode: 0 | 1 | 2; tex?: THREE.Texture; additive?: boolean; spin?: boolean; opacity?: number }) {
  const seed = new Float32Array(n * 4), col = new Float32Array(n * 3), pos = new Float32Array(n * 3), c = new THREE.Color(), r = rand(Math.abs(n * 7 + Math.round(o.x * 3 + o.z)) + 11);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 4; k++) seed[i * 4 + k] = r();
    c.set(o.colors[i % o.colors.length]); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    pos[i * 3] = o.x; pos[i * 3 + 1] = o.y0; pos[i * 3 + 2] = o.z;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('seed', new THREE.BufferAttribute(seed, 4)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime, map: { value: o.tex ?? softDot() }, uC: { value: new THREE.Vector3(o.x, 0, o.z) }, uR: { value: o.r }, uY0: { value: o.y0 }, uY1: { value: o.y1 },
      uSpeed: { value: o.speed ?? 1 }, uWind: { value: o.wind ?? 0 }, uSize: { value: o.size }, uMode: { value: o.mode }, uSpin: { value: o.spin ? 1 : 0 }, uA: { value: o.opacity ?? 1 } },
    transparent: true, depthWrite: false, vertexColors: true, blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    vertexShader: `uniform float uTime, uR, uY0, uY1, uSpeed, uWind, uSize, uMode, uSpin; uniform vec3 uC; attribute vec4 seed; varying vec3 vC; varying float vA; varying float vRot;
      void main(){
        float t = uTime * uSpeed, H = uY1 - uY0, a = seed.x * 6.2831, rr = sqrt(seed.y) * uR;
        vec3 p = vec3(uC.x + cos(a) * rr, 0.0, uC.z + sin(a) * rr);
        vA = 1.0;
        if (uMode < 0.5) {
          float y = mod(seed.z * H - t * (0.55 + seed.w * 0.5), H), fall = H - y;
          p.y = uY0 + y;
          p.x += sin(t * 1.3 + seed.w * 20.0) * 0.6 + fall * uWind; p.z += cos(t * 1.1 + seed.z * 20.0) * 0.6 + fall * uWind * 0.45;
          vA = smoothstep(0.0, 0.7, y) * smoothstep(H, H - 1.0, y);
        } else {
          p.y = uY0 + seed.z * H + sin(t * 0.8 + seed.w * 30.0) * 0.45;
          p.x += sin(t * 0.37 + seed.w * 11.0) * 1.3; p.z += cos(t * 0.29 + seed.z * 13.0) * 1.3;
          if (uMode > 1.5) vA = 0.25 + 0.75 * pow(0.5 + 0.5 * sin(uTime * 2.2 + seed.w * 40.0), 3.0);
        }
        vC = color; vRot = uSpin * (t * (1.0 + seed.y * 2.0) + seed.x * 6.28);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = uSize * (0.6 + seed.y * 0.7) * 300.0 / -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform sampler2D map; uniform float uA; varying vec3 vC; varying float vA; varying float vRot;
      void main(){
        vec2 q = gl_PointCoord - 0.5; float cs = cos(vRot), sn = sin(vRot); q = vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y) + 0.5;
        vec4 t = texture2D(map, q); gl_FragColor = vec4(vC, vA * uA) * t; if (gl_FragColor.a < 0.02) discard;
      }`,
  });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = 4;
  return pts;
}

export function disposeTree(o: THREE.Object3D) {
  o.traverse((x: any) => {
    x.geometry?.dispose?.();
    const ms = Array.isArray(x.material) ? x.material : x.material ? [x.material] : [];
    ms.forEach((m: any) => { for (const k in m) if (m[k]?.isTexture && ![_matcap, _blob, _soft, _heart, _petal].includes(m[k])) m[k].dispose(); if (m.uniforms) for (const u in m.uniforms) { const v = m.uniforms[u]?.value; if (v?.isTexture && ![_matcap, _blob, _soft, _heart, _petal].includes(v)) v.dispose(); } m.dispose(); });
  });
}

export const rand = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
