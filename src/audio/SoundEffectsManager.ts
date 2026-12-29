// Foley engine. sfx/real holds field recordings found through Openverse (CC0 and CC BY, credited in
// public/audio/CREDITS.txt); the rest is Kenney's RPG / Impact / Interface packs, OpenGameArt water splashes and our own
// kiss recordings. Decoded once into Web Audio buffers. Every play picks a random variation and nudges the
// pitch 0.95x-1.05x so nothing ever sounds repetitive. A tiny synth only steps in if a file fails to load.
import { duckMusic } from './BiomeAudioManager';

const B = `${import.meta.env.BASE_URL}audio/sfx/`;
const seq = (dir: string, stem: string, n: number, pad = 3, from = 0, ext = 'ogg') => Array.from({ length: n }, (_, i) => `${dir}/${stem}${String(i + from).padStart(pad, '0')}.${ext}`);
/** a field recording with n takes: real/<stem>_1.ogg … */
const real = (stem: string, n: number) => seq('real', stem + '_', n, 1, 1);
const list = (dir: string, names: string[]) => names.map((n) => `${dir}/${n}`);

/** alt: the older recording that plays if a file of this bank can't be loaded */
interface Bank { files: string[]; vol: number; rate?: [number, number]; duck?: number; alt?: string[] }
const BANKS: Record<string, Bank> = {
  // footsteps (surface-aware)
  'step:grass': { files: real('grass', 4), vol: 0.62, alt: seq('impact', 'footstep_grass_', 5) },
  'step:snow': { files: real('snow', 6), vol: 0.6, alt: seq('impact', 'footstep_snow_', 5) },
  'step:leaves': { files: real('leaves', 6), vol: 0.58, alt: seq('impact', 'footstep_grass_', 5) },
  'step:sand': { files: real('sand', 4), vol: 0.55, alt: seq('impact', 'footstep_snow_', 5) },
  'step:wood': { files: real('plank', 7), vol: 0.6, alt: seq('impact', 'footstep_wood_', 5) },
  'step:carpet': { files: real('carpet', 5), vol: 0.75, alt: seq('impact', 'footstep_carpet_', 5) },
  'step:stone': { files: seq('impact', 'footstep_concrete_', 5), vol: 0.48 },
  'step:water': { files: real('wade', 4), vol: 0.62, rate: [1.1, 1.3] },
  swim: { files: real('swim', 3), vol: 0.55, rate: [0.9, 1.05], alt: list('water', ['splash_02.ogg', 'splash_05.ogg', 'splash_08.ogg']) },
  // movement
  jump: { files: real('cloth', 4), vol: 0.6, rate: [1.1, 1.25] },
  land: { files: real('landgrass', 4), vol: 0.5, alt: seq('impact', 'impactSoft_medium_', 5) },
  'land:wood': { files: real('plank', 7), vol: 0.9, rate: [0.76, 0.84], alt: seq('impact', 'impactPlank_medium_', 5) },
  'land:snow': { files: real('snow', 6), vol: 0.9, rate: [0.8, 0.9], alt: seq('impact', 'footstep_snow_', 5) },
  swoosh: { files: real('cloth', 4), vol: 0.52, rate: [1.3, 1.5] },
  // gathering & crafting
  chop: { files: real('chop', 5), vol: 0.75, alt: seq('impact', 'impactWood_medium_', 5) },
  chopHeavy: { files: real('chopbig', 3), vol: 0.8, alt: list('rpg', ['chop.ogg']).concat(seq('impact', 'impactWood_heavy_', 5)) },
  clink: { files: seq('impact', 'impactMining_', 5), vol: 0.4 },
  crystal: { files: real('crystal', 3), vol: 0.85, alt: seq('impact', 'impactGlass_light_', 5) },
  pick: { files: real('pick', 3), vol: 0.75, alt: list('ui', ['pluck_001.ogg', 'pluck_002.ogg']) },
  sickle: { files: list('rpg', ['knifeSlice.ogg', 'knifeSlice2.ogg']), vol: 0.22 },
  collect: { files: real('pop', 5), vol: 0.75, rate: [1, 1.15], alt: list('ui', ['drop_001.ogg', 'drop_002.ogg', 'drop_003.ogg']) },
  coins: { files: real('coins', 2), vol: 0.85, alt: list('rpg', ['handleCoins.ogg']) },
  catch: { files: real('sparkle', 3), vol: 0.9, rate: [1.05, 1.15], alt: list('ui', ['select_002.ogg']) },
  cast: { files: real('cast', 1), vol: 0.75, rate: [0.92, 1.08], alt: list('rpg', ['cloth2.ogg']) },
  reel: { files: real('reel', 2), vol: 0.6, alt: list('rpg', ['cloth2.ogg']) },
  fish: { files: real('fish', 3), vol: 0.75, alt: seq('water', 'splash_', 6, 2, 1) },
  splash: { files: [...real('plop', 3), ...real('fish', 3)], vol: 0.6, alt: seq('water', 'splash_', 6, 2, 1) },
  plunge: { files: real('splash', 3), vol: 0.42, alt: seq('water', 'splash_', 6, 2, 1) },      // a whole person going in
  sizzle: { files: real('sizzle', 2), vol: 0.8, alt: list('rpg', ['metalPot1.ogg']) },
  eat: { files: real('eat', 2), vol: 0.75, alt: list('ui', ['drop_002.ogg']) },
  ignite: { files: real('ignite', 1), vol: 0.75, alt: list('rpg', ['metalClick.ogg']) },
  anvil: { files: real('anvil', 4), vol: 0.85, alt: seq('impact', 'impactMetal_medium_', 5) },
  build: { files: real('build', 3), vol: 0.85, alt: seq('impact', 'impactPlank_medium_', 5) },
  scroll: { files: real('page', 3), vol: 0.85, alt: list('rpg', ['bookFlip1.ogg']) },
  book: { files: real('cover', 1), vol: 0.75, alt: list('rpg', ['bookClose.ogg']) },
  chest: { files: list('rpg', ['doorOpen_1.ogg', 'doorOpen_2.ogg']), vol: 0.3, rate: [1.05, 1.15] },
  latch: { files: real('latch', 2), vol: 0.8, alt: list('rpg', ['metalLatch.ogg']) },
  // the shared activities (engine: sound('scene:' + kind) when a scene starts; the others simply have none)
  'scene:campfire': { files: real('scene_fire', 1), vol: 0.9, rate: [1, 1] },
  'scene:leaves': { files: real('scene_leaves', 1), vol: 0.8 },
  'scene:snowman': { files: real('scene_snow', 1), vol: 0.8 },
  'scene:lanterns': { files: real('ignite', 1), vol: 0.6, rate: [0.8, 0.9] },
  'scene:fishing': { files: real('reel', 2), vol: 0.55 },
  'scene:picnic': { files: real('eat', 2), vol: 0.6 },
  // house & water
  door: { files: list('rpg', ['creak1.ogg', 'creak2.ogg', 'creak3.ogg']), vol: 0.45 },
  doorShut: { files: real('shut', 4), vol: 1.1 },
  bubbles: { files: list('water', ['bubble_01.ogg', 'bubble_02.ogg', 'bubble_03.ogg']), vol: 0.35 },
  // romance & plushies
  kiss: { files: list('kiss', ['kiss.mp3', 'kiss-back.mp3', 'smack.mp3']), vol: 0.58, rate: [0.97, 1.04], duck: 1800 },
  hug: { files: real('hug', 2), vol: 1.45, rate: [0.97, 1.03], duck: 1800, alt: list('ui', ['confirmation_002.ogg']) },
  squeak: { files: real('squeak', 6), vol: 0.75, rate: [1.15, 1.35], duck: 900 },
  squish: { files: real('rustle', 3), vol: 0.9, rate: [0.85, 1], alt: list('ui', ['drop_004.ogg']) },
  heartbeat: { files: seq('impact', 'impactSoft_heavy_', 5), vol: 0.35, rate: [0.6, 0.7] },
  // chimes: Koshi and wind chimes instead of interface beeps
  chime: { files: real('chime', 4), vol: 1.15, rate: [0.97, 1.03], duck: 1200, alt: seq('impact', 'impactBell_heavy_', 5) },
  bell: { files: real('bell', 1), vol: 1.35, rate: [0.95, 1.05], alt: seq('impact', 'impactBell_heavy_', 5) },
  shimmer: { files: real('shimmer', 2), vol: 1.3, rate: [0.97, 1.05], alt: list('ui', ['glass_002.ogg']) },
  sparkle: { files: real('sparkle', 3), vol: 0.75, alt: list('ui', ['glass_001.ogg']) },
  ding: { files: real('ding', 2), vol: 1.45, rate: [0.98, 1.04], alt: list('ui', ['confirmation_001.ogg']) },
  unlock: { files: real('unlock', 2), vol: 1.5, rate: [0.98, 1.02], alt: list('ui', ['confirmation_004.ogg']) },
  notify: { files: real('notify', 2), vol: 1.6, rate: [0.98, 1.02], alt: list('ui', ['confirmation_002.ogg']) },
  flare: { files: real('flare', 1), vol: 2, rate: [0.98, 1.02], alt: list('ui', ['maximize_008.ogg']) },
  // interface: soft wood, paper and bubbles
  pop: { files: real('pop', 5), vol: 1.1, alt: list('ui', ['drop_002.ogg', 'pluck_001.ogg']) },
  miss: { files: real('wood', 1), vol: 1.1, rate: [0.58, 0.64], alt: list('ui', ['back_002.ogg']) },
  click: { files: real('wood', 1), vol: 0.95, rate: [0.96, 1.06], alt: list('ui', ['click_002.ogg']) },
  tick: { files: real('wood', 1), vol: 0.8, rate: [1.18, 1.3], alt: list('ui', ['tick_001.ogg']) },
  select: { files: real('wood', 1), vol: 1.1, rate: [0.82, 0.9], alt: list('ui', ['select_001.ogg']) },
  open: { files: real('page', 3), vol: 0.75, rate: [1, 1.1], alt: list('ui', ['open_001.ogg']) },
  close: { files: real('cover', 3), vol: 0.75, alt: list('ui', ['close_001.ogg']) },
  gift: { files: real('page', 3), vol: 1.2, rate: [0.85, 0.95], duck: 1200, alt: list('rpg', ['bookFlip1.ogg']) },
  // one pluck, re-pitched per note
  harp: { files: list('ui', ['pluck_002.ogg']), vol: 0.55 },
};
/** seamless looped ambiences (mono, about 20 s); played by setAmbience */
const BEDS: Record<string, { file: string; vol: number }> = {
  meadow: { file: 'real/bed_meadow.ogg', vol: 0.3 },
  stream: { file: 'real/bed_stream.ogg', vol: 0.16 },
  crickets: { file: 'real/bed_crickets.ogg', vol: 0.12 },
  pines: { file: 'real/bed_pines.ogg', vol: 0.28 },
  waves: { file: 'real/bed_waves.ogg', vol: 0.28 },
  leaves: { file: 'real/bed_leaves.ogg', vol: 0.25 },
  hearth: { file: 'real/bed_hearth.ogg', vol: 0.2 },
};
// short aliases used around the app
const ALIAS: Record<string, string> = { step: 'step:grass', stepWood: 'step:wood', tap: 'click' };

let ctx: AudioContext | null = null, out: GainNode | null = null, muted = false;
const buffers = new Map<string, AudioBuffer | null>(), loading = new Map<string, Promise<AudioBuffer | null>>();
const ac = () => {
  if (!ctx) { ctx = new AudioContext(); out = ctx.createGain(); out.gain.value = 0.9; out.connect(ctx.destination); }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
};
function load(file: string) {
  if (buffers.has(file)) return Promise.resolve(buffers.get(file)!);
  if (!loading.has(file)) {
    loading.set(file, fetch(B + file).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); })
      .then((a) => ac().decodeAudioData(a)).then((b) => (buffers.set(file, b), b)).catch(() => (buffers.set(file, null), null)));
  }
  return loading.get(file)!;
}
const last = new Map<string, number>();
/** play a named sound; vol multiplies the bank volume, rate overrides the pitch */
export function playSfx(name: string, opt: { vol?: number; rate?: number; delay?: number } = {}) {
  if (muted) return;
  const bank = BANKS[ALIAS[name] ?? name]; if (!bank) return;
  try {
    const c = ac(), prev = last.get(name) ?? -1;
    let i = Math.floor(Math.random() * bank.files.length);
    if (bank.files.length > 1 && i === prev) i = (i + 1) % bank.files.length;      // never the same take twice in a row
    last.set(name, i);
    if (bank.duck) duckMusic(bank.duck);
    let alt = 1;      // the older packs are mastered hotter than the field recordings
    load(bank.files[i]).then((buf) => { if (buf || !bank.alt) return buf; alt = 0.5; return load(bank.alt[i % bank.alt.length]); }).then((buf) => {
      if (!buf) return fallback(name);
      if (muted) return;
      const s = c.createBufferSource(), g = c.createGain();
      s.buffer = buf;
      const [r0, r1] = bank.rate ?? [0.95, 1.05];
      s.playbackRate.value = opt.rate ?? r0 + Math.random() * (r1 - r0);
      g.gain.value = bank.vol * alt * (opt.vol ?? 1) * (0.88 + Math.random() * 0.2);      // a little louder or softer every time
      s.connect(g).connect(out!); s.start(c.currentTime + (opt.delay ?? 0));
    });
  } catch { /* audio is locked until the first tap */ }
}
/** sampled harp note (the piano and the music studio): one pluck sample re-pitched per note */
export function playNote(midi: number) { playSfx('harp', { rate: 2 ** ((midi - 72) / 12) }); }
export function setSfxMuted(m: boolean) { muted = m; if (m) stopBed(0.2); else startBed(); }

/* ---------- ambience: one quiet looped recording per place, under the music ---------- */
interface Bed { name: string; src: AudioBufferSourceNode; g: GainNode }
let bed: Bed | null = null, wanted: string | null = null, unlocked = false;
function stopBed(secs: number) {
  if (!bed || !ctx) return;
  const { src, g } = bed, t = ctx.currentTime; bed = null;
  g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + secs); src.stop(t + secs + 0.05);
}
function startBed() {
  const name = wanted; if (!name || muted || !unlocked || document.hidden || bed?.name === name) return;
  const b = BEDS[name]; if (!b) return;
  load(b.file).then((buf) => {
    if (!buf || wanted !== name || muted || document.hidden || bed?.name === name) return;
    try {
      const c = ac(), src = c.createBufferSource(), g = c.createGain(), t = c.currentTime;
      src.buffer = buf; src.loop = true; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(b.vol, t + 3);
      src.connect(g).connect(out!); src.start(t, Math.random() * buf.duration); bed = { name, src, g };
      for (const o of Object.values(BEDS)) if (o.file !== b.file) { buffers.delete(o.file); loading.delete(o.file); }      // keep one bed in memory
    } catch { /* */ }
  });
}
/** crossfade to a place's ambience (a name in BEDS), or null for silence */
export function setAmbience(name: string | null) {
  if (name === wanted) return;
  wanted = name && BEDS[name] ? name : null;
  if (bed && bed.name !== wanted) stopBed(2.5);
  startBed();
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) stopBed(0.3); else startBed(); });
/** decode the common sounds right after the first tap so the first footstep isn't late */
export function warmSfx() {
  try { ac(); } catch { return; }
  unlocked = true; startBed();
  warm(['step:grass', 'step:wood', 'step:stone', 'jump', 'land', 'chop', 'clink', 'collect', 'pop', 'click', 'kiss', 'hug', 'door', 'splash', 'select', 'open', 'close']);
}
/** decode sounds ahead of time (nothing happens before the first tap) */
export function warm(names: string[]) { if (unlocked) names.forEach((n) => BANKS[n]?.files.forEach((f) => load(f))); }

// only used if a file can't be fetched or decoded (the sound still happens, just simpler)
function fallback(name: string) {
  try {
    const c = ac(), t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    const f = name.startsWith('step') ? 180 : name === 'kiss' ? 1400 : name.includes('chop') ? 150 : 660;
    o.type = 'sine'; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 1.4, t + 0.1);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(name.startsWith('step') ? 0.02 : 0.06, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g).connect(out!); o.start(t); o.stop(t + 0.2);
  } catch { /* */ }
}
export const SFX_NAMES = Object.keys(BANKS);
