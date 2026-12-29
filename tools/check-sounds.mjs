// Checks the sound bank: every file named in SoundEffectsManager.ts exists, every sound('x') in src has a bank,
// and every file in sfx/real is used and credited.   node tools/check-sounds.mjs [--json]
import fs from 'node:fs';
import path from 'node:path';
const root = path.join(import.meta.dirname, '..'), sfx = path.join(root, 'public/audio/sfx');
const src = fs.readFileSync(path.join(root, 'src/audio/SoundEffectsManager.ts'), 'utf8');
const cut = (a, b) => src.slice(src.indexOf(a), src.indexOf(b));
const js = cut('const seq =', '/** alt:') + cut('const BANKS', 'let ctx');
const plain = js.replace(/dir: string, stem: string, n: number, pad = 3/, 'dir, stem, n, pad = 3').replace('stem: string, n: number', 'stem, n').replace('dir: string, names: string[]', 'dir, names')
  .replace(/const (BANKS|BEDS|ALIAS): Record<[^=]*> =/g, 'const $1 =');
const { BANKS, BEDS, ALIAS } = new Function(plain + '\nreturn { BANKS, BEDS, ALIAS };')();
let bad = 0; const fail = (m) => { bad++; console.log('✗', m); }, used = new Set();
for (const [k, b] of Object.entries({ ...BANKS, ...Object.fromEntries(Object.entries(BEDS).map(([k, b]) => ['bed ' + k, { files: [b.file] }])) }))
  for (const f of [...b.files, ...(b.alt ?? [])]) { used.add(f); if (!fs.existsSync(path.join(sfx, f))) fail(`${k}: missing ${f}`); }
const credits = fs.readFileSync(path.join(root, 'public/audio/CREDITS.txt'), 'utf8');
for (const f of fs.readdirSync(path.join(sfx, 'real'))) { if (!used.has('real/' + f)) fail(`unused real/${f}`); if (!credits.includes(f.replace(/(_\d+)?\.ogg$/, ''))) fail(`not credited real/${f}`); }
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []));
const names = new Set(walk(path.join(root, 'src')).flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/(?:\bsound\(|\bsnd: )(?:[^'\n]{0,60}\? )?'([\w:]+)'/g)].map((m) => m[1])));
for (const n of names) if (!BANKS[ALIAS[n] ?? n] && !n.endsWith(':')) fail(`sound('${n}') has no bank`);
if (process.argv.includes('--json')) { console.log(JSON.stringify({ BANKS, BEDS })); process.exit(0); }
console.log(`${Object.keys(BANKS).length} sounds, ${Object.keys(BEDS).length} ambiences, ${used.size} files, ${names.size} names used, ${bad} problems`);
process.exit(bad ? 1 : 0);
