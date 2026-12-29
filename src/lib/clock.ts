// Two phones never show exactly the same time, and one set by hand can be minutes off. Everything that asks "is this
// fresh?" about the partner's timestamps goes through here, so a wrong clock can't keep the world closed.
let skew = 0, last = 0, guess: number | null = null;
/** feed every partner heartbeat; the difference counts only when two live beats in a row agree (a stored, old one never does) */
export function heardBeat(lastSeen: number | undefined, now = Date.now()) {
  if (!lastSeen || lastSeen === last) return;
  const first = !last, d = now - lastSeen; last = lastSeen;
  if (first) return;
  if (guess !== null && Math.abs(d - guess) < 4000) skew = Math.abs(d) > 3000 ? Math.min(d, guess) : 0;
  guess = d;
}
/** a partner's timestamp in this device's time */
export const local = (t: number) => t + skew;
/** how long ago the partner wrote t, in ms */
export const age = (t: number) => Date.now() - local(t);
