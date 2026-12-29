// Draw only what is on screen. three.js culls whole objects, but a biome's trees or flowers are ONE instanced object, so
// it would submit all of them whenever a single one is visible. Here each instance is tested against the camera and the
// visible ones are packed to the front of the buffer. The test has a safety margin, so it only reruns when the camera
// has really moved, and it works for cutscene cameras too because it uses the actual view, not a radius.
import * as THREE from 'three';
import { Q } from './quality';

const fr = new THREE.Frustum(), pm = new THREE.Matrix4(), sp = new THREE.Sphere();
const at = new THREE.Vector3(1e9, 0, 0), rot = new THREE.Quaternion(); let aspect = 0, margin = 2;
/** true when the camera moved enough that instances must be sorted again */
export function viewChanged(cam: THREE.PerspectiveCamera, force = false) {
  margin = Q.shadows ? 6 : 2;                                  // things just off screen still throw shadows into it
  if (!force && at.distanceToSquared(cam.position) < 1 && Math.abs(rot.dot(cam.quaternion)) > 0.99995 && aspect === cam.aspect) return false;
  at.copy(cam.position); rot.copy(cam.quaternion); aspect = cam.aspect;
  fr.setFromProjectionMatrix(pm.multiplyMatrices(cam.projectionMatrix, pm.copy(cam.matrixWorld).invert()));
  return true;
}
export function inView(x: number, y: number, z: number, r: number) { sp.center.set(x, y, z); sp.radius = r + margin; return fr.intersectsSphere(sp); }

interface Item { mesh: THREE.InstancedMesh; m: Float32Array; c: Float32Array | null; n: number; r: number }
/** static instances (flowers, mushrooms, shells …): remembers every one, uploads the visible ones */
export class InstanceCuller {
  private items: Item[] = [];
  add(mesh: THREE.InstancedMesh, r = 0.6) {
    const n = mesh.count;
    this.items.push({ mesh, m: (mesh.instanceMatrix.array as Float32Array).slice(0, n * 16), c: mesh.instanceColor ? (mesh.instanceColor.array as Float32Array).slice(0, n * 3) : null, n, r });
    mesh.frustumCulled = false; mesh.userData.culled = true; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.instanceColor?.setUsage(THREE.DynamicDrawUsage);
  }
  run() {
    for (const { mesh, m, c, n, r } of this.items) {
      if (!mesh.parent?.visible) continue;
      const M = mesh.instanceMatrix.array as Float32Array, C = mesh.instanceColor?.array as Float32Array | undefined; let k = 0;
      for (let i = 0; i < n; i++) {
        const o = i * 16; if (!inView(m[o + 12], m[o + 13], m[o + 14], r)) continue;
        for (let j = 0; j < 16; j++) M[k * 16 + j] = m[o + j];
        if (c && C) { C[k * 3] = c[i * 3]; C[k * 3 + 1] = c[i * 3 + 1]; C[k * 3 + 2] = c[i * 3 + 2]; }
        k++;
      }
      upload(mesh, k);
    }
  }
}
/** show the first k instances and send only those to the GPU */
export function upload(mesh: THREE.InstancedMesh, k: number) {
  mesh.count = k; mesh.visible = k > 0; if (!k) return;
  mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, k * 16); mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) { mesh.instanceColor.clearUpdateRanges(); mesh.instanceColor.addUpdateRange(0, k * 3); mesh.instanceColor.needsUpdate = true; }
}
