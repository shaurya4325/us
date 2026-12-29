// The living picture behind the main screen, the waiting room and (as a still, in CSS) the passcode screen: our island
// and its neighbours drifting in the sky. Every layer is a sprite drawn beforehand from the game's own models
// (tools/shoot-title.mjs), and only transform and opacity ever animate, so even an old phone just slides pictures.
import { memo, useEffect, useState, type CSSProperties } from 'react';
import { tierPref } from '../world/quality';

const ART = import.meta.glob('./title/*/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
type Sky = 'dawn' | 'day' | 'dusk' | 'night';

/** the same 16-minute day as src/world/daylight.ts (kept separate so this screen never loads the 3D engine) */
function skyNow(): Sky {
  const q = new URLSearchParams(location.search).get('tod'), t = q === null ? ((Date.now() / 1000) % 960) / 960 : parseFloat(q);
  return t < 0.07 ? 'dawn' : t < 0.56 ? 'day' : t < 0.74 ? 'dusk' : 'night';
}
const cheap = () => tierPref() === 'low' || ((navigator as any).deviceMemory ?? 8) < 3 || (navigator.hardwareConcurrency ?? 8) < 4;

// where the sprites sit inside the home picture, in % (printed by tools/shoot-title.mjs)
const at = (x: number, y: number, w: number, h: number): CSSProperties => ({ left: x + '%', top: y + '%', width: w + '%', height: h + '%' });
const HOME = at(15.15, 13.66, 71.84, 68.13), TREE = at(23.9, 3.3, 30.74, 39.2), PAIR = at(37.87, 44.37, 8.6, 15.27);
const GLOWS = [[55.16, 48.57, 17], [48.56, 36.01, 14], [61.55, 47.01, 15], [57.62, 36.97, 10]];
/** a stable spread of numbers, so petals keep their places between the main screen and the waiting room */
const spread = (i: number, k: number) => ((i * 0.618034 + k * 0.381966 + 0.13) * (1 + (k % 3))) % 1;
const v = (o: Record<string, string | number>) => o as CSSProperties;

export const TitleScene = memo(function TitleScene() {
  const [sky] = useState(skyNow), [few] = useState(cheap), [ready, setReady] = useState(false), [away, setAway] = useState(document.hidden);
  // every loop starts as if it had been running since the app opened, so nothing jumps when the screen changes
  const [go] = useState(() => `-${(performance.now() / 1000).toFixed(1)}s`);
  useEffect(() => { const f = () => setAway(document.hidden); document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f); }, []);
  const set = sky === 'dawn' ? 'dusk' : sky, art = (n: string) => ART[`./title/${set}/${n}.webp`], glow = sky !== 'day', late = sky === 'dusk' || sky === 'night';
  const pic = (n: string, cls: string, style?: CSSProperties) => <img src={art(n)} className={cls} style={style} alt="" draggable={false} />;
  return (
    <div className={`ts ts-${sky}` + (ready ? ' in' : '') + (away ? ' away' : '')} style={v({ '--go': go })} aria-hidden="true">
      <div className="ts-orb" />
      {sky === 'night' && <><div className="ts-stars" /><div className="ts-stars b" /></>}
      {pic('cloudB', 'ts-cloud c1')}{pic('cloudA', 'ts-cloud c2')}
      {pic('azure', 'ts-isle i1')}{pic('frost', 'ts-isle i2')}{pic('amber', 'ts-isle i3')}
      <div className="ts-home">
        <img src={art('home')} style={HOME} alt="" draggable={false} onLoad={() => setReady(true)} onError={() => setReady(true)} />
        <i className="ts-glint" />
        {glow && GLOWS.map(([x, y, s], i) => <i key={i} className="ts-glow" style={v({ left: `${x - s / 2}%`, top: `${y - s * 0.607}%`, width: `${s}%`, '--d': `${-i * 1.7}s` })} />)}
        {pic('tree', 'ts-tree', TREE)}{pic('pair', 'ts-pair', PAIR)}
      </div>
      {!few && pic('cloudB', 'ts-cloud c3')}{pic('cloudA', 'ts-cloud c4')}
      {late && Array.from({ length: few ? 2 : 4 }, (_, i) => <i key={i} className="ts-lantern" style={v({ left: `${40 + i * 15 + spread(i, 1) * 8}%`, '--s': 0.7 + spread(i, 2) * 0.5, '--t': `${34 + i * 5}s`, '--d': `${-i * 11 - 6}s` })} />)}
      {sky === 'night' && Array.from({ length: few ? 3 : 7 }, (_, i) => <i key={i} className="ts-fly" style={v({ left: `${42 + spread(i, 1) * 52}%`, top: `${45 + spread(i, 2) * 40}%`, '--t': `${6 + spread(i, 3) * 5}s`, '--d': `${-i * 1.9}s` })} />)}
      {Array.from({ length: few ? 5 : late ? 8 : 12 }, (_, i) => <i key={i} className="ts-petal" style={v({ left: `${14 + spread(i, 1) * 92}%`, '--s': 0.6 + spread(i, 2) * 0.7, '--t': `${13 + spread(i, 3) * 10}s`, '--d': `${-i * 2.3}s` })} />)}
    </div>
  );
});

/** the game's name, drawn as chunky letters with a rim; the dots of the two marks are hearts */
export function Logo() {
  const heart = 'M0 13C-13 4-15-2-15-6a8 8 0 0 1 15-4 8 8 0 0 1 15 4c0 4-2 10-15 19Z', bar = 'M-10.5-39a10.5 10.5 0 0 1 21 0l-4.5 40a6 6 0 0 1-12 0Z';
  const shape = (mark?: string) => (
    <>
      <text x="12" y="108" fontSize="128" fontWeight="900" letterSpacing="-5" transform="rotate(-3 80 80)">us</text>
      <g transform="translate(178 72) rotate(5)" fill={mark}><path d={bar} transform="scale(1.12 1.2)" /><path d={heart} transform="translate(0 29)" /></g>
      <g transform="translate(220 68) rotate(13)" fill={mark}><path d={bar} transform="scale(1.12 1.2)" /><path d={heart} transform="translate(0 29)" /></g>
    </>
  );
  return (
    <svg className="logo" viewBox="0 0 256 134" aria-hidden="true">
      <defs><linearGradient id="us-logo" x1="0" y1="0" x2="0" y2="134" gradientUnits="userSpaceOnUse"><stop offset="0.2" stopColor="#ff9dc0" /><stop offset="0.55" stopColor="#e85c8f" /><stop offset="0.9" stopColor="#b8386a" /></linearGradient>
        <linearGradient id="us-mark" x1="0" y1="-50" x2="0" y2="42" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#ff9dc0" /><stop offset="0.55" stopColor="#e85c8f" /><stop offset="1" stopColor="#b8386a" /></linearGradient></defs>
      <g strokeLinejoin="round" strokeLinecap="round">
        <g fill="#8f2a51" stroke="#8f2a51" strokeWidth="17" transform="translate(0 6)">{shape()}</g>
        <g fill="#fff" stroke="#fff" strokeWidth="15">{shape()}</g>
        <g fill="url(#us-logo)">{shape('url(#us-mark)')}</g>
      </g>
    </svg>
  );
}
