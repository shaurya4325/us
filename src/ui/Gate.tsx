import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { LogOut, Play } from 'lucide-react';
import { PEOPLE, type Who } from '../config/people';
import { isOnline, useVelvet } from '../lib/velvet';
import { Ico } from './icons';
import { moodPhoto } from '../config/moodPhotos';
import { buzz, native, sfx } from '../lib/fx';
import { spring } from './shell';
import { Logo, TitleScene } from './TitleScene';

/** shown whenever only one of you is in the app: the 3D world stays unmounted */
/** close the game: the PC app closes its window, Android goes to the home screen, a browser tab cannot close itself */
export const canQuit = () => !!(window as any).usDesktop || native;
const quit = () => { const d = (window as any).usDesktop; if (d) d.quit(); else (window as any).UsApp?.quit?.(); };

/** a person's picture: their own cutout first, then the photo of their mood, then their initial */
function Pic({ who }: { who: Who }) {
  const { states } = useVelvet(), src = states[who].cutout ?? moodPhoto(who, states[who].mood);
  const [bad, setBad] = useState<string | null>(null);
  return src && src !== bad ? <img src={src} alt="" onError={() => setBad(src)} /> : <span>{PEOPLE[who].initial}</span>;
}

/** the first thing you see: Play, Settings, Quit, in front of our island */
export function Title({ onPlay, onSettings }: { onPlay: () => void; onSettings: () => void }) {
  const { me, partner, states } = useVelvet();
  const pOn = isOnline(states[partner]), name = PEOPLE[partner].name;
  return (
    <main className="gate title">
      <TitleScene />
      <motion.section className="title-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}>
        <h1 className="wordmark big" aria-label="us!!"><Logo /></h1>
        <p className="lede">Gather, build a home and explore, together.</p>
        <div className="title-btns">
          <button className="cta" onClick={() => { sfx('shimmer'); onPlay(); }}><Play size={24} fill="currentColor" /> Play</button>
          <button className="btn ghost" onClick={onSettings}><Ico name="settings" /> Settings</button>
          {canQuit() && <button className="btn ghost" onClick={quit}><LogOut size={18} /> Quit</button>}
        </div>
      </motion.section>
      <div className={'title-us' + (pOn ? ' on' : '')} role="status">
        <span className="title-pics">{[me, partner].map((w) => <span key={w} className="title-pic" style={{ ['--tint' as any]: PEOPLE[w].aura }}><Pic who={w} /></span>)}</span>
        <span className="title-say"><i />{pOn ? (states[partner].playing ? `${name} is waiting for you` : `${name} is online`) : `${name} is not online yet`}</span>
      </div>
    </main>
  );
}

export function Gate({ onBack }: { onBack: () => void }) {
  const { me, partner, states, send, toast } = useVelvet();
  const [cool, setCool] = useState(0);
  useEffect(() => { if (cool <= 0) return; const t = setTimeout(() => setCool(cool - 1), 1000); return () => clearTimeout(t); }, [cool]);
  const pOn = isOnline(states[partner]) && !!states[partner].playing;
  const summon = () => {
    send('summon'); sfx('flare'); buzz([40, 60, 40]); setCool(30);
    toast(`${PEOPLE[partner].name} has been summoned`, 'Their phone is buzzing with a gate chime');
  };
  const person = (who: Who, here: boolean) => (
    <div className={'person' + (here ? '' : ' away')} style={{ ['--tint' as any]: PEOPLE[who].aura }}>
      <div className="avatar"><Pic who={who} /></div>
      <b>{PEOPLE[who].name}{who === me ? ' (you)' : ''}</b>
      <span className="state"><i />{here ? 'Here now' : 'Not here yet'}</span>
    </div>
  );
  return (
    <main className="gate">
      <TitleScene />
      <motion.section className="gate-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}>
        <div className="pair-row">
          {person(me, true)}
          <div className="link" aria-hidden="true"><span /><Ico name="heart" size={20} /><span /></div>
          {person(partner, pOn)}
        </div>
        <h1>{pOn ? 'Opening our world…' : `Waiting for ${PEOPLE[partner].name}`}</h1>
        <p>Our world opens when we're both here. The spaces above still work while you wait.</p>
        {!!states[me].build && !!states[partner].build && states[me].build !== states[partner].build && (
          <p className="gate-note">{(states[me].build ?? 0) < (states[partner].build ?? 0) ? `${PEOPLE[partner].name} has a newer version (build ${states[partner].build}). Update yours to play together.` : `${PEOPLE[partner].name} is on an older version (build ${states[partner].build}). Ask them to tap Update.`}</p>
        )}
        <div className="gate-btns">
        <button className="cta" disabled={cool > 0 || pOn} onClick={summon}>
          <Ico name="bell" />{cool > 0 ? `Summoned · ${cool}s` : `Summon ${PEOPLE[partner].name}`}
        </button>
        <button className="btn ghost" onClick={onBack}>Main screen</button>
        </div>
      </motion.section>
    </main>
  );
}

/** synchronized countdown + clouds parting, then the world mounts on both phones */
export function Countdown({ at, onDone }: { at: number; onDone: () => void }) {
  const [n, setN] = useState(Math.max(0, Math.ceil((at - Date.now()) / 1000)));
  useEffect(() => {
    const t = setInterval(() => {
      const left = at - Date.now();
      setN(Math.max(0, Math.ceil(left / 1000)));
      if (left <= 0) { clearInterval(t); onDone(); }
    }, 100);
    return () => clearInterval(t);
  }, [at, onDone]);
  useEffect(() => { if (n > 0) { sfx('heartbeat'); buzz([30]); } }, [n]);
  return (
    <div className="countdown">
      <motion.div className="part" style={{ left: 0 }} initial={{ x: 0 }} animate={{ x: n <= 1 ? '-70vw' : 0 }} transition={{ duration: 1.1, ease: 'easeInOut' }} />
      <motion.div className="part" style={{ right: 0 }} initial={{ x: 0 }} animate={{ x: n <= 1 ? '70vw' : 0 }} transition={{ duration: 1.1, ease: 'easeInOut' }} />
      <div className="col center" style={{ zIndex: 92 }}>
        <div className="cd-title">You're both here</div>
        <AnimatePresence mode="popLayout"><motion.div key={n} className="n" initial={{ scale: 1.35, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }} transition={spring}>{n || <Ico name="heart" size={64} />}</motion.div></AnimatePresence>
        <div className="cd-sub">Entering our world together</div>
      </div>
    </div>
  );
}
