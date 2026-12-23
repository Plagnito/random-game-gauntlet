import { sin, cos, hypot } from '../detmath';
import {
  circleOverlapsRect,
  dist,
  evaluateLightExposure,
  evaluatePlatesAndBarriers,
  Rect,
  rectsOverlap,
} from '../geometry';
import {
  CollectibleDef,
  CourtyardBounds,
  LevelDef,
  MirrorDef,
  PlateDef,
  RectObstacle,
  SentinelDef,
  Vec2,
  WORLD,
} from '../types';
import { createFreshSeed, normalizeSeed, SeededRng } from './prng';
import { assessDifficulty, solveLevel } from './solver';
import { minTurnDeg } from './turns';
import {
  ArchetypeId,
  DifficultyFamily,
  GeneratedCourtyard,
  GenerationOptions,
  GRID_STEP,
  MIN_TURN_DEG,
  RejectionReason,
  SUN_HOURS,
  SUN_STEP_RAD,
} from './types';

const DEFAULT_MAX_ATTEMPTS = 40;
const DEFAULT_MAX_STATES = 12000;

const DUSK_ARCHETYPES: ArchetypeId[] = [
  'broken_colonnade',
  'four_obelisks',
  'sunken_atrium',
];

const ECLIPSE_ARCHETYPES: ArchetypeId[] = [
  'broken_colonnade',
  'four_obelisks',
  'sunken_atrium',
  'turning_observatory',
  'mirrored_gallery',
  'false_eclipse',
  'equinox_vault',
];

const OBSIDIAN_ARCHETYPES: ArchetypeId[] = [
  'mirrored_gallery',
  'turning_observatory',
  'false_eclipse',
  'sunken_atrium',
  'four_obelisks',
  'equinox_vault',
];

/** Chaque tracé a trois noms possibles, dans la table des textes : `court.<tracé>.<0 à 2>`. */
const TITLES_PER_COURT = 3;

interface CandidateLayout {
  bounds: CourtyardBounds;
  obstacles: RectObstacle[];
  mirrors: MirrorDef[];
  plates: PlateDef[];
  sentinels: SentinelDef[];
  playerStart: Vec2;
  gate: Vec2;
  collectibles: CollectibleDef[];
  startSunAngle: number;
  archetype: ArchetypeId;
}

/**
 * Snap a coordinate to the canonical 50px architectural tile lattice anchored at (0,0).
 */
function snap(v: number): number {
  return Math.round(v / GRID_STEP) * GRID_STEP;
}

function getBounds(rng: SeededRng, difficulty: DifficultyFamily): CourtyardBounds {
  if (difficulty === 'DUSK') {
    return {
      halfW: rng.pick([340, 360, 380]),
      halfH: rng.pick([220, 235, 250]),
    };
  }
  if (difficulty === 'ECLIPSE') {
    return {
      halfW: rng.pick([380, 405, 425]),
      halfH: rng.pick([240, 255, 265]),
    };
  }
  return {
    halfW: rng.pick([415, 430, 440]),
    halfH: rng.pick([255, 265, 270]),
  };
}

interface GateRoom {
  obstacles: RectObstacle[];
  barrierId: string;
  keepClear: Rect;
  contains: (pt: Vec2) => boolean;
}

/** Un réduit dans un coin de la cour : deux murs, et une barrière pour seule entrée. */
function buildGateRoom(rng: SeededRng, bounds: CourtyardBounds): GateRoom {
  const sx = rng.chance(0.5) ? 1 : -1;
  const sy = rng.chance(0.5) ? 1 : -1;
  const doorOnSide = rng.chance(0.5);
  const room = 110;
  const thick = 28;
  const door = 90;
  // Tout est posé dans le coin haut droit, puis retourné. `along` part du bord de la cour vers l'intérieur.
  const outer = room + thick;
  const piece = (id: string, vertical: boolean, from: number, to: number, kind: RectObstacle['kind']): RectObstacle => {
    const mid = (from + to) / 2;
    const across = room + thick / 2;
    return {
      id,
      x: sx * (bounds.halfW - (vertical ? across : mid)),
      y: sy * (bounds.halfH - (vertical ? mid : across)),
      w: vertical ? thick : to - from,
      h: vertical ? to - from : thick,
      height: kind === 'barrier' ? 48 : 44,
      kind,
    };
  };
  const obstacles = [
    piece('gr-door', doorOnSide, 0, door, 'barrier'),
    piece('gr-post', doorOnSide, door + 2, outer, 'wall'),
    piece('gr-wall', !doorOnSide, 0, room - 2, 'wall'),
  ];
  const pad = outer + 36;
  return {
    obstacles,
    barrierId: 'gr-door',
    keepClear: { x: sx * (bounds.halfW - pad / 2), y: sy * (bounds.halfH - pad / 2), w: pad, h: pad },
    contains: (pt) => sx * pt.x > bounds.halfW - outer && sy * pt.y > bounds.halfH - outer,
  };
}

/**
 * Choisit la dalle qui commande la barrière et l'heure de départ : à cette heure, et jusqu'à l'angle voulu
 * de part et d'autre, la dalle ne s'active pas. Au-delà de 120°, la rotation devient une corvée.
 */
function pickLock(
  rng: SeededRng,
  difficulty: DifficultyFamily,
  bounds: CourtyardBounds,
  obstacles: RectObstacle[],
  mirrors: MirrorDef[],
  spots: Vec2[],
  barrierId: string,
): { plate: PlateDef; startSunHour: number } | null {
  const SAMPLES = 72;
  const perHour = SAMPLES / SUN_HOURS;
  const near = Math.ceil((MIN_TURN_DEG[difficulty] * SAMPLES) / 360);
  const layouts = plinthLayouts(obstacles);
  const pool = rng.shuffle(spots.filter((pt) => Math.abs(pt.x) < bounds.halfW - 50 && Math.abs(pt.y) < bounds.halfH - 50)).slice(0, 36);
  for (const pt of pool) {
    // Une dalle d'ombre d'abord : la faire couvrir par l'ombre d'un pilier se lit mieux.
    for (const kind of rng.chance(0.7) ? (['shade_plate', 'sun_plate'] as const) : (['sun_plate', 'shade_plate'] as const)) {
      const plate: PlateDef = { id: 'pl-gate', x: pt.x, y: pt.y, radius: 24, kind, targetBarrierId: barrierId };
      const open: boolean[] = [];
      for (let i = 0; i < SAMPLES; i++) {
        const angle = (i * Math.PI * 2) / SAMPLES;
        open.push(layouts.some((o) => evaluatePlatesAndBarriers([plate], o, angle, mirrors, bounds).openBarrierIds.has(barrierId)));
      }
      const hours: number[] = [];
      for (let h = 0; h < SUN_HOURS; h++) {
        const at = (k: number): boolean => open[(((h * perHour + k) % SAMPLES) + SAMPLES) % SAMPLES];
        let gap = 0;
        while (gap <= SAMPLES / 2 && !at(gap) && !at(-gap)) gap++;
        if (gap >= near && gap * (360 / SAMPLES) <= 120) hours.push(h);
      }
      if (hours.length > 0) return { plate, startSunHour: rng.pick(hours) };
    }
  }
  return null;
}

/** Les cours possibles selon la place du socle sur son rail. */
function plinthLayouts(obstacles: RectObstacle[]): RectObstacle[][] {
  const i = obstacles.findIndex((o) => o.movable && o.track);
  if (i < 0) return [obstacles];
  const { axis, stops } = obstacles[i].track!;
  return stops.map((s) => obstacles.map((o, j) => (j === i ? { ...o, [axis]: s } : o)));
}

/**
 * Builds a candidate architectural layout for the specified archetype and difficulty.
 */
function constructCandidate(
  rng: SeededRng,
  difficulty: DifficultyFamily,
  archetype: ArchetypeId,
  attempt: number,
): CandidateLayout | null {
  const bounds = getBounds(rng, difficulty);
  let obstacles: RectObstacle[] = [];
  const mirrors: MirrorDef[] = [];
  const plates: PlateDef[] = [];
  const sentinels: SentinelDef[] = [];

  const flipX = rng.chance(0.5) ? 1 : -1;
  const flipY = rng.chance(0.5) ? 1 : -1;

  // Helpers that apply symmetry flips and keep obstacles clean inside bounds
  const addObs = (
    id: string,
    x: number,
    y: number,
    w: number,
    h: number,
    height: number,
    kind: RectObstacle['kind'],
    extra?: Partial<RectObstacle>,
  ) => {
    obstacles.push({
      id,
      x: x * flipX,
      y: y * flipY,
      w,
      h,
      height,
      kind,
      ...extra,
    });
  };

  if (archetype === 'broken_colonnade') {
    const colSpreadX = rng.int(120, Math.min(200, bounds.halfW - 150));
    const midShift = rng.int(-30, 30);
    const colH = rng.pick([88, 102, 118]);
    const colW = rng.pick([48, 54]);
    addObs('p-w1', -colSpreadX, -90 + midShift, colW, colH, 42, 'pillar');
    addObs('p-w2', -colSpreadX, 100 + midShift * 0.5, colW, colH * 0.85, 38, 'pillar');
    addObs('p-e1', colSpreadX, -100 - midShift * 0.5, colW, colH * 0.85, 38, 'pillar');
    addObs('p-e2', colSpreadX, 90 - midShift, colW, colH, 42, 'pillar');

    // Anchor shadow pier on central meridian for richer sun swings
    if (difficulty !== 'DUSK' || rng.chance(0.7)) {
      addObs('p-mid', rng.int(-25, 25), rng.int(-25, 25), 56, 56, 48, 'pillar');
    }

    if (difficulty === 'OBSIDIAN' && attempt % 2 === 0) {
      const stopY = [-100, -50, 0, 50, 100].map((v) => v * flipY);
      const stops = stopY.slice().sort((a, b) => a - b);
      addObs('pl-1', 0, -50, 50, 50, 34, 'plinth', {
        movable: true,
        track: { axis: 'y', min: stops[0], max: stops[stops.length - 1], stops },
      });
    } else if (difficulty === 'ECLIPSE' && rng.chance(0.5)) {
      mirrors.push({
        id: 'm-1',
        x: 0,
        y: -150 * flipY,
        beamAngle: Math.PI * 0.5 * flipY,
        width: 36,
      });
    }
  } else if (archetype === 'four_obelisks') {
    const ox = rng.int(120, Math.min(185, bounds.halfW - 140));
    const oy = rng.int(82, Math.min(120, bounds.halfH - 100));
    const size = rng.pick([50, 56, 62]);
    const jitter = difficulty === 'DUSK' ? 0 : rng.int(-18, 18);
    addObs('ob-nw', -ox, -oy + jitter, size, size, 48, 'pillar');
    addObs('ob-ne', ox, -oy - jitter, size, size, 48, 'pillar');
    addObs('ob-sw', -ox, oy - jitter, size, size, 48, 'pillar');
    addObs('ob-se', ox, oy + jitter, size, size, 48, 'pillar');

    if (difficulty !== 'DUSK') {
      addObs('ob-center', 0, 0, 58, 58, 54, 'pillar');
    }
    if (difficulty === 'OBSIDIAN') {
      mirrors.push({
        id: 'm-1',
        x: -ox * flipX,
        y: 0,
        beamAngle: flipX > 0 ? 0 : Math.PI,
        width: 36,
      });
      sentinels.push({
        id: 's-1',
        x: 0,
        y: (oy + 55) * flipY,
        stationary: true,
        sightRange: 175,
        speed: 0,
      });
    }
  } else if (archetype === 'sunken_atrium') {
    const wallW = rng.int(88, 124);
    const gap = rng.int(58, 86);
    addObs('w-n', 0, -gap - 24, wallW, 38, 42, 'wall');
    addObs('w-s', 0, gap + 24, wallW, 38, 42, 'wall');

    const sideX = rng.int(175, Math.min(230, bounds.halfW - 110));
    addObs('p-l', -sideX, rng.int(-45, 45), 52, 92, 44, 'pillar');
    addObs('p-r', sideX, rng.int(-45, 45), 52, 92, 44, 'pillar');

    if (difficulty === 'OBSIDIAN') {
      const rawStops = [-100, -50, 0, 50, 100];
      const stops = rawStops.slice().sort((a, b) => a - b);
      addObs('pl-1', 0, 0, 50, 50, 34, 'plinth', {
        movable: true,
        track: { axis: 'x', min: stops[0], max: stops[stops.length - 1], stops },
      });
      sentinels.push({
        id: 's-1',
        x: (sideX - 65) * flipX,
        y: -gap * 0.4 * flipY,
        stationary: true,
        sightRange: 155,
        speed: 0,
      });
    } else if (difficulty === 'ECLIPSE') {
      addObs('p-extra', rng.int(-40, 40) * 3, rng.pick([-150, 150]), 54, 46, 36, 'pillar');
    }
  } else if (archetype === 'mirrored_gallery') {
    const px = rng.int(165, Math.min(225, bounds.halfW - 135));
    addObs('p-nw', -px, -65, 56, 56, 46, 'pillar');
    addObs('p-se', px, 65, 56, 56, 46, 'pillar');
    addObs('p-mid', 0, 0, 62, 62, 52, 'pillar');
    addObs('p-sw', -px, 140, 54, 54, 38, 'pillar');
    addObs('p-ne', px, -140, 54, 54, 38, 'pillar');

    mirrors.push({
      id: 'm-n',
      x: -px * flipX,
      y: -155 * flipY,
      beamAngle: flipX > 0 ? 0 : Math.PI,
      width: 36,
    });
    if (difficulty === 'OBSIDIAN' || rng.chance(0.55)) {
      mirrors.push({
        id: 'm-s',
        x: px * flipX,
        y: 155 * flipY,
        beamAngle: flipX > 0 ? Math.PI : 0,
        width: 36,
      });
    }

    if (difficulty === 'OBSIDIAN') {
      const stops = [-100, -50, 0, 50, 100];
      addObs('pl-1', -50, 100, 48, 48, 34, 'plinth', {
        movable: true,
        track: { axis: 'x', min: stops[0], max: stops[stops.length - 1], stops },
      });
    }
  } else if (archetype === 'turning_observatory') {
    // Central gnomon + ring of radial astrolabe piers
    addObs('gnomon', 0, 0, 64, 64, 56, 'pillar');
    const count = difficulty === 'DUSK' ? 4 : rng.pick([4, 5, 6]);
    const rx = Math.min(200, bounds.halfW - 140);
    const ry = Math.min(138, bounds.halfH - 92);
    const phase = rng.range(0, Math.PI * 2);
    for (let i = 0; i < count; i++) {
      const a = phase + (i * Math.PI * 2) / count;
      const x = Math.round((cos(a) * rx) / 10) * 10;
      const y = Math.round((sin(a) * ry) / 10) * 10;
      obstacles.push({
        id: `ring-${i}`,
        x,
        y,
        w: 48,
        h: 48,
        height: 40 + (i % 2) * 8,
        kind: 'pillar',
      });
    }
    if (difficulty === 'OBSIDIAN') {
      sentinels.push({
        id: 's-1',
        x: Math.round(cos(phase + Math.PI * 0.5) * 95),
        y: Math.round(sin(phase + Math.PI * 0.5) * 95),
        stationary: true,
        sightRange: 170,
        speed: 0,
      });
    }
  } else if (archetype === 'equinox_vault') {
    // Vault divider with retractable brass barrier controlled by a Sun or Shade plate
    const vaultX = rng.pick([100, 150]);
    const gapHalf = 58;
    const upperH = Math.max(40, bounds.halfH - gapHalf);
    addObs('v-n', vaultX, -gapHalf - upperH * 0.5, 42, upperH, 52, 'wall');
    addObs('v-s', vaultX, gapHalf + upperH * 0.5, 42, upperH, 52, 'wall');
    addObs('bar-vault', vaultX, 0, 28, gapHalf * 2 - 4, 52, 'barrier');

    // Architectural shadow piers in the main court
    addObs('ev-w1', -170, -85, 58, 58, 68, 'pillar');
    addObs('ev-w2', -170, 95, 58, 58, 54, 'pillar');
    addObs('ev-mid', -20, 0, 62, 62, 70, 'pillar');

    if (difficulty === 'OBSIDIAN') {
      sentinels.push({
        id: 'ev-sen',
        x: (-85) * flipX,
        y: 115 * flipY,
        stationary: true,
        sightRange: 165,
        speed: 0,
      });
    }
  } else {
    // false_eclipse: dramatic central monolith + flanking sanctuaries + watch post
    const monoW = rng.pick([58, 66]);
    const monoH = rng.pick([138, 168]);
    addObs('monolith', rng.int(-30, 30), rng.int(-20, 20), monoW, monoH, 54, 'wall');
    addObs('p-nw', -205, -110, 56, 56, 44, 'pillar');
    addObs('p-sw', -205, 115, 56, 56, 42, 'pillar');
    addObs('p-ne', 205, -110, 56, 56, 42, 'pillar');
    addObs('p-se', 205, 115, 56, 56, 44, 'pillar');

    sentinels.push({
      id: 's-1',
      x: 105 * flipX,
      y: -95 * flipY,
      stationary: true,
      sightRange: 180,
      speed: 0,
    });
    if (difficulty === 'OBSIDIAN') {
      const stops = [-100, -50, 0, 50, 100];
      addObs('pl-1', -100, 50, 48, 48, 34, 'plinth', {
        movable: true,
        track: { axis: 'y', min: stops[0], max: stops[stops.length - 1], stops },
      });
      mirrors.push({
        id: 'm-1',
        x: -105 * flipX,
        y: -155 * flipY,
        beamAngle: flipX > 0 ? 0 : Math.PI,
        width: 36,
      });
    }
  }

  // La porte est derrière une barrière, et la barrière obéit au soleil : c'est ce qui rend la rotation
  // nécessaire. Sans elle, on traverse presque toute cour en courant, soleil immobile.
  let inGateRoom: (pt: Vec2) => boolean;
  let barrierId: string;
  if (archetype === 'equinox_vault') {
    const vault = obstacles.find((o) => o.id === 'bar-vault')!;
    inGateRoom = (pt) => Math.sign(vault.x) * (pt.x - vault.x) > 0;
    barrierId = vault.id;
  } else {
    const room = buildGateRoom(rng, bounds);
    obstacles = obstacles.filter((o) => !rectsOverlap(room.keepClear, o, 0)).concat(room.obstacles);
    inGateRoom = room.contains;
    barrierId = room.barrierId;
  }

  // Ensure sentinels & mirrors don't overlap any obstacle
  const cleanMirrors = mirrors.filter((m) => {
    if (Math.abs(m.x) > bounds.halfW - 35 || Math.abs(m.y) > bounds.halfH - 35) return false;
    return !inGateRoom(m) && obstacles.every((o) => !circleOverlapsRect(m.x, m.y, WORLD.MIRROR_RADIUS + 8, o));
  });

  const cleanSentinels = sentinels.filter((s) => {
    if (inGateRoom(s) || Math.abs(s.x) > bounds.halfW - 38 || Math.abs(s.y) > bounds.halfH - 38) return false;
    return (
      obstacles.every((o) => !circleOverlapsRect(s.x, s.y, WORLD.SENTINEL_RADIUS + 8, o)) &&
      cleanMirrors.every((m) => dist(s, m) > WORLD.MIRROR_RADIUS + WORLD.SENTINEL_RADIUS + 12)
    );
  });

  // Collect valid 50px lattice cells inside bounds
  const lattice: Vec2[] = [];
  for (let x = -snap(bounds.halfW - 50); x <= snap(bounds.halfW - 50); x += GRID_STEP) {
    for (let y = -snap(bounds.halfH - 45); y <= snap(bounds.halfH - 45); y += GRID_STEP) {
      const pt = { x, y };
      if (Math.abs(pt.x) > bounds.halfW - 34 || Math.abs(pt.y) > bounds.halfH - 34) continue;
      if (obstacles.some((o) => circleOverlapsRect(pt.x, pt.y, WORLD.PLAYER_RADIUS + 8, o))) continue;
      if (cleanMirrors.some((m) => dist(pt, m) < WORLD.MIRROR_RADIUS + 20)) continue;
      if (cleanSentinels.some((s) => dist(pt, s) < WORLD.SENTINEL_RADIUS + 28)) continue;
      lattice.push(pt);
    }
  }

  // Une dalle et une heure de départ telles que la barrière reste fermée assez loin de chaque côté.
  const lock = pickLock(rng, difficulty, bounds, obstacles, cleanMirrors, lattice.filter((pt) => !inGateRoom(pt)), barrierId);
  if (!lock) return null;
  plates.push(lock.plate);
  const startSunAngle = lock.startSunHour * SUN_STEP_RAD;

  // Pick a shaded starting position from the outer half of the courtyard
  const evalStart = evaluatePlatesAndBarriers(plates, obstacles, startSunAngle, cleanMirrors, bounds);
  const shadedSpots = lattice.filter((pt) => {
    if (inGateRoom(pt) || dist(pt, lock.plate) < 60) return false;
    const light = evaluateLightExposure(pt, startSunAngle, evalStart.activeObstacles, evalStart.mirrors);
    if (light.isLit) return false;
    return cleanSentinels.every((s) => dist(pt, s) > 80);
  });

  // Favor outer starts so routes sweep dramatically across the courtyard
  const outerShaded = shadedSpots.filter((pt) => hypot(pt.x, pt.y) > 150);
  const startPool = outerShaded.length > 0 ? outerShaded : shadedSpots;
  const playerStart = startPool.length > 0 ? rng.pick(startPool) : { x: -bounds.halfW + 60, y: 0 };

  // Pick a distant gate position
  const gateCandidates = lattice
    .filter((pt) => inGateRoom(pt) && dist(pt, playerStart) >= Math.min(340, bounds.halfW * 0.95))
    .filter((pt) => obstacles.every((o) => !circleOverlapsRect(pt.x, pt.y, WORLD.GATE_RADIUS - 2, o)))
    .sort((a, b) => dist(b, playerStart) - dist(a, playerStart));
  if (gateCandidates.length === 0) return null;
  const gate = rng.pick(gateCandidates.slice(0, 10));

  // Place required Astral Chimes (1 for DUSK, 2 for ECLIPSE, 2–3 for OBSIDIAN)
  const chimeCount =
    difficulty === 'DUSK' ? 1 : difficulty === 'ECLIPSE' ? 2 : rng.pick([2, 3]);
  const collectibles: CollectibleDef[] = [];
  const remaining = rng.shuffle(
    lattice.filter((pt) => dist(pt, playerStart) > 130 && dist(pt, gate) > 110 && dist(pt, lock.plate) > 60),
  );

  for (const pt of remaining) {
    if (collectibles.length >= chimeCount) break;
    if (collectibles.some((c) => dist(c, pt) < 135)) continue;
    collectibles.push({
      id: `arch-c${collectibles.length + 1}`,
      x: pt.x,
      y: pt.y,
      kind: 'chime',
    });
  }

  // Place 1–2 optional Star Motes
  const starCount = difficulty === 'DUSK' ? 1 : 2;
  let starsPlaced = 0;
  for (const pt of remaining) {
    if (starsPlaced >= starCount) break;
    if (collectibles.some((c) => dist(c, pt) < 105)) continue;
    collectibles.push({
      id: `arch-m${starsPlaced + 1}`,
      x: pt.x,
      y: pt.y,
      kind: 'star',
    });
    starsPlaced++;
  }

  return {
    bounds,
    obstacles,
    mirrors: cleanMirrors,
    plates,
    sentinels: cleanSentinels,
    playerStart,
    gate,
    collectibles,
    startSunAngle,
    archetype,
  };
}

/**
 * Validates raw geometric integrity before invoking the solver.
 */
function validateGeometry(cand: CandidateLayout): RejectionReason | null {
  const { bounds, obstacles, mirrors, sentinels, playerStart, gate, collectibles, startSunAngle } = cand;

  // Check obstacles strictly inside bounds & non-overlapping
  for (let i = 0; i < obstacles.length; i++) {
    const a = obstacles[i];
    if (
      Math.abs(a.x) + a.w * 0.5 > bounds.halfW + 1 ||
      Math.abs(a.y) + a.h * 0.5 > bounds.halfH + 1
    ) {
      return 'out_of_bounds';
    }
    for (let j = i + 1; j < obstacles.length; j++) {
      if (rectsOverlap(a, obstacles[j], 2)) return 'geometry_overlap';
    }
  }

  // Player start & gate must stay inside bounds and clear of obstacles
  if (
    Math.abs(playerStart.x) > bounds.halfW - 24 ||
    Math.abs(playerStart.y) > bounds.halfH - 24 ||
    Math.abs(gate.x) > bounds.halfW - 28 ||
    Math.abs(gate.y) > bounds.halfH - 28
  ) {
    return 'out_of_bounds';
  }

  for (const o of obstacles) {
    if (circleOverlapsRect(playerStart.x, playerStart.y, WORLD.PLAYER_RADIUS + 2, o)) {
      return 'geometry_overlap';
    }
    if (circleOverlapsRect(gate.x, gate.y, WORLD.GATE_RADIUS - 2, o)) {
      return 'geometry_overlap';
    }
  }

  // Must have at least 1 chime
  if (collectibles.filter((c) => c.kind === 'chime').length < 1) {
    return 'geometry_overlap';
  }

  // Start position MUST be safely shaded!
  const evalRes = evaluatePlatesAndBarriers(cand.plates, obstacles, startSunAngle, mirrors, bounds);
  const startLight = evaluateLightExposure(playerStart, startSunAngle, evalRes.activeObstacles, evalRes.mirrors);
  if (startLight.isLit) return 'start_lit';

  // Ensure no active sentinel spawns directly on top of player
  for (const s of sentinels) {
    if (dist(s, playerStart) < WORLD.PLAYER_RADIUS + WORLD.SENTINEL_RADIUS + 18) {
      return 'geometry_overlap';
    }
  }

  return null;
}

/**
 * Checks whether a solved candidate matches the requested difficulty family meaningfully
 * (prevents trivial Obsidian rooms or brutally exhausting Dusk rooms).
 */
function matchesDifficultyTarget(
  difficulty: DifficultyFamily,
  score: number,
  minSteps: number,
): RejectionReason | null {
  if (difficulty === 'DUSK') {
    if (minSteps < 7) return 'too_trivial';
    if (score > 54) return 'difficulty_mismatch';
    return null;
  }
  if (difficulty === 'ECLIPSE') {
    if (minSteps < 10) return 'too_trivial';
    if (score < 26 || score > 76) return 'difficulty_mismatch';
    return null;
  }
  // OBSIDIAN
  if (minSteps < 11) return 'too_trivial';
  return null;
}

/**
 * Main deterministic procedural generation pipeline:
 * Seed Init -> Archetype Selection -> Architectural Composition -> Placement ->
 * Geometric Validation -> A* Solver Proof -> Witness Replay Verification ->
 * Difficulty Gating -> Bounded Retry -> Final LevelDef.
 */
export function generateCourtyard(options: GenerationOptions): GeneratedCourtyard {
  const startTs = performance.now();
  const seed = options.seed ? normalizeSeed(options.seed) : createFreshSeed(options.difficulty);
  const difficulty = options.difficulty;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const maxSolverStates = options.maxSolverStates ?? DEFAULT_MAX_STATES;

  const rootRng = new SeededRng(`${seed}::${difficulty}`);
  const archetypePool =
    difficulty === 'DUSK'
      ? DUSK_ARCHETYPES
      : difficulty === 'ECLIPSE'
        ? ECLIPSE_ARCHETYPES
        : OBSIDIAN_ARCHETYPES;

  const rejectedReasons: Partial<Record<RejectionReason, number>> = {};
  let totalStatesExplored = 0;

  // Keep best verified fallback in case strict difficulty match never hits within budget
  // (never returns an unverified or unsolvable level!)
  let bestFallback: {
    cand: CandidateLayout;
    witness: ReturnType<typeof solveLevel>;
    assessment: ReturnType<typeof assessDifficulty>;
    attempt: number;
    turnDeg: number;
  } | null = null;

  const recordReject = (reason: RejectionReason) => {
    rejectedReasons[reason] = (rejectedReasons[reason] ?? 0) + 1;
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const attemptRng = rootRng.derive(`attempt:${attempt}`);
    const archetype = options.archetype ?? attemptRng.pick(archetypePool);
    const cand = constructCandidate(attemptRng.derive('layout'), difficulty, archetype, attempt);

    if (!cand) {
      recordReject('no_turn_needed');
      continue;
    }

    const geomErr = validateGeometry(cand);
    if (geomErr) {
      recordReject(geomErr);
      continue;
    }

    const tempLevel = buildLevelDef(cand, difficulty, attemptRng);
    // Prouvé avant même de chercher une solution : sous cet angle, la porte ne s'ouvre pas.
    const turnDeg = minTurnDeg(tempLevel);
    if (turnDeg < MIN_TURN_DEG[difficulty] || turnDeg === Infinity) {
      recordReject('no_turn_needed');
      continue;
    }
    const witness = solveLevel(tempLevel, maxSolverStates);
    totalStatesExplored += witness.statesExplored;

    if (!witness.solved) {
      recordReject(witness.hitLimit ? 'solver_limit' : 'unsolvable');
      continue;
    }

    if (!witness.replayVerified) {
      recordReject('replay_failed');
      continue;
    }

    const assessment = assessDifficulty(tempLevel, witness);

    // Track highest-fit verified fallback
    if (!bestFallback || Math.abs(assessment.score - targetScoreFor(difficulty)) < Math.abs(bestFallback.assessment.score - targetScoreFor(difficulty))) {
      bestFallback = { cand, witness, assessment, attempt, turnDeg };
    }

    const diffReject = matchesDifficultyTarget(
      difficulty,
      assessment.score,
      witness.totalSteps,
    );
    if (diffReject) {
      recordReject(diffReject);
      continue;
    }

    const finalLevel = finalizeLevelDef(tempLevel, seed, difficulty, archetype, witness, assessment);
    return {
      level: finalLevel,
      seed,
      difficulty,
      archetype,
      witness,
      assessment,
      attempts: attempt,
      rejectedReasons,
      totalGenerationMs: performance.now() - startTs,
      totalStatesExplored,
      minTurnDeg: turnDeg,
    };
  }

  // If strict difficulty target wasn't hit within maxAttempts, return our best
  // solver-proven & witness-verified courtyard — NEVER an unverified level!
  if (bestFallback) {
    const attemptRng = rootRng.derive(`attempt:${bestFallback.attempt}`);
    const tempLevel = buildLevelDef(bestFallback.cand, difficulty, attemptRng);
    const finalLevel = finalizeLevelDef(
      tempLevel,
      seed,
      difficulty,
      bestFallback.cand.archetype,
      bestFallback.witness,
      bestFallback.assessment,
    );
    return {
      level: finalLevel,
      seed,
      difficulty,
      archetype: bestFallback.cand.archetype,
      witness: bestFallback.witness,
      assessment: bestFallback.assessment,
      attempts: maxAttempts,
      rejectedReasons,
      totalGenerationMs: performance.now() - startTs,
      totalStatesExplored,
      minTurnDeg: bestFallback.turnDeg,
    };
  }

  throw new Error(
    `Could not generate a verified ${difficulty} courtyard for seed ${seed} within ${maxAttempts} attempts.`,
  );
}

function targetScoreFor(difficulty: DifficultyFamily): number {
  if (difficulty === 'DUSK') return 26;
  if (difficulty === 'ECLIPSE') return 46;
  return 68;
}

function buildLevelDef(
  cand: CandidateLayout,
  difficulty: DifficultyFamily,
  rng: SeededRng,
): LevelDef {
  const title = `court.${cand.archetype}.${rng.int(0, TITLES_PER_COURT - 1)}`;
  return {
    id: 900,
    roman: difficulty === 'DUSK' ? 'D' : difficulty === 'ECLIPSE' ? 'E' : 'O',
    title,
    subtitle: `archetype.${cand.archetype}`,
    startSunAngle: cand.startSunAngle,
    allowSunRotate: true,
    parTime: 30,
    parTurns: 8,
    playerStart: cand.playerStart,
    gate: cand.gate,
    obstacles: cand.obstacles,
    mirrors: cand.mirrors,
    plates: cand.plates.length > 0 ? cand.plates : undefined,
    sentinels: cand.sentinels,
    collectibles: cand.collectibles,
    hints: [],
    bounds: cand.bounds,
  };
}

function finalizeLevelDef(
  base: LevelDef,
  seed: string,
  difficulty: DifficultyFamily,
  archetype: ArchetypeId,
  witness: ReturnType<typeof solveLevel>,
  assessment: ReturnType<typeof assessDifficulty>,
): LevelDef {
  const parTime = Math.max(
    14,
    Math.round(witness.moveSteps * 0.55 + witness.sunRotations * 1.15 + witness.plinthPushes * 1.6 + 8),
  );
  const sunTurnBudget =
    difficulty === 'OBSIDIAN' && witness.sunRotations > 0
      ? Math.max(8, witness.sunRotations + 6)
      : undefined;
  return {
    ...base,
    parTime,
    sunTurnBudget,
    parTurns: Math.max(3, witness.sunRotations + 3),
    architectMeta: {
      seed,
      difficulty,
      archetype,
      score: assessment.score,
      minSteps: witness.totalSteps,
      minSunTurns: witness.sunRotations,
      peakHeat: witness.peakHeat,
      statesExplored: witness.statesExplored,
      witnessVerified: witness.replayVerified,
      reasons: assessment.reasons,
      witnessActions: witness.actions.map((a) => ({
        kind: a.kind,
        dx: a.dx,
        dy: a.dy,
        sunDir: a.sunDir,
        toX: a.toX,
        toY: a.toY,
        sunAngle: a.sunAngle,
      })),
    },
  };
}
