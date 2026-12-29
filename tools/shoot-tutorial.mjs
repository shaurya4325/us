// Takes the tutorial pictures from the real game (no personal photos in them): node tools/shoot-tutorial.mjs <tmpDir>
// then converts to public/tutorial/*.webp with tools/tutorial_webp.py
import { launch, sleep } from './cdp.mjs';
import fs from 'node:fs';
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const b = await launch(844, 390), A = await b.page('http://localhost:5199/?solo&awake&tod=0.32'); await sleep(1000);
await A.eval(`localStorage.clear(); localStorage.setItem('us:session', JSON.stringify({ roomId: 'tutorial000000000000000000000000', who: 'shaurya', deviceId: 'd', v: 2 })); localStorage.setItem('vu:mute','1'); localStorage.setItem('us:gfx','medium'); location.reload(); 1`);
for (let i = 0; i < 80; i++) { await sleep(400); if (await A.eval('!!(window.__us && document.querySelector(".hotbar"))').catch(() => 0) === true) break; }
await sleep(1500); const click = (s, t = '') => A.eval(`(()=>{const e=[...document.querySelectorAll('${s}')].find(x=>x.textContent.includes('${t}'));e?.click();return !!e})()`);
await click('.solo-tag .pill'); await sleep(4500);
const hud = (on) => A.eval(`(()=>{let s=document.getElementById('nohud')||document.head.appendChild(Object.assign(document.createElement('style'),{id:'nohud'}));s.textContent=${on}?'.biome-banner,.solo-tag,.toasts,.toast,.keyhint{display:none!important}':'.hud,.biome-banner,.solo-tag,.toasts,.toast,.dock,.menubar,.keyhint{visibility:hidden!important}';return 1})()`);
const go = (x, z) => A.eval(`(()=>{const e=__us;e.player.x=${x};e.player.z=${z};e.player.y=e.cur.ground(${x},${z},9)??2;e.camTarget.set(${x},e.player.y,${z});return 1})()`);
const shot = (n) => A.shot(`${OUT}/${n}.png`);
await hud(false); await go(-1, 7.5); await sleep(3500); await shot('explore');
const n = JSON.parse(await A.eval(`JSON.stringify((()=>{const n=__us.cur.nodes.find(n=>n.kind==='maple');return [n.x,n.z]})())`)); await go(n[0] + 1.1, n[1] + 1.1); await sleep(5000); await A.eval('__us.pickCtx(); __us.interact(); 1'); await sleep(350); await shot('gather');
await A.eval(`__usPatch({ 'rooms.r1': { id: 'r1', type: 'bedroom', gx: 0, gz: 0, lv: 0, by: 'shaurya', at: 1 }, 'rooms.r2': { id: 'r2', type: 'pool', gx: 0, gz: 1, lv: 0, by: 'shaurya', at: 1 } }); 1`).catch(() => 0); await go(9.5, 4); await sleep(3500); await shot('build');
await go(-1, 7.5); await sleep(1500); await A.eval(`__us.couple('hug'); 1`); await sleep(3300); await shot('together'); await sleep(200); await A.eval('__us.endMoment(); 1'); await sleep(500);
await hud(true); await click('.mapbtn'); await sleep(900); await shot('map'); await A.eval(`document.querySelector('.mapside .iconb').click(); 1`); await sleep(500);
await A.eval(`document.querySelector('.hotbar .dots').click(); 1`); await sleep(900); await shot('pouch'); await A.eval(`document.querySelector('.slotgrid .slot').click(); 1`); await sleep(500); await shot('bar'); await A.eval(`document.querySelector('.inventory .iconb')?.click(); 1`); await sleep(600);
await A.eval(`__us.o.onHeld('pickaxe'); 1`); await sleep(900); await shot('hold');
console.log(A.errors.slice(0, 3)); b.close(); process.exit(0);
