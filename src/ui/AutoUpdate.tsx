// "A new version is ready" card shown on both phones as soon as a newer build is published: Update now downloads it
// inside the app (with progress) and opens Android's installer. Later hides it for a few hours.
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { MAIN_APP, PC_APP, Updater, installedBuild, latestRelease, type Release } from '../lib/updater';
import { Ico } from './icons';

type Step = 'offer' | 'downloading' | 'ready' | 'permission' | 'error';
const SNOOZE = 'us:updSnooze';

export function AutoUpdate() {
  const [rel, setRel] = useState<Release | null>(null), [mine, setMine] = useState(0);
  const [step, setStep] = useState<Step>('offer'), [pct, setPct] = useState(0), [err, setErr] = useState('');
  const check = useCallback(async () => {
    const me = await installedBuild();
    if (me.pkg !== MAIN_APP && me.pkg !== 'web' && me.pkg !== 'pc') return;                   // the solo test copy never self-updates
    if (me.pkg === 'web' && !new URLSearchParams(location.search).has('updtest')) return;
    setMine(me.build);
    const r = await latestRelease();
    if (!r || r.build <= me.build) return;
    try { const s = JSON.parse(localStorage.getItem(SNOOZE) ?? 'null'); if (s && s.tag === r.tag && Date.now() < s.until) return; } catch { /* */ }
    setRel(r);
  }, []);
  useEffect(() => {
    check();
    const t = setInterval(check, 20 * 60_000);
    const vis = () => { if (!document.hidden) check(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [check]);

  const later = () => { if (rel) try { localStorage.setItem(SNOOZE, JSON.stringify({ tag: rel.tag, until: Date.now() + 4 * 3600_000 })); } catch { /* */ } setRel(null); };
  const update = async () => {
    if (!rel) return;
    if (PC_APP) { window.open(rel.url); setStep('ready'); return; }          // the browser downloads the new installer
    if (!Capacitor.isNativePlatform()) { location.href = rel.url; return; }
    setStep('downloading'); setPct(0); setErr('');
    const h = await Updater.addListener('progress', (p) => setPct(p.pct));
    try { await Updater.download({ url: rel.url }); setStep('ready'); await install(); }
    catch (e: any) { setErr(String(e?.message ?? e)); setStep('error'); }
    finally { h.remove(); }
  };
  const install = async () => {
    const r = await Updater.install().catch((e) => { setErr(String(e?.message ?? e)); setStep('error'); return null; });
    if (r?.needsPermission) setStep('permission');
  };
  // coming back from the "allow installs" screen: carry on
  useEffect(() => {
    if (step !== 'permission') return;
    const vis = async () => { if (document.hidden) return; const i = await Updater.info().catch(() => null); if (i?.canInstall) { setStep('ready'); install(); } };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, [step]); // eslint-disable-line

  const mb = rel?.size ? `${Math.round(rel.size / 1048576)} MB` : '';
  const notes = (rel?.notes ?? '').split('\n').map((l) => l.replace(/^[-*]\s*/, '').trim()).filter(Boolean).slice(0, 4);
  return (
    <AnimatePresence>
      {rel && (
        <motion.div className="upd-bg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.section className="upd" role="dialog" aria-labelledby="upd-h" initial={{ y: 18, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 12, opacity: 0 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}>
            <h2 id="upd-h">A new version of us!! is ready</h2>
            <p className="upd-sub">Build {rel.build}{mine ? ` · you have build ${mine}` : ''}{mb ? ` · ${mb}` : ''}</p>
            {!!notes.length && <ul className="upd-notes">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
            {step === 'downloading' && (
              <div className="upd-bar" role="progressbar" aria-valuenow={Math.max(0, pct)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.max(3, pct)}%` }} /><span>{pct >= 0 ? `Downloading… ${pct}%` : 'Downloading…'}</span></div>
            )}
            {step === 'permission' && <p className="upd-hint">Android needs your OK once: switch on <b>Allow from this source</b> for us!!, then come back here.</p>}
            {step === 'ready' && PC_APP && <p className="upd-hint">When the download finishes, quit us!! and open <b>us-pc-setup.exe</b>.</p>}
            {step === 'ready' && !PC_APP && <p className="upd-hint">Tap <b>Update</b> on the next screen. Your progress stays exactly where it is.</p>}
            {step === 'error' && <p className="upd-hint err">The download stopped ({err}). Check the internet and try again.</p>}
            <div className="upd-actions">
              {step !== 'downloading' && <button className="upd-later" onClick={later}>Later</button>}
              {(step === 'offer' || step === 'error') && <button className="cta" onClick={update}><Ico name="heart" />Update now</button>}
              {!PC_APP && (step === 'ready' || step === 'permission') && <button className="cta" onClick={install}>Install</button>}
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
