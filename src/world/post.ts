// The picture pipeline for the PBR tiers, all in HDR:
//   scene (multisampled, with depth) → half-resolution light pass: screen-space ambient occlusion + volumetric shadows
//   (the sun's shadow map is ray-marched through the air, so trees and roofs cut real shafts) → mix → bloom → lens:
//   sun glow, soft focus for the cutscenes, colour grading per place and time of day, tone mapping.
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { Q } from './quality';
import { SKY } from './daylight';

const quad = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const U = <T,>(value: T) => ({ value });

const LightPass = () => new THREE.ShaderMaterial({
  depthTest: false, depthWrite: false, vertexShader: quad,
  uniforms: { tDepth: U(null as any), tShadow: U(null as any), uInv: U(new THREE.Matrix4()), uShadowM: U(new THREE.Matrix4()), uCam: U(new THREE.Vector3()), uView: U(new THREE.Matrix4()), uProj: U(new THREE.Matrix4()),
    uTop: U(8), uPx: U(new THREE.Vector2()), uHas: U(0), uSeed: U(0) },
  fragmentShader: `#include <common>
    #include <packing>
    uniform sampler2D tDepth, tShadow; uniform mat4 uInv, uShadowM, uView, uProj; uniform vec3 uCam; uniform float uTop, uHas, uSeed; uniform vec2 uPx; varying vec2 vUv;
    vec3 at(vec2 uv){ float d = texture2D(tDepth, uv).x; vec4 p = uInv * vec4(vec3(uv, d) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
    float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
    float lit(vec3 p){ vec3 s = (uShadowM * vec4(p, 1.0)).xyz; if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0 || s.z > 1.0) return 1.0; return step(s.z - 0.002, unpackRGBAToDepth(texture2D(tShadow, s.xy))); }
    void main(){
      vec3 P = at(vUv); float dist = distance(P, uCam), n = ign(gl_FragCoord.xy + uSeed);
      // ambient occlusion: how much of the hemisphere above this point is blocked nearby
      vec3 dx1 = at(vUv + vec2(uPx.x, 0.0)) - P, dx2 = P - at(vUv - vec2(uPx.x, 0.0)), dy1 = at(vUv + vec2(0.0, uPx.y)) - P, dy2 = P - at(vUv - vec2(0.0, uPx.y));
      vec3 N = normalize(cross(dot(dx1, dx1) < dot(dx2, dx2) ? dx1 : dx2, dot(dy1, dy1) < dot(dy2, dy2) ? dy1 : dy2));
      float ao = 0.0, a = n * 6.2831, R = 0.55;
      if (dist < 90.0) for (int i = 0; i < 10; i++) {
        float fi = (float(i) + 0.5) / 10.0, r = sqrt(fi) * R; a += 2.39996;
        vec2 o = vec2(cos(a), sin(a)) * r * uProj[1][1] * 0.5 / dist; o.x *= uPx.x / uPx.y;
        vec3 v = at(vUv + o) - P; float l = length(v);
        ao += max(0.0, dot(v, N) / (l + 1e-4) - 0.12) * smoothstep(R * 1.8, R * 0.4, l);
      }
      ao = clamp(1.0 - ao / 10.0 * 2.1, 0.0, 1.0);
      // volumetric shadows: walk from the camera to the surface and count how much of the air the sun reaches
      float vol = 1.0;
      if (uHas > 0.5) {
        vec3 dir = (P - uCam) / dist; float t1 = min(dist, 60.0), t0 = dir.y < -0.05 ? clamp((uTop - uCam.y) / dir.y, 0.0, t1) : 0.0, st = (t1 - t0) / 20.0, t = t0 + st * n, sum = 0.0;
        for (int i = 0; i < 20; i++) { sum += lit(uCam + dir * t); t += st; }
        vol = sum / 20.0;
      }
      gl_FragColor = vec4(ao, vol, clamp((dist) / 100.0, 0.0, 1.0), 1.0);
    }`,
});
const MixPass = () => new THREE.ShaderMaterial({
  depthTest: false, depthWrite: false, vertexShader: quad,
  uniforms: { tScene: U(null as any), tLight: U(null as any), uPx: U(new THREE.Vector2()), uOn: U(0), uAir: U(new THREE.Color()), uDen: U(0.1), uAo: U(1) },
  fragmentShader: `uniform sampler2D tScene, tLight; uniform vec2 uPx; uniform float uOn, uDen, uAo; uniform vec3 uAir; varying vec2 vUv;
    void main(){
      vec3 c = min(texture2D(tScene, vUv).rgb, vec3(40.0));
      if (uOn > 0.5) {
        vec4 m = texture2D(tLight, vUv); vec2 s = vec2(0.0); float w = 0.0;
        for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) { vec4 q = texture2D(tLight, vUv + vec2(float(x), float(y)) * uPx); float k = exp(-abs(q.z - m.z) * 260.0); s += q.xy * k; w += k; }
        s /= w; float ao = mix(1.0, s.x, uAo * (1.0 - smoothstep(0.55, 0.9, m.z)));
        c *= mix(vec3(ao), pow(vec3(ao), vec3(0.82, 1.0, 0.92)), 0.6);
        float air = pow(s.y, 1.6); c = c * (1.0 - uDen * 0.35) + uAir * uDen * air;
        c *= mix(0.86, 1.0, smoothstep(0.0, 0.9, s.y));
      }
      gl_FragColor = vec4(c, 1.0);
    }`,
});
const LensPass = () => new THREE.ShaderMaterial({
  depthTest: false, depthWrite: false, vertexShader: quad,
  uniforms: { tDiffuse: U(null as any), tDepth: U(null as any), uNear: U(0.5), uFar: U(140), uFocus: U(10), uDof: U(0), uAsp: U(1), uSun: U(new THREE.Vector2(0.2, 1.2)), uK: U(0), uLift: U(new THREE.Vector3()), uGamma: U(new THREE.Vector3(1, 1, 1)), uGain: U(new THREE.Vector3(1, 1, 1)), uSat: U(1.05), uTint: U(new THREE.Vector3(1, 1, 1)), uVig: U(0.24), uCon: U(1.08) },
  fragmentShader: `#include <common>
    uniform sampler2D tDiffuse, tDepth; uniform float uNear, uFar, uFocus, uDof, uAsp, uK, uSat, uVig, uCon; uniform vec2 uSun; uniform vec3 uLift, uGamma, uGain, uTint; varying vec2 vUv;
    float lin(vec2 u){ float z = texture2D(tDepth, u).x * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
    float coc(float d){ return clamp((abs(d - uFocus) - uFocus * 0.10) / (uFocus * 0.8), 0.0, 1.0); }
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      if (uDof > 0.01) {
        float d0 = lin(vUv), k0 = coc(d0) * uDof; vec3 s = c; float w = 1.0;
        for (int i = 0; i < 28; i++) { float fi = float(i) + 0.5, r = sqrt(fi / 28.0), a = fi * 2.39996; vec2 o = vec2(cos(a) / uAsp, sin(a)) * r * 0.017 * max(k0, 0.25 * uDof), u = vUv + o; float d = lin(u), k = coc(d) * uDof; float wt = d >= d0 - 0.4 ? max(k0, 0.0) : k; wt = max(wt * step(r * 0.9, max(k, k0) + 0.05), 0.0); s += texture2D(tDiffuse, u).rgb * wt; w += wt; }
        c = s / w;
      }
      if (uK > 0.0) {
        vec2 dd = (vUv - uSun) * (0.6 / 16.0), p = vUv; float w = 1.0, sw = 0.0; vec3 acc = vec3(0.0);
        for (int i = 0; i < 16; i++) { p -= dd; vec3 s = min(texture2D(tDiffuse, clamp(p, 0.0, 1.0)).rgb, vec3(1.0)); acc += s * smoothstep(0.85, 1.0, dot(s, vec3(0.299, 0.587, 0.114))) * w; sw += w; w *= 0.92; }
        c += (acc / sw) * uK * vec3(1.0, 0.93, 0.8);
      }
      c = pow(max(c * uGain + uLift, 0.0), 1.0 / uGamma) * uTint;
      c = pow(max(c, 0.0) / 0.18, vec3(uCon)) * 0.18;                                   // contrast around middle grey
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = mix(vec3(l), c, uSat);
      c = mix(c, c * mix(vec3(0.94, 0.97, 1.07), vec3(1.05, 1.0, 0.95), smoothstep(0.05, 0.55, l)), 0.8);   // cool shadows, warm light
      vec2 q = vUv - 0.5; c *= 1.0 - uVig * smoothstep(0.35, 0.85, length(q * vec2(1.25, 1.0)));
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb += (rand(vUv) - 0.5) / 255.0;                                      // hides banding in soft skies
    }`,
});
export type GradeName = 'prairie' | 'sakura' | 'azure' | 'cliffs' | 'lagoon' | 'amber' | 'frost' | 'home' | 'night';
const GRADES: Record<GradeName, { lift: number[]; gamma: number[]; gain: number[]; sat: number; tint: number[] }> = {
  prairie: { lift: [0.004, 0.003, 0.006], gamma: [1.02, 1.02, 1.0], gain: [1.04, 1.03, 0.99], sat: 1.1, tint: [1.02, 1.0, 0.98] },
  sakura: { lift: [0.012, 0.004, 0.009], gamma: [1.03, 1.0, 1.01], gain: [1.05, 1.0, 1.02], sat: 1.07, tint: [1.04, 0.98, 1.0] },
  azure: { lift: [0.0, 0.004, 0.014], gamma: [0.98, 1.0, 1.05], gain: [0.98, 1.02, 1.08], sat: 1.14, tint: [0.96, 1.0, 1.05] },
  cliffs: { lift: [0.01, 0.005, 0.014], gamma: [1.02, 1.0, 1.03], gain: [1.05, 1.02, 1.02], sat: 1.06, tint: [1.02, 0.99, 1.03] },
  lagoon: { lift: [0.0, 0.006, 0.009], gamma: [1.0, 1.03, 1.03], gain: [0.94, 0.96, 0.97], sat: 1.14, tint: [0.99, 1.01, 1.02] },
  amber: { lift: [0.012, 0.005, 0.0], gamma: [1.03, 1.0, 0.97], gain: [1.05, 1.0, 0.93], sat: 1.12, tint: [1.03, 1.0, 0.96] },
  frost: { lift: [0.004, 0.006, 0.014], gamma: [1.0, 1.01, 1.04], gain: [0.93, 0.96, 1.02], sat: 1.02, tint: [0.98, 1.0, 1.04] },
  home: { lift: [0.01, 0.004, 0.002], gamma: [1.03, 1.0, 0.98], gain: [1.06, 1.0, 0.95], sat: 1.06, tint: [1.04, 1.0, 0.95] },
  night: { lift: [0.0, 0.0, 0.012], gamma: [0.97, 0.98, 1.05], gain: [0.88, 0.9, 1.0], sat: 0.94, tint: [0.92, 0.95, 1.06] },
};

export class Post {
  private rt: THREE.WebGLRenderTarget; private half: THREE.WebGLRenderTarget; private mixRT: THREE.WebGLRenderTarget; private bloom: UnrealBloomPass;
  private lp = LightPass(); private mp = MixPass(); private gp = LensPass(); private q = new FullScreenQuad(this.lp); private heavy = Q.shadows; private frame = 0;
  private aim = { lift: new THREE.Vector3(), gamma: new THREE.Vector3(1, 1, 1), gain: new THREE.Vector3(1, 1, 1), sat: 1, tint: new THREE.Vector3(1, 1, 1) };
  /** cutscenes: 0 = everything sharp, 1 = strong soft focus around `focus` metres */
  dof = 0; focus = 10; indoor = false; groundY = 0;
  constructor(private r: THREE.WebGLRenderer, private scene: THREE.Scene, private cam: THREE.PerspectiveCamera) {
    const s = r.getDrawingBufferSize(new THREE.Vector2()), o = { type: THREE.HalfFloatType, generateMipmaps: false };
    this.rt = new THREE.WebGLRenderTarget(s.x, s.y, { ...o, samples: Q.tier === 'high' ? 4 : 2, depthTexture: new THREE.DepthTexture(s.x, s.y, THREE.UnsignedIntType) });
    this.half = new THREE.WebGLRenderTarget(s.x / 2, s.y / 2, { depthBuffer: false }); this.mixRT = new THREE.WebGLRenderTarget(s.x, s.y, { ...o, depthBuffer: false });
    this.bloom = new UnrealBloomPass(new THREE.Vector2(s.x / 2, s.y / 2), 0.34, 0.5, 1.0);
    this.setGrade('prairie', true);
  }
  get target() { return this.rt; }
  setScene(s: THREE.Scene) { this.scene = s; }
  setSize(w: number, h: number, dpr: number) { const x = Math.max(2, Math.floor(w * dpr)), y = Math.max(2, Math.floor(h * dpr)); this.rt.setSize(x, y); this.half.setSize(x >> 1, y >> 1); this.mixRT.setSize(x, y); this.bloom.setSize(x / 2, y / 2); }
  setGrade(name: GradeName, now = false) {
    const g = GRADES[name] ?? GRADES.prairie, T = this.aim;
    T.lift.fromArray(g.lift); T.gamma.fromArray(g.gamma); T.gain.fromArray(g.gain); T.sat = g.sat; T.tint.fromArray(g.tint);
    if (now) this.blend(1);
  }
  /** ease the grade toward its target (biome changes fade instead of popping) */
  private blend(k: number) {
    const u = this.gp.uniforms, T = this.aim;
    u.uLift.value.lerp(T.lift, k); u.uGamma.value.lerp(T.gamma, k); u.uGain.value.lerp(T.gain, k); u.uTint.value.lerp(T.tint, k); u.uSat.value += (T.sat - u.uSat.value) * k;
  }
  disableHeavy() { this.heavy = false; }
  private pass(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) { this.q.material = m; this.r.setRenderTarget(to); this.q.render(this.r); }
  render(dt: number, sunWorld: THREE.Vector3 | null) {
    const { r, cam } = this; this.blend(1 - Math.exp(-1.5 * dt)); this.frame++;
    r.setRenderTarget(this.rt); r.clear(); r.render(this.scene, cam);
    const auto = r.autoClear; r.autoClear = false;
    const sun = (this.scene.userData.light as { sun: THREE.DirectionalLight } | null)?.sun, m = this.mp.uniforms;
    if (this.heavy) {
      const u = this.lp.uniforms; u.tDepth.value = this.rt.depthTexture; u.uInv.value.copy(cam.matrixWorld).multiply(cam.projectionMatrixInverse); u.uCam.value.copy(cam.position); u.uProj.value.copy(cam.projectionMatrix);
      u.uPx.value.set(1 / this.half.width, 1 / this.half.height); u.uTop.value = this.groundY + (this.indoor ? 3.4 : 7.5);
      const sm = sun?.castShadow ? sun.shadow.map : null; u.uHas.value = sm ? 1 : 0; if (sm) { u.tShadow.value = sm.texture; u.uShadowM.value.copy(sun!.shadow.matrix); }
      this.pass(this.lp, this.half);
    }
    m.tScene.value = this.rt.texture; m.tLight.value = this.half.texture; m.uOn.value = this.heavy ? 1 : 0; m.uPx.value.set(1 / this.half.width, 1 / this.half.height); m.uAir.value.copy(SKY.sun); m.uDen.value = (this.indoor ? 0.04 : 0.044) * SKY.haze * Math.min(1, SKY.sunI / 3);
    this.pass(this.mp, this.mixRT);
    if (Q.bloom) this.bloom.render(r, null as any, this.mixRT, dt, false);
    const g = this.gp.uniforms; g.tDiffuse.value = this.mixRT.texture; g.tDepth.value = this.rt.depthTexture; g.uNear.value = cam.near; g.uFar.value = cam.far; g.uDof.value = this.dof; g.uFocus.value = this.focus; g.uAsp.value = cam.aspect;
    g.uK.value = this.heavy && !this.indoor && sunWorld ? 0.16 * SKY.haze * (1 - SKY.night) : 0;
    if (sunWorld) { const p = sunWorld.clone().project(cam); g.uSun.value.set(THREE.MathUtils.clamp(p.x * 0.5 + 0.5, -0.6, 1.6), THREE.MathUtils.clamp(p.y * 0.5 + 0.5, -0.6, 1.6)); }
    this.pass(this.gp, null); r.autoClear = auto;
  }
  dispose() { this.rt.depthTexture?.dispose(); [this.rt, this.half, this.mixRT].forEach((t) => t.dispose()); this.bloom.dispose(); [this.lp, this.mp, this.gp].forEach((m) => m.dispose()); this.q.dispose(); }
}
