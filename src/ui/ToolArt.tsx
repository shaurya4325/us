// Pictures of the real 3D tools for the hotbar, the wheel, the pouch and the action button.
// Every tool and tier is drawn once with a single short-lived renderer, then kept as a small PNG.
import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { TIER_HEAD, toolGeo } from '../world/chibi';
import { TOOLS, type ToolId } from '../world/catalog';

let sheet: Promise<Record<string, string>> | null = null;
const draw = () => (sheet ??= new Promise((done) => setTimeout(() => {
  const out: Record<string, string> = {};
  try {
    const r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    r.setSize(112, 112, false); r.outputColorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Scene(), c = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10), key = new THREE.DirectionalLight(0xfff2e2, 2.4);
    key.position.set(-2, 3, 4); s.add(key, new THREE.HemisphereLight(0xffffff, 0xd9b8c4, 1.9)); c.position.z = 4;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), box = new THREE.Box3(), mid = new THREE.Vector3(), size = new THREE.Vector3();
    for (const id of Object.keys(TOOLS) as ToolId[]) for (let t = 0; t < (TOOLS[id].tiered ? TIER_HEAD.length : 1); t++) {
      const g = toolGeo(id, TIER_HEAD[t]); if (!g) continue;
      const m = new THREE.Mesh(g, mat), h = new THREE.Group(); m.rotation.set(0.15, -0.35, -0.7); h.add(m); s.add(h); h.updateMatrixWorld(true);
      box.setFromObject(m, true).getCenter(mid); box.getSize(size); m.position.sub(mid);
      const k = Math.max(size.x, size.y) / 2 * 1.06; c.left = c.bottom = -k; c.right = c.top = k; c.updateProjectionMatrix();
      r.render(s, c); out[`${id}${t}`] = r.domElement.toDataURL('image/png');
      s.remove(h); g.dispose();
    }
    mat.dispose(); r.dispose(); r.forceContextLoss();
  } catch (e) { console.warn('tool art', e); }
  done(out);
}, 0)));

export function ToolArt({ id, tier = 0, size }: { id: ToolId; tier?: number; size?: number }) {
  const [all, setAll] = useState<Record<string, string> | null>(null);
  useEffect(() => { let on = true; draw().then((a) => on && setAll(a)); return () => { on = false; }; }, []);
  const src = all?.[`${id}${TOOLS[id].tiered ? tier : 0}`];
  const st = size ? { width: size, height: size } : undefined;
  return src ? <img className="art" src={src} alt="" draggable={false} style={st} /> : <i className="art" style={st} />;
}
