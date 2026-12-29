// Version 10 features. node tools/test-v10.mjs <outDir> <ui|world|acts>
import { launch, sleep } from './cdp.mjs';
import fs from 'node:fs';
const [OUT = 'shots-v10', PART = 'ui', TIER = 'medium'] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
let bad = 0; const check = (n, ok, d = '') => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d !== '' ? '  — ' + d : ''}`); };
const b = await launch(844, 390), Q = PART === 'ui' ? '?solo&tod=0.3' : '?solo&awake' + (PART === 'acts' ? '' : '&tod=0.3'), A = await b.page('http://localhost:5199/' + Q); await sleep(1200);
const ROOM = `v10${PART}00000000000000000000000000`.slice(0, 32), WK = `us:d:us/${ROOM}/shared/world`;
await A.eval(`localStorage.clear(); localStorage.setItem('us:session', JSON.stringify({ roomId: '${ROOM}', who: 'shaurya', deviceId: 'd', v: 2 })); localStorage.setItem('vu:mute','1'); localStorage.setItem('us:gfx','${TIER}'); location.reload(); 1`);
const shot = async (n, ms = 500) => { await sleep(ms); await A.shot(`${OUT}/${n}.png`); };
const W = async () => JSON.parse(await A.eval(`localStorage.getItem('${WK}')||'{}'`));
const click = (sel, t = '') => A.eval(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(sel)})].find(x=>x.textContent.includes(${JSON.stringify(t)}));e?.click();return !!e})()`);
const until = async (x, n = 80) => { for (let i = 0; i < n; i++) { if (await A.eval(`!!(${x})`).catch(() => 0) === true) return true; await sleep(400); } return false; };
const go = (x, z) => A.eval(`(()=>{const e=__us;e.player.x=${x};e.player.z=${z};e.player.y=e.cur.ground(${x},${z},9)??2;e.vy=0;e.camTarget.set(e.player.x,e.player.y,e.player.z);return e.player.y})()`);
await sleep(2500);
if (PART === 'ui') {
  await until(`document.querySelector('.title-card')`);
  check('Main screen comes first, world stays closed', await A.eval(`!!document.querySelector('.title-card') && !document.querySelector('.world')`));
  check('No arcade tab', !(await A.eval(`document.body.textContent.includes('Arcade')`)));
  check('No name entry', !(await A.eval(`!!document.querySelector('.title-card input')`))); await shot('01-title');
  await click('.title-btns .cta', 'Play'); await shot('02-lobby', 700);
  check('World opens after Play', await until('window.__us && document.querySelector(".hotbar")')); 
  check('Welcome tutorial shows', await until('document.querySelector(".tour")')); await shot('03-tour', 900);
  for (let i = 0; i < 5; i++) { await click('.tour .btn.grow'); await sleep(250); }
  check('Tutorial closes and stays closed', !(await A.eval(`!!document.querySelector('.tour')`)));
  await click('.hotbar .dots'); await sleep(700); check('Bar tutorial on first pouch', await A.eval(`document.querySelector('.tour h2')?.textContent.includes('pouch')`)); await click('.tour .ghost', 'Skip'); await sleep(300); await click('.inventory .iconb'); await sleep(500);
  await click('.solo-tag .pill'); await sleep(900);
  await A.eval(`__us.o.onHeld('pickaxe'); 1`); await until(`document.querySelector('.ctxbtn span').textContent==='Mine'`, 12); const lab = await A.eval(`document.querySelector('.ctxbtn span').textContent`); check('Holding a pickaxe turns the button into Mine', /Mine/.test(lab), lab);
  await shot('04-hud'); await click('.mapbtn'); await shot('05-map', 1500); check('Map shows both players', await A.eval(`[...document.querySelectorAll('.mapbox .mapme')].filter(e=>e.style.display!=='none').length===2`));
  await click('.mapbox .mappin', '🌅'); await shot('06-map-pin'); await click('.mapside .iconb'); await sleep(400);
  await A.eval(`__us.ui('bed'); 1`); await shot('07-bed', 700); await click('.panel .btn', 'Sleep'); await sleep(3500); check('Sleep moves the shared clock', ((await W()).day?.shift ?? 0) > 0, (await W()).day?.shift);
  check('Characters are Shaurya and Arushi', await A.eval(`document.querySelector('.people').textContent.includes('Arushi') && __us.me === 'shaurya'`));
  await click('.dock-toggle'); await sleep(400); await click('.dock-items button', 'Main screen'); await sleep(700); check('Can go back to the main screen', await A.eval(`!!document.querySelector('.title-card')`));
} else {
  check('World opens', await until('window.__us && document.querySelector(".hotbar")')); await sleep(2500);
  await click('.solo-tag .pill'); await sleep(800);
  if (PART === 'world') {
    for (const [n, x, z] of [['amber', 48, 53], ['frost', -48, -43], ['bridge', 51, 27]]) { await go(x, z); await shot('w-' + n, 2200); if (n[0] !== 'b' && n !== 'meadow') check(`Biome ${n}`, (await A.eval('__us.cur.biome')) === n); }
    const kinds = await A.eval(`JSON.stringify(['maple','pumpkin','amberrock','pine','icespire','frostbush'].map(k=>[k,__us.cur.nodes.filter(n=>n.kind===k).length]))`); check('New resources grow', JSON.parse(kinds).every((k) => k[1] > 0), kinds);
    await go(-3, 65); await sleep(1500); const an = await A.eval('__us.myAnim()'); check('Swims in the lagoon', an === 'swim', an); await shot('w-swim', 600);
    const rise = await A.eval('(async()=>{const e=__us,y=e.player.y;let m=0;e.jump();for(let i=0;i<30;i++){await new Promise(r=>setTimeout(r,30));m=Math.max(m,e.player.y-y)}return m})()'); check('Can jump out of the water', rise > 0.4, rise);
    await go(-6, 5); await sleep(1200); check('Swims in the home pond', (await A.eval('__us.myAnim()')) === 'swim');
    const out = await A.eval(`(async()=>{const e=__us;e.setJoy(0,-1);await new Promise(r=>setTimeout(r,12000));e.setJoy(0,0);return JSON.stringify([e.player.x,e.player.z,e.myAnim()])})()`); check('Can walk out of the pond', !out.includes('swim'), out);
    console.log('perf', await A.eval(`__us.fps+' fps '+__us.renderer.info.render.calls+' draws'`));
  } else {
    const list = [['sunset', -3, 72], ['picnic', -17.5, 4.5], ['stars', -8, -62], ['fishing', 9.4, 57], ['lanterns', 44.5, -6], ['campfire', -43, -13], ['leaves', 46, 47], ['snowman', -47, -46]];
    const half = process.argv[5] === 'b' ? list.slice(4) : list.slice(0, 4);
    for (const [id, x, z] of half) {
      await go(x + 1, z + 1); await sleep(2600); await A.eval('__us.pickCtx(); 1'); const c = await A.eval('__us.ctx?.id'); await A.eval('__us.interact(); 1'); await sleep(5200);
      check(`Activity ${id}`, c === 'act:' + id && await A.eval('!!__us.moment'), c + ' ' + await A.eval('JSON.stringify(__us.partnerAt)')); await shot('a-' + id, 0); await A.eval('__us.endMoment(); 1'); await sleep(500);
    }
    if (process.argv[5] === 'b') { await go(0, 9); await sleep(1500); await A.eval(`__us.setHeld('bouquet'); __us.gift('bouquet'); 1`); await sleep(4600); await shot('a-bouquet', 0); check('Bouquet is given in a scene', (await A.eval('__us.moment?.kind')) === 'bouquet'); }
  }
}
check('No page errors', !A.errors.length, A.errors.slice(0, 3).join(' | ').slice(0, 500)); b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
