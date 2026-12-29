// The world's sound facade: every effect is a real recorded sample (src/audio/SoundEffectsManager.ts) and the
// soundtrack is the zone-crossfaded Kevin MacLeod set (src/audio/BiomeAudioManager.ts).
import { isMuted, musicLevel } from '../lib/fx';
import { playNote, playSfx, setAmbience, setSfxMuted, warm, warmSfx } from '../audio/SoundEffectsManager';
import { setMusicMuted, setMusicVolume, setZone, unlockMusic } from '../audio/BiomeAudioManager';
import type { Zone } from '../data/biomes';

// the ground of these biomes is 'grass' to the engine; here it gets its own footsteps
const GROUND: Partial<Record<Zone, Record<string, string>>> = {
  frost: { 'step:grass': 'step:snow', land: 'land:snow' },
  amber: { 'step:grass': 'step:leaves' },
};
/** the quiet recorded ambience of each place */
const AMBIENCE: Record<Zone, string | null> = {
  prairie: 'meadow', sakura: 'stream', azure: 'crickets', cliffs: 'pines', lagoon: 'waves', amber: 'leaves', frost: 'pines', home: 'hearth', night: 'crickets',
};
let zone: Zone | null = null;
export const sound = (name: string, opt?: { vol?: number; rate?: number; delay?: number }) => { if (!isMuted()) playSfx((zone && GROUND[zone]?.[name]) || name, opt); };
export const note = (midi: number) => { if (!isMuted()) playNote(midi); };
/** music for a zone (biome, house, night) */
export const music = (z: Zone | null, air = z && AMBIENCE[z]) => { zone = z; setZone(z); setAmbience(air); warmGround(); };
const warmGround = () => { if (zone) warm(zone === 'lagoon' ? ['step:sand', 'plunge'] : Object.values(GROUND[zone] ?? {})); };
/** call after the sound settings change */
export function syncMute() { setSfxMuted(isMuted()); const m = musicLevel(); setMusicMuted(m <= 0); setMusicVolume(m); }
let warmed = false;
export function unlockAudio() { if (!warmed) { warmed = true; syncMute(); warmSfx(); warmGround(); } unlockMusic(); }
syncMute();
