export type GamePhase =
  | 'TITLE'
  | 'PLAYING'
  | 'PAUSED'
  | 'STAGE_CLEAR'
  | 'ARCHITECT_CLEAR'
  | 'GAME_OVER'
  | 'VICTORY';

export type GameMode = 'STANDARD' | 'SOLAR_TIDE' | 'ARCHITECT' | 'COOP_2P' | 'VERSUS_2P';

export type CameraMode = 'OBLIQUE' | 'TOPDOWN';

export interface Vec2 {
  x: number;
  y: number;
}

export interface PlinthTrack {
  axis: 'x' | 'y';
  min: number; // center coord min
  max: number; // center coord max
  stops: number[]; // canonical discrete center positions along axis
}

/** Une phrase à traduire : sa clé dans la table des textes, et ses valeurs. */
export interface Note {
  key: string;
  n?: number;
  a?: number;
  b?: number;
}

export interface RectObstacle {
  id: string;
  x: number; // center x
  y: number; // center y
  w: number;
  h: number;
  height: number; // visual extrusion height in 3D / 2.5D bevel
  kind: 'pillar' | 'wall' | 'plinth' | 'barrier';
  movable?: boolean;
  track?: PlinthTrack;
  startsOpen?: boolean; // for kind: 'barrier'
}

export interface PlateDef {
  id: string;
  x: number;
  y: number;
  radius?: number; // default 24
  kind: 'sun_plate' | 'shade_plate';
  targetBarrierId: string;
}

export interface PlateState extends PlateDef {
  radius: number;
  active: boolean;
}

export interface MirrorDef {
  id: string;
  x: number;
  y: number;
  beamAngle: number; // radians, direction beam fires
  width?: number; // beam width (default 38)
  rotatable?: boolean;
  rotationStep?: number; // radians per interaction (default Math.PI / 2)
}

export interface MirrorState extends MirrorDef {
  active: boolean;
  beamEnd: Vec2;
  beamLength: number;
  blockedBy?: string;
  relayedFrom?: string;
}

export interface SentinelDef {
  id: string;
  x: number;
  y: number;
  patrol?: Vec2[];
  speed?: number;
  sightRange?: number;
  stationary?: boolean; // Fixed watch-post sentinel (used in Infinite Architect)
}

export interface SentinelState {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  facing: number;
  patrol: Vec2[];
  patrolIndex: number;
  speed: number;
  sightRange: number;
  stationary: boolean;
  inShadow: boolean;
  alerted: boolean;
  freezeBlend: number; // 0 = active sunlit, 1 = fully frozen shaded
  gearPhase: number;
  lastAlertAt: number;
}

export interface CollectibleDef {
  id: string;
  x: number;
  y: number;
  kind: 'chime' | 'star';
}

export interface CollectibleState extends CollectibleDef {
  collected: boolean;
  pulsePhase: number;
}

export interface HintDef {
  id: string;
  x: number;
  y: number;
  condition?: 'always' | 'beforeSunRotate' | 'whileBarred' | 'beforeChime' | 'nearPlinth';
}

export interface CourtyardBounds {
  halfW: number;
  halfH: number;
}

export interface LevelDef {
  id: number;
  roman: string;
  title: string;
  subtitle: string;
  startSunAngle: number; // radians: 0 = East, PI/2 = South, PI = West, -PI/2 = North
  allowSunRotate: boolean;
  sunLimits?: { min: number; max: number }; // optional arc constraint
  parTime: number; // seconds
  parTurns: number; // full-step turns (1 turn = 30° rotation budget)
  playerStart: Vec2;
  gate: Vec2;
  obstacles: RectObstacle[];
  mirrors: MirrorDef[];
  sentinels: SentinelDef[];
  collectibles: CollectibleDef[];
  plates?: PlateDef[];
  sunTurnBudget?: number; // optional discrete 30° sun turn limit
  hints: HintDef[];
  bounds?: CourtyardBounds; // Optional smaller inner courtyard bounds for procedural variety
  architectMeta?: {
    seed: string;
    difficulty: 'DUSK' | 'ECLIPSE' | 'OBSIDIAN';
    archetype: string;
    score: number;
    minSteps: number;
    minSunTurns: number;
    peakHeat: number;
    statesExplored: number;
    witnessVerified: boolean;
    reasons: Note[];
    witnessActions?: Array<{
      kind: 'move' | 'rotate' | 'push';
      dx?: number;
      dy?: number;
      sunDir?: number;
      toX: number;
      toY: number;
      sunAngle: number;
    }>;
  };
}

export interface PlayerState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  facing: number;
  heat: number; // 0 = cool, 1 = overheated
  inShadow: boolean;
  inMirrorBeam: boolean;
  dashTimer: number;
  dashCooldown: number;
  dashDir: Vec2;
  trail: Array<{ x: number; y: number; alpha: number; dash: boolean }>;
  stepAccum: number;
  invulnTimer: number;
  burnGrace: number;
  overheatReason?: 'sun' | 'mirror' | 'sentinel';
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: 'spark' | 'dust' | 'ring' | 'smoke' | 'shard';
}

export interface FloatingCallout {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface StageRecord {
  cleared: boolean;
  bestTime: number | null;
  bestStars: number; // 0..3 crowns
  collectedAllMotes: boolean;
  bestRotations: number | null; // degrees rotated
}

export interface SaveData {
  unlockedStage: number; // 1-based max unlocked
  records: Record<number, StageRecord>;
  muted: boolean;
  volume: number; // 0..1
  reducedMotion: boolean;
  quality: 'auto' | 'high' | 'low';
  ghost: boolean;
  lastStage: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  stageId: number;
  stageRoman: string;
  /** clé de la table des textes */
  stageTitle: string;
  totalStages: number;
  elapsedTime: number;
  parTime: number;
  heat: number;
  inShadow: boolean;
  inMirrorBeam: boolean;
  chimesCollected: number;
  chimesTotal: number;
  starsCollected: number;
  starsTotal: number;
  gateOpen: boolean;
  sunAngleDeg: number;
  allowSunRotate: boolean;
  sunRotatedDeg: number;
  dashReady: number; // 0..1
  frozenSentinels: number;
  totalSentinels: number;
  activeMirrors: number;
  totalMirrors: number;
  cameraMode: CameraMode;
  cameraYawDeg: number;
  canUndo: boolean;
  sunTurnBudget: number | null;
  sunTurnsRemaining: number | null;
  platesActive: number;
  platesTotal: number;
  hasRotatableMirrors: boolean;
  nearRotatableMirror: boolean;
  witnessGhostStep: number;
  witnessGhostTotal: number;
  versus?: {
    p1Wins: number;
    p2Wins: number;
    bestOf: 3 | 5;
    matchWinner: 'P1' | 'P2' | null;
    flareActive: boolean;
    flareTimer: number;
    flareCooldown: number;
    flareCooldownMax: number;
    cloakActive: boolean;
    cloakTimer: number;
    cloakCooldown: number;
    cloakCooldownMax: number;
    lastWinner: 'P1' | 'P2' | null;
  };
  failReason?: 'sun' | 'mirror' | 'sentinel';
  stageSummary?: {
    time: number;
    parTime: number;
    starsEarned: number;
    gotClear: boolean;
    gotAllMotes: boolean;
    gotParTime: boolean;
    motesCollected: number;
    motesTotal: number;
    sunRotatedDeg: number;
    isNewBestTime: boolean;
  };
  architect?: {
    seed: string;
    difficulty: 'DUSK' | 'ECLIPSE' | 'OBSIDIAN';
    archetype: string;
    score: number;
    minSteps: number;
    minSunTurns: number;
    peakHeat: number;
    statesExplored: number;
    witnessVerified: boolean;
    reasons: Note[];
    attempts: number;
    generationMs: number;
    showHintPath: boolean;
  };
  architectSummary?: {
    seed: string;
    difficulty: 'DUSK' | 'ECLIPSE' | 'OBSIDIAN';
    archetype: string;
    time: number;
    parTime: number;
    sunRotatedDeg: number;
    motesCollected: number;
    motesTotal: number;
    challengeScore: number;
    minSteps: number;
    minSunTurns: number;
    difficultyScore: number;
    witnessVerified: boolean;
    reasons: Note[];
  };
  architectStats?: {
    completed: number;
    bestScore: number;
    byDifficulty: Record<'DUSK' | 'ECLIPSE' | 'OBSIDIAN', number>;
    recentSeeds: Array<{ seed: string; difficulty: 'DUSK' | 'ECLIPSE' | 'OBSIDIAN'; archetype: string; time: number }>;
  };
  /** choix du joueur, et niveau utilisé en ce moment (2 : tout, 0 : le plus léger) */
  quality: { choice: 'auto' | 'high' | 'low'; tier: 0 | 1 | 2 };
  /** la partie en cours : son numéro change à chaque départ ; `daily` : le jour, si c'est la cour du jour */
  run: { id: number; daily: string | null };
  /** une cour de l'éditeur ou d'un lien : ni record, ni niveau suivant */
  custom: boolean;
  /** le fantôme ; `track` : celui qui court dans la partie en cours */
  ghost: { on: boolean; track: { name: string | null; seconds: number } | null };
  /** une cour est en construction */
  generating: boolean;
  generationError?: { key: 'error.oldSeed' | 'error.generation'; seed: string };
  /** conseils à afficher maintenant, par identifiant */
  hints: string[];
  save: SaveData;
}

export const WORLD = {
  HALF_W: 440,
  HALF_H: 270,
  WIDTH: 880,
  HEIGHT: 540,
  DIAL_RX: 492,
  DIAL_RY: 322,
  GATE_RADIUS: 28,
  PLAYER_RADIUS: 13,
  SENTINEL_RADIUS: 17,
  MIRROR_RADIUS: 20,
  SHADOW_DISTANCE: 1350,
} as const;
