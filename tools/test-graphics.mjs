// Graphics sweep (solo, demo backend, headless): every quality tier at the same spots, with draw calls, triangles,
// shader errors and screenshots.   npx vite --mode demo --port 5199   then   node tools/test-graphics.mjs <outDir> [tiers]
import { launch, sleep } from './cdp.mjs';
import fs from 'node:fs';

const OUT = process.argv[2] || 'shots-gfx'; fs.mkdirSync(OUT, { recursive: true });
const TIERS = (process.argv[3] || 'low,medium,high').split(',');
const SPOTS = [['prairie', 0.5, 5], ['sakura', 55, 8], ['lagoon', -3, 44], ['azure', -52, 0], ['cliffs', 3, -50]];
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

for (const tier of TIERS) {
  const b = await launch(844, 390);
  const A = await b.page('http://localhost:5199/?solo&awake&debug');
  await sleep(2500);
  await A.eval(`localStorage.clear(); localStorage.setItem('us:session', JSON.stringify({ roomId: 'gfx000000000000000000000000000${TIERS.indexOf(tier)}', who: 'shaurya', deviceId: 'd', v: 2 })); localStorage.setItem('vu:mute','1'); localStorage.setItem('vu:music','0'); localStorage.setItem('us:gfx','${tier}'); location.reload(); 1`);
  let ok = false; for (let i = 0; i < 80 && !ok; i++) { await sleep(500); ok = await A.eval('!!window.__us?.cur'); }
  check(`[${tier}] world mounts`, ok);
  await sleep(4000);
  const hud = async () => A.eval(`document.querySelector('.debug')?.textContent || ''`);
  for (const [name, x, z] of SPOTS) {
    await A.eval(`(()=>{ const e=__us; e.player.x=${x}; e.player.z=${z}; const g=e.cur.ground(${x},${z},40); e.player.y = g ?? e.player.y; e.vel.set(0,0); return 1 })()`);
    await sleep(3500);
    const h = await hud(), draws = Number(/(\d+) draws/.exec(h)?.[1] ?? 0);
    check(`[${tier}] ${name}`, draws > 0, h);
    await A.shot(`${OUT}/${tier}-${name}.png`);
  }
  // house interior (pool caustics)
  await A.eval(`__usPatch({ 'rooms.r1': { id: 'r1', type: 'bedroom', gx: 0, gz: 0, lv: 0, by: 'shaurya', at: 1 }, 'rooms.r2': { id: 'r2', type: 'pool', gx: 0, gz: 1, lv: 0, by: 'shaurya', at: 2 } }, {})`); await sleep(800);
  await A.eval(`__us.enter(); 1`); await sleep(3000);
  await A.eval(`(()=>{ const e=__us; e.player.x=1; e.player.z=14; e.player.y=0; return 1 })()`); await sleep(2500);
  check(`[${tier}] interior`, await A.eval(`__us.sceneKind()`) === 'inside', await hud());
  await A.shot(`${OUT}/${tier}-interior.png`);
  const errs = A.errors.filter((e) => !/favicon|GPU stall|swiftshader/i.test(String(e)));
  const shaderErr = A.logs.concat(A.errors).filter((l) => /THREE\.WebGLProgram|Shader Error|ERROR: 0:/i.test(String(l)));
  check(`[${tier}] no shader or JS errors`, !errs.length && !shaderErr.length, [...errs, ...shaderErr].slice(0, 2).join(' | ').slice(0, 600));
  b.close(); await sleep(1500);
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
process.exit(0);
