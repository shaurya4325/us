// Changing the graphics level in the middle of the game must rebuild the world where you stand (it used to leave a white screen).
//   node tools/test-switch.mjs <outDir>
import { launch, sleep } from './cdp.mjs';
import fs from 'node:fs';
const OUT = process.argv[2] || 'shots-switch', URL_ = process.env.US_URL || 'http://localhost:5199'; fs.mkdirSync(OUT, { recursive: true });
let bad = 0; const check = (n, ok, d = '') => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d !== '' ? '  — ' + d : ''}`); };
const b = await launch(844, 390), A = await b.page(URL_ + '/?solo&awake&tod=0.32'); await sleep(1500);
await A.eval(`localStorage.clear(); localStorage.setItem('us:session', JSON.stringify({ roomId: 'switch00000000000000000000000000', who: 'shaurya', deviceId: 'd', v: 2 })); localStorage.setItem('vu:mute','1'); localStorage.setItem('us:gfx','low'); location.reload(); 1`);
const up = async (tier) => { for (let i = 0; i < 100; i++) { await sleep(400); if (await A.eval(`!!(window.__us && __us.alive && __us.raf && __us.frames + __us.t > 0.2 && document.querySelector('.hotbar') && !document.querySelector('.world-load'))`).catch(() => 0) === true) return true; } return false; };
check('World opens on Low', await up()); await A.eval(`(()=>{const e=__us;e.player.x=6;e.player.z=9;return 1})()`); await sleep(1500);
for (const t of ['medium', 'high', 'low']) {
  await A.eval(`document.querySelector('.dock-toggle').click(); 1`); await sleep(600); await A.eval(`[...document.querySelectorAll('.dock-items button')].find(x => /Settings/.test(x.textContent + x.title))?.click(); 1`); await sleep(700);
  const hit = await A.eval(`(()=>{const e=[...document.querySelectorAll('button.pill')].find(x=>x.textContent.trim().toLowerCase()==='${t}'); e?.click(); return !!e})()`); await sleep(600);
  await A.eval(`[...document.querySelectorAll('.closex,.iconb[aria-label=Close]')].forEach(x=>x.click()); 1`);
  const ok = await up(); await sleep(1500);
  check(`Settings → ${t}: world is back`, hit && ok, await A.eval(`JSON.stringify([__us.player.x.toFixed(1), __us.player.z.toFixed(1), __us.renderer.getContext().isContextLost()])`));
  check(`  same place`, await A.eval(`Math.hypot(__us.player.x-6,__us.player.z-9)<2`)); await A.shot(`${OUT}/${t}.png`);
}
check('No page errors', !A.errors.length, A.errors.slice(0, 3).join(' | ').slice(0, 600)); b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
