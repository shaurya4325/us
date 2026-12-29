// Eye check for the characters, scenes and light: freezes the game clock, steps it by hand and photographs chosen frames.
//   node tools/shoot-characters.mjs <outDir> <job,job…>     jobs: walk run idle jump swing hug kiss pat dance whisper hands dawn golden night noon low
import { launch, sleep } from './cdp.mjs';
import fs from 'node:fs';
const OUT = process.argv[2] || 'shots-char', JOBS = (process.argv[3] || 'idle').split(','), TIER = process.argv[4] || 'high', WHO = process.argv[5] || 'shaurya'; fs.mkdirSync(OUT, { recursive: true });
const b = await launch(844, 390), A = await b.page('http://localhost:5199/?solo&awake&debug&tod=0.4'); await sleep(1500);
await A.eval(`localStorage.clear(); localStorage.setItem('us:session', JSON.stringify({ roomId: 'chr${JOBS[0]}00000000000000000000000000', who: '${WHO}', deviceId: 'd', v: 2 })); localStorage.setItem('vu:mute','1'); localStorage.setItem('us:gfx','${TIER}'); location.reload(); 1`);
let ok = false; for (let i = 0; i < 60 && !ok; i++) { await sleep(500); ok = await A.eval('!!(window.__us && __us.cur && __us.cur.scene)').catch(() => false); }
if (!ok) { console.log('did not mount', A.errors.slice(0, 5), A.logs.slice(-8)); b.close(); process.exit(1); }
await A.eval(`(()=>{ const e=__us; e.alive=false; document.head.insertAdjacentHTML('beforeend','<style>.world>*:not(canvas):not(.overlay){visibility:hidden!important} .hud,.rail,.dock{visibility:hidden!important}</style>'); e.pSnap=e.pSnap||{p:[0.7,e.player.y,6],r:0,a:'idle',tl:'none',s:'over',v:0,t:1}; window.__go=(s,f)=>{ const n=Math.round(s*30); for(let i=0;i<n;i++){ const now=performance.now(); e.pSeen=now; e.t+=1/30; f&&f(e,i); e.step(1/30, now);} };
  window.__cam=(d,p,y)=>{ const o=e.step.bind(e); e.__o=e.__o||o; e.step=(a,n)=>{ e.__o(a,n); const P=e.player,x=(P.x+e.pPos.x)/2,z=(P.z+e.pPos.z)/2,h=P.y+0.85; e.camera.position.set(x+Math.sin(y)*Math.cos(p)*d,h+Math.sin(p)*d,z+Math.cos(y)*Math.cos(p)*d); e.camera.lookAt(x,h,z); e.camera.updateMatrixWorld(); }; };
  window.__free=()=>{ if(e.__o){ e.step=e.__o; e.__o=null; } };
  window.__draw=()=>{ if(e.post) e.post.render(1/30,e.sunW); else e.renderer.render(e.cur.scene,e.camera); return e.renderer.getContext().getError(); }; __go(1.5); return 1 })()`);
const SPOTS = { sakura: [55, 8], lagoon: [-3, 44], azure: [-52, 0], cliffs: [3, -50] };
const snap = async (n) => { await A.eval('__draw()'); await A.eval('__draw()'); await A.shot(`${OUT}/${n}.png`); };
const bot = (x, z, a, r) => `e.pSnap={p:[${x},(e.cur.ground(${x},${z},9)??e.player.y),${z}],r:${r},a:'${a}',tl:'none',s:e.cur.kind,v:0,t:Date.now()}`;
for (const j of JOBS) {
  if (['walk', 'run'].includes(j)) { await A.eval(`__free(); __cam(5.5,0.16,Math.PI/4+${j === 'run' ? 0 : 0.9}); __us.keys.clear(); 1`); const m = j === 'run' ? 1 : 0.45;
    for (let i = 0; i < 4; i++) { await A.eval(`__go(${i ? 0.13 : 0.8}, (e)=>{ e.setJoy(${m},0); const x=e.player.x-0.1,z=e.player.z-1.0; ${bot('x', 'z', 'walk', 'e.yaw')} }); 1`); await snap(`${j}${i}`); } await A.eval('__us.setJoy(0,0);1'); }
  else if (['idle', 'jump', 'swing', 'sit', 'swim', 'wave', 'eat', 'cast'].includes(j)) {
    await A.eval(`__free(); __cam(4.4,0.1,Math.PI/4); __us.player.x=0; __us.player.z=6.5; __us.yaw=Math.PI/4; __us.setJoy(0,0); __go(1.6,(e)=>{ ${bot('0.7', '5.8', j === 'jump' || j === 'swing' ? 'idle' : j, 'Math.PI/4')} }); ${j === 'jump' ? '__us.jump(); __go(0.25);' : j === 'swing' ? "__us.setHeld('hatchet'); __us.world.tools={hatchet:true}; __us.swing(); __go(0.1);" : `if('${j}'!=='idle'){ __us.play('${j}',9); __go(0.45); }`} 1`); await snap(j + '0'); await A.eval(`__go(${j === 'swing' ? 0.12 : 0.5}); 1`); await snap(j + '1'); }
  else if (['dawn', 'golden', 'night', 'noon'].includes(j)) { await A.eval(`__free(); window.__tod=${{ dawn: 0.02, golden: 0.64, night: 0.85, noon: 0.32 }[j]}; __us.player.x=0; __us.player.z=6; __go(9); 1`); await snap(j); }
  else if (SPOTS[j]) { const [x, z] = SPOTS[j]; await A.eval(`__free(); (()=>{const e=__us; e.player.x=${x}; e.player.z=${z}; e.player.y=e.cur.ground(${x},${z},40)??e.player.y; e.camTarget.set(${x},e.player.y,${z}); __go(8,(e)=>{ ${bot(x + 0.9, z - 0.7, 'idle', '0.6')} })})(); 1`); await snap(j); }
  else if (j === 'inside') { await A.eval(`__free(); __usPatch({ 'rooms.r1': { id: 'r1', type: 'bedroom', gx: 0, gz: 0, lv: 0, by: 'shaurya', at: 1 }, 'rooms.r2': { id: 'r2', type: 'pool', gx: 0, gz: 1, lv: 0, by: 'shaurya', at: 2 } }, {}); 1`); await sleep(1500); await A.eval(`__us.alive = true; __us.enter(); 1`); await sleep(6000); await A.eval('__us.alive = false; 1'); await A.eval(`(()=>{const e=__us; __go(4,(e)=>{ ${bot('e.player.x+0.8', 'e.player.z-0.8', 'idle', '0.6')} })})(); 1`); await snap('inside'); }
  else { await A.eval(`__free(); __us.player.x=0; __us.player.z=6.5; __us.setJoy(0,0); __go(0.3,(e)=>{ ${bot('1.6', '6', 'idle', '0')} }); __us.holdingWho=null; ${j === 'whisper' ? "__us.couple('whisper','hello')" : `__us.couple('${j}')`}; __go(1.0); 1`);
    const secs = { hug: 5.2, kiss: 5, pat: 4.4, dance: 7.2, whisper: 3.6, hands: 2.8 }[j]; const N = 4;
    for (let i = 0; i < N; i++) { await A.eval(`(()=>{ const e=__us, m=e.moment; if(m){ const want=${j === 'kiss' ? [0.8, 1.3, 1.75, 3.2][0] + '' : 0}; const T=${JSON.stringify(j === 'kiss' ? [0.75, 1.28, 1.8, 3.2] : [0.45, secs * 0.32, secs * 0.55, secs * 0.78])}[${i}]; let g=0; while(g++<400 && (m.phase!=='play' || e.t-m.start/1000<T)) __go(1/30); } return 1 })()`); await snap(`${j}${i}`); } await A.eval('__go(3);1'); }
  console.log('shot', j);
}
const errs = [...A.errors, ...A.logs].filter((e) => /Error|ERROR|WebGLProgram/i.test(String(e)) && !/favicon/.test(String(e))); console.log(errs.length ? 'ERRORS ' + errs.slice(0, 4).join('\n').slice(0, 1500) : 'no errors');
b.close(); process.exit(0);
