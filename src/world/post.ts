// Post-processing for the PBR tiers: HDR scene → emissive bloom → volumetric light shafts (high) → colour grading
// (lift/gamma/gain, saturation, tint, soft vignette; one grade per biome and one for the house) → neutral tone mapping.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Q } from './quality';

const quad = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

/** volumetric light: radial scattering of the bright parts of the frame (sky, clouds, glow, sparkles) away from the sun */
const Shafts = {
  uniforms: { tDiffuse: { value: null }, uSun: { value: new THREE.Vector2(0.2, 1.2) }, uK: { value: 0.45 } },
  vertexShader: quad,
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uSun; uniform float uK; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv); vec2 d = (vUv - uSun) * (0.6 / 24.0); vec2 p = vUv; float w = 1.0, sw = 0.0; vec3 acc = vec3(0.0);
      for (int i = 0; i < 24; i++) {
        p -= d; vec3 s = min(texture2D(tDiffuse, clamp(p, 0.0, 1.0)).rgb, vec3(1.0));
        acc += s * smoothstep(0.82, 1.0, dot(s, vec3(0.299, 0.587, 0.114))) * w; sw += w; w *= 0.94;
      }
      // normalised: the shafts can at most add uK of white, so a bright sea or sky can never blow the frame out
      gl_FragColor = vec4(c.rgb + (acc / sw) * uK * vec3(1.0, 0.95, 0.85), c.a);
    }`,
};
/** colour grading in linear HDR, before tone mapping */
const Grade = {
  uniforms: { tDiffuse: { value: null }, uLift: { value: new THREE.Vector3() }, uGamma: { value: new THREE.Vector3(1, 1, 1) }, uGain: { value: new THREE.Vector3(1, 1, 1) },
    uSat: { value: 1.05 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uVig: { value: 0.22 } },
  vertexShader: quad,
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec3 uLift, uGamma, uGain, uTint; uniform float uSat, uVig; varying vec2 vUv;
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      c = pow(max(c * uGain + uLift, 0.0), 1.0 / uGamma) * uTint;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = mix(vec3(l), c, uSat);
      vec2 q = vUv - 0.5; c *= 1.0 - uVig * smoothstep(0.35, 0.85, length(q * vec2(1.25, 1.0)));
      gl_FragColor = vec4(c, 1.0);
    }`,
};
export type GradeName = 'prairie' | 'sakura' | 'azure' | 'cliffs' | 'lagoon' | 'home' | 'night';
const GRADES: Record<GradeName, { lift: number[]; gamma: number[]; gain: number[]; sat: number; tint: number[] }> = {
  prairie: { lift: [0.01, 0.008, 0.012], gamma: [1.02, 1.02, 1.0], gain: [1.04, 1.03, 1.0], sat: 1.08, tint: [1.02, 1.0, 0.98] },
  sakura: { lift: [0.022, 0.008, 0.016], gamma: [1.03, 1.0, 1.01], gain: [1.05, 1.0, 1.02], sat: 1.05, tint: [1.04, 0.98, 1.0] },
  azure: { lift: [0.0, 0.01, 0.03], gamma: [0.98, 1.0, 1.05], gain: [0.98, 1.02, 1.08], sat: 1.12, tint: [0.96, 1.0, 1.05] },
  cliffs: { lift: [0.02, 0.012, 0.03], gamma: [1.02, 1.0, 1.03], gain: [1.05, 1.02, 1.02], sat: 1.04, tint: [1.02, 0.99, 1.03] },
  lagoon: { lift: [0.0, 0.015, 0.02], gamma: [1.0, 1.03, 1.03], gain: [1.02, 1.05, 1.05], sat: 1.1, tint: [0.99, 1.01, 1.02] },
  home: { lift: [0.02, 0.008, 0.004], gamma: [1.03, 1.0, 0.98], gain: [1.06, 1.0, 0.95], sat: 1.06, tint: [1.04, 1.0, 0.95] },
  night: { lift: [0.0, 0.0, 0.03], gamma: [0.95, 0.97, 1.05], gain: [0.9, 0.92, 1.02], sat: 0.92, tint: [0.92, 0.95, 1.06] },
};

export class Post {
  composer: EffectComposer; private render0: RenderPass; private shafts: ShaderPass | null = null; private grade: ShaderPass; private bloom: UnrealBloomPass;
  private target = { lift: new THREE.Vector3(), gamma: new THREE.Vector3(1, 1, 1), gain: new THREE.Vector3(1, 1, 1), sat: 1, tint: new THREE.Vector3(1, 1, 1) };
  constructor(private r: THREE.WebGLRenderer, scene: THREE.Scene, private cam: THREE.Camera) {
    const size = r.getSize(new THREE.Vector2()), rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType });
    this.composer = new EffectComposer(r, rt);
    this.render0 = new RenderPass(scene, cam); this.composer.addPass(this.render0);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.32, 0.4, 1.0); this.composer.addPass(this.bloom);
    if (Q.shafts) { this.shafts = new ShaderPass(Shafts); this.composer.addPass(this.shafts); }
    this.grade = new ShaderPass(Grade); this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());
    this.setGrade('prairie', true);
  }
  setScene(s: THREE.Scene) { this.render0.scene = s; }
  setSize(w: number, h: number, dpr: number) { this.composer.setPixelRatio(dpr); this.composer.setSize(w, h); }
  setGrade(name: GradeName, now = false) {
    const g = GRADES[name] ?? GRADES.prairie, T = this.target;
    T.lift.fromArray(g.lift); T.gamma.fromArray(g.gamma); T.gain.fromArray(g.gain); T.sat = g.sat; T.tint.fromArray(g.tint);
    if (now) this.blend(1);
  }
  /** ease the grade toward its target (biome changes fade instead of popping) */
  private blend(k: number) {
    const u = this.grade.uniforms, T = this.target;
    u.uLift.value.lerp(T.lift, k); u.uGamma.value.lerp(T.gamma, k); u.uGain.value.lerp(T.gain, k); u.uTint.value.lerp(T.tint, k); u.uSat.value += (T.sat - u.uSat.value) * k;
  }
  disableHeavy() { if (this.shafts) this.shafts.enabled = false; }
  render(dt: number, sunWorld: THREE.Vector3 | null) {
    this.blend(1 - Math.exp(-1.5 * dt));
    if (this.shafts && sunWorld) { const p = sunWorld.clone().project(this.cam); this.shafts.uniforms.uSun.value.set(THREE.MathUtils.clamp(p.x * 0.5 + 0.5, -0.6, 1.6), THREE.MathUtils.clamp(p.y * 0.5 + 0.5, -0.6, 1.6)); }
    this.composer.render(dt);
  }
  dispose() { this.composer.dispose(); this.bloom.dispose(); }
}
