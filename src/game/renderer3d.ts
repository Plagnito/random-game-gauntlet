import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { Beam, contactGeometry, contactTexture, createBeam, Quality, QualityGovernor, radialTexture, ScenePass, Tier } from './renderFx';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { computeShadowPolygon } from './geometry';
import {
  CameraMode,
  CollectibleState,
  CourtyardBounds,
  FloatingCallout,
  GamePhase,
  HintDef,
  MirrorState,
  Particle,
  PlateState,
  PlayerState,
  RectObstacle,
  SentinelState,
  Vec2,
  WORLD,
} from './types';

export interface RenderState3D {
  phase: GamePhase;
  time: number;
  /** durée réelle de l'image précédente, en ms */
  frameMs: number;
  sunAngle: number;
  allowSunRotate: boolean;
  sunDragging: boolean;
  sunHovering: boolean;
  solarTide: boolean;
  flareActive: boolean;
  flareTimer: number;
  cloakActive: boolean;
  hasRotatedSun: boolean;
  hasCollectedChime: boolean;
  obstacles: RectObstacle[];
  openBarrierIds: ReadonlySet<string>;
  plates: PlateState[];
  mirrors: MirrorState[];
  sentinels: SentinelState[];
  collectibles: CollectibleState[];
  player: PlayerState;
  gate: Vec2;
  gateOpen: boolean;
  gateOpenBlend: number;
  particles: Particle[];
  callouts: FloatingCallout[];
  hints: HintDef[];
  shake: number;
  reducedMotion: boolean;
  bounds?: CourtyardBounds;
  cameraMode: CameraMode;
  cameraYaw: number;
  witnessPath?: Array<{ x: number; y: number; kind: 'move' | 'rotate' | 'push' }>;
  witnessGhostPos?: Vec2 | null;
  /** le fantôme : une silhouette, sans ombre ni collision */
  rivalPos?: Vec2 | null;
  levelKey: string;
}

const S = 0.02; // logical world -> 3D world units (880x540 -> 17.6x10.8)

/**
 * Clips a convex polygon (in 2D logical coords) against an axis-aligned rectangle
 * using Sutherland-Hodgman so crisp cast shadow decals stay strictly on the stone slab.
 */
function clipPolygonToRect(
  poly: Vec2[],
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): Vec2[] {
  const clipEdge = (
    input: Vec2[],
    inside: (p: Vec2) => boolean,
    intersect: (a: Vec2, b: Vec2) => Vec2,
  ): Vec2[] => {
    if (input.length === 0) return [];
    const output: Vec2[] = [];
    for (let i = 0; i < input.length; i++) {
      const curr = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      const cIn = inside(curr);
      const pIn = inside(prev);
      if (cIn) {
        if (!pIn) output.push(intersect(prev, curr));
        output.push(curr);
      } else if (pIn) {
        output.push(intersect(prev, curr));
      }
    }
    return output;
  };

  let out = clipEdge(
    poly,
    (p) => p.x >= minX,
    (a, b) => {
      const t = (minX - a.x) / (b.x - a.x || 1e-6);
      return { x: minX, y: a.y + (b.y - a.y) * t };
    },
  );
  out = clipEdge(
    out,
    (p) => p.x <= maxX,
    (a, b) => {
      const t = (maxX - a.x) / (b.x - a.x || 1e-6);
      return { x: maxX, y: a.y + (b.y - a.y) * t };
    },
  );
  out = clipEdge(
    out,
    (p) => p.y >= minY,
    (a, b) => {
      const t = (minY - a.y) / (b.y - a.y || 1e-6);
      return { x: a.x + (b.x - a.x) * t, y: minY };
    },
  );
  out = clipEdge(
    out,
    (p) => p.y <= maxY,
    (a, b) => {
      const t = (maxY - a.y) / (b.y - a.y || 1e-6);
      return { x: a.x + (b.x - a.x) * t, y: maxY };
    },
  );
  return out;
}

function createTravertineTexture(maxAnisotropy: number): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const b = document.createElement('canvas');
  b.width = size;
  b.height = size;
  const bCtx = b.getContext('2d')!;

  // Base warm limestone
  ctx.fillStyle = '#E5DAC3';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#999999';
  bCtx.fillRect(0, 0, size, size);

  // Subtle tile variation
  const tiles = 4;
  const step = size / tiles;
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const shade = Math.floor((rand() - 0.5) * 14);
      const r = Math.min(255, Math.max(0, 232 + shade));
      const g = Math.min(255, Math.max(0, 219 + shade));
      const bl = Math.min(255, Math.max(0, 194 + shade));
      ctx.fillStyle = `rgb(${r},${g},${bl})`;
      ctx.fillRect(tx * step + 2, ty * step + 2, step - 4, step - 4);

      // Subtle mineral horizontal strata
      for (let s = 0; s < 14; s++) {
        ctx.fillStyle = rand() > 0.5 ? 'rgba(182,162,130,0.08)' : 'rgba(255,250,236,0.09)';
        ctx.fillRect(tx * step + 3, ty * step + rand() * step, step - 6, 1 + rand() * 3);
      }
      // Subtle bevel highlight
      ctx.strokeStyle = 'rgba(255,250,238,0.38)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(tx * step + 2.5, ty * step + 2.5, step - 5, step - 5);

      bCtx.fillStyle = '#B8B8B8';
      bCtx.fillRect(tx * step + 3, ty * step + 3, step - 6, step - 6);
    }
  }

  // Mortar lines
  ctx.strokeStyle = 'rgba(128,110,86,0.36)';
  ctx.lineWidth = 3;
  bCtx.strokeStyle = '#383838';
  bCtx.lineWidth = 4;
  for (let i = 0; i <= tiles; i++) {
    const pos = i * step;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(pos, 0);
    bCtx.lineTo(pos, size);
    bCtx.moveTo(0, pos);
    bCtx.lineTo(size, pos);
    bCtx.stroke();
  }

  // Fine sandstone speckle
  for (let i = 0; i < 2200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const a = 0.04 + rand() * 0.08;
    ctx.fillStyle = rand() > 0.45 ? `rgba(118,98,74,${a})` : `rgba(255,250,240,${a})`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3.4, 2.2);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(3.4, 2.2);
  bumpMap.anisotropy = maxAnisotropy;

  return { map, bumpMap };
}

function createStoneWallTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#D9CEB8';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle architectural fluting / ashlar courses
  for (let i = 0; i < 8; i++) {
    const x = i * 32;
    const grad = ctx.createLinearGradient(x, 0, x + 32, 0);
    grad.addColorStop(0, 'rgba(130,115,92,0.16)');
    grad.addColorStop(0.28, 'rgba(255,250,236,0.16)');
    grad.addColorStop(0.75, 'rgba(210,196,170,0.04)');
    grad.addColorStop(1, 'rgba(115,100,80,0.22)');
    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, 32, 256);
  }
  ctx.strokeStyle = 'rgba(125,110,88,0.25)';
  ctx.lineWidth = 2;
  for (let y = 64; y < 256; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createBrushedBrassTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#C49A4B';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 2) {
    const v = 0.05 + (Math.sin(y * 0.7) * 0.5 + 0.5) * 0.08;
    ctx.fillStyle = y % 4 === 0 ? `rgba(255,235,175,${v})` : `rgba(82,58,24,${v})`;
    ctx.fillRect(0, y, 256, 1.5);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function makeGearShape(outerR: number, innerR: number, teeth: number, holeR: number): THREE.Shape {
  const shape = new THREE.Shape();
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.2;
    const a2 = a0 + step * 0.35;
    const a3 = a0 + step * 0.65;
    const a4 = a0 + step * 0.8;
    if (i === 0) shape.moveTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
    else shape.lineTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
    shape.lineTo(Math.cos(a1) * innerR, Math.sin(a1) * innerR);
    shape.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
    shape.lineTo(Math.cos(a3) * outerR, Math.sin(a3) * outerR);
    shape.lineTo(Math.cos(a4) * innerR, Math.sin(a4) * innerR);
  }
  shape.closePath();
  if (holeR > 0) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, holeR, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  return shape;
}

interface ObstacleVisual {
  group: THREE.Group;
  kind: RectObstacle['kind'];
  gateParts?: THREE.Group;
  currentOpenBlend: number;
  baseHeight: number;
  fadeMats: THREE.MeshStandardMaterial[];
  currentOpacity: number;
  x: number;
  y: number;
  h: number;
}

interface MirrorVisual {
  group: THREE.Group;
  pivot: THREE.Group;
  lensMat: THREE.MeshStandardMaterial;
  beam: Beam;
  aimLine: THREE.Line;
  flareSprite: THREE.Sprite;
  ringMat?: THREE.MeshStandardMaterial;
  beacon?: THREE.Mesh;
  currentAngle: number;
}

interface SentinelVisual {
  group: THREE.Group;
  gear: THREE.Mesh;
  eyeMat: THREE.MeshStandardMaterial;
  bodyMat: THREE.MeshStandardMaterial;
  sightRing: THREE.LineLoop;
  lockBeam: THREE.Mesh;
}

interface PlateVisual {
  group: THREE.Group;
  discMat: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshStandardMaterial;
  conduitMat: THREE.MeshBasicMaterial;
  halo: THREE.Mesh;
  pulse?: THREE.Mesh;
  pulsePath?: { ax: number; az: number; mx: number; mz: number; bx: number; bz: number };
}

interface CollectibleVisual {
  group: THREE.Group;
  core: THREE.Mesh;
  ring?: THREE.Mesh;
  kind: 'chime' | 'star';
}

export class GameRenderer3D {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.2, 120);
  public isSoftwareGl = false;
  private gl2: WebGL2RenderingContext | null = null;

  private sunLight!: THREE.DirectionalLight;
  private fillLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private fog = new THREE.FogExp2(0x1e2c3a, 0.015);
  private envRT: THREE.WebGLRenderTarget | null = null;

  // Shared materials
  private floorMat!: THREE.MeshStandardMaterial;
  private stoneMat!: THREE.MeshStandardMaterial;
  private corniceMat!: THREE.MeshStandardMaterial;
  private brassMat!: THREE.MeshStandardMaterial;
  private darkBronzeMat!: THREE.MeshStandardMaterial;
  private obsidianMat!: THREE.MeshStandardMaterial;
  private shadowDecalMat!: THREE.MeshBasicMaterial;
  private verdigrisMat!: THREE.MeshStandardMaterial;

  // Root groups
  private envGroup = new THREE.Group();
  private dynamicGroup = new THREE.Group();
  private shadowGroup = new THREE.Group();
  private fxGroup = new THREE.Group();
  private sunGroup = new THREE.Group();
  private sunCoreMesh!: THREE.Mesh;
  private sunCoronaGroup = new THREE.Group();
  private sunHaloMat!: THREE.SpriteMaterial;
  private gearMeshes: Array<{ mesh: THREE.Mesh; speed: number }> = [];
  private dustPoints!: THREE.Points;

  // Player & Gate
  private playerGroup = new THREE.Group();
  private playerRingMat!: THREE.MeshBasicMaterial;
  private playerRingMesh!: THREE.Mesh;
  private playerCrestMesh!: THREE.Mesh;
  private playerDashPipMat!: THREE.MeshBasicMaterial;
  private playerCloakMat!: THREE.MeshStandardMaterial;
  private gateGroup = new THREE.Group();
  private gateLeftDoor!: THREE.Mesh;
  private gateRightDoor!: THREE.Mesh;
  private gatePortalMat!: THREE.MeshBasicMaterial;
  private gateRingMat!: THREE.MeshBasicMaterial;

  // Per-level entity maps
  private builtLevelKey = '';
  private obstacleVisuals = new Map<string, ObstacleVisual>();
  private mirrorVisuals = new Map<string, MirrorVisual>();
  private sentinelVisuals = new Map<string, SentinelVisual>();
  private plateVisuals = new Map<string, PlateVisual>();
  private collectibleVisuals = new Map<string, CollectibleVisual>();
  private witnessLine: THREE.Line | null = null;
  private trackGroup = new THREE.Group();
  /** rayons, lignes et reflets propres au niveau : vidé à chaque changement */
  private levelFxGroup = new THREE.Group();
  private decalKey = '';
  private pathKey = '';
  private glowTex!: THREE.CanvasTexture;
  private contactMat!: THREE.MeshBasicMaterial;
  private blobMat!: THREE.MeshBasicMaterial;
  private blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI * 0.5);
  private shared = new Set<unknown>();

  // Qualité
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private scenePass: ScenePass | null = null;
  private governor!: QualityGovernor;
  private tier: Tier = 2;
  private lastTime = 0;
  public onContextLost: (() => void) | null = null;
  private shadowMeshes: THREE.Mesh[] = [];

  // Particle pool
  private particleMeshes: THREE.Mesh[] = [];
  private particleRingGeo = new THREE.RingGeometry(0.65, 1.0, 28);
  private particleSphereGeo = new THREE.OctahedronGeometry(0.11, 0);
  private trailGhosts: THREE.Mesh[] = [];
  private sunbeamGroup = new THREE.Group();
  private witnessGhostMesh!: THREE.Mesh;
  private rivalGroup = new THREE.Group();
  private rivalMat!: THREE.MeshBasicMaterial;
  private cloakDomeMesh!: THREE.Mesh;

  // Reusable scratch objects (zero per-frame allocations)
  private readonly _raycaster = new THREE.Raycaster();
  private readonly _ndc = new THREE.Vector2();
  private readonly _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly _hit = new THREE.Vector3();
  private readonly _camPosTarget = new THREE.Vector3();
  private readonly _camLookTarget = new THREE.Vector3();
  private readonly _camLookCurrent = new THREE.Vector3(0, 0, 0);
  private readonly _tmpColorA = new THREE.Color();
  private readonly _tmpColorB = new THREE.Color();
  private readonly _skyDawn = new THREE.Color(0x2d3247);
  private readonly _skyNoon = new THREE.Color(0x213649);
  private readonly _skyDusk = new THREE.Color(0x3a2e3e);
  private readonly _skyFlare = new THREE.Color(0x522a24);
  private readonly _sunWarm = new THREE.Color(0xffdfa8);
  private readonly _sunAmber = new THREE.Color(0xffb86c);
  private readonly _sunFlare = new THREE.Color(0xff6b35);

  private width = 1280;
  private height = 720;
  private initialized = false;
  private lastBoundsW = 0;
  private lastBoundsH = 0;
  private cameraInitialized = false;

  private handleContextLost = (e: Event): void => {
    e.preventDefault(); // sans quoi le navigateur ne le rend jamais
    this.onContextLost?.();
  };

  /** three.js recharge textures et géométries ; l'environnement et le halo, calculés sur la carte, sont à refaire. */
  private handleContextRestored = (): void => {
    if (!this.renderer) return;
    this.envRT?.dispose();
    this.initEnvironment(this.renderer);
    this.applyTier(this.tier);
  };

  public setQuality(quality: Quality): void {
    this.applyTier(this.governor.setChoice(quality));
  }

  public getTier(): Tier {
    return this.tier;
  }

  /** Mesures : objets encore vivants sur la carte graphique. */
  public getMemory(): { geometries: number; textures: number; programs: number; calls: number } {
    const info = this.renderer!.info;
    return { geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs?.length ?? 0, calls: info.render.calls };
  }

  private applyTier(tier: Tier): void {
    const renderer = this.renderer;
    if (!renderer) return;
    this.tier = tier;
    const cap = tier === 2 ? 2 : tier === 1 ? 1.5 : 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    renderer.setSize(this.width, this.height);
    this.sunLight.castShadow = tier > 0;
    const mapSize = tier === 2 ? 2048 : 1024;
    if (this.sunLight.shadow.mapSize.x !== mapSize) {
      this.sunLight.shadow.mapSize.set(mapSize, mapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
    this.sunbeamGroup.visible = tier > 0;
    this.dustPoints.visible = tier > 0;
    this.composer?.dispose();
    this.bloom?.dispose();
    this.scenePass?.dispose();
    this.composer = this.bloom = this.scenePass = null;
    // Avec l'image intermédiaire, les transparences se mélangent en lumière et non en couleurs d'écran :
    // la même opacité y paraît plus faible.
    this.shadowDecalMat.opacity = tier === 2 ? 0.86 : 0.6;
    this.contactMat.opacity = this.blobMat.opacity = tier === 2 ? 0.75 : 0.5;
    if (tier < 2) return;
    this.composer = new EffectComposer(renderer);
    this.scenePass = new ScenePass(this.scene, this.camera);
    this.composer.addPass(this.scenePass);
    // Seuil au-dessus du marbre éclairé : seuls le soleil, les éclats de laiton et les rayons débordent.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.28, 0.55, 1.15);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  public mount(container: HTMLElement, quality: Quality = 'auto'): void {
    this.width = Math.max(1, container.clientWidth || window.innerWidth);
    this.height = Math.max(1, container.clientHeight || window.innerHeight);

    const renderer = new THREE.WebGLRenderer({
      powerPreference: 'high-performance',
      antialias: true,
      alpha: false,
      stencil: true,
    });
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const glRenderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    this.isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(glRenderer);
    if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
      this.gl2 = gl;
    }

    renderer.setSize(this.width, this.height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = !this.isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer = renderer;
    this.governor = new QualityGovernor(quality, this.isSoftwareGl ? 0 : 2);
    this.tier = this.governor.tier;
    renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);

    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    this.initMaterials(maxAniso);
    this.initEnvironment(renderer);
    this.initLights();
    this.initStaticObservatory(WORLD.HALF_W, WORLD.HALF_H);
    this.initSunModel();
    this.initPlayerModel();
    this.initGateModel();
    this.initDust();

    this.scene.add(this.envGroup);
    this.scene.add(this.trackGroup);
    this.scene.add(this.shadowGroup);
    this.scene.add(this.dynamicGroup);
    this.scene.add(this.fxGroup);
    this.scene.add(this.levelFxGroup);
    this.scene.add(this.sunGroup);
    this.scene.add(this.playerGroup);
    this.scene.add(this.gateGroup);
    this.scene.add(this.sunbeamGroup);

    // Lumière rasante dans l'air, aux bords fondus
    const shaftTex = radialTexture([[0, 1], [0.45, 0.45], [1, 0]], '255,223,153');
    const shaftGeo = new THREE.PlaneGeometry(20, 7);
    for (let i = 0; i < 2; i++) {
      const shaft = new THREE.Mesh(
        shaftGeo,
        new THREE.MeshBasicMaterial({
          map: shaftTex,
          transparent: true,
          opacity: 0.05,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      shaft.position.set(0, 2.5, (i - 0.5) * 4.5);
      shaft.rotation.x = 0.35;
      this.sunbeamGroup.add(shaft);
    }

    // Translucent Witness Ghost silhouette for step-by-step Infinite Architect preview
    const ghostGeo = new THREE.CylinderGeometry(0.16, 0.28, 0.72, 12);
    ghostGeo.translate(0, 0.36, 0);
    this.witnessGhostMesh = new THREE.Mesh(
      ghostGeo,
      new THREE.MeshBasicMaterial({
        color: 0x72efe2,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
      }),
    );
    this.witnessGhostMesh.visible = false;
    this.scene.add(this.witnessGhostMesh);

    // Fantôme : violet pâle, une teinte que rien d'autre ne porte dans la cour. Aucune ombre, pas même au contact.
    this.rivalMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
    this.rivalMat.depthTest = false; // visible à travers les piliers : c'est un fantôme
    this.rivalMat.color.setRGB(1.5, 1.05, 3.4);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.27, 0.56, 12), this.rivalMat);
    body.position.y = 0.28;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), this.rivalMat);
    head.position.y = 0.7;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.38, 28), this.rivalMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    this.rivalGroup.add(body, head, ring);
    for (const m of this.rivalGroup.children) m.renderOrder = 20;
    this.rivalGroup.visible = false;
    this.scene.add(this.rivalGroup);

    // Dash afterimage ghost pool
    const trailGeo = new THREE.CylinderGeometry(0.14, 0.24, 0.5, 8);
    trailGeo.translate(0, 0.25, 0);
    for (let i = 0; i < 6; i++) {
      const tm = new THREE.Mesh(
        trailGeo,
        new THREE.MeshBasicMaterial({
          color: 0x6df2e5,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        }),
      );
      tm.visible = false;
      this.scene.add(tm);
      this.trailGhosts.push(tm);
    }

    // Pre-allocate particle mesh pool
    for (let i = 0; i < 64; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const m = new THREE.Mesh(this.particleSphereGeo, mat);
      m.visible = false;
      this.fxGroup.add(m);
      this.particleMeshes.push(m);
    }

    this.initSharedSet();
    this.applyTier(this.tier);
    this.resize(this.width, this.height);
    this.initialized = true;
  }

  public getDomElement(): HTMLCanvasElement | null {
    return this.renderer?.domElement ?? null;
  }

  /**
   * Software-WebGL pacing helper: waits for the GPU draw fence so SwiftShader
   * does not queue overlapping frames and starve pointer/keyboard input.
   */
  public afterDraw(fn: () => void): number {
    if (!this.isSoftwareGl) {
      return requestAnimationFrame(fn);
    }
    const gl = this.gl2;
    if (!gl) {
      return window.setTimeout(fn, 80);
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const check = () => {
      if (!sync) {
        fn();
        return;
      }
      const status = gl.clientWaitSync(sync, 0, 0);
      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED || status === gl.WAIT_FAILED) {
        gl.deleteSync(sync);
        window.setTimeout(fn, 80);
      } else {
        window.setTimeout(check, 20);
      }
    };
    return window.setTimeout(check, 20);
  }

  public cancelScheduledFrame(id: number): void {
    if (this.isSoftwareGl) {
      clearTimeout(id);
    } else {
      cancelAnimationFrame(id);
    }
  }

  public resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer?.setSize(this.width, this.height);
    this.composer?.setSize(this.width, this.height);
  }

  public getSunEmblemPos(sunAngle: number): Vec2 {
    return {
      x: Math.cos(sunAngle) * WORLD.DIAL_RX,
      y: Math.sin(sunAngle) * WORLD.DIAL_RY,
    };
  }

  public screenToWorld(clientX: number, clientY: number, rect: DOMRect): Vec2 {
    this._ndc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this._ndc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const hit = this._raycaster.ray.intersectPlane(this._groundPlane, this._hit);
    if (!hit) return { x: 0, y: 0 };
    return { x: hit.x / S, y: hit.z / S };
  }

  public pickMirrorAt(
    clientX: number,
    clientY: number,
    rect: DOMRect,
    mirrors: ReadonlyArray<{ id: string; x: number; y: number; rotatable?: boolean }>,
  ): string | null {
    const pt = this.screenToWorld(clientX, clientY, rect);
    let bestId: string | null = null;
    let bestDist = 38;
    for (const m of mirrors) {
      if (!m.rotatable) continue;
      const d = Math.hypot(pt.x - m.x, pt.y - m.y);
      if (d < bestDist) {
        bestDist = d;
        bestId = m.id;
      }
    }
    return bestId;
  }

  private initMaterials(maxAnisotropy: number): void {
    const trav = createTravertineTexture(maxAnisotropy);
    const wallTex = createStoneWallTexture(maxAnisotropy);
    const brassTex = createBrushedBrassTexture(maxAnisotropy);

    this.floorMat = new THREE.MeshStandardMaterial({
      map: trav.map,
      bumpMap: trav.bumpMap,
      bumpScale: 0.035,
      roughness: 0.82,
      metalness: 0.04,
    });
    this.stoneMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      roughness: 0.78,
      metalness: 0.04,
    });
    this.corniceMat = new THREE.MeshStandardMaterial({
      color: 0xede3cf,
      roughness: 0.65,
      metalness: 0.06,
    });
    this.brassMat = new THREE.MeshStandardMaterial({
      map: brassTex,
      color: 0xdab25d,
      roughness: 0.34,
      metalness: 0.82,
    });
    this.darkBronzeMat = new THREE.MeshStandardMaterial({
      color: 0x705334,
      roughness: 0.42,
      metalness: 0.76,
    });
    this.obsidianMat = new THREE.MeshStandardMaterial({
      color: 0x202b36,
      roughness: 0.38,
      metalness: 0.25,
    });
    this.verdigrisMat = new THREE.MeshStandardMaterial({
      color: 0x3f7b78,
      roughness: 0.48,
      metalness: 0.55,
    });
    this.shadowDecalMat = new THREE.MeshBasicMaterial({
      color: 0x14263a,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      // Une ombre est une ombre, qu'un pilier la porte ou trois : chaque point n'est assombri qu'une fois.
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilZPass: THREE.ReplaceStencilOp,
    });
    this.glowTex = radialTexture([[0, 1], [0.18, 0.6], [0.45, 0.18], [1, 0]]);
    const under = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 };
    this.contactMat = new THREE.MeshBasicMaterial({ color: 0x2a2016, map: contactTexture(), opacity: 0.55, ...under });
    this.blobMat = new THREE.MeshBasicMaterial({ color: 0x2a2016, map: radialTexture([[0, 1], [0.35, 0.8], [1, 0]]), opacity: 0.55, ...under });
  }

  private initEnvironment(renderer: THREE.WebGLRenderer): void {
    this.scene.background = new THREE.Color(0x1f2f3f);
    this.scene.fog = this.fog;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    this.envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.42;
    roomEnv.dispose();
    pmrem.dispose();
  }

  private initLights(): void {
    this.hemiLight = new THREE.HemisphereLight(0xbcd8f4, 0x7a654a, 0.42);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffdfa8, 2.5);
    this.sunLight.position.set(-14, 14, 0);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 48;
    this.sunLight.shadow.camera.left = -13;
    this.sunLight.shadow.camera.right = 13;
    this.sunLight.shadow.camera.top = 13;
    this.sunLight.shadow.camera.bottom = -13;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);

    this.fillLight = new THREE.DirectionalLight(0x8bb6df, 0.3);
    this.fillLight.position.set(10, 6, 12);
    this.scene.add(this.fillLight);
  }

  /** Matières et textures communes à tous les niveaux : `clearGroup` ne doit pas les détruire. */
  private initSharedSet(): void {
    const mats = [this.floorMat, this.stoneMat, this.corniceMat, this.brassMat, this.darkBronzeMat, this.obsidianMat, this.verdigrisMat, this.shadowDecalMat, this.contactMat, this.blobMat];
    for (const x of [...mats, this.blobGeo]) this.shared.add(x);
  }

  private clearGroup(g: THREE.Group): void {
    for (const ch of g.children.slice()) {
      g.remove(ch);
      ch.traverse((obj) => {
        const { geometry, material } = obj as THREE.Mesh;
        // La géométrie des sprites est unique et partagée par three.js.
        if (geometry && !(obj as THREE.Sprite).isSprite && !this.shared.has(geometry)) geometry.dispose();
        for (const m of Array.isArray(material) ? material : material ? [material] : []) if (!this.shared.has(m)) m.dispose();
      });
    }
  }

  /** Assombrit le sol sous un objet rond. */
  private addBlob(parent: THREE.Object3D, size: number): void {
    const blob = new THREE.Mesh(this.blobGeo, this.blobMat);
    blob.scale.set(size, 1, size);
    blob.position.y = 0.01;
    parent.add(blob);
  }

  private initStaticObservatory(halfW: number, halfH: number): void {
    this.clearGroup(this.envGroup);
    this.gearMeshes = [];
    this.lastBoundsW = halfW;
    this.lastBoundsH = halfH;

    const w = halfW * 2 * S;
    const h = halfH * 2 * S;

    // Courtyard travertine floor slab (top sits flush at y = 0)
    const slabGeo = new THREE.BoxGeometry(w, 0.65, h);
    const slab = new THREE.Mesh(slabGeo, this.floorMat);
    slab.position.y = -0.325;
    // Pas de carte d'ombres ici : les ombres au sol sont celles du jeu, tracées par updateShadowDecals.
    // Les deux ensemble donnaient une ombre double au pied des piliers.
    slab.receiveShadow = false;
    this.envGroup.add(slab);

    // Subterranean stepped dark slate plinth
    const plinth1 = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.9, 0.45, h + 0.9),
      this.obsidianMat,
    );
    plinth1.position.y = -0.82;
    plinth1.receiveShadow = true;
    this.envGroup.add(plinth1);

    const plinth2 = new THREE.Mesh(
      new THREE.BoxGeometry(w + 1.8, 0.55, h + 1.8),
      this.darkBronzeMat,
    );
    plinth2.position.y = -1.32;
    this.envGroup.add(plinth2);

    // Recessed inlaid stone compass rose on floor
    const compassGeo = new THREE.RingGeometry(2.15, 2.22, 64);
    const compassMat = new THREE.MeshBasicMaterial({
      color: 0x9b7e47,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const compass = new THREE.Mesh(compassGeo, compassMat);
    compass.rotation.x = -Math.PI * 0.5;
    compass.position.y = 0.004;
    this.envGroup.add(compass);

    const compassInner = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.0, 48), compassMat);
    compassInner.rotation.x = -Math.PI * 0.5;
    compassInner.position.y = 0.004;
    this.envGroup.add(compassInner);

    // Brass perimeter coping curb around the courtyard rim
    const curbH = 0.16;
    const curbT = 0.24;
    const northCurb = new THREE.Mesh(new THREE.BoxGeometry(w + curbT * 2, curbH, curbT), this.brassMat);
    northCurb.position.set(0, curbH * 0.5 - 0.02, -h * 0.5 - curbT * 0.5);
    northCurb.receiveShadow = true;
    northCurb.castShadow = true;
    this.envGroup.add(northCurb);

    const southCurb = northCurb.clone();
    southCurb.position.z = h * 0.5 + curbT * 0.5;
    this.envGroup.add(southCurb);

    const westCurb = new THREE.Mesh(new THREE.BoxGeometry(curbT, curbH, h), this.brassMat);
    westCurb.position.set(-w * 0.5 - curbT * 0.5, curbH * 0.5 - 0.02, 0);
    westCurb.receiveShadow = true;
    westCurb.castShadow = true;
    this.envGroup.add(westCurb);

    const eastCurb = westCurb.clone();
    eastCurb.position.x = w * 0.5 + curbT * 0.5;
    this.envGroup.add(eastCurb);

    // 4 Corner brass finials
    const finialGeo = new THREE.CylinderGeometry(0.14, 0.22, 0.42, 8);
    const finialCapGeo = new THREE.OctahedronGeometry(0.14, 0);
    const corners = [
      [-w * 0.5 - curbT * 0.5, -h * 0.5 - curbT * 0.5],
      [w * 0.5 + curbT * 0.5, -h * 0.5 - curbT * 0.5],
      [-w * 0.5 - curbT * 0.5, h * 0.5 + curbT * 0.5],
      [w * 0.5 + curbT * 0.5, h * 0.5 + curbT * 0.5],
    ];
    for (const [cx, cz] of corners) {
      const f = new THREE.Mesh(finialGeo, this.darkBronzeMat);
      f.position.set(cx, 0.2, cz);
      f.castShadow = true;
      this.envGroup.add(f);
      const fc = new THREE.Mesh(finialCapGeo, this.brassMat);
      fc.position.set(cx, 0.48, cz);
      this.envGroup.add(fc);
    }

    // Subterranean counter-rotating brass astrolabe gears
    const gearSpecs = [
      { x: -w * 0.36, z: -h * 0.32, y: -1.18, outer: 2.8, inner: 2.5, teeth: 24, hole: 1.5, speed: 0.08 },
      { x: w * 0.38, z: h * 0.28, y: -1.24, outer: 3.1, inner: 2.75, teeth: 28, hole: 1.7, speed: -0.06 },
      { x: 0, z: 0, y: -1.68, outer: 7.4, inner: 7.05, teeth: 48, hole: 6.1, speed: 0.03 },
    ];
    for (const g of gearSpecs) {
      const shape = makeGearShape(g.outer, g.inner, g.teeth, g.hole);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.14, bevelEnabled: false });
      geo.rotateX(-Math.PI * 0.5);
      const mesh = new THREE.Mesh(geo, this.darkBronzeMat);
      mesh.position.set(g.x, g.y, g.z);
      this.envGroup.add(mesh);
      this.gearMeshes.push({ mesh, speed: g.speed });
    }

    // Elliptical Brass Sundial Ring hovering slightly around the courtyard
    const rx = WORLD.DIAL_RX * S;
    const ry = WORLD.DIAL_RY * S;
    const ringPts: THREE.Vector3[] = [];
    const segs = 128;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a) * rx, 0.24, Math.sin(a) * ry));
    }
    const dialCurve = new THREE.CatmullRomCurve3(ringPts, true);
    const dialGeo = new THREE.TubeGeometry(dialCurve, 128, 0.075, 10, true);
    const dialRing = new THREE.Mesh(dialGeo, this.brassMat);
    this.envGroup.add(dialRing);

    // Subtle secondary inner dial rail
    const ringPts2 = ringPts.map((p) => new THREE.Vector3(p.x * 0.965, 0.18, p.z * 0.965));
    const railGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ringPts2, true), 96, 0.025, 6, true);
    const railMesh = new THREE.Mesh(railGeo, this.darkBronzeMat);
    this.envGroup.add(railMesh);

    // 24 Hour/Azimuth degree ticks around the sundial ring
    const tickGeo = new THREE.BoxGeometry(0.05, 0.06, 0.28);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const major = i % 6 === 0;
      const tick = new THREE.Mesh(tickGeo, major ? this.corniceMat : this.brassMat);
      const tx = Math.cos(a) * (rx + (major ? 0.12 : 0.04));
      const tz = Math.sin(a) * (ry + (major ? 0.12 : 0.04));
      tick.position.set(tx, 0.25, tz);
      tick.rotation.y = -Math.atan2(Math.sin(a) * rx, Math.cos(a) * ry) + Math.PI * 0.5;
      if (major) tick.scale.set(1.5, 1.5, 1.6);
      this.envGroup.add(tick);
    }
  }

  private initSunModel(): void {
    this.clearGroup(this.sunGroup);
    const coreMat = new THREE.MeshBasicMaterial();
    this.sunCoreMesh = new THREE.Mesh(new THREE.SphereGeometry(0.42, 24, 18), coreMat);
    this.sunGroup.add(this.sunCoreMesh);

    const cradleGeo = new THREE.TorusGeometry(0.6, 0.055, 10, 32);
    const cradle = new THREE.Mesh(cradleGeo, this.brassMat);
    cradle.rotation.x = Math.PI * 0.5;
    this.sunGroup.add(cradle);

    this.sunHaloMat = new THREE.SpriteMaterial({
      map: this.glowTex,
      color: 0xffc663,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const halo = new THREE.Sprite(this.sunHaloMat);
    halo.scale.setScalar(4.6);
    this.sunGroup.add(halo);

    // 8 sharp brass-gold corona rays
    this.sunCoronaGroup = new THREE.Group();
    const rayGeo = new THREE.ConeGeometry(0.09, 0.36, 4);
    rayGeo.translate(0, 0.68, 0);
    const rayMat = new THREE.MeshBasicMaterial({ color: 0xffd175 });
    for (let i = 0; i < 8; i++) {
      const r = new THREE.Mesh(rayGeo, rayMat);
      r.rotation.z = (i / 8) * Math.PI * 2;
      this.sunCoronaGroup.add(r);
    }
    this.sunCoronaGroup.rotation.x = Math.PI * 0.5;
    this.sunGroup.add(this.sunCoronaGroup);
  }

  private initPlayerModel(): void {
    this.clearGroup(this.playerGroup);

    this.addBlob(this.playerGroup, 1.15);

    // Ground thermal ring (diegetic heat meter!)
    this.playerRingMat = new THREE.MeshBasicMaterial({
      color: 0x6df2e5,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    this.playerRingMesh = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.42, 32), this.playerRingMat);
    this.playerRingMesh.rotation.x = -Math.PI * 0.5;
    this.playerRingMesh.position.y = 0.03;
    this.playerGroup.add(this.playerRingMesh);

    // Inner dash pip
    this.playerDashPipMat = new THREE.MeshBasicMaterial({
      color: 0xaafaf2,
      transparent: true,
      opacity: 0.9,
    });
    const pip = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), this.playerDashPipMat);
    pip.position.set(0.37, 0.08, 0);
    this.playerGroup.add(pip);

    // Nocturne Courier composite 3D body (base sits flush on y = 0)
    this.playerCloakMat = new THREE.MeshStandardMaterial({
      color: 0x1e354d,
      roughness: 0.58,
      metalness: 0.12,
    });
    const cloak = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.28, 0.56, 12), this.playerCloakMat);
    cloak.position.y = 0.28;
    cloak.castShadow = true;
    this.playerGroup.add(cloak);

    const shoulders = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.05, 8, 16), this.brassMat);
    shoulders.rotation.x = Math.PI * 0.5;
    shoulders.position.y = 0.54;
    shoulders.castShadow = true;
    this.playerGroup.add(shoulders);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 12), this.corniceMat);
    head.position.y = 0.68;
    head.castShadow = true;
    this.playerGroup.add(head);

    // Sculpted crest showing facing direction
    const crestGeo = new THREE.ConeGeometry(0.09, 0.24, 4);
    crestGeo.rotateZ(-Math.PI * 0.5);
    this.playerCrestMesh = new THREE.Mesh(
      crestGeo,
      new THREE.MeshStandardMaterial({
        color: 0x72efe2,
        emissive: 0x26756f,
        emissiveIntensity: 0.45,
        roughness: 0.3,
        metalness: 0.5,
      }),
    );
    this.playerCrestMesh.position.set(0.22, 0.54, 0);
    this.playerGroup.add(this.playerCrestMesh);

    // Subtle flowing cape tail
    const capeGeo = new THREE.BoxGeometry(0.26, 0.42, 0.05);
    const cape = new THREE.Mesh(capeGeo, this.playerCloakMat);
    cape.position.set(-0.2, 0.28, 0);
    cape.rotation.z = 0.38;
    cape.castShadow = true;
    this.playerGroup.add(cape);

    // Protective Shade Cloak translucent dome (visible when active in 2P Duel)
    this.cloakDomeMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.54, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.62),
      new THREE.MeshBasicMaterial({
        color: 0x1d4d59,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.cloakDomeMesh.visible = false;
    this.playerGroup.add(this.cloakDomeMesh);
  }

  private initGateModel(): void {
    this.clearGroup(this.gateGroup);

    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(WORLD.GATE_RADIUS * S, 0.09, 12, 36),
      this.brassMat,
    );
    outerRing.rotation.x = Math.PI * 0.5;
    outerRing.position.y = 0.08;
    outerRing.castShadow = true;
    this.gateGroup.add(outerRing);

    const innerGlowRingMat = new THREE.MeshBasicMaterial({
      color: 0x5ae8d8,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.gateRingMat = innerGlowRingMat;
    const gRing = new THREE.Mesh(new THREE.RingGeometry(0.48, 0.62, 32), innerGlowRingMat);
    gRing.rotation.x = -Math.PI * 0.5;
    gRing.position.y = 0.04;
    this.gateGroup.add(gRing);

    // Inner eclipse portal floor
    this.gatePortalMat = new THREE.MeshBasicMaterial({
      color: 0x16383b,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const portal = new THREE.Mesh(new THREE.CircleGeometry(WORLD.GATE_RADIUS * S - 0.04, 32), this.gatePortalMat);
    portal.rotation.x = -Math.PI * 0.5;
    portal.position.y = 0.03;
    this.gateGroup.add(portal);

    // Grand Twin Archway Pillars framing the gate vertically
    const archGeo = new THREE.TorusGeometry(WORLD.GATE_RADIUS * S + 0.06, 0.075, 10, 28, Math.PI);
    const arch = new THREE.Mesh(archGeo, this.corniceMat);
    arch.position.y = 0.04;
    arch.castShadow = true;
    this.gateGroup.add(arch);

    const keystone = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), this.brassMat);
    keystone.position.y = WORLD.GATE_RADIUS * S + 0.14;
    this.gateGroup.add(keystone);

    // Parting curved verdigris doors
    const doorGeo = new THREE.BoxGeometry(0.48, 0.18, 0.92);
    this.gateLeftDoor = new THREE.Mesh(doorGeo, this.verdigrisMat);
    this.gateLeftDoor.position.set(-0.24, 0.1, 0);
    this.gateLeftDoor.castShadow = true;
    this.gateGroup.add(this.gateLeftDoor);

    this.gateRightDoor = new THREE.Mesh(doorGeo, this.verdigrisMat);
    this.gateRightDoor.position.set(0.24, 0.1, 0);
    this.gateRightDoor.castShadow = true;
    this.gateGroup.add(this.gateRightDoor);
  }

  private initDust(): void {
    const count = 90;
    const positions = new Float32Array(count * 3);
    let seed = 42;
    const r = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (r() - 0.5) * 20;
      positions[i * 3 + 1] = 0.25 + r() * 3.8;
      positions[i * 3 + 2] = (r() - 0.5) * 14;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffe8b0,
      size: 0.08,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(geo, mat);
    this.scene.add(this.dustPoints);
  }

  private rebuildLevelEntities(state: RenderState3D): void {
    this.clearGroup(this.dynamicGroup);
    this.clearGroup(this.trackGroup);
    // Rayons, lignes de visée et faisceaux de sentinelle : sans ceci, ceux du niveau d'avant restaient à l'écran.
    this.mirrorVisuals.forEach((v) => v.beam.dispose());
    this.clearGroup(this.levelFxGroup);
    this.decalKey = this.pathKey = '';
    this.obstacleVisuals.clear();
    this.mirrorVisuals.clear();
    this.sentinelVisuals.clear();
    this.plateVisuals.clear();
    this.collectibleVisuals.clear();
    this.witnessLine = null;

    // 1. Obstacles (Pillars, Low Parapet Walls, Movable Bronze Plinths, Retractable Brass Barriers)
    const obsById = new Map<string, RectObstacle>();
    for (const obs of state.obstacles) {
      obsById.set(obs.id, obs);
      const group = new THREE.Group();
      const w = obs.w * S;
      const d = obs.h * S;
      const h = Math.max(0.28, obs.height * S * 1.45); // visually dramatic 3D vertical scale

      let gateParts: THREE.Group | undefined;
      const fadeMats: THREE.MeshStandardMaterial[] = [];

      if (obs.kind === 'plinth') {
        // Movable Bronze Plinth with corner rivets + chevron guide on top
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(w, h * 0.88, d),
          this.darkBronzeMat,
        );
        body.position.y = h * 0.44;
        body.castShadow = true;
        body.receiveShadow = true;
        group.add(body);

        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.92, 0.09, d * 0.92),
          this.brassMat,
        );
        cap.position.y = h * 0.88 + 0.03;
        cap.castShadow = true;
        group.add(cap);

        const rivetGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.06, 8);
        const rx = w * 0.36;
        const rz = d * 0.36;
        for (const [ox, oz] of [[-rx, -rz], [rx, -rz], [-rx, rz], [rx, rz]]) {
          const rv = new THREE.Mesh(rivetGeo, this.corniceMat);
          rv.position.set(ox, h * 0.88 + 0.08, oz);
          group.add(rv);
        }

        // Cross chevron emblem showing pushability
        const bar1 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.56, 0.03, 0.09), this.obsidianMat);
        bar1.position.y = h * 0.88 + 0.08;
        group.add(bar1);
        const bar2 = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, d * 0.56), this.obsidianMat);
        bar2.position.y = h * 0.88 + 0.08;
        group.add(bar2);

        // Recessed stone floor track if track-constrained
        if (obs.track) {
          const len = (obs.track.max - obs.track.min) * S + (obs.track.axis === 'x' ? w : d);
          const trackGeo = new THREE.BoxGeometry(
            obs.track.axis === 'x' ? len : w * 0.38,
            0.03,
            obs.track.axis === 'y' ? len : d * 0.38,
          );
          const trackMat = new THREE.MeshBasicMaterial({
            color: 0x765b39,
            transparent: true,
            opacity: 0.55,
            polygonOffset: true,
            polygonOffsetFactor: -1,
          });
          const trackMesh = new THREE.Mesh(trackGeo, trackMat);
          const mid = (obs.track.min + obs.track.max) * 0.5 * S;
          trackMesh.position.set(
            obs.track.axis === 'x' ? mid : obs.x * S,
            0.012,
            obs.track.axis === 'y' ? mid : obs.y * S,
          );
          this.trackGroup.add(trackMesh);
        }
      } else if (obs.kind === 'barrier') {
        // Sunken brass threshold slot (stays visible when open!)
        const slot = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.08, 0.04, d + 0.08),
          this.obsidianMat,
        );
        slot.position.y = 0.01;
        this.trackGroup.add(slot);

        gateParts = new THREE.Group();
        const frameTop = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.96, 0.14, d * 0.96),
          this.brassMat,
        );
        frameTop.position.y = h - 0.07;
        frameTop.castShadow = true;
        gateParts.add(frameTop);

        const wallCore = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.72, h - 0.14, d * 0.9),
          this.darkBronzeMat,
        );
        wallCore.position.y = (h - 0.14) * 0.5;
        wallCore.castShadow = true;
        wallCore.receiveShadow = true;
        gateParts.add(wallCore);

        // Luminous vertical grate bars
        const barCount = Math.max(2, Math.round(Math.max(w, d) / 0.42));
        const alongZ = d >= w;
        for (let i = 0; i < barCount; i++) {
          const t = barCount === 1 ? 0 : i / (barCount - 1) - 0.5;
          const bar = new THREE.Mesh(
            new THREE.BoxGeometry(alongZ ? w * 0.88 : 0.08, h * 0.82, alongZ ? 0.08 : d * 0.88),
            this.brassMat,
          );
          bar.position.set(alongZ ? 0 : t * (w * 0.78), h * 0.45, alongZ ? t * (d * 0.78) : 0);
          gateParts.add(bar);
        }
        group.add(gateParts);
        slot.position.x = obs.x * S;
        slot.position.z = obs.y * S;
      } else {
        // Stepped classical pillar or low architectural parapet wall
        const canFade = obs.kind === 'pillar' && h >= 0.9;
        const pStoneMat = canFade ? this.stoneMat.clone() : this.stoneMat;
        const pCorniceMat = canFade ? this.corniceMat.clone() : this.corniceMat;
        if (canFade) {
          pStoneMat.transparent = true;
          pCorniceMat.transparent = true;
          fadeMats.push(pStoneMat, pCorniceMat);
        }

        const baseH = 0.14;
        const base = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.08, baseH, d + 0.08),
          pCorniceMat,
        );
        base.position.y = baseH * 0.5;
        base.receiveShadow = true;
        base.castShadow = true;
        group.add(base);

        const shaftH = Math.max(0.18, h - baseH - 0.14);
        const shaft = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.94, shaftH, d * 0.94),
          pStoneMat,
        );
        shaft.position.y = baseH + shaftH * 0.5;
        shaft.castShadow = true;
        shaft.receiveShadow = true;
        group.add(shaft);

        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.12, 0.14, d + 0.12),
          pCorniceMat,
        );
        cap.position.y = baseH + shaftH + 0.07;
        cap.castShadow = true;
        cap.receiveShadow = true;
        group.add(cap);

        // Tall obelisks get an inlaid brass frieze band & tiny crown pyramid
        if (canFade) {
          const band = new THREE.Mesh(
            new THREE.BoxGeometry(w + 0.04, 0.06, d + 0.04),
            this.brassMat,
          );
          band.position.y = baseH + shaftH * 0.72;
          group.add(band);

          if (h >= 1.25) {
            const pyramid = new THREE.Mesh(
              new THREE.ConeGeometry(Math.min(w, d) * 0.36, 0.28, 4),
              this.brassMat,
            );
            pyramid.rotation.y = Math.PI * 0.25;
            pyramid.position.y = baseH + shaftH + 0.28;
            pyramid.castShadow = true;
            group.add(pyramid);
          }
        }
      }

      if (obs.kind !== 'barrier') {
        const contact = new THREE.Mesh(contactGeometry(w + 0.06, d + 0.06, 0.34), this.contactMat);
        contact.position.y = 0.008;
        group.add(contact);
      }

      group.position.set(obs.x * S, 0, obs.y * S);
      this.dynamicGroup.add(group);
      this.obstacleVisuals.set(obs.id, {
        group,
        kind: obs.kind,
        gateParts,
        currentOpenBlend: state.openBarrierIds.has(obs.id) ? 1 : 0,
        baseHeight: h,
        fadeMats,
        currentOpacity: 1,
        x: obs.x,
        y: obs.y,
        h,
      });
    }

    // 2. Sun & Shade Pressure Plates + Inlaid Brass Floor Conduits
    for (const pl of state.plates) {
      const group = new THREE.Group();
      const r = pl.radius * S;
      const isSun = pl.kind === 'sun_plate';

      const socket = new THREE.Mesh(
        new THREE.CylinderGeometry(r + 0.08, r + 0.1, 0.05, 8),
        this.obsidianMat,
      );
      socket.position.y = 0.02;
      group.add(socket);

      const rimMat = new THREE.MeshStandardMaterial({
        color: isSun ? 0xd9a74c : 0x5d8ea8,
        roughness: 0.35,
        metalness: 0.7,
      });
      const rim = new THREE.Mesh(new THREE.RingGeometry(r * 0.76, r * 0.96, 24), rimMat);
      rim.rotation.x = -Math.PI * 0.5;
      rim.position.y = 0.052;
      group.add(rim);

      const discMat = new THREE.MeshStandardMaterial({
        color: isSun ? 0xf6c667 : 0x5de8dc,
        emissive: isSun ? 0xf5a623 : 0x2ec4b6,
        emissiveIntensity: pl.active ? 0.9 : 0.08,
        roughness: 0.3,
        metalness: 0.4,
      });
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.68, r * 0.68, 0.04, 16), discMat);
      disc.position.y = 0.048;
      group.add(disc);

      // Subtle glowing halo when satisfied
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(r * 0.98, r * 1.24, 24),
        new THREE.MeshBasicMaterial({
          color: isSun ? 0xffd270 : 0x72efe2,
          transparent: true,
          opacity: 0.55,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      halo.rotation.x = -Math.PI * 0.5;
      halo.position.y = 0.04;
      group.add(halo);

      group.position.set(pl.x * S, 0, pl.y * S);
      this.dynamicGroup.add(group);

      // Inlaid floor conduit connecting plate → target barrier
      const conduitMat = new THREE.MeshBasicMaterial({
        color: isSun ? 0xffcb5e : 0x6df2e5,
        transparent: true,
        opacity: 0.25,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const target = obsById.get(pl.targetBarrierId);
      let pulse: THREE.Mesh | undefined;
      let pulsePath: { ax: number; az: number; mx: number; mz: number; bx: number; bz: number } | undefined;
      if (target) {
        const ax = pl.x * S;
        const az = pl.y * S;
        const bx = target.x * S;
        const bz = target.y * S;
        const midX = bx;
        // L-shaped clean architectural floor conduit
        const seg1Len = Math.abs(midX - ax);
        if (seg1Len > 0.04) {
          const s1 = new THREE.Mesh(new THREE.PlaneGeometry(seg1Len + 0.08, 0.09), conduitMat);
          s1.rotation.x = -Math.PI * 0.5;
          s1.position.set((ax + midX) * 0.5, 0.016, az);
          this.trackGroup.add(s1);
        }
        const seg2Len = Math.abs(bz - az);
        if (seg2Len > 0.04) {
          const s2 = new THREE.Mesh(new THREE.PlaneGeometry(0.09, seg2Len + 0.08), conduitMat);
          s2.rotation.x = -Math.PI * 0.5;
          s2.position.set(midX, 0.016, (az + bz) * 0.5);
          this.trackGroup.add(s2);
        }
        pulsePath = { ax, az, mx: midX, mz: az, bx, bz };
        pulse = new THREE.Mesh(
          new THREE.SphereGeometry(0.085, 10, 8),
          new THREE.MeshBasicMaterial({
            color: isSun ? 0xffe08a : 0x8efaf0,
            transparent: true,
            opacity: 0.92,
          }),
        );
        pulse.visible = false;
        pulse.position.set(ax, 0.055, az);
        this.dynamicGroup.add(pulse);
      }

      this.plateVisuals.set(pl.id, { group, discMat, rimMat, conduitMat, halo, pulse, pulsePath });
    }

    // 3. Brass Mirrors (fixed & rotatable!)
    for (const m of state.mirrors) {
      const group = new THREE.Group();
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 0.26, 8), this.stoneMat);
      base.position.y = 0.13;
      base.castShadow = true;
      base.receiveShadow = true;
      group.add(base);

      let ringMat: THREE.MeshStandardMaterial | undefined;
      let beacon: THREE.Mesh | undefined;
      if (m.rotatable) {
        ringMat = new THREE.MeshStandardMaterial({
          color: 0x72efe2,
          emissive: 0x26756f,
          emissiveIntensity: 0.4,
          roughness: 0.35,
          metalness: 0.7,
        });
        const rotRing = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.04, 8, 24), ringMat);
        rotRing.rotation.x = Math.PI * 0.5;
        rotRing.position.y = 0.06;
        group.add(rotRing);

        beacon = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.11, 0),
          new THREE.MeshBasicMaterial({
            color: 0x8efaf0,
            transparent: true,
            opacity: 0.78,
          }),
        );
        beacon.position.y = 1.08;
        group.add(beacon);
      }

      const pivot = new THREE.Group();
      pivot.position.y = 0.56;
      const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.46, 0.52), this.brassMat);
      yoke.castShadow = true;
      pivot.add(yoke);

      const lensMat = new THREE.MeshStandardMaterial({
        color: 0xfff0c2,
        emissive: 0xffba42,
        emissiveIntensity: m.active ? 1.1 : 0.05,
        roughness: 0.15,
        metalness: 0.9,
      });
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.08, 16), lensMat);
      lens.rotation.z = Math.PI * 0.5;
      lens.position.x = 0.12;
      pivot.add(lens);

      pivot.rotation.y = -m.beamAngle;
      group.add(pivot);

      group.position.set(m.x * S, 0, m.y * S);
      this.dynamicGroup.add(group);

      const beam = createBeam((m.width ?? 38) * S);
      beam.group.position.set(m.x * S, 0, m.y * S);
      this.levelFxGroup.add(beam.group);

      // Subtle dashed aim line when mirror is shaded off
      const aimGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(m.x * S, 0.06, m.y * S),
        new THREE.Vector3(m.beamEnd.x * S, 0.06, m.beamEnd.y * S),
      ]);
      const aimLine = new THREE.Line(
        aimGeo,
        new THREE.LineDashedMaterial({ color: 0xc9a35d, dashSize: 0.24, gapSize: 0.18, transparent: true, opacity: 0.45 }),
      );
      aimLine.computeLineDistances();
      this.levelFxGroup.add(aimLine);

      const flareSprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.glowTex, color: 0xffb648, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      flareSprite.scale.setScalar(1.3);
      this.levelFxGroup.add(flareSprite);
      this.addBlob(group, 1.5);

      this.mirrorVisuals.set(m.id, {
        group,
        pivot,
        lensMat,
        beam,
        aimLine,
        flareSprite,
        ringMat,
        beacon,
        currentAngle: m.beamAngle,
      });
    }

    // 4. Solar Sentinels
    for (const s of state.sentinels) {
      const group = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({
        color: 0x8f5b3a,
        roughness: 0.38,
        metalness: 0.72,
      });
      const eyeMat = new THREE.MeshStandardMaterial({
        color: 0xffb84d,
        emissive: 0xff7b29,
        emissiveIntensity: 0.9,
        roughness: 0.2,
      });

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.22, 6), this.darkBronzeMat);
      base.position.y = 0.11;
      base.castShadow = true;
      group.add(base);

      const gearShape = makeGearShape(0.42, 0.34, 12, 0.22);
      const gearGeo = new THREE.ExtrudeGeometry(gearShape, { depth: 0.08, bevelEnabled: false });
      gearGeo.rotateX(-Math.PI * 0.5);
      const gear = new THREE.Mesh(gearGeo, this.brassMat);
      gear.position.y = 0.28;
      group.add(gear);

      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.65), bodyMat);
      dome.position.y = 0.34;
      dome.castShadow = true;
      group.add(dome);

      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), eyeMat);
      eye.position.set(0.24, 0.44, 0);
      group.add(eye);

      // Subtle watch radius ring
      const segs = 40;
      const rPts: THREE.Vector3[] = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        rPts.push(new THREE.Vector3(Math.cos(a) * s.sightRange * S, 0.025, Math.sin(a) * s.sightRange * S));
      }
      const sightRing = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(rPts),
        new THREE.LineBasicMaterial({ color: 0xf4a052, transparent: true, opacity: 0.16 }),
      );
      group.add(sightRing);

      // Solar lock beam for spotted player
      const lockGeo = new THREE.BoxGeometry(1, 0.06, 0.1);
      lockGeo.translate(0.5, 0, 0);
      const lockBeam = new THREE.Mesh(
        lockGeo,
        new THREE.MeshBasicMaterial({ color: 0xff6b35, transparent: true, opacity: 0.72 }),
      );
      lockBeam.visible = false;
      this.levelFxGroup.add(lockBeam);
      this.addBlob(group, 1.4);

      group.position.set(s.x * S, 0, s.y * S);
      this.dynamicGroup.add(group);
      this.sentinelVisuals.set(s.id, { group, gear, eyeMat, bodyMat, sightRing, lockBeam });
    }

    // 5. Collectibles (Astral Chimes & Star Motes)
    for (const c of state.collectibles) {
      const group = new THREE.Group();
      if (c.kind === 'chime') {
        const core = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.22, 0),
          new THREE.MeshStandardMaterial({
            color: 0x8efaf0,
            emissive: 0x2ec4b6,
            emissiveIntensity: 0.85,
            roughness: 0.15,
            metalness: 0.3,
          }),
        );
        core.position.y = 0.52;
        core.castShadow = true;
        group.add(core);

        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.026, 8, 28), this.brassMat);
        ring.position.y = 0.52;
        group.add(ring);

        const baseGlow = new THREE.Mesh(
          new THREE.RingGeometry(0.18, 0.28, 24),
          new THREE.MeshBasicMaterial({ color: 0x6df2e5, transparent: true, opacity: 0.5, side: THREE.DoubleSide }),
        );
        baseGlow.rotation.x = -Math.PI * 0.5;
        baseGlow.position.y = 0.03;
        group.add(baseGlow);

        this.collectibleVisuals.set(c.id, { group, core, ring, kind: 'chime' });
      } else {
        const core = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.16, 0),
          new THREE.MeshStandardMaterial({
            color: 0xffe49c,
            emissive: 0xe6a835,
            emissiveIntensity: 0.8,
            roughness: 0.22,
            metalness: 0.7,
          }),
        );
        core.position.y = 0.44;
        core.castShadow = true;
        group.add(core);

        const baseGlow = new THREE.Mesh(
          new THREE.RingGeometry(0.12, 0.2, 20),
          new THREE.MeshBasicMaterial({ color: 0xffd270, transparent: true, opacity: 0.42, side: THREE.DoubleSide }),
        );
        baseGlow.rotation.x = -Math.PI * 0.5;
        baseGlow.position.y = 0.03;
        group.add(baseGlow);

        this.collectibleVisuals.set(c.id, { group, core, kind: 'star' });
      }
      group.position.set(c.x * S, 0, c.y * S);
      this.dynamicGroup.add(group);
    }

    this.builtLevelKey = state.levelKey;
  }

  private updateShadowDecals(state: RenderState3D): void {
    let key = `${state.sunAngle}`;
    for (const o of state.obstacles) {
      if (o.kind === 'barrier') key += state.openBarrierIds.has(o.id) ? '|1' : '|0';
      else if (o.movable) key += `|${o.x},${o.y}`;
    }
    if (key === this.decalKey) return;
    this.decalKey = key;
    // Clean old decals safely
    for (const m of this.shadowMeshes) {
      this.shadowGroup.remove(m);
      m.geometry.dispose();
    }
    this.shadowMeshes.length = 0;

    const hw = state.bounds?.halfW ?? WORLD.HALF_W;
    const hh = state.bounds?.halfH ?? WORLD.HALF_H;

    for (const obs of state.obstacles) {
      if (obs.kind === 'barrier' && state.openBarrierIds.has(obs.id)) continue;
      const raw = computeShadowPolygon(obs, state.sunAngle);
      const clipped = clipPolygonToRect(raw, -hw, hw, -hh, hh);
      if (clipped.length < 3) continue;

      // Convert logical 2D (x, y) -> Shape (x*S, -y*S) which after rotateX(-PI/2) sits at 3D (x*S, 0, y*S)
      const shape = new THREE.Shape();
      shape.moveTo(clipped[0].x * S, -clipped[0].y * S);
      for (let i = 1; i < clipped.length; i++) {
        shape.lineTo(clipped[i].x * S, -clipped[i].y * S);
      }
      shape.closePath();

      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(-Math.PI * 0.5);
      const mesh = new THREE.Mesh(geo, this.shadowDecalMat);
      mesh.position.y = 0.015;
      mesh.renderOrder = 1;
      this.shadowGroup.add(mesh);
      this.shadowMeshes.push(mesh);
    }
  }

  private updateWitnessPath(state: RenderState3D): void {
    const key = state.witnessPath ? `${state.witnessPath.length}` : '';
    if (key === this.pathKey) return;
    this.pathKey = key;
    if (this.witnessLine) {
      this.levelFxGroup.remove(this.witnessLine);
      this.witnessLine.geometry.dispose();
      (this.witnessLine.material as THREE.Material).dispose();
      this.witnessLine = null;
    }
    if (!state.witnessPath || state.witnessPath.length < 2) return;
    const pts = state.witnessPath.map((p) => new THREE.Vector3(p.x * S, 0.08, p.y * S));
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    this.witnessLine = new THREE.Line(
      geo,
      new THREE.LineDashedMaterial({ color: 0x72efe2, dashSize: 0.25, gapSize: 0.16, transparent: true, opacity: 0.72 }),
    );
    this.witnessLine.computeLineDistances();
    this.levelFxGroup.add(this.witnessLine);
  }

  public render(state: RenderState3D): void {
    if (!this.initialized || !this.renderer) return;

    const hw = state.bounds?.halfW ?? WORLD.HALF_W;
    const hh = state.bounds?.halfH ?? WORLD.HALF_H;
    if (hw !== this.lastBoundsW || hh !== this.lastBoundsH) {
      this.initStaticObservatory(hw, hh);
    }
    if (state.levelKey !== this.builtLevelKey) {
      this.rebuildLevelEntities(state);
    }

    const t = state.time;
    const dt = Math.max(0, Math.min(0.1, t - this.lastTime));
    this.lastTime = t;
    const tier = this.governor.frame(state.frameMs);
    if (tier !== this.tier) this.applyTier(tier);
    /** part du chemin à faire pendant cette image, la même à 30 et à 165 images par seconde */
    const ease = (perSecond: number): number => 1 - Math.exp(-perSecond * dt);

    // 1. Dynamic daylight palette & sun position
    const sunElev = 0.55 + Math.sin(state.sunAngle) * 0.12;
    const dayFactor = Math.max(0, Math.min(1, 0.5 - Math.sin(state.sunAngle) * 0.5));
    const dawnFactor = Math.max(0, Math.cos(state.sunAngle));
    this._tmpColorA.copy(this._skyDusk).lerp(this._skyDawn, dawnFactor * 0.55).lerp(this._skyNoon, dayFactor);
    if (state.flareActive) {
      this._tmpColorA.lerp(this._skyFlare, 0.35);
    }
    this.scene.background = this._tmpColorA;
    this.fog.color.copy(this._tmpColorA);

    const sunX = Math.cos(state.sunAngle) * WORLD.DIAL_RX * S;
    const sunZ = Math.sin(state.sunAngle) * WORLD.DIAL_RY * S;
    this.sunGroup.position.set(sunX, 0.42 + Math.sin(t * 2.2) * 0.04, sunZ);
    this.sunCoronaGroup.rotation.z = t * (state.flareActive ? 2.6 : 0.45);
    const sunScale = state.sunDragging ? 1.24 : state.sunHovering ? 1.12 : state.flareActive ? 1.45 + Math.sin(t * 16) * 0.12 : 1.0;
    this.sunGroup.scale.setScalar(sunScale);
    this.sunHaloMat.color.copy(state.flareActive ? this._sunFlare : this._sunAmber);
    this.sunHaloMat.opacity = state.flareActive ? 0.95 : state.sunHovering || state.sunDragging ? 0.8 : 0.55;
    // Plus lumineux que le blanc : c'est ce qui déborde en halo.
    (this.sunCoreMesh.material as THREE.MeshBasicMaterial).color.setHex(state.flareActive ? 0xff9b52 : 0xffe49e).multiplyScalar(this.tier === 2 ? 2.4 : 1.15);

    // Directional key light tracks real sun azimuth for true 3D shading!
    this.sunLight.position.set(
      Math.cos(state.sunAngle) * 16,
      11.5 * sunElev + 5.5,
      Math.sin(state.sunAngle) * 16,
    );
    this._tmpColorB.copy(this._sunAmber).lerp(this._sunWarm, dayFactor);
    if (state.flareActive) this._tmpColorB.lerp(this._sunFlare, 0.5);
    this.sunLight.color.copy(this._tmpColorB);
    this.sunLight.intensity = state.flareActive ? 3.4 : 2.3;

    // 2. Subterranean gears & golden dust
    if (!state.reducedMotion) {
      for (const g of this.gearMeshes) {
        g.mesh.rotation.y = t * g.speed;
      }
      if (this.dustPoints) {
        this.dustPoints.rotation.y = t * 0.015;
      }
    }

    // Subtle oblique volumetric sunbeam shafts tracking sun azimuth
    this.sunbeamGroup.rotation.y = -state.sunAngle;
    this.sunbeamGroup.visible = !state.reducedMotion && this.tier > 0;
    if (!state.reducedMotion) {
      const targetOp = state.flareActive ? 0.16 : 0.07 + dayFactor * 0.03;
      for (const child of this.sunbeamGroup.children) {
        const mat = (child as THREE.Mesh).material as THREE.MeshBasicMaterial;
        mat.opacity = targetOp;
        mat.color.setHex(state.flareActive ? 0xff9b52 : 0xffdf99);
      }
    }

    // 3. Camera smooth perspective transition (OBLIQUE 3D vs TOPDOWN) + subtle orbit yaw
    const isTitle = state.phase === 'TITLE';
    const yaw = isTitle ? 0 : (state.cameraYaw ?? 0);
    if (isTitle) {
      const sway = state.reducedMotion ? 0 : Math.sin(t * 0.18) * 1.8;
      this._camPosTarget.set(sway, 12.2, 14.8);
      this._camLookTarget.set(0, 0.2, 0.4);
    } else if (state.cameraMode === 'TOPDOWN') {
      const baseZ = 3.6;
      this._camPosTarget.set(Math.sin(yaw) * baseZ, 21.8, Math.cos(yaw) * baseZ);
      this._camLookTarget.set(0, 0, 0);
    } else {
      // Classic hero 3D oblique diorama view with optional right-drag yaw orbit
      const baseZ = 13.6;
      this._camPosTarget.set(Math.sin(yaw) * baseZ, 14.8, Math.cos(yaw) * baseZ);
      this._camLookTarget.set(0, -0.1, 0.35);
    }

    // Écran plus étroit que la cour : on recule jusqu'à la voir en entier.
    const back = Math.max(1, 1.4 / this.camera.aspect);
    this._camPosTarget.multiplyScalar(back);
    this.fog.density = 0.015 / back;

    if (state.shake > 0.01 && !state.reducedMotion) {
      const mag = state.shake * 0.25;
      this._camPosTarget.x += Math.sin(t * 58) * mag;
      this._camPosTarget.y += Math.cos(t * 49) * mag * 0.6;
    }

    if (!this.cameraInitialized) {
      this.camera.position.copy(this._camPosTarget);
      this._camLookCurrent.copy(this._camLookTarget);
      this.cameraInitialized = true;
    } else {
      this.camera.position.lerp(this._camPosTarget, ease(5));
      this._camLookCurrent.lerp(this._camLookTarget, ease(5));
    }
    this.camera.lookAt(this._camLookCurrent);

    // 4. Sync obstacles (plinth slide + retractable barrier animation + tall-pillar occlusion fade)
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;
    const plX = state.player.x * S;
    const plZ = state.player.y * S;
    const segDx = plX - camX;
    const segDz = plZ - camZ;
    const segLenSq = segDx * segDx + segDz * segDz;
    const allowOcclusionFade = !isTitle && state.cameraMode === 'OBLIQUE' && segLenSq > 0.01;

    for (const obs of state.obstacles) {
      const vis = this.obstacleVisuals.get(obs.id);
      if (!vis) continue;
      vis.group.position.set(obs.x * S, 0, obs.y * S);
      if (vis.kind === 'barrier' && vis.gateParts) {
        const targetOpen = state.openBarrierIds.has(obs.id) ? 1 : 0;
        vis.currentOpenBlend += (targetOpen - vis.currentOpenBlend) * ease(10.5);
        vis.gateParts.position.y = -vis.currentOpenBlend * (vis.baseHeight + 0.05);
        vis.gateParts.visible = vis.currentOpenBlend < 0.98;
      }
      if (vis.fadeMats.length > 0) {
        let shouldFade = false;
        if (allowOcclusionFade) {
          const ox = obs.x * S;
          const oz = obs.y * S;
          const proj = ((ox - camX) * segDx + (oz - camZ) * segDz) / segLenSq;
          if (proj > 0.12 && proj < 0.96) {
            const cx = camX + segDx * proj;
            const cz = camZ + segDz * proj;
            if (Math.hypot(ox - cx, oz - cz) < 1.25) {
              shouldFade = true;
            }
          }
        }
        const targetOp = shouldFade ? 0.34 : 1.0;
        vis.currentOpacity += (targetOp - vis.currentOpacity) * ease(11.9);
        const isTrans = vis.currentOpacity < 0.99;
        for (const fm of vis.fadeMats) {
          if (fm.transparent !== isTrans) {
            fm.transparent = isTrans;
            fm.needsUpdate = true;
          }
          fm.opacity = vis.currentOpacity;
        }
      }
    }

    // 5. Crisp 1:1 gameplay-exact ground shadows
    this.updateShadowDecals(state);

    // 6. Sun/Shade Plates & Animated Travelling Conduit Pulses
    for (const pl of state.plates) {
      const vis = this.plateVisuals.get(pl.id);
      if (!vis) continue;
      vis.discMat.emissiveIntensity = pl.active ? 0.95 + Math.sin(t * 4) * 0.15 : 0.06;
      vis.conduitMat.opacity = pl.active ? 0.82 : 0.2;
      vis.halo.visible = pl.active;
      if (pl.active) {
        const s = 1 + Math.sin(t * 3.5) * 0.06;
        vis.halo.scale.set(s, s, 1);
      }
      if (vis.pulse && vis.pulsePath) {
        vis.pulse.visible = pl.active && !state.reducedMotion;
        if (pl.active && !state.reducedMotion) {
          const pp = vis.pulsePath;
          const l1 = Math.hypot(pp.mx - pp.ax, pp.mz - pp.az);
          const l2 = Math.hypot(pp.bx - pp.mx, pp.bz - pp.mz);
          const total = l1 + l2;
          if (total > 0.05) {
            const distP = ((t * 4.2) % total);
            if (distP <= l1 && l1 > 0.01) {
              const f = distP / l1;
              vis.pulse.position.set(pp.ax + (pp.mx - pp.ax) * f, 0.055, pp.az + (pp.mz - pp.az) * f);
            } else {
              const f = l2 > 0.01 ? (distP - l1) / l2 : 1;
              vis.pulse.position.set(pp.mx + (pp.bx - pp.mx) * f, 0.055, pp.mz + (pp.bz - pp.mz) * f);
            }
          }
        }
      }
    }

    // 7. Mirrors & Volumetric Beams (with relay tint & rotatable beacon)
    for (const m of state.mirrors) {
      const vis = this.mirrorVisuals.get(m.id);
      if (!vis) continue;
      // Smooth angular spin
      let dAng = m.beamAngle - vis.currentAngle;
      while (dAng > Math.PI) dAng -= Math.PI * 2;
      while (dAng < -Math.PI) dAng += Math.PI * 2;
      vis.currentAngle += dAng * ease(14.9);
      vis.pivot.rotation.y = -vis.currentAngle;
      const isRelayed = Boolean(m.relayedFrom && m.active);
      vis.lensMat.emissive.setHex(isRelayed ? 0x6ef2e6 : 0xffba42);
      vis.lensMat.emissiveIntensity = m.active ? (isRelayed ? 1.55 : 1.25) : 0.06;

      if (vis.beacon) {
        const nearPlayer = Math.hypot(state.player.x - m.x, state.player.y - m.y) < 76;
        vis.beacon.visible = state.phase === 'PLAYING';
        vis.beacon.position.y = 1.08 + Math.sin(t * 3.2) * 0.07;
        vis.beacon.rotation.y = t * (nearPlayer ? 2.6 : 1.1);
        const bs = nearPlayer ? 1.4 : 0.92;
        vis.beacon.scale.setScalar(bs);
        const bMat = vis.beacon.material as THREE.MeshBasicMaterial;
        bMat.color.setHex(nearPlayer ? 0xffe48a : 0x72efe2);
        bMat.opacity = nearPlayer ? 0.95 : 0.56;
      }

      if (vis.ringMat) {
        const nearPlayer = Math.hypot(state.player.x - m.x, state.player.y - m.y) < 76;
        vis.ringMat.emissiveIntensity = nearPlayer ? 0.95 : 0.35;
      }

      if (m.active && m.beamLength > 2) {
        vis.beam.group.visible = true;
        vis.beam.group.rotation.y = -m.beamAngle;
        vis.beam.set(m.beamLength * S, isRelayed, state.reducedMotion ? 0 : t, this.tier === 2);

        vis.flareSprite.visible = true;
        vis.flareSprite.position.set(m.beamEnd.x * S, 0.42, m.beamEnd.y * S);
        vis.aimLine.visible = false;
      } else {
        vis.beam.group.visible = false;
        vis.flareSprite.visible = false;
        vis.aimLine.visible = true;
        const pos = vis.aimLine.geometry.attributes.position as THREE.BufferAttribute;
        pos.setXYZ(0, m.x * S, 0.06, m.y * S);
        pos.setXYZ(1, m.beamEnd.x * S, 0.06, m.beamEnd.y * S);
        pos.needsUpdate = true;
        vis.aimLine.computeLineDistances();
      }
    }

    // 8. Sentinels
    for (const s of state.sentinels) {
      const vis = this.sentinelVisuals.get(s.id);
      if (!vis) continue;
      vis.group.position.set(s.x * S, 0, s.y * S);
      vis.group.rotation.y = -s.facing;
      vis.gear.rotation.y = s.gearPhase;
      if (s.inShadow) {
        vis.bodyMat.color.setHex(0x52697d);
        vis.eyeMat.color.setHex(0x7ac5f0);
        vis.eyeMat.emissive.setHex(0x2a668c);
        vis.eyeMat.emissiveIntensity = 0.35;
        (vis.sightRing.material as THREE.LineBasicMaterial).opacity = 0.06;
        vis.lockBeam.visible = false;
      } else {
        vis.bodyMat.color.setHex(0x9a5c36);
        vis.eyeMat.color.setHex(s.alerted ? 0xff4d29 : 0xffbe55);
        vis.eyeMat.emissive.setHex(s.alerted ? 0xff2200 : 0xff7b29);
        vis.eyeMat.emissiveIntensity = s.alerted ? 1.5 : 0.85;
        (vis.sightRing.material as THREE.LineBasicMaterial).color.setHex(s.alerted ? 0xff5a36 : 0xf4a052);
        (vis.sightRing.material as THREE.LineBasicMaterial).opacity = s.alerted ? 0.38 : 0.16;

        if (s.alerted && s.stationary) {
          const dx = state.player.x - s.x;
          const dy = state.player.y - s.y;
          const len = Math.hypot(dx, dy) * S;
          vis.lockBeam.visible = true;
          vis.lockBeam.position.set(s.x * S, 0.44, s.y * S);
          vis.lockBeam.rotation.y = -Math.atan2(dy, dx);
          vis.lockBeam.scale.set(len, 1, 1);
        } else {
          vis.lockBeam.visible = false;
        }
      }
    }

    // 9. Collectibles
    for (const c of state.collectibles) {
      const vis = this.collectibleVisuals.get(c.id);
      if (!vis) continue;
      vis.group.visible = !c.collected;
      if (!c.collected) {
        const bob = Math.sin(t * 2.6 + c.pulsePhase) * 0.09;
        vis.core.position.y = (c.kind === 'chime' ? 0.52 : 0.44) + bob;
        vis.core.rotation.y = t * (c.kind === 'chime' ? 1.6 : 2.1);
        if (vis.ring) {
          vis.ring.position.y = 0.52 + bob;
          vis.ring.rotation.x = t * 1.1;
          vis.ring.rotation.y = -t * 0.8;
        }
      }
    }

    // 10. Player Nocturne Courier
    const p = state.player;
    this.playerGroup.position.set(p.x * S, 0, p.y * S);
    this.playerGroup.rotation.y = -p.facing;
    this.playerGroup.visible = state.phase !== 'TITLE';
    const heat = p.heat;
    if (p.inShadow && heat < 0.08) {
      this.playerRingMat.color.setHex(0x6df2e5);
      this.playerCloakMat.color.setHex(0x1e354d);
    } else if (heat < 0.55) {
      this.playerRingMat.color.setHex(0xf6c667);
      this.playerCloakMat.color.setHex(0x3a3240);
    } else {
      this.playerRingMat.color.setHex(0xff5a36);
      this.playerCloakMat.color.setHex(0x5d2824);
    }
    const ringScale = 1 + heat * 0.34;
    this.playerRingMesh.scale.set(ringScale, ringScale, 1);
    this.playerDashPipMat.opacity = p.dashCooldown <= 0.05 ? 0.95 : 0.2;

    // P1 Shade Cloak defensive dome (2P Duel)
    const cloakOn = Boolean(state.cloakActive);
    this.cloakDomeMesh.visible = cloakOn;
    if (cloakOn) {
      const pulse = 1 + Math.sin(t * 10) * 0.04;
      this.cloakDomeMesh.scale.setScalar(pulse);
    }

    // Dash afterimage ghost pool
    let ghostIdx = 0;
    for (let i = p.trail.length - 1; i >= 0 && ghostIdx < this.trailGhosts.length; i--) {
      const tr = p.trail[i];
      if (!tr.dash) continue;
      const tm = this.trailGhosts[ghostIdx++];
      tm.visible = true;
      tm.position.set(tr.x * S, 0, tr.y * S);
      const tMat = tm.material as THREE.MeshBasicMaterial;
      tMat.opacity = Math.max(0, tr.alpha) * 0.46;
      tMat.color.setHex(p.inShadow ? 0x6df2e5 : 0xffd273);
      const gs = 0.72 + tr.alpha * 0.32;
      tm.scale.set(gs, gs, gs);
    }
    for (let i = ghostIdx; i < this.trailGhosts.length; i++) {
      this.trailGhosts[i].visible = false;
    }

    // 10b. Step-by-step Witness Ghost silhouette (Infinite Architect)
    const rival = state.rivalPos;
    this.rivalGroup.visible = Boolean(rival);
    if (rival) {
      this.rivalGroup.position.set(rival.x * S, 0, rival.y * S);
      // S'efface quand il passe sur le personnage, pour ne jamais le cacher.
      const near = Math.hypot(rival.x - p.x, rival.y - p.y);
      this.rivalMat.opacity = 0.1 + 0.55 * Math.min(1, near / 60);
    }

    if (state.witnessGhostPos && state.phase === 'PLAYING') {
      this.witnessGhostMesh.visible = true;
      this.witnessGhostMesh.position.set(
        state.witnessGhostPos.x * S,
        Math.sin(t * 4) * 0.04,
        state.witnessGhostPos.y * S,
      );
    } else {
      this.witnessGhostMesh.visible = false;
    }

    // 11. Eclipse Gate
    this.gateGroup.position.set(state.gate.x * S, 0, state.gate.y * S);
    const open = state.gateOpenBlend;
    this.gateLeftDoor.position.x = -0.24 - open * 0.44;
    this.gateRightDoor.position.x = 0.24 + open * 0.44;
    this.gatePortalMat.color.setHex(state.gateOpen ? 0x3bf0dd : 0x152c36);
    this.gateRingMat.opacity = state.gateOpen ? 0.72 + Math.sin(t * 4) * 0.16 : 0.22;

    // 12. Particle pool
    for (let i = 0; i < this.particleMeshes.length; i++) {
      const m = this.particleMeshes[i];
      const pt = state.particles[i];
      if (!pt) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      const frac = Math.max(0, pt.life / pt.maxLife);
      m.position.set(pt.x * S, pt.kind === 'ring' ? 0.06 : 0.35 + (1 - frac) * 0.35, pt.y * S);
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.set(pt.color);
      mat.opacity = frac * 0.85;
      if (pt.kind === 'ring') {
        m.geometry = this.particleRingGeo;
        m.rotation.set(-Math.PI * 0.5, 0, 0);
        const s = (pt.size * S) * (1.2 + (1 - frac) * 1.4);
        m.scale.set(s, s, 1);
      } else {
        m.geometry = this.particleSphereGeo;
        m.rotation.set(t * 4, t * 3, 0);
        const s = Math.max(0.4, pt.size * 0.3) * frac;
        m.scale.set(s, s, s);
      }
    }

    // 13. Witness hint path (Infinite Architect)
    this.updateWitnessPath(state);

    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.shared.clear();
    this.mirrorVisuals.forEach((v) => v.beam.dispose());
    this.clearGroup(this.levelFxGroup);
    this.composer?.dispose();
    this.bloom?.dispose();
    this.scenePass?.dispose();
    for (const m of [this.contactMat, this.blobMat]) {
      m?.map?.dispose();
      m?.dispose();
    }
    this.glowTex?.dispose();
    this.blobGeo.dispose();
    this.clearGroup(this.envGroup);
    this.clearGroup(this.dynamicGroup);
    this.clearGroup(this.trackGroup);
    this.clearGroup(this.fxGroup);
    this.clearGroup(this.sunGroup);
    this.clearGroup(this.playerGroup);
    this.clearGroup(this.gateGroup);
    this.clearGroup(this.sunbeamGroup);
    for (const m of this.shadowMeshes) m.geometry.dispose();
    this.shadowMeshes.length = 0;

    this.clearGroup(this.rivalGroup);
    if (this.witnessGhostMesh) {
      this.witnessGhostMesh.geometry.dispose();
      (this.witnessGhostMesh.material as THREE.Material).dispose();
    }
    for (const tm of this.trailGhosts) {
      tm.geometry.dispose();
      (tm.material as THREE.Material).dispose();
    }
    this.trailGhosts.length = 0;

    this.particleRingGeo.dispose();
    this.particleSphereGeo.dispose();
    this.floorMat?.map?.dispose();
    this.floorMat?.bumpMap?.dispose();
    this.floorMat?.dispose();
    this.stoneMat?.map?.dispose();
    this.stoneMat?.dispose();
    this.corniceMat?.dispose();
    this.brassMat?.map?.dispose();
    this.brassMat?.dispose();
    this.darkBronzeMat?.dispose();
    this.obsidianMat?.dispose();
    this.verdigrisMat?.dispose();
    this.shadowDecalMat?.dispose();
    this.envRT?.dispose();

    if (this.renderer) {
      this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
      this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
      this.renderer.dispose();
      this.renderer.domElement.remove();
      this.renderer = null;
    }
    this.initialized = false;
  }
}
