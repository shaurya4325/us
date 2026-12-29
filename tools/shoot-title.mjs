// Redraws the main screen's sprites (src/ui/title/<phase>/*.webp) from the game's own models and light.
//   npx vite --mode demo --port 5212   then   node tools/shoot-title.mjs [day,dusk,night] [port]
import { launch, sleep } from './cdp.mjs';
import fs from 'node:fs';
const PHASES = (process.argv[2] || 'day,dusk,night').split(','), PORT = process.argv[3] || 5212, DIR = new URL('../src/ui/title/', import.meta.url);
const b = await launch(844, 390);
for (const p of PHASES) {
  const A = await b.page(`http://localhost:${PORT}/tools/title-art.html`); await sleep(1500);
  const r = await A.eval(`import('/tools/title-art.ts').then((m) => m.draw('${p}'))`);
  if (!r?.out) { console.log(p, 'FAILED', r, A.errors.slice(0, 4)); continue; }
  fs.mkdirSync(new URL(p + '/', DIR), { recursive: true });
  for (const [n, s] of Object.entries(r.out)) { const buf = Buffer.from(s.url.split(',')[1], 'base64'); fs.writeFileSync(new URL(`${p}/${n}.webp`, DIR), buf); console.log(p, n, (buf.length / 1024).toFixed(0) + ' KB', s.size.join('x'), 'box', s.box.join(' ')); }
  console.log(p, 'lights', JSON.stringify(r.lamps), A.errors.slice(0, 3)); await A.close();
}
b.close(); process.exit(0);
