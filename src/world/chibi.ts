// Hand tools and companion pets, built from merged primitives. The two characters themselves live in rig.ts.
import * as THREE from 'three';
import { Kit } from './gfx';
import type { ToolId } from './catalog';

export type Anim = 'idle' | 'walk' | 'jump' | 'swing' | 'hug' | 'kiss' | 'dance' | 'pat' | 'patted' | 'whisper' | 'listen' | 'hands' | 'sit' | 'swim' | 'wave' | 'cast' | 'eat' | 'caught' | 'give' | 'take';

export const toolGeo = (id: ToolId | 'none', head: number) => {
  const k = new Kit();
  if (id === 'hatchet') k.cyl(0.03, 0.03, 0.5, 0x9a6a46, 0, -0.1).box(0.2, 0.14, 0.04, head, 0.08, 0.3);
  else if (id === 'pickaxe') k.cyl(0.03, 0.03, 0.52, 0x7d5a3c, 0, -0.1).add(new THREE.TorusGeometry(0.3, 0.036, 6, 14, Math.PI * 0.62), head, 0, 0.1, 0, 0, 0, Math.PI * 0.19);
  else if (id === 'sickle') k.cyl(0.03, 0.03, 0.34, 0x9a6a46, 0, -0.1).add(new THREE.TorusGeometry(0.15, 0.025, 4, 10, Math.PI * 1.2), head, 0.12, 0.28, 0, 0, 0, -0.4);
  else if (id === 'hammer') k.cyl(0.03, 0.03, 0.46, 0x9a6a46, 0, -0.1).box(0.24, 0.12, 0.12, 0xb7b0c8, 0, 0.32, 0).box(0.06, 0.13, 0.13, 0xffd27a, 0.1, 0.32, 0);
  else if (id === 'brush') k.cyl(0.022, 0.026, 0.46, 0xfff1f6, 0, -0.1).cyl(0.035, 0.03, 0.08, 0xffd27a, 0, 0.36).ball(0.05, 0xff3e8a, 0, 0.47, 0, 0.9, 1.6, 0.9);
  else if (id === 'can') k.cyl(0.11, 0.13, 0.2, 0x8fd3c9, 0, -0.08).cyl(0.02, 0.025, 0.22, 0x8fd3c9, 0.14, 0.02);
  else if (id === 'net') k.cyl(0.025, 0.025, 0.7, 0xc9a26b, 0, -0.1).add(new THREE.TorusGeometry(0.16, 0.02, 5, 12), 0xffffff, 0, 0.66, 0, Math.PI / 2);
  else if (id === 'rod') k.cyl(0.02, 0.03, 0.95, 0x9dc46a, 0, -0.1).ball(0.04, 0xff3e8a, 0, 0.86, 0);
  else return null;
  return k.build();
};
export const TIER_HEAD = [0xc9a27e, 0xe4def0, 0x9fd8ff, 0xf2b8a0, 0xfff0a0];

/** small companion pets (one merged mesh each) */
export function petMesh(body: number, ear: number, kind: string) {
  const k = new Kit().ball(0.22, body, 0, 0.24, 0, 1.1, 0.9, 1.3).ball(0.18, body, 0, 0.42, 0.2)
    .ball(0.03, 0x221822, -0.07, 0.45, 0.36).ball(0.03, 0x221822, 0.07, 0.45, 0.36).ball(0.035, 0xff9ab8, 0, 0.4, 0.38);
  if (kind === 'bunny') k.ball(0.06, ear, -0.07, 0.66, 0.16, 0.6, 1.9, 0.5).ball(0.06, ear, 0.07, 0.66, 0.16, 0.6, 1.9, 0.5);
  else if (kind === 'kitten') k.add(new THREE.ConeGeometry(0.06, 0.12, 4), ear, -0.09, 0.58, 0.18).add(new THREE.ConeGeometry(0.06, 0.12, 4), ear, 0.09, 0.58, 0.18).ball(0.05, ear, 0, 0.3, -0.3, 0.6, 0.6, 1.5);
  else if (kind === 'panda') k.ball(0.06, ear, -0.12, 0.56, 0.18).ball(0.06, ear, 0.12, 0.56, 0.18).ball(0.08, ear, 0, 0.26, -0.32, 0.8, 0.8, 2).ball(0.06, 0xffffff, 0, 0.4, 0.33, 1.3, 0.7, 0.5);
  else k.ball(0.07, ear, -0.15, 0.5, 0.18, 0.6, 1, 0.6).ball(0.07, ear, 0.15, 0.5, 0.18, 0.6, 1, 0.6).ball(0.1, 0xffffff, 0, 0.3, -0.3);
  return k.build();
}
