// Eye check for the in-game screen: real page, real HUD, solo test mode. Also measures touch targets, gaps and overlaps.
//   node tools/shoot-ui.mjs <outDir> [width] [height] [who] [play|panels|all]
import { launch, sleep } from './cdp.mjs';
import fs from 'node:fs';
const [OUT = 'shots-ui', W = '844', H = '390', WHO = 'shaurya', PART = 'all'] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const b = await launch(+W, +H), A = await b.page('http://localhost:5199/?solo&awake&tod=0.32'); await sleep(1500);
await A.eval(`localStorage.clear(); localStorage.setItem('us:session', JSON.stringify({ roomId: 'ui${PART[1]}${W}00000000000000000000000000', who: '${WHO}', deviceId: 'd', v: 2 })); localStorage.setItem('vu:mute','1'); localStorage.setItem('us:gfx','low'); location.reload(); 1`);
let ok = false; for (let i = 0; i < 80 && !ok; i++) { await sleep(500); ok = await A.eval('!!(window.__us && __us.cur && __us.cur.scene && document.querySelector(".hotbar"))').catch(() => false); }
if (!ok) { console.log('did not mount', A.errors.slice(0, 5), A.logs.slice(-8)); b.close(); process.exit(1); }
const snap = async (n, ms = 700) => { await sleep(ms); await A.shot(`${OUT}/${n}.png`); };
const click = (sel, txt = '') => A.eval(`(()=>{ const e=[...document.querySelectorAll(${JSON.stringify(sel)})].find(x=>!${JSON.stringify(txt)}||x.textContent.includes(${JSON.stringify(txt)})||x.title===${JSON.stringify(txt)}); e?.click(); return !!e })()`);
const measure = (n) => A.eval(`(()=>{ const vis=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&s.visibility!=='hidden'&&!e.closest('[inert]')}, B=[...document.querySelectorAll('.hud button,.hud.joy,.panel button,.drawer button,.sheet button,.chat button')].filter(vis).filter(e=>{const r=e.getBoundingClientRect(),t=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return t&&(e.contains(t)||t.contains(e))});
  const nm=e=>(e.getAttribute('aria-label')||e.title||e.textContent||e.className).slice(0,18), R=B.map(e=>[nm(e),e.getBoundingClientRect(),e]), out=[];
  for(const [k,r] of R){ if(Math.min(r.width,r.height)<40) out.push('small '+k+' '+Math.round(r.width)+'x'+Math.round(r.height)); if(r.left<0||r.right>innerWidth||r.top<0) out.push('off '+k); }
  for(let i=0;i<R.length;i++)for(let j=i+1;j<R.length;j++){ if(R[i][2].contains(R[j][2])||R[j][2].contains(R[i][2]))continue; const a=R[i][1],c=R[j][1],dx=Math.max(a.left-c.right,c.left-a.right),dy=Math.max(a.top-c.bottom,c.top-a.bottom),g=Math.max(dx,dy); if(g<7.5) out.push('gap '+g.toFixed(1)+' '+R[i][0]+' / '+R[j][0]); }
  return out.slice(0,14).join('; ')||'clean' })()`).then((r) => console.log(n.padEnd(12), r));
await snap('01-first', 2500);
await click('.solo-tag .pill'); await sleep(4500); await snap('02-hud'); await measure('hud');
if (PART !== 'panels') {
await click('.dock-toggle'); await snap('03-dock'); await measure('dock'); await click('.dock-toggle');
await click('.people .mine'); await snap('04-mood'); await measure('mood'); await click('.moodpop .moodbtn', 'Radiant');
await A.eval(`(()=>{const e=__us; e.pPos&&(e.player.x=e.pPos.x+1,e.player.z=e.pPos.z); return 1})()`); await sleep(700);
await click('.emote'); await snap('05-emotes'); await measure('emotes');
await click('.emote-fan .emo', 'Hug'); await sleep(3600); await snap('06-scene'); await sleep(5500);
}
if (PART !== 'play') {
await click('.hotbar .dots'); await snap('07-pouch'); await click('.slotgrid .slot'); await snap('08-pouch-pick'); await measure('pouch');
await click('.inventory .tabs-row .pill', 'Tools'); await snap('09-tools'); await click('.drawer-bg'); await sleep(400);
for (const [i, p] of [["'station','table'", 'table'], ["'station','anvil'", 'anvil'], ["'quests'", 'quests'], ["'outfit'", 'wardrobe'], ["'trophy'", 'trophy'], ["'music'", 'music']]) { await A.eval(`__us.ui(${i}); 1`); await snap('10-' + p); await measure(p); await click('.closex'); await sleep(400); }
await click('.cbtn'); await sleep(400); await click('.chat .quick .pill'); await snap('11-chat', 900); await measure('chat'); await click('.chat .iconb'); await click('.cbtn.mode'); await snap('12-voice');
await click('.dock button', 'Settings'); await snap('13-settings'); await measure('settings'); await click('.sheet-bg'); await sleep(300);
await click('.dock button', 'The Velvet Arcade'); await snap('14-arcade'); await click('.drawer-bg');
}
const errs = A.errors.filter((e) => !/favicon/.test(String(e))); console.log(errs.length ? 'ERRORS ' + errs.slice(0, 4).join('\n').slice(0, 1200) : 'no errors');
b.close(); process.exit(0);
