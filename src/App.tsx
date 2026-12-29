import { AnimatePresence, motion } from 'framer-motion';
import { House, Menu, RotateCw, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { PEOPLE, type Who } from './config/people';
import { moodById } from './config/moodPhotos';
import { getDoc, roomIdFor, setDoc, ROOT, getStatus } from './lib/sync';
import { VelvetProvider, isOnline, useVelvet, type Session } from './lib/velvet';
import { MoodRail, PresenceStage, Settings, Tap, TeaseLayer, Toasts, spring } from './ui/shell';
import { Checkup } from './ui/rooms/Checkup';
import { Cuddle } from './ui/rooms/Cuddle';
import { Sunday } from './ui/rooms/Sunday';
import { Capsule } from './ui/rooms/Capsule';
import { Gate, Countdown, Title } from './ui/Gate';
import { Studio, UpdateModal } from './ui/Studio';
import { music, unlockAudio } from './world/sound';
import { SOLO, startSoloBot } from './dev/soloBot';
import { Ico } from './ui/icons';
import { AutoUpdate } from './ui/AutoUpdate';
import { installedBuild } from './lib/updater';

const World = lazy(() => import('./ui/World').then((m) => ({ default: m.World })));

const DRAWERS = [
  { id: 'care', ico: 'checkup', short: 'Checkup', label: 'Us Checkup & Open Heart', C: Checkup },
  { id: 'cuddle', ico: 'cuddle', short: 'Cuddle', label: 'Cuddle Corner', C: Cuddle },
  { id: 'sunday', ico: 'sunday', short: 'Sunday', label: 'Sunday Safe Space', C: Sunday },
  { id: 'capsule', ico: 'capsule', short: 'Someday', label: 'Until We Marry', C: Capsule },
];
const SKEY = 'us:session';
// The passcode is never stored in the app or the repo. It hashes to our room id; only that room exists in Firestore,
// so any other code finds nothing. Sessions from the old partner-code pairing (no v: 2) must enter the passcode.
const SESSION_V = 2;
const load = (): Session | null => { try { return JSON.parse(localStorage.getItem(SKEY) ?? 'null'); } catch { return null; } };
const deviceId = () => { let d = localStorage.getItem('us:device'); if (!d) { d = crypto.randomUUID(); localStorage.setItem('us:device', d); } return d; };

export default function App() {
  // ?as=arushi|shaurya lets two demo windows act as two phones
  const [s, setS] = useState<Session | null>(() => {
    const as = new URLSearchParams(location.search).get('as');
    let saved = load();
    if (saved && saved.v !== SESSION_V) saved = null;
    return as && saved ? { ...saved, who: as as Who } : saved;
  });
  useEffect(() => {
    const u = () => unlockAudio();
    window.addEventListener('pointerdown', u);
    return () => window.removeEventListener('pointerdown', u);
  }, []);
  return (
    <>
      <div className="rotate"><div className="col center"><RotateCw size={44} /><h2>Turn your phone sideways</h2><div className="muted">us!! is played in landscape.</div></div></div>
      <AutoUpdate />
      {!s ? <Pairing onPaired={(x) => { localStorage.setItem(SKEY, JSON.stringify(x)); setS(x); }} /> : (
        <VelvetProvider s={s}>
          <Home onLeave={() => { setDoc(`${ROOT}/${s.roomId}`, { seats: { [s.who]: null } }); localStorage.removeItem(SKEY); setS(null); }} />
        </VelvetProvider>
      )}
    </>
  );
}

type Phase = 'title' | 'gate' | 'countdown' | 'world';
const AUTOPLAY = new URLSearchParams(location.search).has('awake');   // two-window tests skip the title

function Home({ onLeave }: { onLeave: () => void }) {
  const { me, partner, states, tease, status, toast, base, setMe } = useVelvet();
  useEffect(() => (SOLO ? startSoloBot(base, partner) : undefined), [base, partner]);
  // tell the partner which build this phone runs (the gate nudges whoever is behind)
  useEffect(() => { installedBuild().then(({ build }) => setMe({ build })); }, []); // eslint-disable-line
  const [drawer, setDrawer] = useState<string | null>(null);
  const [settings, setSettings] = useState(false), [studio, setStudio] = useState(false);
  const [phase, setPhase] = useState<Phase>(AUTOPLAY ? 'gate' : 'title');
  const [startAt, setStartAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  // STRICT both-online lock: the world mounts only while both phones are in the app
  const meOn = isOnline(states[me], now) || !document.hidden, pOn = isOnline(states[partner], now);
  const both = phase !== 'title' && meOn && pOn && !!states[partner].playing;   // both must have pressed Play
  const playing = phase !== 'title';
  useEffect(() => { setMe({ playing }); }, [playing, setMe]);
  const lostAt = useRef(0);
  useEffect(() => {
    if (both) {
      lostAt.current = 0;
      if (phase === 'gate') {
        // both phones compute the same start moment from the two presence timestamps
        let at = Math.max(states[me].since ?? 0, states[partner].since ?? 0) + 3500;
        if (at - Date.now() < 1500 || at - Date.now() > 5000) at = Date.now() + 3000;   // always long enough to see the countdown
        setStartAt(at); setPhase('countdown');
      }
      return;
    }
    if (phase === 'gate' || phase === 'title') return;
    // partner hid the app → leave at once; silent drop → short grace for flaky networks
    const hard = states[partner].online === false || states[partner].playing === false;
    if (!lostAt.current) lostAt.current = Date.now();
    if (hard || Date.now() - lostAt.current > 6000) {
      setPhase('gate');
      if (phase === 'world') toast(`🌙 ${PEOPLE[partner].name} left our world`, 'Everything is saved. The gate opens again when you are both here.');
    }
  }, [both, now, phase, states, me, partner, toast]);
  useEffect(() => { if (phase === 'gate' || phase === 'title') music('home', 'meadow'); }, [phase]);
  const bothRef = useRef(both); bothRef.current = both;
  const enterWorld = useCallback(() => setPhase(bothRef.current ? 'world' : 'gate'), []);

  const [dock, setDock] = useState(false);
  const D = DRAWERS.find((d) => d.id === drawer);
  const menu = phase !== 'world';   // the calm opening menu (gate + countdown); the world has its own HUD (theme-world.css)
  const pm = moodById(states[partner].mood);
  return (
    <motion.div className={'app' + (menu ? ' menu' : '')} animate={{ rotate: tease?.kind === 'flip' ? 180 : 0 }} transition={{ type: 'spring', stiffness: 120, damping: 14 }}>
      {phase === 'world' ? (
        <Suspense fallback={<div className="gate"><div className="brand" style={{ fontSize: 40 }}>us!!</div></div>}>
          <World openDrawer={setDrawer} />
        </Suspense>
      ) : phase === 'title' ? <Title onPlay={() => setPhase('gate')} onSettings={() => setSettings(true)} /> : <Gate onBack={() => setPhase('title')} />}
      {phase === 'countdown' && <Countdown at={startAt} onDone={enterWorld} />}
      {/* partner's mood tints the light */}
      {!menu && <div className="tint" style={{ background: `radial-gradient(circle at 80% 20%, ${pm.tint}55, transparent 60%)` }} />}
      {phase === 'title' ? null : menu ? (
        <nav className="menubar" aria-label="Our spaces">
          <span className="wordmark">us!!</span>
          <div className="tabs-pill">
            {DRAWERS.map((d) => (
              <button key={d.id} className={'tabp' + (drawer === d.id ? ' on' : '')} title={d.label} aria-pressed={drawer === d.id} onClick={() => setDrawer(drawer === d.id ? null : d.id)}>
                <Ico name={d.ico} /><span>{d.short}</span>
              </button>
            ))}
          </div>
          <div className="menubar-end">
            {me === 'shaurya' && <button className="roundb" title="Creator Update Studio" aria-label="Creator Update Studio" onClick={() => setStudio(true)}><Ico name="studio" /></button>}
            <button className="roundb" title="Settings" aria-label="Settings" onClick={() => setSettings(true)}><Ico name="settings" /></button>
          </div>
        </nav>
      ) : (
        <nav className={'hud dock' + (dock ? ' open' : '')} aria-label="Our spaces">
          <button className="dock-toggle" aria-label={dock ? 'Close menu' : 'Menu'} aria-expanded={dock} onClick={() => setDock(!dock)}>{dock ? <X size={22} /> : <Menu size={22} />}</button>
          <div className="dock-items" {...(dock ? {} : { inert: '' })}>
            {DRAWERS.map((d) => <button key={d.id} title={d.label} onClick={() => { setDock(false); setDrawer(d.id); }}><Ico name={d.ico} size={20} /><small>{d.short}</small></button>)}
            <button title="Main screen" onClick={() => { setDock(false); setPhase('title'); }}><House size={20} /><small>Main screen</small></button>
            <button title="Settings" onClick={() => { setDock(false); setSettings(true); }}><Ico name="settings" size={20} /><small>Settings</small></button>
            {me === 'shaurya' && <button title="Creator Update Studio" onClick={() => { setDock(false); setStudio(true); }}><Ico name="studio" size={20} /><small>Studio</small></button>}
          </div>
        </nav>
      )}
      {status === 'denied' && <div className="hud banner" style={{ left: '50%', transform: 'translateX(-50%)', bottom: 8 }}>Live sync is blocked by Firestore rules — deploy firestore.us.rules.</div>}
      {!menu && <PresenceStage />}
      {menu && phase !== 'title' && <MoodRail />}
      <AnimatePresence>
        {D && (
          <>
            <motion.div key="bg" className="drawer-bg" onClick={() => setDrawer(null)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
            <motion.div key="dr" className="glass drawer" initial={{ x: '-105%' }} animate={{ x: 0 }} exit={{ x: '-105%' }} transition={spring}>
              <div className="row" style={{ marginBottom: 10 }}>
                <div className="grow"><div className="small muted drawer-kicker"><Ico name={D.ico} size={16} /> {D.label}</div></div>
                <button className="iconb" aria-label="Close" onClick={() => setDrawer(null)}><X size={20} /></button>
              </div>
              <D.C />
            </motion.div>
          </>
        )}
      </AnimatePresence>
      <Toasts />
      <TeaseLayer />
      <UpdateModal />
      {settings && <Settings onClose={() => setSettings(false)} onLeave={onLeave} />}
      {studio && <Studio onClose={() => setStudio(false)} />}
    </motion.div>
  );
}

function Pairing({ onPaired }: { onPaired: (s: Session) => void }) {
  const [code, setCode] = useState('');
  const [who, setWho] = useState<Who | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const roomId = await roomIdFor(code), dev = deviceId(), path = `${ROOT}/${roomId}`;
      const room = await getDoc(path);
      // demo mode (no Firebase) has nothing to check against, so the first code creates the local world
      if (!room && getStatus() !== 'demo') { setCode(''); throw new Error('Wrong passcode. This world is only for us two.'); }
      const seats = room?.seats ?? {};
      if (seats[who!] && seats[who!] !== dev) {
        // the same name on another phone: allowed only if that phone has been away 10+ minutes (e.g. reinstalled app)
        const st = await getDoc(`${path}/state/${who}`);
        if (st?.lastSeen && Date.now() - st.lastSeen < 10 * 60_000) throw new Error(`${PEOPLE[who!].name} is already in on another phone right now.`);
      }
      const next = { ...seats, [who!]: dev };
      await setDoc(path, { seats: next, maxMembers: 2, createdAt: room?.createdAt ?? Date.now() });
      onPaired({ roomId, who: who!, deviceId: dev, v: SESSION_V });
    } catch (e: any) {
      const c = String(e?.code ?? '');
      setErr(c.includes('permission') || c.includes('unavailable') ? 'Could not reach our world. Check the internet and try again.' : e?.message || 'Could not open');
    }
    setBusy(false);
  };
  return (
    <main className="pair">
      <motion.section className="pair-card" initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}>
        <h1 className="wordmark big">us!!</h1>
        <p className="lede">A tiny world for exactly two people.</p>
        <label className="lbl" htmlFor="pc">Our passcode</label>
        <input id="pc" className="field pc" type="password" inputMode="numeric" autoComplete="off" placeholder="••••••••" value={code} maxLength={8}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.key === 'Enter' && who && code.length === 8 && go()} />
        <span className="lbl" id="who-l">Who are you?</span>
        <div className="seg" role="radiogroup" aria-labelledby="who-l">
          {(['arushi', 'shaurya'] as Who[]).map((w) => (
            <button key={w} role="radio" aria-checked={who === w} className={'seg-b' + (who === w ? ' on' : '')} onClick={() => setWho(w)}>{PEOPLE[w].name}</button>
          ))}
        </div>
        {err && <div className="err" role="alert">{err}</div>}
        <button className="cta" disabled={busy || code.length !== 8 || !who} onClick={go}>{busy ? 'Opening…' : 'Enter us!!'}</button>
        <p className="fine">{getStatus() === 'demo' ? 'Demo mode: no Firebase keys, data stays on this device.' : 'Two seats only, one device each. The world opens when you are both here.'}</p>
      </motion.section>
    </main>
  );
}
