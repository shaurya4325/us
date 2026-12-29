// Playthings with real rigid-body motion: gravity, bounce, spin, rolling down slopes, floating. Run into one to kick it.
// Both phones simulate them; whoever kicks sends the new position and speed over the direct link.
import * as THREE from 'three';
import { Kit, pbr } from './gfx';
import { Q } from './quality';
import type { SceneAPI } from './types';

interface Ball { mesh: THREE.Mesh; r: number; bounce: number; home: [number, number]; p: THREE.Vector3; v: THREE.Vector3; cool: number; calm: number }
const SPEC: [number, number, number, number, number[]][] = [[2.6, 7.6, 0.3, 0.72, [0xff8fb8, 0xfff4ec, 0x9fd8ff]], [-3.4, 4.4, 0.24, 0.6, [0xfff4ec, 0x6b4256, 0xfff4ec]], [4.6, 2.6, 0.36, 0.66, [0xffd98a, 0xfff4ec, 0xb9a3e8]]];
const up = new THREE.Vector3(0, 1, 0), n = new THREE.Vector3(), ax = new THREE.Vector3(), q = new THREE.Quaternion();
export class Toys {
  balls: Ball[] = []; group = new THREE.Group(); private fresh = true;
  onKick: (i: number, p: number[], v: number[]) => void = () => {}; onBounce: (hard: number, water: boolean, p: THREE.Vector3) => void = () => {};
  constructor() {
    for (const [x, z, r, bounce, cols] of SPEC) {
      const g = new THREE.SphereGeometry(r, 30, 20), k = new Kit().add(g, 0xffffff).build(), c = k.attributes.color, p = k.attributes.position, col = new THREE.Color();
      for (let i = 0; i < c.count; i += 3) { const cx = p.getX(i) + p.getX(i + 1) + p.getX(i + 2), cz = p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2), cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3; col.set(Math.abs(cy) > r * 0.93 ? cols[1] : cols[Math.floor(((Math.atan2(cz, cx) / (Math.PI * 2) + 1) * 6) % 6) % cols.length]); for (let j = 0; j < 3; j++) c.setXYZ(i + j, col.r, col.g, col.b); }
      const mesh = new THREE.Mesh(k, pbr('plain', { roughness: 0.38 })); mesh.castShadow = mesh.receiveShadow = Q.shadows; this.group.add(mesh);
      this.balls.push({ mesh, r, bounce, home: [x, z], p: new THREE.Vector3(x, 3, z), v: new THREE.Vector3(), cool: 0, calm: 0 });
    }
  }
  reset() { this.fresh = true; }
  remote(d: { i: number; p: number[]; v: number[] }) { const b = this.balls[d.i]; if (b && Array.isArray(d.p) && Array.isArray(d.v)) { b.p.fromArray(d.p); b.v.fromArray(d.v); b.cool = 0.4; b.calm = 0; } }
  update(dt: number, S: SceneAPI, feet: { x: number; y: number; z: number; vx: number; vz: number; mine: boolean }[], blob: (x: number, y: number, z: number, s: number) => void) {
    this.group.visible = S.kind === 'over'; if (!this.group.visible) return;
    const h = Math.min(dt, 1 / 30);
    this.balls.forEach((b, i) => {
      if (this.fresh || b.p.y < -9) { const [x, z] = b.home; b.p.set(x, (S.ground(x, z, 6) ?? 1) + b.r + (this.fresh ? 0 : 3), z); b.v.set(0, 0, 0); }
      b.cool -= h; const probe = b.p.y - b.r + 0.35, g = S.ground(b.p.x, b.p.z, probe), wet = S.surface(b.p.x, b.p.z, b.p.y) === 'water', gy = g ?? -20;
      for (const f of feet) {
        const dx = b.p.x - f.x, dz = b.p.z - f.z, d = Math.hypot(dx, dz) || 1e-3, reach = b.r + 0.26, dy = b.p.y - f.y; if (d > reach || dy < -0.2 || dy > 1.6) continue;
        const sp = Math.hypot(f.vx, f.vz), nx = dx / d, nz = dz / d; b.p.x = f.x + nx * reach; b.p.z = f.z + nz * reach; b.calm = 0;
        if (b.cool < 0 && sp > 0.8) { b.cool = 0.28; const k = 1.15 + sp * 0.28; b.v.set(nx * sp * 0.6 * k + f.vx * 0.75 * k, 1.3 + sp * 0.72, nz * sp * 0.6 * k + f.vz * 0.75 * k); this.onBounce(sp / 4, false, b.p); if (f.mine) this.onKick(i, b.p.toArray(), b.v.toArray()); }
      }
      b.calm = b.v.lengthSq() < 0.002 ? b.calm + h : 0;
      if (b.calm < 0.6 || this.fresh) {
        b.v.y -= 15 * h; b.v.multiplyScalar(1 - 0.12 * h);
        const nx = b.p.x + b.v.x * h, nz = b.p.z + b.v.z * h, side = S.ground(nx, nz, probe);
        if ((side === null && g !== null && b.p.y - gy < 1.2) || (side !== null && side > b.p.y + b.r * 0.2)) { const sx = S.ground(nx, b.p.z, probe), blockX = sx === null || sx > b.p.y; if (blockX) b.v.x *= -0.55; if (!blockX || Math.abs(b.v.z) > Math.abs(b.v.x)) b.v.z *= -0.55; } else { b.p.x = nx; b.p.z = nz; }
        b.p.y += b.v.y * h; const fl = S.ground(b.p.x, b.p.z, Math.max(probe, b.p.y)) ?? -20;
        if (wet && b.p.y - b.r * 0.4 < 0.02 && fl < 0) { b.v.y += (0.05 - b.p.y) * 60 * h; b.v.multiplyScalar(1 - 1.8 * h); if (b.v.y < -2.5) this.onBounce(-b.v.y / 5, true, b.p); }
        else if (b.p.y < fl + b.r) {
          b.p.y = fl + b.r; const e = 0.25, gx = (S.ground(b.p.x + e, b.p.z, fl + 0.5) ?? fl) - (S.ground(b.p.x - e, b.p.z, fl + 0.5) ?? fl), gz = (S.ground(b.p.x, b.p.z + e, fl + 0.5) ?? fl) - (S.ground(b.p.x, b.p.z - e, fl + 0.5) ?? fl);
          n.set(-gx, 2 * e, -gz).normalize(); const vn = b.v.dot(n); if (vn < 0) { if (vn < -1.4) this.onBounce(-vn / 7, false, b.p); b.v.addScaledVector(n, -vn * (vn < -0.7 ? 1 + b.bounce : 1)); }
          const roll = Math.exp(-0.75 * h); b.v.x *= roll; b.v.z *= roll; if (Math.hypot(b.v.x, b.v.z) < 0.12 && n.y > 0.985) { b.v.x *= 0.8; b.v.z *= 0.8; }
        }
      }
      const sp = Math.hypot(b.v.x, b.v.z); if (sp > 0.01) { ax.crossVectors(up, n.set(b.v.x, 0, b.v.z).normalize()); b.mesh.quaternion.premultiply(q.setFromAxisAngle(ax, (sp * h) / b.r)); }
      b.mesh.position.copy(b.p); blob(b.p.x, Math.max(gy, b.p.y - 3), b.p.z, b.r * 2.4);
    });
    this.fresh = false;
  }
  dispose() { this.balls.forEach((b) => { b.mesh.geometry.dispose(); (b.mesh.material as THREE.Material).dispose(); }); }
}
