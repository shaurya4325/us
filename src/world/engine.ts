// The game engine: one renderer, one live scene at a time (Overworld XOR Interior), fixed 45° iso camera rig,
// camera-relative joystick movement, partner interpolation, pets, love meter, couple actions and adaptive resolution.
import * as THREE from 'three';
import { petMesh, type Anim } from './chibi';
import { Character } from './rig';
import { MOMENTS, sample, type Moment } from './cutscene';
import { CLOCK, Lamps, applyDay, skyEnvironment, tickDay, untilMorning } from './daylight';
import { activity } from '../data/activities';
import { Toys } from './toys';
import { Overworld } from './overworld';
import { Interior } from './interior';
import { Net, type Act, type Snap } from './net';
import { Kit, LIGHT, Particles, SEE, Shadows, heartTex, mat, softDot } from './gfx';
import { Q, chooseTier, lower, rememberDown, tierPref } from './quality';
import { Post, type GradeName } from './post';
import { PETS, TOOLS, item, GIFTABLE, type PetId, type ToolId } from './catalog';
import type { EngineAPI, Interactable, SceneAPI, WorldDoc } from './types';
import { PEOPLE, CAPES, type Who } from '../config/people';
import { sound } from './sound';
import { CoopTasks } from './CoopTasks';
import { PLACEABLE } from './decor';
import { dayKey } from '../data/craftingRegistry';
import { biomeAt, heightAt, swimAt, type BiomeId, type Surface } from '../data/biomes';
const biomeOf = (x: number, z: number) => biomeAt(x, z)[0];
import type { Buff } from '../data/items';

export type Held = ToolId | string;

export interface HudState {
  ctx: { label: string; icon: string; locked?: string; tint?: string } | null;
  love: number; near: boolean; scene: 'over' | 'inside'; holding: boolean;
  partnerScene: 'over' | 'inside' | null; moment: boolean; fps: number; calls: number; link: 'p2p' | 'cloud'; dpr: number; synergy: boolean;
  biome: BiomeId | null; held: string; buffs: { b: Buff; left: number }[]; tri: number; tier: string;
  pBiome: BiomeId | null; pArrow: number | null; pDist: number;
}
export interface EngineOpts {
  canvas: HTMLCanvasElement; overlay: HTMLElement; fade: HTMLElement;
  me: Who; base: string; world: WorldDoc;
  patch: (fields: Record<string, any>, incs?: Record<string, number>) => void;
  onHud: (h: HudState) => void; onUi: (panel: string, data?: any) => void;
  toast: (title: string, body?: string) => void;
  onCouple: (kind: string, from: Who) => void;
  /** partner acts the UI cares about (craft-together prompts, gifts) */
  onPartnerAct: (a: Act) => void;
  /** the engine switched the held item (e.g. auto-equipped the right tool) */
  onHeld: (h: string) => void;
  solo: boolean;
}

const YAW = Math.PI / 4, PITCH = THREE.MathUtils.degToRad(42), FOV = 30;
const angLerp = (a: number, b: number, k: number) => { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * k; };

interface Pet { id: PetId; owner: Who; mesh: THREE.Mesh; x: number; z: number; y: number; yaw: number; hop: number; target: [number, number] | null }

/** where you stood when the graphics level changed, so the rebuilt world puts you back there */
let resume: { x: number; y: number; z: number; yaw: number; at: number } | null = null;

export class Engine implements EngineAPI {
  me: Who; partner: Who; world: WorldDoc; host: boolean; partnerName: string; coop: CoopTasks;
  player = { x: 0, y: 0, z: 0 };
  partnerAt = { x: 0, y: 0, z: 0, here: false };
  private heldId: Held = 'none'; private buffs: { b: Buff; until: number }[] = []; private trailT = 0; private wasWater = false;
  private parcels: { mesh: THREE.Mesh; from: THREE.Vector3; to: () => THREE.Vector3; t: number; item: string; mine: boolean }[] = [];
  private o: EngineOpts;
  private renderer: THREE.WebGLRenderer; private camera: THREE.PerspectiveCamera;
  private cur!: SceneAPI; private net: Net;
  private mine: Character; private them: Character;
  private toys!: Toys; private lamps!: Lamps; private env: THREE.WebGLRenderTarget | null = null; private kissHeart!: THREE.Mesh; private pVel = new THREE.Vector3();
  private cine = 0; private cam0 = new THREE.Vector3(); private cam1 = new THREE.Vector3();
  private shadows = new Shadows(24); private sparks = new Particles(420, softDot()); private hearts = new Particles(90, heartTex());
  private tether: THREE.Line; private tetherPos: Float32Array;
  private pets: Pet[] = [];
  // state
  private vel = new THREE.Vector2(); private vy = 0; private grounded = true; private yaw = 0;
  private joy = new THREE.Vector2(); private keys = new Set<string>();
  private animUntil = 0; private animOverride: Anim | null = null;
  private pSnap: Snap | null = null; private pPos = new THREE.Vector3(); private pYaw = 0; private pSeen = 0; private pAirY = 0;
  private moment: { kind: string; from: Who; spec: Moment; phase: 'go' | 'play'; start: number; until: number; mx: number; mz: number; my: number; dx: number; dz: number; yaw: number; pyaw: number; beat: number } | null = null;
  private momentEl: HTMLDivElement | null = null; private momentHeartT = 0; private camD = 23;
  private love = 0; private holdingWho: Who | null = null; private lastHarvest = 0; private pHarvest = 0;
  private timeScale = 1; private stopUntil = 0; private shakeA = 0;
  private camTarget = new THREE.Vector3(); private camOff = new THREE.Vector3(); private look = new THREE.Vector3();
  private v1 = new THREE.Vector3(); private v2 = new THREE.Vector3(); private dbs = new THREE.Vector2();
  private t = 0; private last = performance.now(); private raf = 0; private alive = true; private fading = false;
  private fpsT = 0; private frames = 0; private fps = 60; private dpr: number; private maxDpr: number; private goodFor = 0;
  private hudT = 0; private ctxT = 0; private lastHud = ''; private sendT = 0; private stepT = 0; private heartT = 0; private sniffT = 0;
  private ctx: Interactable | null = null; private bubbles: { el: HTMLDivElement; who: Who; until: number }[] = [];
  private pops: { el: HTMLDivElement; x: number; y: number; z: number; t: number }[] = [];

  constructor(o: EngineOpts) {
    this.o = o; this.me = o.me; this.partner = o.me === 'shaurya' ? 'arushi' : 'shaurya'; this.world = o.world;
    this.host = o.me === 'shaurya' || o.solo; this.partnerName = PEOPLE[this.partner].name;
    chooseTier();                                             // decides materials, post, shadows, reflections for this mount
    this.renderer = new THREE.WebGLRenderer({ canvas: o.canvas, antialias: !Q.post, powerPreference: 'high-performance', stencil: false });
    this.renderer.shadowMap.enabled = Q.shadows; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;   // soft directional shadows (high)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = Q.pbr ? THREE.NeutralToneMapping : THREE.NoToneMapping; this.renderer.toneMappingExposure = 1.05;
    this.renderer.info.autoReset = false;
    this.maxDpr = Math.min(window.devicePixelRatio || 1, Q.maxDpr); this.dpr = this.maxDpr;
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 140);
    this.camera.position.set(Math.sin(YAW) * Math.cos(PITCH) * 23, Math.sin(PITCH) * 23, Math.cos(YAW) * Math.cos(PITCH) * 23); this.camera.lookAt(0, 0, 0);
    if (Q.post) this.post = new Post(this.renderer, new THREE.Scene(), this.camera);
    this.resize();
    window.addEventListener('resize', this.resize);
    window.addEventListener('keydown', this.kd); window.addEventListener('keyup', this.ku);
    this.mine = new Character(this.me, PEOPLE[this.me].name, PEOPLE[this.me].aura);
    this.them = new Character(this.partner, PEOPLE[this.partner].name, PEOPLE[this.partner].aura);
    // Shaurya stands on the left and reaches with his left hand, Arushi on the right with her right
    this.mine.handSide = this.me === 'shaurya' ? 'L' : 'R'; this.them.handSide = this.partner === 'shaurya' ? 'L' : 'R';
    if (Q.pbr) this.env = skyEnvironment(this.renderer);
    this.lamps = new Lamps();
    const hs = new THREE.Shape(); hs.moveTo(0, -0.1); hs.bezierCurveTo(-0.16, 0.02, -0.1, 0.14, 0, 0.065); hs.bezierCurveTo(0.1, 0.14, 0.16, 0.02, 0, -0.1);
    const hg = new THREE.ExtrudeGeometry(hs, { depth: 0.035, bevelEnabled: true, bevelSize: 0.018, bevelThickness: 0.018, bevelSegments: 4, curveSegments: 14 }); hg.center();
    this.kissHeart = new THREE.Mesh(hg, new THREE.MeshStandardMaterial({ color: 0xff4f8c, roughness: 0.25, emissive: 0xff3e7a, emissiveIntensity: 0.55 })); this.kissHeart.visible = false;
    this.toys = new Toys();   // after the graphics level is known: its materials depend on it
    this.toys.onKick = (i, p, v) => this.net.quick({ k: 'ball', t: Date.now(), d: { i, p, v } });
    this.toys.onBounce = (hard, water, p) => { const far = Math.hypot(p.x - this.player.x, p.z - this.player.z); if (far < 9) sound(water ? 'splash' : 'land', { vol: Math.min(0.6, hard) * (1 - far / 10), rate: water ? 1.2 : 1.5 }); };
    this.tetherPos = new Float32Array(20 * 3);
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(this.tetherPos, 3));
    this.tether = new THREE.Line(tg, new THREE.LineBasicMaterial({ color: 0xffb3d4, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.tether.frustumCulled = false;
    this.net = new Net(o.base, o.me);
    this.net.onSnap = (s) => { this.pSnap = s; this.pSeen = performance.now(); };
    this.net.onAct = (a) => this.onAct(a);
    this.coop = new CoopTasks(o.me, (k, d) => this.net.act({ k, t: Date.now(), d }), o.solo);
    this.coop.onKeyDone = (id) => (this.cur as any).keyDone?.(id, this);
    this.coop.onHitSynced = (id) => { (this.cur as any).giantHit?.(id, this); this.popup('♪ in rhythm!', this.player.x, this.player.y + 2, this.player.z); };
    this.coop.onPartnerKey = (id) => (this.cur as any).partnerKey?.(id);
    this.mount(new Overworld());
    this.applyCapes();
    if (resume && Date.now() - resume.at < 20_000) { const g = this.cur.ground(resume.x, resume.z, resume.y + 1); if (g !== null) { this.player.x = resume.x; this.player.z = resume.z; this.player.y = g; this.yaw = resume.yaw; this.camTarget.set(resume.x, g, resume.z); } }
    resume = null;
    // build every shader before the first frame, in parallel and without freezing: no hitch when a new land comes into view
    const go = () => { if (!this.alive || this.raf) return; this.last = performance.now(); this.raf = requestAnimationFrame(this.loop); };
    this.warm().then(go, go); setTimeout(go, 6000);
  }
  private warm() {
    this.renderer.setRenderTarget(this.post?.target ?? null);   // programs depend on where they draw to
    const p = this.renderer.compileAsync(this.cur.scene, this.camera); this.renderer.setRenderTarget(null); return p;
  }

  /* ---------- scene lifecycle ---------- */
  private owned(): THREE.Object3D[] { return [this.mine.root, this.them.root, this.shadows.mesh, this.sparks.points, this.hearts.points, this.tether, this.toys.group, this.kissHeart, ...this.lamps.lights, ...this.pets.map((p) => p.mesh)]; }
  private post: Post | null = null; private slowFor = 0; private sunW = new THREE.Vector3();
  private mount(s: SceneAPI) {
    this.cur = s; this.toys.reset(); this.lamps.reset();
    if (this.env) s.scene.environment = this.env.texture;
    if (Q.pbr) { tickDay(); applyDay(s.scene, s.kind === 'inside'); }
    this.post?.setScene(s.scene); if (this.post) this.post.indoor = s.kind === 'inside';
    this.shadows.mesh.visible = !Q.shadows;                   // real shadows replace the blob shadows on high
    (s as any).captureImpostors?.(this.renderer, this.camera);
    s.setWorld(this.world, this);
    s.scene.add(...this.owned());
    const [x, y, z] = s.spawn(this.me);
    this.player.x = x; this.player.y = y; this.player.z = z; this.vy = 0; this.yaw = 0;
    if (this.pSnap && this.pSnap.s === s.kind) this.pPos.set(...this.pSnap.p);
    else { const [px, py, pz] = s.spawn(this.partner); this.pPos.set(px, py, pz); }
    this.pets.forEach((p) => { p.x = x + (Math.random() - 0.5) * 2; p.z = z + 1; p.y = y; p.target = null; });
    this.ctx = null; this.ctxT = 0;
    this.camTarget.set(x, y, z); this.camera.updateMatrixWorld(); s.cull?.(this.camera, this.camTarget, false, true);
  }
  private swap(make: () => SceneAPI) {
    if (this.fading) return;
    this.fading = true;
    const f = this.o.fade; f.style.opacity = '1'; sound('door'); sound('latch', { delay: 0.25 });
    setTimeout(() => {
      if (!this.alive) return;
      const old = this.cur;
      old.scene.remove(...this.owned());
      old.dispose(); this.renderer.renderLists.dispose();      // the outside world is fully unloaded
      this.mount(make());
      const show = () => { if (!shown && this.alive) { shown = true; reveal(); } }; let shown = false; this.warm().then(show, show); setTimeout(show, 4000);
      const reveal = () => requestAnimationFrame(() => { f.style.opacity = '0'; sound('doorShut'); setTimeout(() => (this.fading = false), 350); });
    }, 360);
  }
  enter = () => { if (Object.keys(this.world.rooms ?? {}).length) this.swap(() => new Interior(this.world)); };
  exit = () => this.swap(() => new Overworld());

  setWorld(w: WorldDoc) {
    const petsChanged = JSON.stringify(w.pets) !== JSON.stringify(this.world.pets), capes = JSON.stringify(w.capes) !== JSON.stringify(this.world.capes);
    this.world = w; CLOCK.shift = w.day?.shift ?? 0; this.cur.setWorld(w, this);
    if (petsChanged) this.syncPets();
    if (capes) this.applyCapes();
  }
  private applyCapes() {
    const c = this.world.capes ?? {};
    if (c[this.me] !== undefined) this.mine.setCape(CAPES[c[this.me]! % CAPES.length]);
    if (c[this.partner] !== undefined) this.them.setCape(CAPES[c[this.partner]! % CAPES.length]);
  }
  private syncPets() {
    const want = Object.entries(this.world.pets ?? {}) as [PetId, { owner: Who }][];
    for (const p of this.pets.filter((p) => !want.some(([id]) => id === p.id))) { this.cur.scene.remove(p.mesh); p.mesh.geometry.dispose(); }
    this.pets = this.pets.filter((p) => want.some(([id]) => id === p.id));
    for (const [id, v] of want) {
      if (this.pets.some((p) => p.id === id)) continue;
      const P = PETS[id], mesh = new THREE.Mesh(petMesh(P.body, P.ear, id), mat());
      const pet: Pet = { id, owner: v.owner, mesh, x: this.player.x + 1, z: this.player.z + 1, y: this.player.y, yaw: 0, hop: 0, target: null };
      this.pets.push(pet); this.cur.scene.add(mesh);
    }
  }

  /* ---------- input ---------- */
  setJoy(x: number, y: number) { this.joy.set(x, y); if ((x || y) && this.holdingWho && this.holdingWho !== this.me) this.holdingWho = null; }
  jump() { if (this.grounded) { this.vy = 7.2; this.grounded = false; sound('jump'); } }
  /** what the hotbar has selected: a tool id, an item id, or 'none' */
  setHeld(h: Held) { this.heldId = h; }
  held = () => (this.heldId in TOOLS ? (this.heldId as ToolId) : 'none') as ToolId | 'none';
  tier = (t: ToolId) => this.world.tiers?.[t] ?? 0;
  holding = () => !!this.holdingWho;
  private kd = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;   // typing in chat
    this.keys.add(e.key.toLowerCase()); if (e.key === ' ') this.jump(); if (e.key.toLowerCase() === 'e') this.interact(); };
  private ku = (e: KeyboardEvent) => { this.keys.delete(e.key.toLowerCase()); };
  private resize = () => {
    const c = this.o.canvas, w = c.clientWidth || innerWidth, h = c.clientHeight || innerHeight;
    this.renderer.setPixelRatio(this.dpr); this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h, this.dpr);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  };

  interact() {
    const c = this.ctx; if (this.fading || this.moment) return;
    if (!c) { if (this.held() !== 'none') { this.swing(); } return; }   // swinging at nothing still feels right
    if (c.needs && !this.toolFor(c.needs)) { this.toast(`${TOOLS[c.needs].icon} You need the ${TOOLS[c.needs].name}`, 'Craft it at the Crafting Table by the house plot'); return; }
    if (c.minTier && c.tool && this.tier(c.tool) < c.minTier) { this.toast(`${TOOLS[c.tool].icon} Your ${TOOLS[c.tool].name} is too weak`, `Upgrade it to tier ${c.minTier + 1} at the Starlight Anvil`); return; }
    if (c.tool && c.tool !== this.heldId && this.toolFor(c.tool)) { this.heldId = c.tool; this.o.onHeld(c.tool); sound('select', { vol: 0.6 }); }
    if (c.id.startsWith('pet:')) return this.petPet(c.id.slice(4) as PetId);
    if (c.id.startsWith('held:')) return this.useHeld(c.id.slice(5));
    if (c.id === 'plant') {
      if ((this.world.inv?.flower ?? 0) < 1) { this.toast('🌼 Need 1 flower to plant a sapling'); return; }
      const id = 'p' + Date.now().toString(36);
      this.patch({ [`planted.${id}`]: { x: this.player.x, z: this.player.z + 0.8, at: Date.now(), by: this.me } }, { 'inv.flower': -1 });
      this.play('pat', 0.6); this.fx('leaf', this.player.x, this.player.y + 0.3, this.player.z + 0.8, 12); sound('pick');
      return;
    }
    this.cur.interact(c.id, this);
  }

  /* ---------- held hotbar items: place decor, eat treats, gift parcels, the hammer and the brush ---------- */
  private useHeld(kind: string) {
    const h = this.heldId, P = this.player;
    if (kind === 'place') {
      if ((this.world.inv?.[h] ?? 0) < 1) { this.toast(`${item(h).icon} None left`, 'Craft more at the table or the loom'); return; }
      const fx = P.x + Math.sin(this.yaw) * 0.9, fz = P.z + Math.cos(this.yaw) * 0.9, gy = this.cur.ground(fx, fz, P.y + 0.3);
      if (gy === null) { this.toast('No room here', 'Try a flatter, clearer spot'); return; }
      const id = 'd' + Date.now().toString(36);
      this.patch({ [`decor.${id}`]: { item: h, s: this.cur.kind, x: fx, y: gy, z: fz, r: Math.round((this.yaw + Math.PI) / (Math.PI / 4)) * (Math.PI / 4), by: this.me, at: Date.now() } }, { [`inv.${h}`]: -1 });
      this.play('pat', 0.5); sound('build'); this.fx('spark', fx, gy + 0.4, fz, 12);
      if ((this.world.inv?.[h] ?? 0) <= 1) { this.heldId = 'none'; this.o.onHeld('none'); }
      return;
    }
    if (kind === 'eat') return this.eat(h);
    if (kind === 'gift') return this.gift(h);
    if (kind === 'hammer') { sound('book'); return this.ui('build'); }
    if (kind === 'brush') { const r = (this.cur as Interior).roomAt?.(P.x, P.z, P.y); if (r) { sound('open'); this.ui('paint', r.id); } return; }
  }
  eat(id: string) {
    const I = item(id); if (I.cat !== 'treat' || (this.world.inv?.[id] ?? 0) < 1) return;
    this.patch({}, { [`inv.${id}`]: -1, [`stats.ate`]: 1 });
    this.play('eat', 0.9); sound('eat'); sound('ding', { delay: 0.25 }); this.fx('heart', this.player.x, this.player.y + 1.4, this.player.z, 8);
    const until = performance.now() + 180_000;
    if (I.buff === 'speed') this.buffs.push({ b: 'speed', until });
    if (I.buff === 'hearts') this.buffs.push({ b: 'hearts', until });
    if (I.buff === 'love') this.love = 1;
    if (I.buff === 'energy' || I.buff === 'cozy') this.ui('energy', I.buff === 'energy' ? 100 : 30);
    this.toast(`${I.icon} ${I.name}`, I.blurb ?? 'Yum');
    if ((this.world.inv?.[id] ?? 0) <= 1 && this.heldId === id) { this.heldId = 'none'; this.o.onHeld('none'); }
  }
  /** wrap an item in a glowing pink parcel that flies to the partner's character */
  gift(id: string) {
    if (id === 'bouquet' && (this.world.inv?.bouquet ?? 0) > 0 && this.partnerAt.here && Math.hypot(this.pPos.x - this.player.x, this.pPos.z - this.player.z) < 6) {
      this.patch({}, { 'inv.bouquet': -1, 'stats.gift': 1, 'stats.bouquet': 1, ...this.quest('gift') }); this.love = 1; this.couple('bouquet');
      if ((this.world.inv?.bouquet ?? 0) <= 1 && this.heldId === id) { this.heldId = 'none'; this.o.onHeld('none'); }
      return;
    }
    if ((this.world.inv?.[id] ?? 0) < 1 || !GIFTABLE(id)) return;
    this.patch({}, { [`inv.${id}`]: -1, [`giftbox.${this.partner}.${id}`]: 1, 'stats.gift': 1, ...this.quest('gift') });
    this.net.act({ k: 'gift', t: Date.now(), d: { item: id } });
    this.launchParcel(id, true); sound('gift'); this.play('wave', 1);
    this.toast(`🎁 ${item(id).icon} sent to ${this.partnerName}`, 'Wrapped in pink and on its way');
    if ((this.world.inv?.[id] ?? 0) <= 1 && this.heldId === id) { this.heldId = 'none'; this.o.onHeld('none'); }
  }
  private launchParcel(id: string, mine: boolean) {
    const geo = new Kit().box(0.36, 0.3, 0.36, 0xff7db5, 0, -0.15, 0).box(0.38, 0.06, 0.1, 0xfff1f6, 0, 0, 0).box(0.1, 0.32, 0.38, 0xfff1f6, 0, -0.16, 0).ball(0.08, 0xfff1f6, -0.06, 0.07, 0, 1.2, 0.8, 0.6).ball(0.08, 0xfff1f6, 0.06, 0.07, 0, 1.2, 0.8, 0.6).build();
    const mesh = new THREE.Mesh(geo, mat()); this.cur.scene.add(mesh);
    const meP = () => new THREE.Vector3(this.player.x, this.player.y + 1.2, this.player.z), thP = () => this.v1.set(this.pPos.x, this.pPos.y + 1.2, this.pPos.z).clone();
    this.parcels.push({ mesh, from: mine ? meP() : thP(), to: mine ? thP : meP, t: 0, item: id, mine });
  }

  couple(kind: string, text = '') {
    const t = Date.now();
    if (kind === 'hands') { this.holdingWho = this.holdingWho ? null : this.me; this.net.act({ k: 'couple', t, d: { kind, on: !!this.holdingWho } }); if (!this.holdingWho) return; }
    else if (kind === 'whisper') { this.net.act({ k: 'whisper', t, d: { text } }); this.bubble(this.me, text); this.startMoment('whisper', this.me); sound('pop'); return; }
    else if (kind === 'wave') { this.net.act({ k: 'couple', t, d: { kind } }); this.play('wave', 1.6); sound('pop'); return; }
    else this.net.act({ k: 'couple', t, d: { kind } });
    this.coupleFx(kind, this.me);
  }
  /** both walk up to each other, then a short close-up scene plays (see cutscene.ts) */
  private startMoment(kind: string, from: Who) {
    const P = this.player, spec = MOMENTS[kind] ?? MOMENTS.hands, now = this.t * 1000;
    // side by side across the screen (Shaurya left, Arushi right on both phones), facing each other
    const side = this.me === 'shaurya' ? 1 : -1, place = activity(kind), F = place ? place.face : YAW, dx = Math.cos(F) * side, dz = -Math.sin(F) * side, face = kind === 'hands' || !!place;
    this.moment = { kind, from, spec, phase: 'go', start: now, until: now + 1500 + spec.secs * 1000, mx: place ? place.x : (P.x + this.pPos.x) / 2, mz: place ? place.z : (P.z + this.pPos.z) / 2, my: P.y, dx, dz,
      yaw: face ? F : Math.atan2(dx, dz), pyaw: face ? F : Math.atan2(-dx, -dz), beat: 0 };
    this.vel.set(0, 0); this.animOverride = null; this.kissHeart.visible = false;
    this.momentEl?.remove(); this.momentEl = null;
    if (spec.label) { const el = document.createElement('div'); el.className = 'moment'; el.textContent = spec.label; this.o.overlay.appendChild(el); this.momentEl = el; }
  }
  /** activity scenes are filmed from a fixed side; the others mirror with whoever started them */
  private sceneYaw(kind: string, yaw: number, left: boolean) {
    const p = activity(kind); if (!p) return YAW + yaw * (left ? 1 : -1);
    let a = p.face + (p.from === 'behind' ? Math.PI : 0) + yaw; while (a - YAW > Math.PI) a -= Math.PI * 2; while (a - YAW < -Math.PI) a += Math.PI * 2; return a;
  }
  private flowers: THREE.Mesh | null = null;
  /** what happens around the two of you during an activity */
  private activityBeats(m: NonNullable<Engine['moment']>, t: number, dt: number) {
    const a = activity(m.kind), P = this.player, chance = (n: number) => Math.random() < dt * n;
    if (a?.tod) CLOCK.scene = a.tod[0] + (a.tod[1] - a.tod[0]) * THREE.MathUtils.smoothstep(t, 0, m.spec.secs);
    if (m.kind === 'lanterns' && chance(5)) this.sparks.burst(m.mx + (Math.random() - 0.5) * 3, m.my + 1.2 + t * 0.6, m.mz + 1 + Math.random() * 2, 1, 0xffb26a, 0.3, 1.6, 0.6, 4, false);
    if (m.kind === 'campfire' && a && chance(9)) this.sparks.burst(a.x + Math.sin(a.face) * 0.95, m.my + 0.5, a.z + Math.cos(a.face) * 0.95, 1, 0xffa040, 0.3, 1.4, 0.16, 1.3, false);
    if (m.kind === 'leaves' && chance(14)) this.sparks.burst(m.mx + (Math.random() - 0.5) * 2, m.my + 0.6, m.mz + (Math.random() - 0.5) * 2, 2, [0xe0742e, 0xf0a53a, 0xc9402c][Math.floor(Math.random() * 3)], 1.4, 3, 0.34, 1.6, true);
    if (m.kind === 'stars' && chance(0.7)) this.sparks.burst(P.x + (Math.random() - 0.5) * 9, P.y + 4 + Math.random() * 2, P.z - 5, 1, 0xffffff, 3, 0.2, 0.3, 1, false);
    if (m.kind === 'fishing' && t > 4.5 && m.beat === 0) { m.beat = 1; sound('splash'); if (a) this.fx('splash', a.x + Math.sin(a.face) * 2, m.my - 0.3, a.z + Math.cos(a.face) * 2, 18); }
    if (m.kind === 'bouquet') {
      this.flowers ??= this.makeBouquet(); if (!this.flowers.parent) this.cur.scene.add(this.flowers);
      const k = THREE.MathUtils.smoothstep(t, 1.35, 1.95), up = THREE.MathUtils.smoothstep(t, 2.4, 3), mine = m.from === this.me, G = mine ? P : this.pPos, R = mine ? this.pPos : P, dx = R.x - G.x, dz = R.z - G.z, d = Math.hypot(dx, dz) || 1, f = 0.36 + (d - 0.72) * k + 0.1 * up;
      this.flowers.visible = t > 0.25; this.flowers.position.set(G.x + (dx / d) * f, m.my + 0.98 + 0.1 * up, G.z + (dz / d) * f); this.flowers.rotation.y = Math.atan2(dx, dz);
      if (t > 2.4 && chance(4)) this.hearts.burst(R.x, R.y + 1.5, R.z, 1, 0xff7db5, 0.5, 0.9, 0.35, 1.6, false);
    }
  }
  private makeBouquet() {
    const k = new Kit().add(new THREE.ConeGeometry(0.1, 0.26, 12, 1, true), 0xfff1f6, 0, 0, 0, Math.PI), c = [0xff7db5, 0xffd24a, 0xffffff, 0xff9a6a, 0xc9a6ff];
    for (let i = 0; i < 11; i++) { const a = i * 2.4, r = 0.028 * Math.sqrt(i) * 1.1; k.ball(0.042, c[i % 5], Math.cos(a) * r, 0.16 - r * 0.25, Math.sin(a) * r, 1, 0.8, 1, 1); }
    return new THREE.Mesh(k.build(), mat());
  }
  /** sleep: the screen dims, the shared clock moves to morning, everyone wakes up */
  sleep(announce = true) {
    if (this.fading) return; this.fading = true; const f = this.o.fade; f.style.opacity = '1'; sound('hug'); this.play('sit', 2.5);
    if (announce) this.net.act({ k: 'sleep', t: Date.now(), d: {} });
    setTimeout(() => {
      if (!this.alive) return;
      if (announce) this.patch({ 'day.shift': Math.round((this.world.day?.shift ?? 0) + untilMorning()) });
      this.ui('energy', 100);
      setTimeout(() => { f.style.opacity = '0'; this.fading = false; sound('chime'); this.toast('☀️ Good morning', 'You slept well. Energy is full.'); }, 900);
    }, 900);
  }
  /** where everyone is, for the map */
  mapInfo() { return { over: this.cur.kind === 'over', me: [this.player.x, this.player.z, this.yaw] as const, them: this.partnerAt.here ? [this.pPos.x, this.pPos.z, this.pYaw] as const : null }; }
  private endMoment() { this.moment = null; this.momentEl?.remove(); this.momentEl = null; this.kissHeart.visible = false; CLOCK.scene = null; if (this.flowers) this.flowers.visible = false; }
  /** where the two stand right now (the dance slowly turns around its middle) */
  private places(m: NonNullable<Engine['moment']>, t: number) {
    const a = m.kind === 'dance' && m.phase === 'play' ? Math.min(1, t / 0.8) * t * 0.75 : 0, c = Math.cos(a), s = Math.sin(a), dx = m.dx * c + m.dz * s, dz = -m.dx * s + m.dz * c, g = m.spec.gap / 2;
    return { mx: m.mx - dx * g, mz: m.mz - dz * g, px: m.mx + dx * g, pz: m.mz + dz * g, a };
  }
  private momentAnim(m: NonNullable<Engine['moment']>, who: Who): Anim { return m.spec.anims[m.from === who ? 0 : 1] as Anim; }
  /** where the partner should stand during a moment (used by the local solo-test bot) */
  momentForPartner() {
    const m = this.moment; if (!m) return null;
    const p = this.places(m, this.t - m.start / 1000);
    return { x: p.px, z: p.pz, yaw: m.pyaw + p.a, anim: m.phase === 'go' ? 'walk' : this.momentAnim(m, this.partner) as string };
  }
  /** sounds, hearts and the flying kiss, on the beats of the scene */
  private momentBeats(m: NonNullable<Engine['moment']>, t: number, dt: number) {
    const at = (b: number, when: number, f: () => void) => { if (m.beat === b && t >= when) { m.beat++; f(); } };
    const S = m.from === this.me ? this.mine : this.them, R = S === this.mine ? this.them : this.mine, y = m.my;
    if (m.kind === 'kiss') {
      at(0, 0.5, () => sound('kiss')); at(1, 1.0, () => { S.handWorld('R', this.cam0); this.kissHeart.visible = true; sound('sparkle', { delay: 0.05, vol: 0.6 }); });
      if (m.beat === 2) {
        const k = Math.min(1, (t - 1.0) / 0.5), e = k * k * (3 - 2 * k), H = this.kissHeart; this.v1.set(0, 1.14, 0.33).multiplyScalar(R.size); R.root.localToWorld(this.v1);
        H.position.lerpVectors(this.cam0, this.v1, e); H.position.y += Math.sin(e * Math.PI) * 0.16; H.rotation.set(0, YAW, Math.sin(t * 14) * 0.18); H.scale.setScalar(0.35 + 0.65 * Math.min(1, k * 3));
        if (Math.random() < dt * 40) this.hearts.burst(H.position.x, H.position.y, H.position.z, 1, 0xff9ec4, 0.12, 0.25, 0.12, 0.7, false);
        if (k >= 1) { m.beat = 3; H.visible = false; sound('chime'); this.hearts.burst(this.v1.x, this.v1.y + 0.1, this.v1.z, 16, 0xff5f97, 0.8, 0.9, 0.16, 1.5, false); }
      }
    } else at(0, m.kind === 'hug' ? 0.7 : 0.35, () => {
      if (['campfire', 'leaves', 'snowman', 'lanterns', 'fishing', 'picnic'].includes(m.kind)) sound('scene:' + m.kind);   // the real thing
      else { sound(m.kind === 'hug' ? 'hug' : m.kind === 'pat' ? 'squish' : m.kind === 'dance' ? 'chime' : 'shimmer'); sound('sparkle', { delay: 0.25, vol: 0.5 }); }
      this.hearts.burst(m.mx, y + 1.75, m.mz, 7, 0xffa3c4, 0.7, 0.6, 0.15, 1.7, false);
    });
    if ((this.momentHeartT -= dt) <= 0) { this.momentHeartT = 0.42; const who = m.kind === 'pat' || m.kind === 'kiss' ? (m.beat > 0 ? R : null) : null, w = who ? who.headWorld(this.v1) : this.v1.set(m.mx, y + 1.62, m.mz); if (t > 1.2) this.hearts.burst(w.x, w.y + 0.2, w.z, 1, 0xff9ec4, 0.35, 0.5, 0.14, 1.8, false); }
  }
  private coupleFx(kind: string, from: Who) {
    if (kind !== 'hands' || this.holdingWho) this.startMoment(kind, from);
    if (from === this.me && ['hug', 'kiss', 'dance'].includes(kind)) this.patch({}, this.quest(kind));
    this.o.onCouple(kind, from);
  }
  private onAct(a: Act) {
    if (a.k === 'couple') {
      if (a.d.kind === 'wave') { sound('pop'); this.bubble(this.partner, '👋'); return; }
      if (a.d.kind === 'hands') this.holdingWho = a.d.on ? this.partner : null;
      this.coupleFx(a.d.kind, this.partner);
    }
    if (a.k === 'whisper') { this.bubble(this.partner, a.d.text); this.startMoment('whisper', this.partner); sound('pop'); }
    if (a.k === 'harvest') this.pHarvest = Date.now();
    if (a.k === 'sleep') this.sleep(false);
    if (a.k === 'ball') this.toys.remote(a.d);
    if (a.k === 'key' || a.k === 'hit') this.coop.partner(a.k, a.d);
    if (a.k === 'gift') { this.launchParcel(a.d.item, false); sound('gift'); }
    if (a.k === 'gift' || a.k === 'ct') this.o.onPartnerAct(a);
    if (a.k === 'petted') { const p = this.pets.find((x) => x.id === a.d.id); if (p) { p.hop = 0.6; this.hearts.burst(p.x, p.y + 0.8, p.z, 6, 0xff9ec4, 0.6, 1, 0.35, 1.2, false); } }
  }
  private petPet(id: PetId) {
    const p = this.pets.find((x) => x.id === id); if (!p) return;
    p.hop = 0.6; this.play('pat', 1); sound('squeak'); sound('sparkle', { delay: 0.15, vol: 0.5 });
    this.hearts.burst(p.x, p.y + 0.8, p.z, 8, 0xff9ec4, 0.6, 1, 0.35, 1.2, false);
    this.net.act({ k: 'petted', t: Date.now(), d: { id } });
    this.patch({}, { [`stats.pet_${id}`]: 1 });
  }

  /** colour grade for the zone you're in (biome, house, night) */
  grade(name: GradeName) { this.post?.setGrade(name); }
  /** send a raw act to the partner (craft-together prompts) */
  sendAct = (k: string, d: any) => this.net.act({ k, t: Date.now(), d });
  /* small read-only hooks (used by the local solo-test bot) */
  sceneKind() { return this.cur.kind; }
  myAnim() { return this.mine.anim as string; }
  groundAt(x: number, z: number, y: number) { return this.cur.ground(x, z, y); }
  coopHint() { return (this.cur as any).coopHint?.(this.player) ?? null; }

  /* ---------- EngineAPI for scenes ---------- */
  now = () => Date.now();
  toolFor = (t?: ToolId) => !t || !!this.world.tools?.[t];
  synergy = () => (Date.now() - this.pHarvest < 5000 && this.pPos.distanceTo(this.v1.set(this.player.x, this.player.y, this.player.z)) < 7 && this.pSnap?.s === this.cur.kind ? 2 : 1);
  patch = (f: Record<string, any>, i: Record<string, number> = {}) => this.o.patch(f, i);
  give = (res: Record<string, number>, x: number, y: number, z: number) => {
    const inc: Record<string, number> = {}, syn = this.synergy() > 1;
    for (const k in res) { inc[`inv.${k}`] = res[k]; inc[`stats.${k}`] = res[k]; Object.assign(inc, this.quest(`r:${k}`, res[k])); }
    if (syn) Object.assign(inc, this.quest('tether'));
    this.patch({}, inc);
    this.popup(Object.entries(res).map(([k, v]) => `+${v} <i style="filter:${item(k).tint ?? 'none'}">${item(k).icon}</i>`).join(' ') + (syn ? ' ✦2×' : ''), x, y, z, true);
    sound('collect'); if (res.gem || res.star) sound('coins', { delay: 0.15 }); this.lastHarvest = Date.now();
    this.net.act({ k: 'harvest', t: Date.now() });
  };
  /** increments for today's quest progress on event ev (merge into a patch) */
  quest = (ev: string, n = 1) => ({ [`quests.${dayKey()}.p.${ev}`]: n });
  fx = (kind: string, x: number, y: number, z: number, n = 12) => {
    const C: Record<string, [number, number, number, number, boolean, Particles]> = {
      leaf: [0x8fd694, 1.6, 2.4, 0.3, true, this.sparks], blossom: [0xffb7d0, 1.6, 2.2, 0.3, true, this.sparks], spark: [0xfff0b0, 1.2, 2.5, 0.28, true, this.sparks],
      stone: [0xd8d2e6, 1.5, 2.6, 0.25, true, this.sparks], crystal: [0xff7db5, 1.4, 3, 0.35, true, this.sparks], splash: [0x9ef0ea, 1.2, 3.2, 0.3, true, this.sparks],
      gold: [0xffd27a, 1.0, 2.8, 0.32, true, this.sparks], heart: [0xff7db5, 0.8, 1.4, 0.45, false, this.hearts], star: [0xfff0a0, 1.3, 2.2, 0.3, false, this.sparks],
    };
    const c = C[kind] ?? C.spark;
    c[5].burst(x, y, z, n, c[0], c[1], c[2], c[3], 0.9, c[4]);
    if (this.synergy() > 1 && kind !== 'heart') this.sparks.burst(x, y + 0.3, z, 8, 0xffffff, 0.8, 1.5, 0.4, 1.2, false);
  };
  sound = (s: string, opt?: { vol?: number; rate?: number; delay?: number }) => sound(s, opt);
  ui = (p: string, d?: any) => this.o.onUi(p, d);
  toast = (a: string, b?: string) => this.o.toast(a, b);
  swing = () => { const t = this.heldId in TOOLS ? this.tier(this.heldId as ToolId) : 0; this.mine.swing(1 + t * 0.12); sound('swoosh'); if (t > 0) this.sparks.burst(this.player.x + Math.sin(this.yaw) * 0.5, this.player.y + 0.9, this.player.z + Math.cos(this.yaw) * 0.5, 4 + t * 2, [0xffffff, 0xe4def0, 0xff9ec4, 0xf2b8a0, 0xfff0a0][t], 0.5, 0.8, 0.22, 0.5, false); };
  hitStop = (ms: number) => { this.stopUntil = performance.now() + ms; };
  shake = (a: number) => { this.shakeA = Math.max(this.shakeA, a); };
  play = (a: string, secs: number) => { this.animOverride = a as Anim; this.animUntil = performance.now() + secs * 1000; };

  /* ---------- DOM overlays (speech bubbles, +resource popups) ---------- */
  /** chat: a speech bubble over a character */
  say(who: Who, text: string) { this.bubble(who, text.length > 90 ? text.slice(0, 88) + '…' : text); }
  /** voice: a little mic badge over whoever is talking */
  private speakEl: Partial<Record<Who, HTMLDivElement>> = {};
  talking(who: Who, on: boolean) {
    const el = this.speakEl[who];
    if (on && !el) { const d = document.createElement('div'); d.className = 'speaking'; d.textContent = '🎙️'; this.o.overlay.appendChild(d); this.speakEl[who] = d; }
    if (!on && el) { el.remove(); delete this.speakEl[who]; }
  }
  /** object pooling for the floating DOM labels: finished popups and bubbles are parked and reused, not recreated */
  private pool: Record<string, HTMLDivElement[]> = { bubble: [], popup: [] };
  private take(cls: 'bubble' | 'popup') {
    const el = this.pool[cls].pop() ?? Object.assign(document.createElement('div'), { className: cls });
    el.style.display = ''; el.style.opacity = '1'; if (!el.parentNode) this.o.overlay.appendChild(el);
    return el;
  }
  private park(cls: 'bubble' | 'popup', el: HTMLDivElement) { el.style.display = 'none'; if (this.pool[cls].length < 24) this.pool[cls].push(el); else el.remove(); }
  private bubble(who: Who, text: string) {
    const el = this.take('bubble'); el.textContent = text;
    this.bubbles.push({ el, who, until: performance.now() + 4200 });
  }
  private popup(text: string, x: number, y: number, z: number, html = false) {
    const el = this.take('popup'); if (html) el.innerHTML = text; else el.textContent = text;
    this.pops.push({ el, x, y, z, t: 0 });
  }
  private project(x: number, y: number, z: number) {
    this.v2.set(x, y, z).project(this.camera);
    const c = this.o.canvas;
    return [(this.v2.x * 0.5 + 0.5) * c.clientWidth, (-this.v2.y * 0.5 + 0.5) * c.clientHeight];
  }

  /* ---------- frame ---------- */
  private loop = (now: number) => {
    if (!this.alive) return;
    this.raf = requestAnimationFrame(this.loop);
    if (this.steady && now - this.last < 29) return;            // old phones: an even 30 beats a jumpy 35 to 50
    const real = Math.max(0, (now - this.last) / 1000); let dt = Math.min(0.05, real); this.last = now;
    this.frames++; this.fpsT += dt;
    if (this.fpsT >= 1.5) { this.fps = Math.round(this.frames / this.fpsT); this.frames = 0; this.fpsT = 0; this.adapt(); }
    if (now < this.stopUntil) dt *= 0.05;                      // hit-stop
    this.t += this.moment ? Math.max(dt, Math.min(0.1, real)) : dt;   // scenes keep real time down to 10 fps
    this.step(dt, now);
    this.renderer.info.reset();
    if (this.post) this.post.render(dt, this.sunW); else this.renderer.render(this.cur.scene, this.camera);
    this.hudT += dt;
    if (this.hudT > 0.12) { this.hudT = 0; this.emitHud(); }
  };

  private steady = false;
  private adapt() {
    // lowest resolution and still slow for ~6 s: rebuild one graphics level lower (Auto only), right where you stand
    if (this.fps < 40 && this.dpr <= Q.minDpr && Q.tier !== 'low' && tierPref() === 'auto' && (this.slowFor += 1) >= 4 && !this.moment && !this.fading) {
      this.slowFor = 0; rememberDown(lower(Q.tier)); console.info('[gfx] stepping down from', Q.tier); window.dispatchEvent(new Event('us-gfx')); return;
    }
    // already as light as it gets and still uneven: hold a steady 30 (cooler phone, no judder)
    if (this.steady) return;
    if (Q.tier === 'low' && this.fps < 45 && this.dpr <= Q.minDpr && (this.slowFor += 1) >= 5 && !this.moment) { this.steady = true; console.info('[gfx] steady 30'); return; }
    if (this.fps >= 45) this.slowFor = 0;
    if (this.fps < 50 && this.dpr > Q.minDpr) { this.dpr = Math.max(Q.minDpr, this.dpr - (this.fps < 35 ? 0.3 : 0.15)); this.goodFor = 0; this.resize(); }
    else if (this.fps >= 58 && this.dpr < this.maxDpr) { if ((this.goodFor += 1) > 8) { this.dpr = Math.min(this.maxDpr, this.dpr + 0.15); this.goodFor = 0; this.resize(); } }
  }

  /** tell a character where the other one is: hands meet, heads turn */
  private relate(ch: Character, other: { x: number; y: number; z: number }, anim: Anim, scene: boolean) {
    const dx = other.x - ch.root.position.x, dz = other.z - ch.root.position.z, d = Math.hypot(dx, dz), r = ch.root.rotation.y, c = Math.cos(r), s = Math.sin(r), here = this.them.root.visible;
    ch.mate = here && (scene || (anim === 'hands' && d < 0.95)) ? { x: dx * c - dz * s, z: dx * s + dz * c } : null;
    ch.lookAt = here && d < 3.4 && (scene || ch.speed < 0.3) ? (ch.lookAt ?? new THREE.Vector3()).set(other.x, other.y + 1.38, other.z) : null;
  }

  private deep(P: { x: number; y: number; z: number }) { const s = swimAt(P.x, P.z, heightAt(P.x, P.z)); return s !== null && P.y < s + 0.45; }
  private shot = { x: 0, y: 1, z: 0, d: 6, yaw: YAW, pitch: 0.2 };
  private step(dt: number, now: number) {
    const P = this.player, S = this.cur;
    // --- camera-relative joystick: moveDir = normalize(camRight * joyX + camForward * (-joyY))
    const ck = this.t * 1000;                                   // scenes run on the animation clock, so slow frames never skip acting
    if (this.moment && (ck > this.moment.until || this.pSnap?.s !== S.kind)) this.endMoment();
    if (this.moment?.phase === 'play' && ck - this.moment.start > 1500 && (this.joy.length() > 0.5 || ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].some((k) => this.keys.has(k)))) this.endMoment();   // walk away any time
    const mo = this.moment, moT = mo ? (ck - mo.start) / 1000 : 0, pl = mo ? this.places(mo, moT) : null;
    let jx = mo ? 0 : this.joy.x, jy = mo ? 0 : this.joy.y;
    if (this.keys.size && !mo) { jx += (this.keys.has('d') || this.keys.has('arrowright') ? 1 : 0) - (this.keys.has('a') || this.keys.has('arrowleft') ? 1 : 0); jy += (this.keys.has('s') || this.keys.has('arrowdown') ? 1 : 0) - (this.keys.has('w') || this.keys.has('arrowup') ? 1 : 0); }
    const fwdX = -Math.sin(YAW), fwdZ = -Math.cos(YAW), rgtX = Math.cos(YAW), rgtZ = -Math.sin(YAW);
    let mx = rgtX * jx + fwdX * -jy, mz = rgtZ * jx + fwdZ * -jy;
    const mag = Math.min(1, Math.hypot(jx, jy));
    // holding hands: the follower drifts to the leader's side while idle
    if (!mo && this.holdingWho === this.partner && mag < 0.05 && this.pSnap?.s === S.kind) {
      const sd = (this.partner === 'shaurya' ? 1 : -1) * 0.6, tx = this.pPos.x + Math.cos(this.pYaw) * sd, tz = this.pPos.z - Math.sin(this.pYaw) * sd, d = Math.hypot(tx - P.x, tz - P.z);
      if (d > 0.25) { mx = (tx - P.x) / d; mz = (tz - P.z) / d; }
    }
    const ml = Math.hypot(mx, mz), surf: Surface = S.surface(P.x, P.z, P.y), swimming = S instanceof Interior ? S.inPool(P.x, P.z, P.y) : S.kind === 'over' && this.deep(P);
    const wading = !swimming && surf === 'water', fast = this.buffs.some((b) => b.b === 'speed' && b.until > performance.now());
    const speed = (swimming ? 2.4 : wading ? 3.0 : 4.6) * (fast ? 1.2 : 1) * (ml > 0.01 ? Math.max(mag, this.holdingWho === this.partner && mag < 0.05 ? 0.8 : 0) : 0);
    const tvx = ml > 0.01 ? (mx / ml) * speed : 0, tvz = ml > 0.01 ? (mz / ml) * speed : 0;
    const acc = 1 - Math.exp(-(ml > 0.01 ? 12 : 16) * dt);
    this.vel.x += (tvx - this.vel.x) * acc; this.vel.y += (tvz - this.vel.y) * acc;
    const g0 = S.ground(P.x, P.z, P.y) ?? P.y;
    const tryMove = (nx: number, nz: number) => {
      const g = S.ground(nx, nz, P.y);
      if (g === null) return false;
      if (this.grounded && g < g0 - 1.0) return false;      // no walking off ledges
      if (g > P.y + 0.6) return false;                       // walls & cliffs: jump to climb small ledges
      P.x = nx; P.z = nz; return true;
    };
    // slide along obstacles instead of sticking: try the full step, then each axis
    const nx = P.x + this.vel.x * dt, nz = P.z + this.vel.y * dt;
    if (!tryMove(nx, nz)) { if (!tryMove(nx, P.z)) this.vel.x *= 0.3; if (!tryMove(P.x, nz)) this.vel.y *= 0.3; }
    // vertical
    const g = S.ground(P.x, P.z, P.y) ?? g0;
    this.vy -= 22 * dt; P.y += this.vy * dt;
    if (P.y <= g) {
      if (!this.grounded && this.vy < -4) { sound(surf === 'wood' ? 'land:wood' : surf === 'water' ? 'splash' : 'land', { vol: Math.min(1, -this.vy / 9) }); this.sparks.burst(P.x, g + 0.05, P.z, 6, 0xffffff, 0.8, 0.6, 0.25, 0.4); }
      P.y = g; this.vy = 0; this.grounded = true;
    }
    else if (P.y - g > 0.08) this.grounded = false;
    if (this.grounded && P.y - g < 0.5) P.y = g;
    let goV = 0;
    if (mo && pl) {
      const ex = pl.mx - P.x, ez = pl.mz - P.z, d = Math.hypot(ex, ez), pd = Math.hypot(pl.px - this.pPos.x, pl.pz - this.pPos.z);
      if (mo.phase === 'go') {
        const st = Math.min(d, 2.8 * dt), x = P.x + (ex / (d || 1)) * st, z = P.z + (ez / (d || 1)) * st; if (S.ground(x, z, P.y + 0.5) !== null) { P.x = x; P.z = z; }
        goV = d > 0.05 ? 2.6 : 0; this.yaw = angLerp(this.yaw, d > 0.3 ? Math.atan2(ex, ez) : mo.yaw, 1 - Math.exp(-10 * dt));
        if ((d < 0.06 && pd < 0.1) || ck - mo.start > 1500) { mo.phase = 'play'; mo.start = ck; mo.until = ck + mo.spec.secs * 1000; mo.my = P.y; }
      } else { const k = 1 - Math.exp(-9 * dt), x = P.x + ex * k, z = P.z + ez * k; if (S.ground(x, z, P.y + 0.5) !== null) { P.x = x; P.z = z; } this.yaw = angLerp(this.yaw, mo.yaw + pl.a, k); }
    }
    const spd = mo ? goV : Math.hypot(this.vel.x, this.vel.y);
    if (spd > 0.3 && !mo) this.yaw = angLerp(this.yaw, Math.atan2(this.vel.x, this.vel.y), 1 - Math.exp(-12 * dt));
    // splash when stepping into water
    const inWater = wading || swimming;   // the lagoon/streams and the indoor pool both splash as you step in
    if (inWater !== this.wasWater) { if (inWater) { sound(swimming ? 'plunge' : 'splash'); this.fx('splash', P.x, P.y + 0.2, P.z, swimming ? 16 : 10); } this.wasWater = inWater; }
    // my chibi
    const over = this.animOverride && now < this.animUntil ? this.animOverride : null;
    if (over && spd > 0.8 && over !== 'hands') this.animOverride = null;
    const moAnim: Anim | null = mo ? (mo.phase === 'go' ? (goV ? 'walk' : 'idle') : this.momentAnim(mo, this.me)) : null;
    const anim: Anim = moAnim ?? (swimming ? 'swim' : null) ?? over ?? (this.holdingWho ? 'hands' : spd > 0.3 ? 'walk' : 'idle');
    this.mine.play(anim); this.mine.speed = spd;
    this.mine.root.position.set(P.x, P.y, P.z); this.mine.root.rotation.y = this.yaw;
    this.relate(this.mine, this.pPos, anim, !!mo && mo.phase === 'play');
    this.mine.update(dt, !this.grounded);
    // what's in my hand: the hotbar tool (or the rod while casting)
    const want = (anim === 'cast' ? 'rod' : mo ? 'none' : this.heldId in TOOLS && this.toolFor(this.heldId as ToolId) ? this.heldId : 'none') as ToolId | 'none';
    this.mine.setTool(want, want === 'none' ? 0 : this.tier(want));
    // footsteps follow the walk cycle (one per foot), surface-aware
    if (swimming) { if (spd > 0.5 && (this.stepT -= dt) <= 0) { this.stepT = 0.6; sound('swim'); } }
    else if (this.mine.stepTick && this.grounded && spd > 0.6) sound('step:' + surf, { vol: Math.min(1, spd / 4) });
    this.mine.stepTick = false;
    const hearts = this.buffs.some((b) => b.b === 'hearts' && b.until > performance.now()) || !!this.world.unlocks?.trail;
    if (hearts && spd > 0.6 && (this.trailT -= dt) <= 0) { this.trailT = 0.18; this.hearts.burst(P.x, P.y + 0.15, P.z, 1, 0xff7db5, 0.2, 0.5, 0.3, 1.2, false); }
    // partner (interpolated)
    const ps = this.pSnap, sameScene = !!ps && ps.s === S.kind && performance.now() - this.pSeen < 20_000;
    this.them.root.visible = sameScene;
    if (ps && sameScene) {
      const T = this.v1.set(...ps.p), prevX = this.pPos.x, prevZ = this.pPos.z;
      if (mo && pl) {                                        // during a scene both phones place both people themselves
        const ex = pl.px - this.pPos.x, ez = pl.pz - this.pPos.z, d = Math.hypot(ex, ez), st = mo.phase === 'go' ? Math.min(1, (2.8 * dt) / (d || 1)) : 1 - Math.exp(-9 * dt);
        this.pPos.x += ex * st; this.pPos.z += ez * st; this.pPos.y += ((S.ground(this.pPos.x, this.pPos.z, P.y + 0.6) ?? P.y) - this.pPos.y) * (1 - Math.exp(-12 * dt)); this.pVel.set(0, 0, 0);
        this.pYaw = angLerp(this.pYaw, mo.phase === 'go' && d > 0.3 ? Math.atan2(ex, ez) : mo.pyaw + pl.a, 1 - Math.exp(-10 * dt));
      } else {
        // critically damped follow: no jerks between the ten updates a second
        const w = this.net.mode === 'p2p' ? 13 : 6.5, e = Math.exp(-w * dt);
        for (const c of ['x', 'y', 'z'] as const) { const d = this.pPos[c] - T[c], q = (this.pVel[c] + w * d) * dt; this.pPos[c] = T[c] + (d + q) * e; this.pVel[c] = (this.pVel[c] - w * q) * e; }
        if (this.pPos.distanceTo(T) > 6) { this.pPos.copy(T); this.pVel.set(0, 0, 0); }
        this.pYaw = angLerp(this.pYaw, ps.r, 1 - Math.exp(-10 * dt));
      }
      const raw = Math.hypot(this.pPos.x - prevX, this.pPos.z - prevZ) / Math.max(dt, 1e-3); this.them.speed += (Math.min(raw, 7) - this.them.speed) * (1 - Math.exp(-14 * dt));
      const pa: Anim = mo ? (mo.phase === 'go' ? 'walk' : this.momentAnim(mo, this.partner)) : (ps.a as Anim) || 'idle';
      if (mo?.phase === 'play') this.them.speed = 0;
      this.them.play(pa);
      this.them.setTool(pa === 'cast' ? 'rod' : mo ? 'none' : (ps.tl as ToolId) || 'none', ps.ti ?? 0);
      this.them.root.position.copy(this.pPos); this.them.root.rotation.y = this.pYaw;
      this.relate(this.them, this.player as any, pa, !!mo && mo.phase === 'play');
      this.them.update(dt, !mo && ps.p[1] - (S.ground(ps.p[0], ps.p[2], ps.p[1]) ?? ps.p[1]) > 0.15);
      this.them.stepTick = false;
      if ((ps.b ?? 0) & 1 && this.them.speed > 0.6 && Math.random() < dt * 5) this.hearts.burst(this.pPos.x, this.pPos.y + 0.15, this.pPos.z, 1, 0xff7db5, 0.2, 0.5, 0.3, 1.2, false);
    }
    this.partnerAt.x = this.pPos.x; this.partnerAt.y = this.pPos.y; this.partnerAt.z = this.pPos.z; this.partnerAt.here = sameScene;
    // gift parcels arc between you
    this.parcels = this.parcels.filter((pc) => {
      pc.t += dt / 1.3;
      const to = pc.to(), k = Math.min(1, pc.t);
      pc.mesh.position.lerpVectors(pc.from, to, k); pc.mesh.position.y += Math.sin(k * Math.PI) * 2.2; pc.mesh.rotation.y += dt * 5;
      if (Math.random() < dt * 30) this.sparks.burst(pc.mesh.position.x, pc.mesh.position.y, pc.mesh.position.z, 1, 0xff9ec4, 0.2, 0.3, 0.25, 0.6, false);
      if (k >= 1) {
        this.hearts.burst(to.x, to.y + 0.4, to.z, 14, 0xff7db5, 1, 1.5, 0.5, 1.4, false); sound('sparkle');
        if (!pc.mine) this.toast(`🎁 ${this.partnerName} sent you ${item(pc.item).icon} ${item(pc.item).name}!`, 'It is waiting in your gift box (inventory → Gifts)');
        this.cur.scene.remove(pc.mesh); pc.mesh.geometry.dispose(); (pc.mesh.material as THREE.Material).dispose();
        return false;
      }
      return true;
    });
    // send my snapshot
    if ((this.sendT -= dt) <= 0) { this.sendT = 0.1; this.net.send({ p: [P.x, P.y, P.z], r: this.yaw, a: anim, tl: want, ti: want === 'none' ? 0 : this.tier(want), b: hearts ? 1 : 0, s: S.kind, v: spd, t: Date.now() }); }
    // pets trot after their owner
    this.stepPets(dt, sameScene);
    // love meter + heart tether
    const dist = sameScene ? Math.hypot(this.pPos.x - P.x, this.pPos.z - P.z) : 99;
    const near = dist < 2.6;
    this.love = THREE.MathUtils.clamp(this.love + (near ? dt * 0.28 : -dt * 0.04), 0, 1);
    this.tether.visible = dist < 5.5 && dist > 1 && !mo;
    if (this.tether.visible) {
      const syn = this.synergy() > 1;
      (this.tether.material as THREE.LineBasicMaterial).color.setHex(syn ? 0xffd27a : 0xffb3d4);
      (this.tether.material as THREE.LineBasicMaterial).opacity = THREE.MathUtils.clamp((5.5 - dist) / 3, 0, 0.9);
      for (let i = 0; i < 20; i++) {
        const u = i / 19;
        this.tetherPos[i * 3] = THREE.MathUtils.lerp(P.x, this.pPos.x, u);
        this.tetherPos[i * 3 + 1] = THREE.MathUtils.lerp(P.y + 0.75, this.pPos.y + 0.75, u) + Math.sin(u * Math.PI) * (0.35 + Math.sin(this.t * 3) * 0.08);
        this.tetherPos[i * 3 + 2] = THREE.MathUtils.lerp(P.z, this.pPos.z, u);
      }
      this.tether.geometry.attributes.position.needsUpdate = true;
    }
    if (near && !mo && (this.heartT -= dt) <= 0) { this.heartT = 0.45; this.hearts.burst((P.x + this.pPos.x) / 2, P.y + 1.5, (P.z + this.pPos.z) / 2, 1, 0xff9ec4, 0.4, 0.8, 0.35, 2.2, false); }
    // shadows
    this.shadows.begin();
    this.shadows.put(P.x, S.ground(P.x, P.z, P.y + 0.1) ?? P.y, P.z, 0.9);
    if (sameScene) this.shadows.put(this.pPos.x, S.ground(this.pPos.x, this.pPos.z, this.pPos.y + 0.1) ?? this.pPos.y, this.pPos.z, 0.9);
    for (const p of this.pets) if (p.mesh.visible) this.shadows.put(p.x, p.y, p.z, 0.6);
    this.toys.update(dt, S, [{ x: P.x, y: P.y, z: P.z, vx: mo ? 0 : this.vel.x, vz: mo ? 0 : this.vel.y, mine: true }, ...(sameScene ? [{ x: this.pPos.x, y: this.pPos.y, z: this.pPos.z, vx: this.pVel.x, vz: this.pVel.z, mine: false }] : [])], (x, y, z, k) => this.shadows.put(x, y, z, k));
    this.shadows.end();
    // context action: nearest interactable in reach (10x per second is plenty, and keeps garbage low)
    if ((this.ctxT -= dt) <= 0) { this.ctxT = 0.1; this.pickCtx(); }
    // scene + particles
    S.update(dt, this.t, this);
    this.sparks.update(dt); this.hearts.update(dt);
    // camera: smooth follow with look-ahead at the fixed iso angle; scenes blend into their own close-up path
    this.camD += ((S.kind === 'over' ? 23 : 21) - this.camD) * (1 - Math.exp(-2.5 * dt));
    this.look.set(P.x + this.vel.x * 0.35, P.y + 0.6, P.z + this.vel.y * 0.35);
    this.camTarget.lerp(this.look, 1 - Math.exp(-(mo ? 4 : 8) * dt));
    const playing = mo?.phase === 'play' ? mo : null; if (playing) { this.momentBeats(playing, moT, dt); this.activityBeats(playing, moT, dt); }
    if (playing) {
      const s = sample(playing.spec.shots, moT), left = playing.from === 'shaurya', me0 = playing.from === this.me, A = me0 ? P : this.pPos, B = me0 ? this.pPos : P;
      this.shot = { x: A.x + (B.x - A.x) * s.at, y: playing.my + s.h, z: A.z + (B.z - A.z) * s.at, d: s.d, yaw: this.sceneYaw(playing.kind, s.yaw, left), pitch: s.pitch };
    }
    this.cine += ((playing && playing.until - ck > 700 ? 1 : 0) - this.cine) * (1 - Math.exp(-3.4 * dt)); if (!playing && this.cine < 0.002) this.cine = 0;
    const cq = this.cine * this.cine * (3 - 2 * this.cine), sh = this.shot, mixn = (a: number, b: number) => a + (b - a) * cq, cy = mixn(YAW, sh.yaw), cp = mixn(PITCH, sh.pitch), cd = this.camD * Math.pow(sh.d / this.camD, cq);
    this.cam1.set(mixn(this.camTarget.x, sh.x), mixn(this.camTarget.y, sh.y), mixn(this.camTarget.z, sh.z));
    this.camOff.set(Math.sin(cy) * Math.cos(cp) * cd, Math.sin(cp) * cd, Math.cos(cy) * Math.cos(cp) * cd);
    this.camera.position.copy(this.cam1).add(this.camOff);
    if (cq > 0.01) { const gc = S.ground(this.camera.position.x, this.camera.position.z, 30); if (gc !== null && S.kind === 'over') this.camera.position.y = Math.max(this.camera.position.y, gc + 0.45 * cq); }
    if (this.shakeA > 0.001) { this.camera.position.x += (Math.random() - 0.5) * this.shakeA; this.camera.position.y += (Math.random() - 0.5) * this.shakeA; this.shakeA *= Math.exp(-14 * dt); }
    this.camera.lookAt(this.cam1);
    if (this.post) { this.post.dof = cq * (playing?.spec.dof ?? 0.6); this.post.focus = this.camera.position.distanceTo(this.cam1); this.post.groundY = P.y; }
    this.mine.label.visible = false; this.them.label.visible = cq < 0.3;
    if (Q.pbr) { tickDay(); applyDay(S.scene, S.kind === 'inside'); this.lamps.update(dt, this.t, S.scene, this.cam1, S.kind === 'inside'); } else tickDay();   // low: only the sky and fog follow the clock
    LIGHT.caustT.value = this.t;
    const L = S.scene.userData.light as { sun: THREE.DirectionalLight } | null;
    if (L?.sun) {
      // the shadow box tightens around you in close-ups, so faces get crisp shadows
      const half = 17 + (4 - 17) * cq, sc = L.sun.shadow.camera; if (Math.abs(sc.right - half) > 0.01) { sc.left = sc.bottom = -half; sc.right = sc.top = half; sc.updateProjectionMatrix(); L.sun.shadow.normalBias = 0.03 * (half / 17); }
      const snap = (half * 2) / Q.shadowSize, tx = Math.round(this.cam1.x / snap) * snap, tz = Math.round(this.cam1.z / snap) * snap;
      L.sun.target.position.set(tx, this.cam1.y, tz); L.sun.position.copy(L.sun.target.position).addScaledVector(LIGHT.sunDir.value, 40);
      L.sun.target.updateMatrixWorld();
    }
    this.sunW.copy(this.cam1).addScaledVector(LIGHT.sunDir.value, 120);
    // see-through hole around me (canopies/pillars in front dissolve)
    this.camera.updateMatrixWorld();
    S.cull?.(this.camera, this.cam1, cq > 0.01); this.mine.detail(cq > 0.15); this.them.detail(cq > 0.15);
    this.v2.set(P.x, P.y + 0.85, P.z).project(this.camera);
    const db = this.renderer.getDrawingBufferSize(this.dbs);
    SEE.uP.value.set((this.v2.x * 0.5 + 0.5) * db.x, (this.v2.y * 0.5 + 0.5) * db.y); SEE.uR.value = db.y * (0.12 + 4 * cq); SEE.uZ.value = this.v2.z * 0.5 + 0.5 - 0.0004 - 0.01 * cq;
    // DOM overlays
    const tnow = performance.now();
    this.bubbles = this.bubbles.filter((b) => {
      if (tnow > b.until) { this.park('bubble', b.el); return false; }
      const pos = b.who === this.me ? P : this.pPos, [sx, sy] = this.project(pos.x, pos.y + 2.05, pos.z);
      b.el.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -100%)`;
      b.el.style.opacity = b.who === this.me || sameScene ? '1' : '0';
      return true;
    });
    for (const w of [this.me, this.partner]) {
      const el = this.speakEl[w]; if (!el) continue;
      const pos = w === this.me ? P : this.pPos, [sx, sy] = this.project(pos.x, pos.y + 2.02, pos.z);
      el.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -100%)`; el.style.opacity = w === this.me || sameScene ? '1' : '0';
    }
    this.pops = this.pops.filter((p) => {
      p.t += dt; if (p.t > 1.3) { this.park('popup', p.el); return false; }
      const [sx, sy] = this.project(p.x, p.y + p.t * 1.2, p.z);
      p.el.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -50%) scale(${1 + Math.min(p.t * 4, 0.3)})`; p.el.style.opacity = String(1 - Math.max(0, p.t - 0.8) * 2);
      return true;
    });
  }

  private pickCtx() {
    const P = this.player, S = this.cur;
    let best: Interactable | null = null, bd = 1e9;
    const list = S.interactables(P.x, P.z, P.y, this);
    for (const p of this.pets) if (p.mesh.visible) list.push({ id: 'pet:' + p.id, x: p.x, z: p.z, r: 1.3, label: `Pet ${PETS[p.id].name}`, icon: PETS[p.id].icon });
    for (const it of list) {
      if (it.y !== undefined && Math.abs(it.y - P.y) > 1.6) continue;
      const d = Math.hypot(it.x - P.x, it.z - P.z), rank = d - (it.tool && it.tool === this.heldId ? 1.2 : 0);   // what you hold decides what you reach for
      if (d < it.r && rank < bd) { bd = rank; best = it; }
    }
    // a held item gets the button unless something important (a door, a station, a chest…) is right here
    const h = this.heldId, important = best?.hint === 'important' || best?.id.startsWith('chest:') || best?.id.startsWith('rune:');
    if (!important && h !== 'none') {
      const I = item(h), have = (this.world.inv?.[h] ?? 0) > 0;
      let act: Interactable | null = null;
      if (PLACEABLE.has(h) && have && !(best && h === 'bouquet' && false)) act = { id: 'held:place', x: P.x, z: P.z, r: 9, label: `Place ${I.name}`, icon: I.icon };
      if (I.cat === 'treat' && have) act = { id: 'held:eat', x: P.x, z: P.z, r: 9, label: `Eat ${I.name}`, icon: I.icon };
      if (GIFTABLE(h) && have && this.partnerAt.here && Math.hypot(this.pPos.x - P.x, this.pPos.z - P.z) < 6 && (I.cat !== 'treat' || !act || best === null))
        act = I.cat === 'treat' && act ? act : { id: 'held:gift', x: P.x, z: P.z, r: 9, label: `Gift to ${this.partnerName}`, icon: '🎁' };
      if (h === 'hammer' && this.toolFor('hammer') && S.kind === 'over' && !best) act = { id: 'held:hammer', x: P.x, z: P.z, r: 9, label: 'Blueprints', icon: '🔨' };
      if (h === 'brush' && this.toolFor('brush') && S instanceof Interior && S.roomAt(P.x, P.z, P.y)) act = { id: 'held:brush', x: P.x, z: P.z, r: 9, label: 'Paint this room', icon: '🖌️' };
      if (act && (!best || !best.tool || PLACEABLE.has(h) || I.cat === 'treat')) best = act;
    }
    if (!best && S instanceof Overworld && this.toolFor('can') && (h === 'can' || h === 'none') && S.plantAt(P.x, P.z + 0.8)) best = { id: 'plant', x: P.x, z: P.z, r: 1, label: 'Plant sapling (1🌼)', icon: '🌱', tool: 'can' };
    this.ctx = best;
  }

  private stepPets(dt: number, partnerHere: boolean) {
    const now = Date.now();
    for (const p of this.pets) {
      const mineP = p.owner === this.me;
      p.mesh.visible = mineP || partnerHere;
      if (!p.mesh.visible) continue;
      const ox = mineP ? this.player.x : this.pPos.x, oz = mineP ? this.player.z : this.pPos.z, oy = mineP ? this.player.y : this.pPos.y;
      let tx = ox - 0.9, tz = oz + 0.6;
      if (p.target) { [tx, tz] = p.target; if (Math.hypot(tx - p.x, tz - p.z) < 0.4) { const o = this.cur as Overworld; o.sniff?.(tx, tz); p.target = null; this.toast(`${PETS[p.id].icon} ${PETS[p.id].name} sniffed out something shiny!`, 'Follow the sparkles and dig it up'); sound('shimmer'); } }
      const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
      if (d > 0.3) { const sp = Math.min(d * 2.2, p.target ? 5 : 6); const nx = p.x + (dx / d) * sp * dt, nz = p.z + (dz / d) * sp * dt; const g = this.cur.ground(nx, nz, p.y + 0.5); if (g !== null) { p.x = nx; p.z = nz; p.y = g; } else if (d > 3) { p.x = tx; p.z = tz; p.y = oy; } p.yaw = angLerp(p.yaw, Math.atan2(dx, dz), 1 - Math.exp(-8 * dt)); }
      if (d > 8) { p.x = ox; p.z = oz; p.y = oy; }
      p.hop = Math.max(0, p.hop - dt);
      const hop = (d > 0.3 ? Math.abs(Math.sin(this.t * 10 + p.id.length)) * 0.12 : 0) + Math.sin(p.hop * 10) * p.hop * 0.6;
      p.mesh.position.set(p.x, p.y + hop, p.z); p.mesh.rotation.y = p.yaw;
      const shiny = this.cur instanceof Overworld ? this.cur.sniffMark() : null;
      if (shiny && Math.random() < dt * 6) this.sparks.burst(shiny.x, heightGuess(this.cur, shiny.x, shiny.z), shiny.z, 1, 0xfff0b0, 0.3, 1.2, 0.3, 0.8);
    }
    // the owner's phone sends its pet off to sniff now and then
    const mine = this.pets.filter((p) => p.owner === this.me);
    if (mine.length && this.cur instanceof Overworld && (this.sniffT -= dt) <= 0) {
      this.sniffT = 55 + Math.random() * 35;
      const p = mine[Math.floor(Math.random() * mine.length)], a = Math.random() * 6.28;
      const tx = this.player.x + Math.cos(a) * 5, tz = this.player.z + Math.sin(a) * 5;
      if (this.cur.ground(tx, tz, 5) !== null && now) p.target = [tx, tz];
    }
  }

  private partnerCompass() {
    const ps = this.pSnap, alive = !!ps && performance.now() - this.pSeen < 20_000;
    if (!alive || ps!.s !== this.cur.kind) return { pBiome: null, pArrow: null, pDist: 0 };
    const dx = ps!.p[0] - this.player.x, dz = ps!.p[2] - this.player.z, d = Math.hypot(dx, dz);
    const sx = dx * Math.cos(YAW) - dz * Math.sin(YAW), up = -dx * Math.sin(YAW) - dz * Math.cos(YAW);
    const pb = this.cur instanceof Overworld ? biomeOf(ps!.p[0], ps!.p[2]) : null;
    return { pBiome: pb, pArrow: d > 13 ? Math.round((Math.atan2(-up, sx) * 180) / Math.PI / 5) * 5 : null, pDist: Math.round(d) };
  }
  private emitHud() {
    const ps = this.pSnap, partnerScene = ps && performance.now() - this.pSeen < 20_000 ? ps.s : null;
    const c = this.ctx;
    const h: HudState = {
      ctx: c ? { label: c.label, icon: c.icon, tint: c.id.startsWith('held:') && !['held:gift', 'held:hammer', 'held:brush'].includes(c.id) ? item(this.heldId).tint : undefined,
        locked: (c.needs && !this.toolFor(c.needs)) || (c.minTier && c.tool && this.tier(c.tool) < c.minTier) ? '🔒' : undefined } : null,
      love: Math.round(this.love * 100) / 100, near: this.them.root.visible && Math.hypot(this.pPos.x - this.player.x, this.pPos.z - this.player.z) < 2.8,
      scene: this.cur.kind, holding: !!this.holdingWho, partnerScene, fps: this.fps, calls: this.renderer.info.render.calls, link: this.net.mode, dpr: this.dpr, tier: Q.tier,
      synergy: this.synergy() > 1, moment: !!this.moment,
      biome: this.cur instanceof Overworld ? this.cur.biome : null, held: this.heldId,
      buffs: this.buffs.filter((b) => b.until > performance.now()).map((b) => ({ b: b.b, left: Math.ceil((b.until - performance.now()) / 10000) * 10 })),
      tri: this.renderer.info.render.triangles,
      ...this.partnerCompass(),
    };
    const key = JSON.stringify(h);
    if (key !== this.lastHud) { this.lastHud = key; this.o.onHud(h); }
  }

  dispose() {
    this.alive = false; cancelAnimationFrame(this.raf);
    if (this.cur.kind === 'over') resume = { ...this.player, yaw: this.yaw, at: Date.now() };
    window.removeEventListener('resize', this.resize); window.removeEventListener('keydown', this.kd); window.removeEventListener('keyup', this.ku);
    this.net.close();
    this.cur.scene.remove(...this.owned());
    this.cur.dispose(); this.mine.dispose(); this.them.dispose();
    this.pets.forEach((p) => p.mesh.geometry.dispose());
    [this.sparks.points, this.hearts.points, this.tether, this.shadows.mesh].forEach((o: any) => { o.geometry.dispose(); o.material.dispose(); });
    this.bubbles.forEach((b) => b.el.remove()); this.pops.forEach((p) => p.el.remove()); Object.values(this.pool).flat().forEach((e) => e.remove()); Object.values(this.speakEl).forEach((e) => e?.remove());
    this.parcels.forEach((p) => p.mesh.geometry.dispose());
    this.toys.dispose(); this.kissHeart.geometry.dispose(); (this.kissHeart.material as THREE.Material).dispose(); this.env?.dispose();
    this.post?.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss();
  }
}

const heightGuess = (s: SceneAPI, x: number, z: number) => (s.ground(x, z, 10) ?? 0) + 0.2;
