import { LevelDef, Note } from '../types';

export type DifficultyFamily = 'DUSK' | 'ECLIPSE' | 'OBSIDIAN';

export type ArchetypeId =
  | 'broken_colonnade'
  | 'four_obelisks'
  | 'sunken_atrium'
  | 'mirrored_gallery'
  | 'turning_observatory'
  | 'false_eclipse'
  | 'equinox_vault';

/** La difficulté du niveau du jour : une seule, pour que tout le monde joue la même cour. */
export const DAILY_DIFFICULTY: DifficultyFamily = 'ECLIPSE';

/**
 * De combien il faut tourner le soleil, au moins, en degrés. Un cran du solveur vaut 30° ; sous 20°, 50°
 * et 80°, la porte reste fermée : il faut donc au moins un, deux et trois crans.
 */
export const MIN_TURN_DEG: Record<DifficultyFamily, number> = { DUSK: 20, ECLIPSE: 50, OBSIDIAN: 80 };

export interface WitnessAction {
  kind: 'move' | 'rotate' | 'push';
  dx?: number;
  dy?: number;
  sunDir?: -1 | 1;
  plinthId?: string;
  toX: number;
  toY: number;
  sunAngle: number; // radians after action
  heatAfter: number;
  chimeMaskAfter: number;
}

export interface SolutionWitness {
  solved: boolean;
  actions: WitnessAction[];
  statesExplored: number;
  statesGenerated: number;
  maxQueueSize: number;
  durationMs: number;
  totalSteps: number;
  moveSteps: number;
  sunRotations: number;
  plinthPushes: number;
  strategySwitches: number;
  sunlitSteps: number;
  peakHeat: number;
  mirrorsExtinguished: number;
  sentinelsFrozen: number;
  hitLimit: boolean;
  replayVerified: boolean;
  replayError?: string;
}

export interface DifficultyReport {
  rating: DifficultyFamily;
  score: number; // 0..100
  minSteps: number;
  sunRotations: number;
  strategySwitches: number;
  chimesRequired: number;
  peakHeat: number;
  plinthCount: number;
  mirrorCount: number;
  sentinelCount: number;
  sunlitSteps: number;
  geometryComplexity: number;
  reasons: Note[];
}

export type RejectionReason =
  | 'geometry_overlap'
  | 'out_of_bounds'
  | 'start_lit'
  | 'unsolvable'
  | 'solver_limit'
  | 'replay_failed'
  | 'difficulty_mismatch'
  | 'too_trivial'
  | 'no_turn_needed';

export interface GeneratedCourtyard {
  level: LevelDef;
  seed: string;
  difficulty: DifficultyFamily;
  archetype: ArchetypeId;
  witness: SolutionWitness;
  assessment: DifficultyReport;
  attempts: number;
  rejectedReasons: Partial<Record<RejectionReason, number>>;
  totalGenerationMs: number;
  totalStatesExplored: number;
  /** borne prouvée : en dessous, la porte ne peut pas s'ouvrir */
  minTurnDeg: number;
}

export interface ArchitectSessionStats {
  completed: number;
  bestScore: number;
  totalCrowns: number;
  byDifficulty: Record<DifficultyFamily, number>;
  recentSeeds: Array<{ seed: string; difficulty: DifficultyFamily; archetype: string; time: number }>;
}

export interface GenerationOptions {
  seed?: string;
  difficulty: DifficultyFamily;
  archetype?: ArchetypeId;
  maxAttempts?: number;
  maxSolverStates?: number;
}

export const GRID_STEP = 50;
export const SUN_HOURS = 12; // 30° discrete solver steps around 360°
export const SUN_STEP_RAD = (Math.PI * 2) / SUN_HOURS;
