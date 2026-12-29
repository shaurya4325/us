// The main screen's art: a small diorama built from the game's own trees, house parts, characters and daylight, drawn
// once into transparent sprites so the phone only has to slide pictures around. Run by tools/shoot-title.mjs.
import * as THREE from 'three';
import { Kit, LIGHT, addLights, basic, cloudMat, pbr, rand, waterMaterial } from '../src/world/gfx';
import { KINDS, boulder, type NodeKindId } from '../src/world/nodes';
import { Q, chooseTier, setTierPref } from '../src/world/quality';
import { applyDay, skyEnvironment, tickDay, SKY } from '../src/world/daylight';
import { loadScans } from '../src/world/textures';
import { Character, loadCharacters } from '../src/world/rig';

let GLOW = 0.16;
const YAW = 0.6, PITCH = 0.4, SS = 2;   // SS: drawn at twice the size, then scaled down for smooth edges
const PHASE = { day: 0.3, dusk: 0.655, night: 0.86 } as const;
export type Phase = keyof typeof PHASE;
const shade = (o: THREE.Object3D) => { o.traverse((m) => { m.castShadow = true; m.receiveShadow = true; }); return o; };
const mesh = (g: THREE.BufferGeometry, m: THREE.Material, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; return o; };
const edge = (a: number, r: number, seed: number) => r * (1 + 0.055 * Math.sin(3 * a + seed) + 0.04 * Math.sin(5 * a + seed * 2.1) + 0.02 * Math.sin(9 * a + seed));
const bump = (x: number, z: number) => 0.05 * Math.sin(x * 0.9 + 1) * Math.cos(z * 0.8);

/** a floating island: a soft grass cap over a tapering rock underside */
function island(r: number, depth: number, seed: number, grass: [number, number], soil: number, rock: number) {
  const G = new THREE.Group(), N = 128, build = (rows: { k: number; y: number; c: THREE.Color; n?: number }[]) => {
    const pos: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [], c = new THREE.Color(), t = rand(seed * 77 + 3);
    rows.forEach((w, j) => { for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2, wob = w.n ? 1 + w.n * (Math.sin(a * 7 + j * 1.3 + seed) * 0.5 + Math.sin(a * 13 - j * 2.1) * 0.35 + Math.sin(a * 4 + j) * 0.4) : 1, R = edge(a, r, seed) * w.k * wob, x = Math.cos(a) * R, z = Math.sin(a) * R;
      const y = w.y + (w.n ? Math.sin(a * 5 + j * 0.8 + seed) * w.n * 1.3 * Math.min(1, w.k * 3) : w.k < 0.97 ? bump(x, z) : 0); pos.push(x, y, z); uv.push(x * 0.3 + (w.n ? y * 0.2 : 0), w.n ? y * 0.3 + a : z * 0.3);
      c.copy(w.c); if (!w.n) c.lerp(new THREE.Color(grass[1]), 0.5 + 0.5 * Math.sin(x * 0.8 + seed) * Math.cos(z * 0.7)); c.multiplyScalar(0.94 + t() * 0.1); col.push(c.r, c.g, c.b);
    } });
    for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < N; i++) { const p = j * (N + 1) + i, q = p + N + 1; idx.push(p, p + 1, q, q, p + 1, q + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
  };
  const g0 = new THREE.Color(grass[0]), rows = []; for (let i = 0; i <= 14; i++) rows.push({ k: Math.max(0.002, i / 14 * 0.97), y: 0, c: g0 });
  rows.push({ k: 1.0, y: -0.07, c: g0 }, { k: 1.015, y: -0.2, c: g0 }, { k: 1.0, y: -0.36, c: g0 }, { k: 0.95, y: -0.42, c: g0 });
  G.add(mesh(build(rows), pbr('ground', { side: THREE.DoubleSide })));
  const s = new THREE.Color(soil), k = new THREE.Color(rock), under = [{ k: 0.965, y: -0.3, c: s, n: 0.012 }, { k: 0.95, y: -0.62, c: s, n: 0.02 }];
  for (let i = 1; i <= 9; i++) { const t = i / 9; under.push({ k: 0.95 * Math.pow(1 - t, 0.62) + 0.004, y: -0.62 - depth * Math.pow(t, 1.15), c: s.clone().lerp(k, Math.min(1, t * 1.6)), n: 0.075 }); }
  G.add(mesh(build(under), pbr('stone', { side: THREE.DoubleSide })));
  return G;
}
function node(kind: NodeKindId, x: number, z: number, s: number, tone = 0, rot = 0) {
  const G = new THREE.Group();
  for (const p of KINDS[kind].parts) { if (p.stump) continue;
    const c = p.palette ? p.palette[tone % p.palette.length] : 0xffffff, m = p.glow ? basic(c, { vertexColors: true }) : pbr(p.wind ? 'foliage' : KINDS[kind].tree ? 'bark' : 'plain', { color: c, ...(p.wind ? { side: THREE.DoubleSide } : {}) });
    if (p.wind && !p.glow) { const f = m as THREE.MeshStandardMaterial; f.color.multiplyScalar(1.5); f.emissive.set(c); f.emissiveIntensity = GLOW; }   // storybook leaves: brighter than the game's
    G.add(mesh(p.geo(), m, !p.glow)); }
  G.position.set(x, bump(x, z), z); G.scale.setScalar(s); G.rotation.y = rot; return G;
}
/** grass blades and flowers, kept off the paths */
function meadow(r: number, seed: number, blades: number, flowers: number, blade: number, free: (x: number, z: number) => boolean) {
  const q = rand(seed), k = new Kit(), f = new Kit(), at = () => { for (;;) { const a = q() * 6.283, d = Math.sqrt(q()) * 0.95, R = edge(a, r, seed) * d, x = Math.cos(a) * R, z = Math.sin(a) * R; if (free(x, z)) return [x, z]; } };
  const c = new THREE.Color();
  for (let i = 0; i < blades; i++) { const [x, z] = at(); for (let j = 0; j < 3; j++) { const h = 0.12 + q() * 0.14; c.set(blade).offsetHSL((q() - 0.5) * 0.03, 0, (q() - 0.4) * 0.1); k.add(new THREE.ConeGeometry(0.018, h, 3), c.getHex(), x + (q() - 0.5) * 0.12, bump(x, z) + h / 2, z + (q() - 0.5) * 0.12, (q() - 0.5) * 0.7, q() * 3, (q() - 0.5) * 0.7); } }
  for (let i = 0; i < flowers; i++) { const [x, z] = at(), h = 0.13 + q() * 0.1, y = bump(x, z); f.cyl(0.01, 0.012, h, 0x5aa86a, x, y, z, 4).ball(0.055, [0xfff07a, 0xff9ec4, 0xffffff, 0xff6fa8][i % 4], x, y + h, z, 1, 0.65, 1, 1); }
  const G = new THREE.Group(); G.add(mesh(k.build(), pbr('plain', { side: THREE.DoubleSide }), false)); if (flowers) G.add(mesh(f.build(), pbr('plain'), false)); return G;
}

const HOUSE = { x: 1.75, z: -1.35, w: 3.3, d: 3.0, h: 2.0 }, PONDT = { x: -2.9, z: 2.2, r: 1.75 }, TREE = { x: -3.6, z: -1.6 }, PAIR = { x: 0.75, z: 3.55 };
const LAMPS: [number, number][] = [[3.1, 2.9], [-0.55, -0.35]];
const path = (z: number) => HOUSE.x - 0.55 + Math.sin(z * 0.9) * 0.45;

function cottage() {
  const { x, z, w, d, h } = HOUSE, y = 0.12, k = new Kit(true), W = new Kit(), g = new Kit(false, true), f = z + d / 2, G = new THREE.Group(), rise = 1.35, over = 0.36, half = w / 2 + over, slope = Math.atan2(rise, w / 2), len = half / Math.cos(slope);
  k.strip('bricks').box(w + 0.24, 0.34, d + 0.24, 0xe9dcdf, x, -0.06, z);
  W.box(w, h, d, 0xfff0e8, x, y, z);
  const tri = new THREE.Shape(); tri.moveTo(-w / 2, 0); tri.lineTo(w / 2, 0); tri.lineTo(0, rise); tri.closePath(); const gb = new THREE.ExtrudeGeometry(tri, { depth: d, bevelEnabled: false }); W.add(gb, 0xffdfe6, x, y + h, z - d / 2);
  for (const s of [-1, 1]) { k.strip('tiles').add(new THREE.BoxGeometry(len, 0.13, d + 0.75), 0xf58bb0, x + (s * half) / 2, y + h + rise - (Math.tan(slope) * half) / 2 + 0.1, z, 0, 0, -s * slope);
    W.add(new THREE.BoxGeometry(len, 0.2, 0.1), 0xffffff, x + (s * half) / 2, y + h + rise - (Math.tan(slope) * half) / 2 + 0.06, f + 0.4, 0, 0, -s * slope); }
  k.strip('bricks').box(0.42, 1.3, 0.42, 0xe3c3c0, x + 0.85, y + h + 0.45, z - 0.55).box(0.54, 0.12, 0.54, 0xfff1f1, x + 0.85, y + h + 1.72, z - 0.55);
  // corner posts, door, awning, steps
  for (const sx of [-1, 1]) k.strip('planks').box(0.13, h, 0.13, 0xc99a7a, x + (sx * w) / 2, y, f);
  const dx = x - 0.55; W.box(0.98, 1.5, 0.1, 0xffffff, dx, y, f + 0.02); k.strip('planks').box(0.78, 1.38, 0.14, 0xa86f55, dx, y, f + 0.05).strip('metal').ball(0.05, 0xffd27a, dx + 0.26, y + 0.66, f + 0.15);
  k.strip('bricks').box(1.2, 0.14, 0.5, 0xe9dcdf, dx, 0.02, f + 0.32);
  g.ball(0.1, 0xffd9a0, dx + 0.68, y + 1.32, f + 0.16, 1, 1.25, 1, 2);
  const win = (wx: number, wy: number, s = 1) => { g.box(0.72 * s, 0.72 * s, 0.04, 0xffe7a6, wx, wy, f + 0.03); W.box(0.88 * s, 0.09, 0.12, 0xffffff, wx, wy + 0.72 * s, f + 0.03).box(0.88 * s, 0.09, 0.14, 0xfff6f4, wx, wy - 0.08, f + 0.03).box(0.08, 0.74 * s, 0.1, 0xfff6f4, wx - 0.4 * s, wy, f + 0.03).box(0.08, 0.74 * s, 0.1, 0xfff6f4, wx + 0.4 * s, wy, f + 0.03).box(0.045, 0.72 * s, 0.08, 0xfff6f4, wx, wy, f + 0.05).box(0.72 * s, 0.045, 0.08, 0xfff6f4, wx, wy + 0.34 * s, f + 0.05); };
  win(x + 0.85, y + 0.72); win(x, y + h + 0.32, 0.62);
  k.strip('planks').box(0.94, 0.17, 0.22, 0xc99a7a, x + 0.85, y + 0.44, f + 0.13); for (let i = 0; i < 8; i++) W.ball(0.1, [0xff7db5, 0xffffff, 0xffd86a, 0x86c97a][i % 4], x + 0.48 + i * 0.106, y + 0.66 + (i % 2) * 0.05, f + 0.15);
  // the side you can see
  const r = x + w / 2; g.box(0.04, 0.72, 0.72, 0xffe7a6, r + 0.03, y + 0.72, z + 0.1); W.box(0.12, 0.09, 0.88, 0xffffff, r + 0.03, y + 1.44, z + 0.1).box(0.14, 0.09, 0.88, 0xfff6f4, r + 0.03, y + 0.64, z + 0.1).box(0.1, 0.74, 0.08, 0xfff6f4, r + 0.03, y + 0.72, z - 0.3).box(0.1, 0.74, 0.08, 0xfff6f4, r + 0.03, y + 0.72, z + 0.5).box(0.08, 0.72, 0.045, 0xfff6f4, r + 0.05, y + 0.72, z + 0.1);
  // lamps, and a string of lights from the eaves to the near post
  const m = new Kit(true); for (const [lx, lz] of LAMPS) { m.strip('bricks').cyl(0.15, 0.19, 0.14, 0xd8cfcf, lx, 0, lz, 14).strip('metal').cyl(0.035, 0.05, 1.7, 0x54434d, lx, 0.1, lz, 10).cyl(0.17, 0.11, 0.06, 0x54434d, lx, 1.8, lz, 14).add(new THREE.ConeGeometry(0.25, 0.18, 14), 0x54434d, lx, 2.3, lz); g.ball(0.13, 0xffd9a0, lx, 2.03, lz, 1, 1.3, 1, 2); }
  const A = new THREE.Vector3(x + w / 2 + 0.2, y + h - 0.05, f + 0.3), B = new THREE.Vector3(LAMPS[0][0], 2.25, LAMPS[0][1]);
  for (let i = 0; i <= 40; i++) { const t = i / 40, p = A.clone().lerp(B, t); p.y -= Math.sin(t * Math.PI) * 0.42; m.ball(0.014, 0x54434d, p.x, p.y, p.z, 1, 1, 1, 0); if (i % 6 === 3) g.ball(0.062, [0xffd9a0, 0xffb7d0, 0xfff0b0][i % 3], p.x, p.y - 0.08, p.z, 1, 1.2, 1, 1); }
  G.add(mesh(k.build(), pbr('trim')), mesh(W.build(), pbr('plain')), mesh(m.build(), pbr('trim')), mesh(g.build(), basic(0xffffff, { vertexColors: true }), false)); return G;
}
function pond() {
  const { x, z, r } = PONDT, G = new THREE.Group(), k = new Kit(), q = rand(9), t = { value: 2.2 }, w = new THREE.Mesh(new THREE.CircleGeometry(r, 48), waterMaterial(t, '#4fd0dc', '#b8fbf4', false, 0.96)); w.material.uniforms.uDay = { value: LIGHT.day.value.clone().lerp(new THREE.Color(0xffffff), 0.45) }; w.rotation.x = -Math.PI / 2; w.position.set(x, 0.075, z); G.add(w);
  for (let i = 0; i < 27; i++) { const a = (i / 27) * 6.283 + q() * 0.08, s = 0.14 + q() * 0.09; k.add(boulder(s, i + 3), [0xf0dfe2, 0xe3d3dc, 0xf7e9e6][i % 3], x + Math.cos(a) * (r + 0.06), 0.06, z + Math.sin(a) * (r + 0.06), 0, q() * 3, 0, 1.15, 0.8, 1); }
  for (const [px, pz, s] of [[-0.7, 0.3, 0.27], [-0.2, 0.75, 0.2], [0.7, -0.5, 0.24], [0.45, 0.6, 0.17]]) { k.add(new THREE.CylinderGeometry(s, s, 0.02, 18, 1, false, 0.3, 5.7), 0x79c281, x + px, 0.1, z + pz); if (s > 0.22) k.ball(0.075, 0xff9ec4, x + px + 0.04, 0.16, z + pz, 1, 0.8, 1, 1).ball(0.04, 0xfff0b0, x + px + 0.04, 0.2, z + pz); }
  G.add(mesh(k.build(), pbr('plain'))); return G;
}
function home() {
  const G = new THREE.Group(), stones = new Kit(), q = rand(21);
  G.add(island(6.1, 4.3, 2, [0x86cf8c, 0xa6e39f], 0xf2d9bd, 0xc4abd0), cottage(), pond());
  for (let z = HOUSE.z + HOUSE.d / 2 + 0.75; z < 5.3; z += 0.62) stones.add(new THREE.CylinderGeometry(0.27, 0.3, 0.09, 9), [0xf6ebe2, 0xeadcd6][Math.round(q())], path(z), 0.05, z, 0, q() * 3, 0, 1.15, 1, 0.9);
  G.add(mesh(stones.build(), pbr('stone')));
  for (const [k, x, z, s, t, r] of [['birch', 4.6, -2.7, 1.5, 0, 0], ['cherry', 0.1, -4.4, 1.75, 1, 2], ['birch', 2.6, -4.3, 1.55, 2, 1], ['cherry', 4.9, 0.6, 1.05, 2, 4], ['rock', -4.8, 0.7, 0.75, 0, 0], ['rock', 4.75, 2.3, 0.5, 0, 2], ['silkbush', 3.75, 0.55, 1.0, 1, 0], ['silkbush', -0.35, 0.55, 0.8, 0, 2], ['nectar', -1.9, 4.55, 0.95, 0, 1], ['nectar', -0.4, 5.4, 0.8, 1, 0]] as [NodeKindId, number, number, number, number, number][]) G.add(node(k, x, z, s, t, r));
  G.add(meadow(6.1, 2, 620, 120, 0x6fc27a, (x, z) => Math.hypot(x - PONDT.x, z - PONDT.z) > PONDT.r + 0.25 && !(Math.abs(x - HOUSE.x) < 1.9 && Math.abs(z - HOUSE.z) < 1.8) && !(z > 0 && Math.abs(x - path(z)) < 0.42)));
  return G;
}
const mini: Record<string, () => THREE.Group> = {
  azure: () => { const G = new THREE.Group().add(island(2.5, 2.6, 5, [0x6f9aec, 0x86d8ea], 0xb0aee0, 0x8f8cc8)); for (const [k, x, z, s, t] of [['azure', -0.7, -0.6, 1.05, 0], ['azure', 0.75, -0.9, 1.2, 1], ['azure', 1.4, 0.4, 0.8, 2], ['mushroom', -0.4, 1.1, 1.3, 0], ['mushroom', 0.8, 1.2, 0.9, 2], ['moonrock', -1.6, 0.4, 0.6, 0]] as [NodeKindId, number, number, number, number][]) G.add(node(k, x, z, s, t, x)); return G.add(meadow(2.5, 5, 90, 0, 0x5f9fd0, () => true)); },
  frost: () => { const G = new THREE.Group().add(island(2.4, 2.3, 8, [0xf4f9ff, 0xdde9f6], 0xc3d2e4, 0x93a5c0)); for (const [k, x, z, s, t] of [['pine', -0.8, -0.5, 1.15, 2], ['pine', 0.7, -0.9, 1.35, 1], ['pine', 1.35, 0.5, 0.85, 3], ['icespire', -0.3, 1.1, 0.85, 0], ['frostbush', 0.7, 1.3, 0.9, 0]] as [NodeKindId, number, number, number, number][]) G.add(node(k, x, z, s, t, x)); return G; },
  amber: () => { const G = new THREE.Group().add(island(2.3, 2.5, 11, [0xdcae62, 0xe59a5c], 0xe8c09c, 0xc09a9c)); for (const [k, x, z, s, t] of [['maple', -0.6, -0.5, 1.15, 0], ['maple', 0.95, -0.5, 0.95, 2], ['pumpkin', 0.2, 1.1, 1.2, 0], ['pumpkin', 0.85, 0.95, 0.8, 0], ['amberrock', -1.4, 0.7, 0.65, 0]] as [NodeKindId, number, number, number, number][]) G.add(node(k, x, z, s, t, x)); return G.add(meadow(2.3, 11, 70, 0, 0xc98a45, () => true)); },
};
const puff = (spec: number[][]) => () => { const G = new THREE.Group(), k = new Kit(); for (const [x, y, r] of spec) k.ball(r, 0xffffff, x * Math.cos(YAW), y, -x * Math.sin(YAW), 1, 0.86, 1, 4); const m = mesh(k.build(), cloudMat(), false); m.receiveShadow = false; return G.add(m); };
const clouds: Record<string, () => THREE.Group> = {
  cloudA: puff([[-2.7, -0.1, 0.42], [-2.1, 0.06, 0.66], [-1.35, 0.42, 0.72], [-1.2, 0, 0.8], [-0.55, 0.9, 0.86], [0.2, 0.6, 1.05], [0.95, 0.72, 0.7], [-0.1, 0, 0.95], [1.3, 0.12, 0.86], [2.0, 0.2, 0.58], [2.45, -0.08, 0.5], [3.0, -0.18, 0.32]]),
  cloudB: puff([[-1.6, -0.06, 0.34], [-1.1, 0.06, 0.5], [-0.5, 0.36, 0.6], [-0.3, 0, 0.6], [0.3, 0.3, 0.56], [0.6, 0, 0.55], [1.15, 0.04, 0.42], [1.6, -0.08, 0.26]]),
};

/** draw every sprite for one time of day: { name: { url, box } }, box = where it sits inside the home picture (0..1) */
export async function draw(phase: Phase) {
  setTierPref('high'); chooseTier(); Q.caustics = false; Q.reflections = false;
  await Promise.all([loadScans(), loadCharacters()]);
  (window as any).__tod = PHASE[phase]; tickDay();
  const W = 1360, H = 1120, r = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: true }); r.setSize(W * SS, H * SS, false); r.setClearColor(0, 0);
  r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = phase === 'night' ? 1.5 : 1.22; GLOW = phase === 'night' ? 0.05 : phase === 'dusk' ? 0.12 : 0.18;
  const S = new THREE.Scene(); S.userData.light = addLights(S); S.environment = skyEnvironment(r).texture; applyDay(S, false);
  const sun = S.userData.light.sun as THREE.DirectionalLight; sun.position.copy(LIGHT.sunDir.value).multiplyScalar(40); Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9 }); sun.shadow.camera.updateProjectionMatrix(); sun.shadow.radius = 5;
  if (SKY.night > 0.3 || phase === 'dusk') for (const [x, y, z, i] of [[LAMPS[0][0], 2.0, LAMPS[0][1], 9], [LAMPS[1][0] - 0.3, 2.0, LAMPS[1][1], 6], [HOUSE.x + 0.85, 1.2, HOUSE.z + 2.9, 2.2], [HOUSE.x + 2.9, 1.0, HOUSE.z, 2]]) { const l = new THREE.PointLight(0xffc27a, i * (phase === 'dusk' ? 0.5 : 1.25), 7.5, 1.5); l.position.set(x, y, z); l.name = 'lamp'; S.add(l); }
  const V = 7.35, cam = new THREE.OrthographicCamera((-V * W) / H, (V * W) / H, V, -V, 1, 120), mid = new THREE.Vector3(0, 0.05, 0), dir = new THREE.Vector3(Math.sin(YAW) * Math.cos(PITCH), Math.sin(PITCH), Math.cos(YAW) * Math.cos(PITCH));
  const aim = (c: THREE.Vector3, zoom = 1) => { cam.position.copy(c).addScaledVector(dir, 50); cam.lookAt(c); cam.zoom = zoom; cam.updateProjectionMatrix(); cam.updateMatrixWorld(); };
  const out: Record<string, { url: string; box: number[]; size: number[] }> = {};
  const snap = (name: string, scale = 1, q = 0.86) => {
    r.render(S, cam); const c = document.createElement('canvas'); c.width = W * scale; c.height = H * scale; const g = c.getContext('2d', { willReadFrequently: true })!; g.imageSmoothingQuality = 'high'; g.drawImage(r.domElement, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0; for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 3) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const w = x1 - x0 + 1, h = y1 - y0 + 1, o = document.createElement('canvas'); o.width = w; o.height = h; o.getContext('2d')!.drawImage(c, -x0, -y0);
    out[name] = { url: o.toDataURL('image/webp', q), box: [x0 / c.width, y0 / c.height, w / c.width, h / c.height].map((n) => +n.toFixed(4)), size: [w, h] };
  };
  /** keeps the shadow on the ground while the thing itself is drawn on its own sprite */
  const ghost = (o: THREE.Object3D, on: boolean) => o.traverse((m: any) => { for (const x of [m.material].flat()) if (x) { x.colorWrite = !on; x.depthWrite = !on; } });
  const isle = home(), tree = node('sakura', TREE.x, TREE.z, 1.75, 0, 0.6), pair = new THREE.Group();
  const kids = (['shaurya', 'arushi'] as const).map((w, i) => { const c = new Character(w, w, '#c2416f'), s = i ? 1 : -1; c.label.visible = false; c.handSide = i ? 'R' : 'L'; c.root.position.set(s * 0.31 * Math.cos(YAW), 0.02, -s * 0.31 * Math.sin(YAW)); c.root.rotation.y = YAW; c.play('hands'); c.mate = { x: i ? -0.62 : 0.62, z: 0 }; for (let k = 0; k < 150; k++) c.update(1 / 60, false); pair.add(c.root); return c; }); void kids;
  pair.position.set(PAIR.x, 0, PAIR.z); pair.scale.setScalar(1.4); S.add(isle, tree, pair); aim(mid);
  ghost(tree, true); ghost(pair, true); snap('home');
  ghost(tree, false); ghost(pair, false); isle.visible = pair.visible = false; snap('tree');
  tree.visible = false; pair.visible = true; snap('pair', 1, 0.92); pair.visible = false;
  for (const l of S.children.filter((c) => c.name === 'lamp')) l.visible = false;
  const fogs = { day: 0xd8ecf6, dusk: 0xe8b8c4, night: 0x4a5490 };
  S.fog = new THREE.Fog(fogs[phase], 0, 165);
  for (const [n, f] of Object.entries(mini)) { const m = f(); S.add(m); aim(new THREE.Vector3(0, 0.55, 0), 1.72); snap(n, 0.5); S.remove(m); }
  S.fog = null;
  for (const [n, f] of Object.entries(clouds)) { const m = f(); S.add(m); aim(new THREE.Vector3(0, 0.3, 0), 2.1); snap(n, 0.5, 0.95); S.remove(m); }
  aim(mid); const lamps = [...LAMPS.map(([x, z]) => [x, 2.03, z]), [HOUSE.x + 0.85, 1.2, HOUSE.z + 1.5], [HOUSE.x, 2.6, HOUSE.z + 1.5], [HOUSE.x + 1.65, 1.2, HOUSE.z + 0.1], [PONDT.x, 0.1, PONDT.z]].map(([x, y, z]) => { const p = new THREE.Vector3(x, y, z).project(cam); return [+((p.x + 1) / 2).toFixed(4), +((1 - p.y) / 2).toFixed(4)]; });
  r.dispose(); return { out, lamps, err: r.getContext().getError() };
}
