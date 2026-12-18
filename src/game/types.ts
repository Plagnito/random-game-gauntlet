export type GamePhase =
  | 'TITLE'
  | 'PLAYING'
  | 'PAUSED'
  | 'STAGE_CLEAR'
  | 'GAME_OVER'
  | 'VICTORY';

export type GameMode = 'STANDARD' | 'SOLAR_TIDE';

export interface Vec2 {
  x: number;
  y: number;
}

export interface RectObstacle {
  id: string;
  x: number; // center x
  y: number; // center y
  w: number;
  h: number;
  height: number; // visual extrusion height for 2.5D bevel
  kind: 'pillar' | 'wall' | 'plinth';
  movable?: boolean;
}

export interface MirrorDef {
  id: string;
  x: number;
  y: number;
  beamAngle: number; // radians, direction beam fires
  width?: number; // beam width (default 38)
}

export interface MirrorState extends MirrorDef {
  active: boolean;
  beamEnd: Vec2;
  beamLength: number;
  blockedBy?: string;
}

export interface SentinelDef {
  id: string;
  x: number;
  y: number;
  patrol?: Vec2[];
  speed?: number;
  sightRange?: number;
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
  text: string;
  subtext?: string;
  condition?: 'always' | 'beforeSunRotate' | 'beforeChime' | 'nearPlinth';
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
  hints: HintDef[];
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
  lastStage: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  stageId: number;
  stageRoman: string;
  stageTitle: string;
  stageSubtitle: string;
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
