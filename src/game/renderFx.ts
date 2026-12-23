import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';

/**
 * Dessine la scène avec anticrénelage et pochoir, puis la recopie dans l'image simple des passes suivantes.
 * Un anticrénelage sur toutes les passes coûtait 9 ms par image à lui seul ; ici, une fois suffit.
 */
export class ScenePass extends Pass {
  private readonly target: THREE.WebGLRenderTarget;
  private readonly quad: FullScreenQuad;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
  ) {
    super();
    this.needsSwap = false;
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
      stencilBuffer: true,
      resolveDepthBuffer: false,
      resolveStencilBuffer: false,
    });
    this.quad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: { tDiffuse: { value: this.target.texture }, opacity: { value: 1 } },
        vertexShader: CopyShader.vertexShader,
        fragmentShader: CopyShader.fragmentShader,
        depthTest: false,
        depthWrite: false,
      }),
    );
  }

  public override setSize(width: number, height: number): void {
    this.target.setSize(width, height);
  }

  public override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(read);
    this.quad.render(renderer);
  }

  public override dispose(): void {
    this.target.dispose();
    (this.quad.material as THREE.Material).dispose();
    this.quad.dispose();
  }
}

/** Rayon de lumière : au sol, une bande dont le bord net est exactement la limite du danger ; au-dessus, une lueur. */
const BEAM_SPREAD = 2.4;

const beamVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const beamFragment = /* glsl */ `
  uniform float uTime;
  uniform float uLength;
  uniform vec3 uCore;
  uniform vec3 uEdge;
  varying vec2 vUv;
  void main() {
    float along = vUv.x * uLength;
    float v = abs(vUv.y - 0.5) * 2.0 * ${BEAM_SPREAD.toFixed(1)}; // 1.0 : limite du danger
    float aa = fwidth(v);
    float ends = smoothstep(0.0, 0.25, along) * smoothstep(0.0, 0.18, uLength - along);
    float core = exp(-v * v * 3.2);
    #ifdef GROUND
      float inside = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, v);
      float rim = smoothstep(0.80, 0.97, v) * inside;
      float halo = (1.0 - inside) * exp(-(v - 1.0) * 5.0) * 0.30;
      float flow = 0.94 + 0.06 * sin(along * 5.0 - uTime * 5.0);
      vec3 color = mix(uEdge, uCore, core * 0.85);
      float alpha = (inside * (0.74 + 0.16 * core) * flow + rim * 0.25 + halo) * ends;
    #else
      vec3 color = uCore;
      float alpha = core * 0.2 * ends;
    #endif
    gl_FragColor = vec4(color, min(alpha, 0.95));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface Beam {
  group: THREE.Group;
  set(length: number, relayed: boolean, time: number, glow: boolean): void;
  dispose(): void;
}

export function createBeam(width: number): Beam {
  const uniforms = {
    uTime: { value: 0 },
    uLength: { value: 1 },
    uCore: { value: new THREE.Color() },
    uEdge: { value: new THREE.Color() },
  };
  const geo = new THREE.PlaneGeometry(1, width * BEAM_SPREAD);
  geo.translate(0.5, 0, 0);
  geo.rotateX(-Math.PI * 0.5);
  const make = (ground: boolean): THREE.Mesh => {
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: beamVertex,
      fragmentShader: beamFragment,
      defines: ground ? { GROUND: '' } : {},
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: ground ? THREE.NormalBlending : THREE.AdditiveBlending,
      polygonOffset: ground,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = ground ? 0.022 : 0.54;
    mesh.renderOrder = ground ? 3 : 6;
    return mesh;
  };
  const parts = [make(true), make(false)];
  const group = new THREE.Group();
  group.add(...parts);
  return {
    group,
    set(length, relayed, time, glow) {
      parts[1].visible = glow;
      group.scale.x = length;
      uniforms.uLength.value = length;
      uniforms.uTime.value = time;
      uniforms.uCore.value.setHex(relayed ? 0xfff27a : 0xffd45e);
      uniforms.uEdge.value.setHex(relayed ? 0xc99a00 : 0xff6a0a);
    },
    dispose() {
      geo.dispose();
      for (const p of parts) (p.material as THREE.Material).dispose();
    },
  };
}

/** Dégradé rond, blanc au centre : halos et reflets. */
export function radialTexture(stops: Array<[number, number]>, rgb = '255,255,255'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, a] of stops) g.addColorStop(at, `rgba(${rgb},${a})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Ombre de contact d'un bloc : un cadre sombre et flou autour de sa base. La texture couvre un carré dont
 * le bloc occupe la moitié ; `contactGeometry` l'étire sans déformer le flou (découpe en neuf).
 */
export function contactTexture(): THREE.CanvasTexture {
  const n = 64;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      // Distance au carré central, 0 à son bord, 1 au bord de l'image.
      const dx = Math.max(0, Math.abs(x + 0.5 - n / 2) - n / 4) / (n / 4);
      const dy = Math.max(0, Math.abs(y + 0.5 - n / 2) - n / 4) / (n / 4);
      const d = Math.min(1, Math.hypot(dx, dy));
      img.data[(y * n + x) * 4 + 3] = Math.round(255 * (1 - d) ** 2.2);
    }
  }
  ctx.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

/** Un plan de `w` par `d` entouré d'une marge floue de largeur `soft`. */
export function contactGeometry(w: number, d: number, soft: number): THREE.BufferGeometry {
  const xs = [-w / 2 - soft, -w / 2, w / 2, w / 2 + soft];
  const zs = [-d / 2 - soft, -d / 2, d / 2, d / 2 + soft];
  const uv = [0, 0.25, 0.75, 1];
  const pos: number[] = [];
  const tex: number[] = [];
  const index: number[] = [];
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      pos.push(xs[i], 0, zs[j]);
      tex.push(uv[i], uv[j]);
      if (i < 3 && j < 3) {
        const a = j * 4 + i;
        index.push(a, a + 4, a + 1, a + 1, a + 4, a + 5);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(tex, 2));
  geo.setIndex(index);
  return geo;
}

export type Quality = 'auto' | 'high' | 'low';
/** 2 : halo, ombres fines ; 1 : sans halo ; 0 : ni halo ni carte d'ombres, une image par pixel d'écran logique. */
export type Tier = 0 | 1 | 2;

const WINDOW_MS = 1500;
const SLOW_MS = 1000 / 48;

/**
 * Baisse la qualité quand la cadence chute. Ne remonte pas toute seule : elle oscillerait. Si la qualité la
 * plus basse ne va pas plus vite, c'est l'écran ou le navigateur qui limite, et la belle image revient.
 */
export class QualityGovernor {
  private time = 0;
  private frames = 0;
  private slowWindows = 0;
  private slowestSeen = 0;
  private settled = false;
  public tier: Tier;

  constructor(
    private choice: Quality,
    private readonly best: Tier,
  ) {
    this.tier = choice === 'low' ? 0 : best;
  }

  public setChoice(choice: Quality): Tier {
    this.choice = choice;
    this.settled = false;
    this.time = this.frames = this.slowWindows = this.slowestSeen = 0;
    this.tier = choice === 'low' ? 0 : this.best;
    return this.tier;
  }

  /** `ms` : durée de l'image précédente. Rend le niveau à utiliser. */
  public frame(ms: number): Tier {
    if (this.choice !== 'auto' || this.settled || ms > 400) return this.tier; // au-delà : onglet masqué
    this.time += ms;
    this.frames++;
    if (this.time < WINDOW_MS) return this.tier;
    const mean = this.time / this.frames;
    this.time = this.frames = 0;
    if (mean < SLOW_MS) {
      this.slowWindows = 0;
      return this.tier;
    }
    if (++this.slowWindows < 2) return this.tier;
    this.slowWindows = 0;
    this.slowestSeen = Math.max(this.slowestSeen, mean);
    if (this.tier > 0) this.tier = (this.tier - 1) as Tier;
    else {
      this.settled = true;
      if (mean > this.slowestSeen * 0.92) this.tier = this.best;
    }
    return this.tier;
  }
}
