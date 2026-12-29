import { Volume2, VolumeX, X } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { MOODS, moodById, moodPhoto } from '../config/moodPhotos';
import { PEOPLE, type Who } from '../config/people';
import { isOnline, useVelvet, type PersonState } from '../lib/velvet';
import { buzz, isMuted, setMuted, sfx, musicLevel, setMusicLevel } from '../lib/fx';
import { MUSIC_CREDIT } from '../audio/BiomeAudioManager';
import { setTierPref, tierPref, type TierPref } from '../world/quality';
import { makeCutout } from '../lib/media';
import { syncMute } from '../world/sound';

const PC = matchMedia('(hover: hover) and (pointer: fine)').matches;
export const spring = { type: 'spring', stiffness: 420, damping: 22 } as const;
export const Tap = ({ children, className = '', onClick, disabled, style, title }: { children: ReactNode; className?: string; onClick?: () => void; disabled?: boolean; style?: React.CSSProperties; title?: string }) => (
  <motion.button className={className} style={style} title={title} disabled={disabled} whileTap={{ scale: 0.92 }} whileHover={{ scale: 1.03 }} transition={spring}
    onClick={() => { sfx('tap'); buzz('light'); onClick?.(); }}>{children}</motion.button>
);

export function Avatar({ who, st, cut = false }: { who: Who; st: PersonState; cut?: boolean }) {
  const src = cut ? st.cutout ?? moodPhoto(who, st.mood) : moodPhoto(who, st.mood, st.cutout);
  if (!src) return <div className="mono">{PEOPLE[who].initial}</div>;
  return cut && !st.cutout ? <img src={src} style={{ width: 58, height: 58, borderRadius: '50%', objectFit: 'cover' }} /> : <img src={src} alt={PEOPLE[who].name} />;
}

/* floating rose petals + light bokeh */
export function Particles() {
  const bits = useMemo(() => Array.from({ length: 14 }, (_, i) => ({ l: Math.random() * 100, s: 8 + Math.random() * 10, d: 9 + Math.random() * 10, dl: -Math.random() * 18, i })), []);
  return (
    <div className="petals">
      {[0, 1, 2, 3].map((i) => <div key={'b' + i} className="bokeh" style={{ left: `${15 + i * 22}%`, top: `${20 + (i % 2) * 40}%`, width: 90 + i * 30, height: 90 + i * 30, animationDelay: `${-i * 3}s` }} />)}
      {bits.map((b) => <div key={b.i} className="petal" style={{ left: `${b.l}%`, width: b.s, height: b.s, animationDuration: `${b.d}s`, animationDelay: `${b.dl}s` }} />)}
    </div>
  );
}

/** titles written for chat carry a leading emoji; the plaque reads cleaner without it */
const plain = (s: string) => s.replace(/^[\p{Extended_Pictographic}\u{FE0F}\u{200D}\s]+(?=\S)/u, '');
export function Toasts() {
  const { toasts } = useVelvet();
  return (
    <div className="toasts">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} className="glass toast" initial={{ y: -20, opacity: 0, scale: 0.95 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ opacity: 0, x: 40 }} transition={spring}>
            <b>{plain(t.title)}</b>{t.body && <div className="small muted">{t.body}</div>}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/* TOP-RIGHT: the two of us. Partner's live mood photo (tap to poke) and mine (tap to change my mood). */
function Face({ who, st, on }: { who: Who; st: PersonState; on: boolean }) {
  const m = moodById(st.mood), e = Math.round(Math.max(5, Math.min(100, st.energy ?? 70)));
  return (
    <span className={'face-in' + (on ? '' : ' away')}>
      <svg className="energy" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24" /><circle className="on" cx="26" cy="26" r="24" pathLength={100} strokeDasharray={`${e} 100`} style={{ stroke: PEOPLE[who].aura }} /></svg>
      <span className="pic"><Avatar who={who} st={st} /></span>
      <i className="mood" aria-hidden="true">{m.emoji}</i>
    </span>
  );
}
export function PresenceStage() {
  const { me, partner, states, send, setMe, toast, ripple } = useVelvet();
  const [pick, setPick] = useState(false);
  const pOn = isOnline(states[partner]), mine = states[me].mood, pm = moodById(states[partner].mood);
  const poke = () => { send('poke'); sfx('pop'); buzz([25, 60, 25]); toast('Poke sent', `${PEOPLE[partner].name} will feel it`); };
  return (
    <div className="hud people">
      <button className="stage" onClick={poke} aria-label={`Poke ${PEOPLE[partner].name}`}>
        <Face who={partner} st={states[partner]} on={pOn} />
        <span className="who"><b>{PEOPLE[partner].name}</b><small>{pOn ? pm.label.split(' ')[0] : 'Away'}</small></span>
        <AnimatePresence>
          {ripple > 0 && <motion.span key={ripple} className="ring" initial={{ scale: 0.6, opacity: 0.9 }} animate={{ scale: 2.4, opacity: 0 }} transition={{ duration: 1 }} />}
        </AnimatePresence>
      </button>
      <button className={'mine' + (pick ? ' on' : '')} onClick={() => { setPick(!pick); sfx('tap'); }} aria-expanded={pick} aria-label="Change my mood"><Face who={me} st={states[me]} on /></button>
      <AnimatePresence>
        {pick && (
          <>
            <div className="mood-bg" onClick={() => setPick(false)} />
            <motion.div className="moodpop" initial={{ opacity: 0, y: -8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.18 }}>
              {MOODS.map((m) => (
                <button key={m.id} className={'moodbtn' + (mine === m.id ? ' on' : '')} title={m.label} aria-pressed={mine === m.id}
                  onClick={() => { setPick(false); if (mine === m.id) return; setMe({ mood: m.id, moodAt: Date.now() }); send('mood', m.id); sfx(m.priority ? 'chime' : 'shimmer'); buzz('medium'); }}>
                  <i>{m.emoji}</i><span>{m.label.split(' ')[0]}</span>
                </button>
              ))}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

/* RIGHT-SIDE dual mood bar: partner's live mood photo on top, my 1-tap selector below */
export function MoodRail() {
  const { me, partner, states, setMe, send } = useVelvet();
  const pm = moodById(states[partner].mood), mine = states[me].mood;
  const myMood = moodById(mine);
  return (
    <div className="rail">
      <div className="who">{PEOPLE[partner].name}</div>
      <div className="portrait" style={{ ['--tint' as any]: pm.tint }}>
        <AnimatePresence mode="popLayout">
          <motion.div key={(states[partner].mood ?? '') + (states[partner].cutout ? 'c' : '')} style={{ position: 'absolute', inset: 0 }} initial={{ opacity: 0, scale: 1.1 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.6 }}>
            <Avatar who={partner} st={states[partner]} />
          </motion.div>
        </AnimatePresence>
        <div className={'fx ' + pm.fx} />
      </div>
      <div className="who" style={{ color: pm.tint }}>{pm.emoji} {pm.label.split(' ')[0]}</div>
      <hr />
      <div className="who">You · {myMood.emoji}</div>
      <div className="moods">
      {MOODS.map((m) => (
        <motion.button key={m.id} className={'moodbtn' + (mine === m.id ? ' on' : '')} title={m.label} whileTap={{ scale: 0.8, rotate: -8 }} transition={spring}
          onClick={() => { if (mine === m.id) return; setMe({ mood: m.id, moodAt: Date.now() }); send('mood', m.id); sfx(m.priority ? 'chime' : 'shimmer'); buzz('medium'); }}>
          {m.emoji}
        </motion.button>
      ))}
      </div>
    </div>
  );
}

/* partner's live screen teases */
export function TeaseLayer() {
  const { tease, clearTease, send } = useVelvet();
  const [wiped, setWiped] = useState<number[]>([]);
  const [pos, setPos] = useState({ x: 0, y: 0, n: 0 });
  const kisses = useMemo(() => Array.from({ length: 14 }, () => ({ x: 5 + Math.random() * 70, y: 10 + Math.random() * 75, r: -30 + Math.random() * 60 })), [tease]);
  useEffect(() => {
    if (!tease) return;
    const t = setTimeout(clearTease, tease.kind === 'flip' ? Math.max(0, tease.until - Date.now()) : 60_000);
    return () => clearTimeout(t);
  }, [tease, clearTease]);
  useEffect(() => { if (tease?.kind === 'kisses' && wiped.length >= kisses.length) { setWiped([]); clearTease(); } }, [wiped, kisses, tease, clearTease]);
  if (!tease || tease.kind === 'flip') return null;
  if (tease.kind === 'kisses') {
    return (
      <div style={{ position: 'fixed', inset: 0, zIndex: 90 }} onPointerMove={(e) => {
        const i = kisses.findIndex((k, j) => !wiped.includes(j) && Math.hypot(k.x * innerWidth / 100 + 22 - e.clientX, k.y * innerHeight / 100 + 22 - e.clientY) < 46);
        if (i >= 0) { setWiped((w) => [...w, i]); sfx('pop'); buzz('light'); }
      }}>
        <div className="glass card center" style={{ position: 'absolute', left: 16, right: 16, bottom: 120 }}>Wipe off all the kisses with your thumb 💋</div>
        {kisses.map((k, i) => !wiped.includes(i) && <motion.div key={i} className="kiss" style={{ left: `${k.x}%`, top: `${k.y}%`, rotate: k.r }} initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}>💋</motion.div>)}
      </div>
    );
  }
  // runaway "Say I Love You" button
  return (
    <div className="sheet-bg" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div className="glass card center col" style={{ width: '86%', height: 300, position: 'relative' }}>
        <h3>Say it. You know you want to.</h3>
        <motion.button className="btn" style={{ position: 'absolute', left: `calc(30% + ${pos.x}px)`, top: `calc(55% + ${pos.y}px)` }} animate={{ x: 0 }}
          onPointerEnter={() => pos.n < 4 && setPos({ x: (Math.random() - 0.5) * 160, y: (Math.random() - 0.5) * 160, n: pos.n + 1 })}
          onClick={() => { send('reply', 'I love you 💗 (caught the runaway button)'); sfx('shimmer'); setPos({ x: 0, y: 0, n: 0 }); clearTease(); }}>Say I Love You</motion.button>
      </div>
    </div>
  );
}

export function Settings({ onClose, onLeave }: { onClose: () => void; onLeave: () => void }) {
  const { me, states, setMe, toast, status } = useVelvet();
  const [busy, setBusy] = useState('');
  const [mute, setMute] = useState(isMuted());
  const [vol, setVol] = useState(musicLevel());
  const [gfx, setGfx] = useState<TierPref>(tierPref());
  const pick = async (f?: File) => {
    if (!f) return;
    try { setBusy('Starting…'); const c = await makeCutout(f, setBusy); setMe({ cutout: c }); toast('✨ New cutout saved', 'Your partner sees it live'); }
    catch (e) { console.warn(e); toast('Cutout failed', 'Try a brighter photo with you in front'); }
    setBusy('');
  };
  return (
    <div className="sheet-bg" onClick={onClose}>
      <motion.div className="glass sheet col" onClick={(e) => e.stopPropagation()} initial={{ y: 400 }} animate={{ y: 0 }} transition={spring}>
        <div className="row"><h2 className="grow">Settings</h2><button className="iconb" aria-label="Close" onClick={onClose}><X size={20} /></button></div>
        <div className="row">
          <div className="portrait" style={{ width: 70, height: 90 }}><Avatar who={me} st={states[me]} /></div>
          <div className="col grow">
            <b>Your profile cutout</b>
            <span className="small muted">Background is removed right on your phone, fully offline and private.</span>
            <label className="btn ghost center">{busy || 'Upload photo'}<input type="file" accept="image/*" hidden disabled={!!busy} onChange={(e) => pick(e.target.files?.[0])} /></label>
          </div>
        </div>
        <Tap className="btn ghost" onClick={() => { setMuted(!mute); setMute(!mute); syncMute(); }}>{mute ? <VolumeX size={18} /> : <Volume2 size={18} />} {mute ? 'Sound effects off' : 'Sound effects on'}</Tap>
        <label className="row small" style={{ gap: 10 }}>Music
          <input type="range" min={0} max={1} step={0.05} value={vol} onChange={(e) => { const v = Number(e.target.value); setVol(v); setMusicLevel(v); syncMute(); }} />
          <span style={{ width: 34 }}>{Math.round(vol * 100)}%</span>
        </label>
        <div className="small muted">{MUSIC_CREDIT}</div>
        <div className="col" style={{ gap: 6 }}>
          <b className="small">Graphics</b>
          <div className="row wrap" style={{ gap: 8 }}>
            {(['auto', 'low', 'medium', 'high'] as TierPref[]).map((t) => (
              <Tap key={t} className={'pill' + (gfx === t ? ' on' : '')} onClick={() => { setTierPref(t); setGfx(t); window.dispatchEvent(new Event('us-gfx')); }}>{t === 'auto' ? 'Auto' : t[0].toUpperCase() + t.slice(1)}</Tap>
            ))}
          </div>
          <span className="small muted">Auto picks for this device. Low runs smoothest. Medium adds real materials, glow and colour grading. High adds sun shadows, light shafts through the trees, contact shading and water reflections.</span>
        </div>
        {PC && <div className="col" style={{ gap: 6 }}><b className="small">Keyboard</b><div className="keys-list small">{[['WASD', 'Move'], ['Space', 'Jump'], ['E', 'Action'], ['1-7', 'Hold a slot'], ['I', 'Pouch'], ['M', 'Map'], ['Q', 'Emotes'], ['Esc', 'Close']].map(([k, l]) => <span key={k}><kbd>{k}</kbd>{l}</span>)}</div></div>}
        <div className="small muted">Sync: {status === 'live' ? 'live' : status === 'demo' ? 'demo, this device only' : 'blocked by Firestore rules'}</div>
        <Tap className="btn ghost" onClick={onLeave}>Unpair this phone</Tap>
      </motion.div>
    </div>
  );
}
