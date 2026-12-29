// The map: the whole world drawn once from the same maths that shapes the terrain, with both players and every
// shared activity pinned on it. Pins move by direct style writes, so the open map costs almost nothing.
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ACTIVITIES, MEADOW } from '../data/activities';
import { BIOMES, BIOME_IDS, sampleTerrain, waterAt } from '../data/biomes';
import { PLOT } from '../data/biomes';
import { PEOPLE, type Who } from '../config/people';
import type { Engine } from '../world/engine';
import { item } from '../world/catalog';
import { spring } from './shell';

const X0 = -84, Z0 = -98, W = 168, H = 182, PX = 2;
let baked: HTMLCanvasElement | null = null;
function bake() {
  if (baked) return baked;
  const c = document.createElement('canvas'); c.width = W * PX; c.height = H * PX;
  const g = c.getContext('2d')!, img = g.createImageData(c.width, c.height), d = img.data;
  const rgb = (n: number) => [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const cols = Object.fromEntries(BIOME_IDS.map((id) => [id, rgb(BIOMES[id].grass[0])]));
  for (let j = 0; j < c.height; j++) for (let i = 0; i < c.width; i++) {
    const x = X0 + (i + 0.5) / PX, z = Z0 + (j + 0.5) / PX, t = sampleTerrain(x, z), o = (j * c.width + i) * 4;
    if (t.L < 0) continue;
    const wl = waterAt(x, z); let r = 0, gr = 0, b = 0;
    if (wl !== null && t.h < wl) [r, gr, b] = [92, 190, 208];
    else { for (const id of BIOME_IDS) { const k = t.w[id] / t.sum; if (k > 0) { r += cols[id][0] * k; gr += cols[id][1] * k; b += cols[id][2] * k; } } const s = t.L < 1.1 ? 0.86 : 1; r *= s; gr *= s; b *= s; }
    d[o] = r; d[o + 1] = gr; d[o + 2] = b; d[o + 3] = 255;
  }
  g.putImageData(img, 0, 0); return (baked = c);
}
/** short map names, placed clear of the pins */
const LABEL: Record<(typeof BIOME_IDS)[number], [string, number, number]> = { prairie: ['Homestead', -2, 19], sakura: ['Sakura', 60, 17], azure: ['Whisper Woods', -57, 11], cliffs: ['Star Cliffs', 8, -46], lagoon: ['Lagoon', -13, 45], amber: ['Maple', 50, 60], frost: ['Frostpine', -47, -34] };
const pos = (x: number, z: number) => ({ left: `${((x - X0) / W) * 100}%`, top: `${((z - Z0) / H) * 100}%` });

export function MapPanel({ eng, me, partner, close }: { eng: Engine | null; me: Who; partner: Who; close: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null), mine = useRef<HTMLDivElement>(null), theirs = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => { const b = bake(), c = cv.current!; c.width = b.width; c.height = b.height; c.getContext('2d')!.drawImage(b, 0, 0); }, []);
  useEffect(() => {
    const put = (el: HTMLDivElement | null, p: readonly [number, number, number] | null) => { if (!el) return; el.style.display = p ? '' : 'none'; if (p) Object.assign(el.style, pos(p[0], p[1])); };
    const f = () => { const m = eng?.mapInfo(); if (!m) return; const home = [PLOT.x, PLOT.z, 0] as const; put(mine.current, m.over ? m.me : home); put(theirs.current, m.them ? (m.over ? m.them : home) : null); };
    f(); const t = setInterval(f, 120); return () => clearInterval(t);
  }, [eng]);
  const a = ACTIVITIES.find((x) => x.id === sel), b = BIOME_IDS.find((x) => x === sel);
  return (
    <>
      <motion.div className="drawer-bg" onClick={close} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.div className="glass panel mappanel" role="dialog" aria-label="Map" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={spring}>
        <div className="mapbox">
          <canvas ref={cv} />
          {BIOME_IDS.map((id) => <button key={id} className={'mapname' + (sel === id ? ' on' : '')} style={pos(LABEL[id][1], LABEL[id][2])} onClick={() => setSel(id)}>{LABEL[id][0]}</button>)}
          {ACTIVITIES.map((x) => <button key={x.id} className={'mappin' + (sel === x.id ? ' on' : '')} style={pos(x.x, x.z)} aria-label={x.name} onClick={() => setSel(x.id)}>{x.icon}</button>)}
          <button className="mappin" style={pos(PLOT.x, PLOT.z)} aria-label="Home" onClick={() => setSel('home')}>🏡</button>
          <button className="mappin" style={pos(MEADOW.x, MEADOW.z)} aria-label="Wildflower Meadow" onClick={() => setSel('meadow')}>💐</button>
          <div ref={theirs} className="mapme them">{PEOPLE[partner].initial}</div>
          <div ref={mine} className="mapme">{PEOPLE[me].initial}</div>
        </div>
        <div className="mapside">
          <div className="row"><h2 className="grow">Map</h2><button className="iconb" aria-label="Close" onClick={close}><X size={20} /></button></div>
          {a ? <div className="mapinfo"><b>{a.icon} {a.name}</b><p>{a.blurb}</p><p>In the {BIOMES[a.biome].name}. Go there together and press the action button.</p></div>
            : b ? <div className="mapinfo"><b>{BIOMES[b].name}</b><p>You can gather here:</p><div className="row wrap">{BIOMES[b].res.map((r) => <span key={r} className="chip"><i className="ico" style={{ filter: item(r).tint }}>{item(r).icon}</i> {item(r).name}</span>)}</div></div>
            : sel === 'home' ? <div className="mapinfo"><b>🏡 Home</b><p>Your camp, crafting table and house plot.</p></div>
            : sel === 'meadow' ? <div className="mapinfo"><b>💐 Wildflower Meadow</b><p>Pick five flowers, tie a bouquet, then give it to {PEOPLE[partner].name}.</p></div>
            : <><p className="small muted">Tap a pin or a place name to see what is there.</p>
              <div className="maplegend"><span><i className="mapme">{PEOPLE[me].initial}</i> You</span><span><i className="mapme them">{PEOPLE[partner].initial}</i> {PEOPLE[partner].name}</span></div></>}
          {sel && <button className="btn ghost" onClick={() => setSel(null)}>Back to legend</button>}
        </div>
      </motion.div>
    </>
  );
}
