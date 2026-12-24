// Post-processing for the map: the scene is drawn into a half-float (HDR) buffer, optionally
// supersampled, then bloomed (a 13-tap downsample / tent upsample pyramid), tone mapped with a
// soft highlight shoulder, and written to the screen with a touch of lens character.
//
// Colour convention: every shader writes linear light. Shaders whose colours were designed for the
// display convert with pow(c, 2.2), so an isolated star or line looks exactly as designed; only
// overlaps, glow and highlights behave like real light.
import * as THREE from '../node_modules/three/build/three.module.js';

const TRI_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// 13-tap downsample (Jimenez, "Next Generation Post Processing in Call of Duty: Advanced Warfare").
// The first level uses Karis-weighted groups so single very bright pixels don't sparkle.
const DOWN_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uFirst;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
vec3 tap(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// only light above the threshold glows (soft knee), so dark space stays black
vec3 prefilter(vec3 c) {
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThreshold + uKnee, 0., 2. * uKnee);
  soft = soft * soft / (4. * uKnee + 1e-5);
  return c * (max(soft, br - uThreshold) / max(br, 1e-5));
}
void main() {
  vec3 a = tap(vec2(-2., 2.)), b = tap(vec2(0., 2.)), c = tap(vec2(2., 2.));
  vec3 d = tap(vec2(-2., 0.)), e = tap(vec2(0., 0.)), f = tap(vec2(2., 0.));
  vec3 g = tap(vec2(-2., -2.)), h = tap(vec2(0., -2.)), i = tap(vec2(2., -2.));
  vec3 j = tap(vec2(-1., 1.)), k = tap(vec2(1., 1.)), l = tap(vec2(-1., -1.)), m = tap(vec2(1., -1.));
  vec3 o;
  if (uFirst > 0.5) {
    vec3 g0 = (j + k + l + m) * .25, g1 = (a + b + d + e) * .25, g2 = (b + c + e + f) * .25;
    vec3 g3 = (d + e + g + h) * .25, g4 = (e + f + h + i) * .25;
    float w0 = .5 / (1. + luma(g0)), w1 = .125 / (1. + luma(g1)), w2 = .125 / (1. + luma(g2));
    float w3 = .125 / (1. + luma(g3)), w4 = .125 / (1. + luma(g4));
    o = prefilter((g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4));
  } else {
    o = e * .125 + (a + c + g + i) * .03125 + (b + d + f + h) * .0625 + (j + k + l + m) * .125;
  }
  if (!(o.r >= 0. && o.g >= 0. && o.b >= 0.)) o = vec3(0.); // drop NaNs before they spread
  gl_FragColor = vec4(min(o, vec3(6e4)), 1.);
}`;

// 3x3 tent upsample, added onto the next larger level.
const UP_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uWeight;
varying vec2 vUv;
vec3 tap(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
void main() {
  vec3 s = tap(vec2(-1., 1.)) + tap(vec2(1., 1.)) + tap(vec2(-1., -1.)) + tap(vec2(1., -1.));
  s += 2. * (tap(vec2(0., 1.)) + tap(vec2(0., -1.)) + tap(vec2(-1., 0.)) + tap(vec2(1., 0.)));
  s += 4. * tap(vec2(0.));
  gl_FragColor = vec4(s * (uWeight / 16.), 1.);
}`;

const COMP_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform vec2 uSrcTexel;
uniform float uScale;
uniform float uBloom;
uniform float uBloomNorm;
uniform float uTime;
uniform float uCA;
uniform float uVignette;
uniform float uGrain;
uniform float uExposure;
uniform float uLift;
uniform float uBase;
uniform float uShade;   // 1 while the black hole shows: the scene's alpha keeps its glow out of its shadow
varying vec2 vUv;

// supersampled scenes are resolved with a 2x2 box/tent per output pixel
vec3 sceneAt(vec2 uv) {
  if (uScale > 1.01) {
    vec2 o = .25 * uSrcTexel * uScale;
    return .25 * (texture2D(tScene, uv + vec2(-o.x, -o.y)).rgb + texture2D(tScene, uv + vec2(o.x, -o.y)).rgb
                + texture2D(tScene, uv + vec2(-o.x, o.y)).rgb + texture2D(tScene, uv + vec2(o.x, o.y)).rgb);
  }
  return texture2D(tScene, uv).rgb;
}

// Identity below the knee (the app's colours stay exactly as designed), a smooth filmic shoulder
// above it, and very bright light drifts toward white the way film and eyes do.
vec3 shoulder(vec3 c) {
  float peak = max(max(c.r, c.g), c.b);
  const float knee = .62;
  if (peak <= knee) return c;
  float x = peak - knee;
  float mapped = knee + (1. - knee) * x / (x + (1. - knee));
  vec3 hue = c * (mapped / peak);
  float w = clamp((peak - 1.) / 5., 0., 1.);
  return mix(hue, vec3(mapped), w * .75);
}

float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }

void main() {
  vec2 dc = vUv - .5;
  float r2 = dot(dc, dc);
  vec3 col;
  if (uCA > 0.) {
    vec2 ca = dc * r2 * uCA;
    col = vec3(sceneAt(vUv - ca).r, sceneAt(vUv).g, sceneAt(vUv + ca).b);
  } else {
    col = sceneAt(vUv);
  }
  vec3 bloom = texture2D(tBloom, vUv).rgb * uBloomNorm;
  if (uShade > 0.) bloom *= mix(.12, 1., clamp(texture2D(tScene, vUv).a, 0., 1.));
  col = (col + bloom * uBloom) * uExposure;
  col = shoulder(max(col, vec3(0.)));
  col = pow(col, vec3(1. / 2.2));
  // gentle optical vignette
  float vig = smoothstep(1.62, .36, length(dc * 2. * vec2(1., .9)));
  // graph look: a soft, cool pool of light behind everything, brightest a little above centre
  if (uLift > 0.) {
    vec2 lc = (vUv - vec2(.5, .58)) * vec2(1.25, 1.);
    col += uLift * vec3(.040, .043, .052) * exp(-dot(lc, lc) * 3.4);
  }
  col *= mix(uVignette, 1., vig);
  // matte: an even charcoal under everything, so black reads as a surface and not as gloss
  col = uBase + col * (1. - uBase);
  // fine film grain (strongest in the mid-tones) plus dither so dark gradients never band
  float n = ign(gl_FragCoord.xy + fract(uTime * 7.31) * 131.);
  float l = dot(col, vec3(.299, .587, .114));
  col += (n - .5) * (uGrain * 4. * l * (1. - l) + 1. / 255.);
  gl_FragColor = vec4(col, 1.);
}`;

function fullTriangle() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
  return g;
}

const HF = {
  type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  generateMipmaps: false, depthBuffer: false, stencilBuffer: false,
};

export class PostFX {
  constructor(renderer, { levels = 7 } = {}) {
    this.r = renderer;
    this.outW = 1; this.outH = 1;
    this.scale = 1;
    this.samples = 4;
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.scene = new THREE.Scene();
    this.mesh = new THREE.Mesh(fullTriangle(), null);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.sceneRT = this._sceneTarget(1, 1);
    this.mips = Array.from({ length: levels }, () => new THREE.WebGLRenderTarget(1, 1, HF));
    const mat = (frag, uniforms, extra = {}) => new THREE.ShaderMaterial({
      vertexShader: TRI_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, ...extra,
    });
    this.down = mat(DOWN_FRAG, {
      tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 },
      uThreshold: { value: 0.32 }, uKnee: { value: 0.22 },
    });
    this.up = mat(UP_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 1 } }, {
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true,
    });
    this.comp = mat(COMP_FRAG, {
      tScene: { value: null }, tBloom: { value: null }, uSrcTexel: { value: new THREE.Vector2() },
      uScale: { value: 1 }, uBloom: { value: 0.14 }, uBloomNorm: { value: 1 / levels }, uTime: { value: 0 },
      uCA: { value: 0.0035 }, uVignette: { value: 0.66 }, uGrain: { value: 0.012 }, uExposure: { value: 1 }, uLift: { value: 0 }, uBase: { value: 0 }, uShade: { value: 0 },
    });
  }

  _sceneTarget(w, h) {
    return new THREE.WebGLRenderTarget(w, h, { ...HF, depthBuffer: true, samples: this.samples });
  }

  get internalWidth() { return this.sceneRT.width; }
  get internalHeight() { return this.sceneRT.height; }

  /** Output size in device pixels. */
  setSize(w, h) {
    this.outW = Math.max(1, w | 0);
    this.outH = Math.max(1, h | 0);
    this._alloc();
  }

  /** Internal resolution relative to the output (above 1 = supersampling). */
  setScale(s) {
    if (Math.abs(s - this.scale) < 1e-3) return;
    this.scale = s;
    this._alloc();
  }

  _alloc() {
    const W = Math.max(1, Math.round(this.outW * this.scale));
    const H = Math.max(1, Math.round(this.outH * this.scale));
    // Supersampling already smooths edges, and MSAA at that size would cost a lot of memory.
    const samples = this.scale >= 1.4 ? 0 : 4;
    if (samples !== this.samples) {
      this.samples = samples;
      this.sceneRT.dispose();
      this.sceneRT = this._sceneTarget(W, H);
    } else {
      this.sceneRT.setSize(W, H);
    }
    // bloom pyramid starts at half the output size, whatever the internal scale
    let mw = Math.max(1, this.outW >> 1), mh = Math.max(1, this.outH >> 1);
    for (const m of this.mips) {
      m.setSize(mw, mh);
      mw = Math.max(1, mw >> 1);
      mh = Math.max(1, mh >> 1);
    }
  }

  _pass(material, target, clear = true) {
    this.mesh.material = material;
    this.r.setRenderTarget(target);
    if (clear) this.r.clear(true, false, false);
    this.r.render(this.scene, this.cam);
  }

  /** Call before drawing the scene. */
  begin() {
    this.r.setRenderTarget(this.sceneRT);
    this.r.clear(true, true, false);
  }

  /** Builds the bloom pyramid from the finished scene. */
  bloom() {
    let src = this.sceneRT.texture, sw = this.sceneRT.width, sh = this.sceneRT.height;
    this.mips.forEach((m, i) => {
      const u = this.down.uniforms;
      u.tSrc.value = src;
      u.uTexel.value.set(1 / sw, 1 / sh);
      u.uFirst.value = i === 0 ? 1 : 0;
      this._pass(this.down, m);
      src = m.texture; sw = m.width; sh = m.height;
    });
    for (let i = this.mips.length - 1; i > 0; i--) {
      const s = this.mips[i];
      this.up.uniforms.tSrc.value = s.texture;
      this.up.uniforms.uTexel.value.set(1 / s.width, 1 / s.height);
      this._pass(this.up, this.mips[i - 1], false);
    }
  }

  /** Tone map and resolve to the screen. (Kept out of GPU timing: drawing to the canvas can wait on the compositor.) */
  composite(time) {
    const c = this.comp.uniforms;
    c.tScene.value = this.sceneRT.texture;
    c.tBloom.value = this.mips[0].texture;
    c.uSrcTexel.value.set(1 / this.sceneRT.width, 1 / this.sceneRT.height);
    c.uScale.value = this.scale;
    c.uTime.value = time;
    this._pass(this.comp, null);
  }
}
