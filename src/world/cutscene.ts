// The close-up camera for shared moments. Each moment is a short film: a list of camera keys (who it looks at, how
// high, how far, from which side) joined by one smooth curve, with letterbox bars and soft focus. The two of you stand
// across the screen, so `at` 0 is whoever started the moment and 1 is the other person.
import * as THREE from 'three';
export interface Shot { t: number; at: number; h: number; d: number; yaw: number; pitch: number; fov?: number }
export interface Moment { gap: number; secs: number; label: string; dof: number; shots: Shot[]; anims: [string, string] }
const deg = Math.PI / 180;
export const MOMENTS: Record<string, Moment> = {
  hug: { gap: 0.34, secs: 5.2, label: 'A warm hug', dof: 0.9, anims: ['hug', 'hug'], shots: [
    { t: 0, at: 0.5, h: 0.95, d: 8, yaw: 10, pitch: 20 }, { t: 1.2, at: 0.5, h: 1.08, d: 5.2, yaw: -14, pitch: 9 }, { t: 3, at: 0.5, h: 1.2, d: 4.0, yaw: -34, pitch: 7 }, { t: 5.2, at: 0.5, h: 1.16, d: 4.5, yaw: -52, pitch: 10 }] },
  kiss: { gap: 1.7, secs: 5.0, label: 'Blew a kiss', dof: 0.85, anims: ['kiss', 'caught'], shots: [
    { t: 0, at: 0.35, h: 1.1, d: 6.4, yaw: 8, pitch: 12 }, { t: 0.75, at: 0.1, h: 1.24, d: 4.0, yaw: 26, pitch: 6 }, { t: 1.15, at: 0.25, h: 1.24, d: 4.2, yaw: 18, pitch: 6 }, { t: 1.75, at: 0.85, h: 1.2, d: 4.0, yaw: -22, pitch: 6 }, { t: 3.3, at: 0.94, h: 1.2, d: 3.6, yaw: -28, pitch: 5 }, { t: 5, at: 0.55, h: 1.08, d: 6.2, yaw: -6, pitch: 12 }] },
  pat: { gap: 0.62, secs: 4.4, label: 'Head pats', dof: 0.85, anims: ['pat', 'patted'], shots: [
    { t: 0, at: 0.5, h: 1.05, d: 7, yaw: 0, pitch: 16 }, { t: 1, at: 0.6, h: 1.22, d: 4.5, yaw: -20, pitch: 8 }, { t: 2.9, at: 0.72, h: 1.26, d: 3.9, yaw: -32, pitch: 7 }, { t: 4.4, at: 0.55, h: 1.16, d: 5, yaw: -24, pitch: 11 }] },
  dance: { gap: 0.8, secs: 7.2, label: 'Dancing together', dof: 0.55, anims: ['dance', 'dance'], shots: [
    { t: 0, at: 0.5, h: 0.9, d: 9, yaw: 0, pitch: 22 }, { t: 2, at: 0.5, h: 0.92, d: 6.2, yaw: -24, pitch: 10 }, { t: 4.6, at: 0.5, h: 0.98, d: 5.4, yaw: 16, pitch: 8 }, { t: 7.2, at: 0.5, h: 0.86, d: 8, yaw: 34, pitch: 24 }] },
  whisper: { gap: 0.62, secs: 3.6, label: '', dof: 0.8, anims: ['whisper', 'listen'], shots: [
    { t: 0, at: 0.5, h: 1.1, d: 7, yaw: 0, pitch: 16 }, { t: 1, at: 0.6, h: 1.24, d: 4.6, yaw: 16, pitch: 8 }, { t: 3.6, at: 0.6, h: 1.24, d: 4.3, yaw: 24, pitch: 8 }] },
  hands: { gap: 0.6, secs: 2.8, label: 'Holding hands', dof: 0.7, anims: ['hands', 'hands'], shots: [
    { t: 0, at: 0.5, h: 0.9, d: 8, yaw: 0, pitch: 18 }, { t: 1, at: 0.5, h: 0.95, d: 5.2, yaw: 10, pitch: 9 }, { t: 2.8, at: 0.5, h: 1.05, d: 5.0, yaw: 20, pitch: 9 }] },
  sunset: { gap: 0.62, secs: 13, label: 'Watching the sunset', dof: 0.35, anims: ['sit', 'sit'], shots: [{ t: 0, at: 0.5, h: 0.8, d: 8, yaw: 24, pitch: 14 }, { t: 3.5, at: 0.5, h: 0.85, d: 5.4, yaw: 10, pitch: 7 }, { t: 9, at: 0.5, h: 0.95, d: 4.6, yaw: -10, pitch: 5 }, { t: 13, at: 0.5, h: 1.1, d: 6.5, yaw: -22, pitch: 8 }] },
  picnic: { gap: 0.95, secs: 8, label: 'A picnic for two', dof: 0.35, anims: ['sit', 'sit'], shots: [{ t: 0, at: 0.5, h: 0.7, d: 8, yaw: -18, pitch: 24 }, { t: 2.5, at: 0.5, h: 0.65, d: 5.2, yaw: -6, pitch: 13 }, { t: 6, at: 0.5, h: 0.7, d: 4.6, yaw: 12, pitch: 10 }, { t: 8, at: 0.5, h: 0.8, d: 6.5, yaw: 22, pitch: 18 }] },
  stars: { gap: 0.62, secs: 11, label: 'Counting stars', dof: 0.35, anims: ['sit', 'sit'], shots: [{ t: 0, at: 0.5, h: 0.8, d: 8, yaw: 20, pitch: 16 }, { t: 3.5, at: 0.5, h: 1.0, d: 5.2, yaw: 8, pitch: 3 }, { t: 8, at: 0.5, h: 1.3, d: 5.0, yaw: -8, pitch: 1 }, { t: 11, at: 0.5, h: 1.2, d: 7, yaw: -18, pitch: 8 }] },
  fishing: { gap: 1.5, secs: 7, label: 'Fishing together', dof: 0.35, anims: ['cast', 'cast'], shots: [{ t: 0, at: 0.5, h: 0.9, d: 9, yaw: -20, pitch: 22 }, { t: 2.5, at: 0.5, h: 0.85, d: 6.2, yaw: -8, pitch: 11 }, { t: 5.5, at: 0.5, h: 0.9, d: 5.6, yaw: 14, pitch: 9 }, { t: 7, at: 0.5, h: 0.9, d: 7, yaw: 22, pitch: 16 }] },
  lanterns: { gap: 0.9, secs: 9, label: 'Two wishes, going up', dof: 0.35, anims: ['wave', 'wave'], shots: [{ t: 0, at: 0.5, h: 0.9, d: 8, yaw: 18, pitch: 16 }, { t: 3, at: 0.5, h: 1.3, d: 6.4, yaw: 6, pitch: 3 }, { t: 6.5, at: 0.5, h: 2.0, d: 7.2, yaw: -8, pitch: -2 }, { t: 9, at: 0.5, h: 1.8, d: 9, yaw: -16, pitch: 8 }] },
  campfire: { gap: 0.95, secs: 9, label: 'By the fire', dof: 0.35, anims: ['sit', 'sit'], shots: [{ t: 0, at: 0.5, h: 0.7, d: 8, yaw: -16, pitch: 20 }, { t: 3, at: 0.5, h: 0.65, d: 5, yaw: -6, pitch: 10 }, { t: 7, at: 0.5, h: 0.7, d: 4.5, yaw: 12, pitch: 8 }, { t: 9, at: 0.5, h: 0.8, d: 6, yaw: 20, pitch: 14 }] },
  leaves: { gap: 1.1, secs: 6, label: 'Leaf fight!', dof: 0.35, anims: ['wave', 'wave'], shots: [{ t: 0, at: 0.5, h: 0.9, d: 8, yaw: -18, pitch: 18 }, { t: 2, at: 0.5, h: 1.1, d: 5.4, yaw: -6, pitch: 8 }, { t: 4.5, at: 0.5, h: 1.1, d: 5, yaw: 12, pitch: 7 }, { t: 6, at: 0.5, h: 1, d: 6.5, yaw: 20, pitch: 14 }] },
  snowman: { gap: 1.3, secs: 6.5, label: 'He looks like you', dof: 0.35, anims: ['pat', 'pat'], shots: [{ t: 0, at: 0.5, h: 0.8, d: 8, yaw: -18, pitch: 18 }, { t: 2, at: 0.5, h: 0.8, d: 5.4, yaw: -6, pitch: 9 }, { t: 5, at: 0.5, h: 0.9, d: 5, yaw: 12, pitch: 8 }, { t: 6.5, at: 0.5, h: 0.9, d: 6.5, yaw: 20, pitch: 14 }] },
  bouquet: { gap: 0.8, secs: 5, label: 'Flowers for you', dof: 0.85, anims: ['give', 'take'], shots: [
    { t: 0, at: 0.5, h: 1, d: 7, yaw: 10, pitch: 16 }, { t: 1, at: 0.4, h: 1.12, d: 4.6, yaw: 22, pitch: 8 }, { t: 3, at: 0.8, h: 1.2, d: 4.0, yaw: -18, pitch: 7 }, { t: 5, at: 0.6, h: 1.1, d: 5, yaw: -26, pitch: 11 }] },
};
const V = ['at', 'h', 'd', 'yaw', 'pitch'] as const;
/** Catmull-Rom through the keys, so the camera never stops or jerks between them */
export function sample(shots: Shot[], t: number) {
  let i = 0; while (i < shots.length - 2 && shots[i + 1].t <= t) i++;
  const b = shots[i], c = shots[i + 1], a = shots[Math.max(0, i - 1)], d = shots[Math.min(shots.length - 1, i + 2)], span = c.t - b.t, u = THREE.MathUtils.clamp((t - b.t) / span, 0, 1), o = {} as Record<(typeof V)[number], number>;
  for (const k of V) {
    const m0 = i === 0 ? 0 : ((c[k] - a[k]) / (c.t - a.t)) * span, m1 = i + 2 >= shots.length ? 0 : ((d[k] - b[k]) / (d.t - b.t)) * span, u2 = u * u, u3 = u2 * u;
    o[k] = (2 * u3 - 3 * u2 + 1) * b[k] + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * c[k] + (u3 - u2) * m1;
  }
  o.yaw *= deg; o.pitch *= deg; return o;
}
