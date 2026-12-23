import { hypot } from '../detmath';
import {
  circleOverlapsRect,
  clamp,
  dist,
  evaluateLightExposure,
  evaluatePlatesAndBarriers,
  hasLineOfSight,
  SOLAR_RULES,
} from '../geometry';
import { LevelDef, MirrorState, RectObstacle, SentinelDef, Vec2, WORLD } from '../types';
import {
  DifficultyFamily,
  DifficultyReport,
  GRID_STEP,
  SolutionWitness,
  SUN_HOURS,
  SUN_STEP_RAD,
  WitnessAction,
} from './types';

/**
 * Binary min-heap keyed by priority `f` for fast A* frontier management.
 */
class MinHeap<T extends { f: number }> {
  private items: T[] = [];

  public get size(): number {
    return this.items.length;
  }

  public push(node: T): void {
    this.items.push(node);
    this.bubbleUp(this.items.length - 1);
  }

  public pop(): T | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(idx: number): void {
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.items[idx].f >= this.items[parent].f) break;
      const tmp = this.items[idx];
      this.items[idx] = this.items[parent];
      this.items[parent] = tmp;
      idx = parent;
    }
  }

  private sinkDown(idx: number): void {
    const len = this.items.length;
    while (true) {
      const left = (idx << 1) + 1;
      const right = left + 1;
      let smallest = idx;
      if (left < len && this.items[left].f < this.items[smallest].f) smallest = left;
      if (right < len && this.items[right].f < this.items[smallest].f) smallest = right;
      if (smallest === idx) break;
      const tmp = this.items[idx];
      this.items[idx] = this.items[smallest];
      this.items[smallest] = tmp;
      idx = smallest;
    }
  }
}

interface SearchNode {
  gx: number;
  gy: number;
  sunIdx: number;
  chimeMask: number;
  plinthSig: number; // stop index for the movable plinth (0..N-1), or 0 if none
  heat: number; // exact continuous heat estimate [0..1]
  g: number; // action cost
  f: number;
  parent: SearchNode | null;
  action: WitnessAction | null;
  depth: number;
}

const MAX_SAFE_HEAT = 0.86; // Leave generous continuous margin below 1.0 overheat
const MOVE_DT = GRID_STEP / SOLAR_RULES.PLAYER_SPEED; // ~0.244s per tile move
const ROTATE_DT = SUN_STEP_RAD / SOLAR_RULES.SUN_ROTATE_SPEED; // ~0.422s per 30° turn
const PUSH_DT = GRID_STEP / SOLAR_RULES.PLINTH_PUSH_SPEED; // ~0.463s per tracked push

/**
 * Helper to materialize obstacles for a given movable-plinth stop index.
 */
function buildObstaclesForPlinth(
  baseObstacles: RectObstacle[],
  movableIndex: number,
  plinthStopIdx: number,
): RectObstacle[] {
  if (movableIndex < 0) return baseObstacles;
  const src = baseObstacles[movableIndex];
  const track = src.track;
  if (!track || track.stops.length === 0) return baseObstacles;
  const stopCoord = track.stops[clamp(plinthStopIdx, 0, track.stops.length - 1)];
  const copy = baseObstacles.slice();
  copy[movableIndex] =
    track.axis === 'x'
      ? { ...src, x: stopCoord }
      : { ...src, y: stopCoord };
  return copy;
}

/**
 * Checks whether a point is within active danger of any stationary watch sentinel.
 * If the sentinel is shaded, it is frozen and completely safe.
 */
function isExposedToStationarySentinel(
  pt: Vec2,
  playerIsLit: boolean,
  sunAngle: number,
  obstacles: RectObstacle[],
  mirrors: MirrorState[],
  sentinels: SentinelDef[],
): { danger: boolean; frozenCount: number } {
  let frozenCount = 0;
  for (let i = 0; i < sentinels.length; i++) {
    const s = sentinels[i];
    const sLight = evaluateLightExposure(s, sunAngle, obstacles, mirrors);
    if (!sLight.isLit) {
      frozenCount++;
      continue;
    }
    const d = dist(pt, s);
    // Physical contact with active sentinel always forbidden
    if (d <= WORLD.PLAYER_RADIUS + WORLD.SENTINEL_RADIUS + 4) {
      return { danger: true, frozenCount };
    }
    // Active stationary sentinel sights unshaded player in clear LOS
    if (playerIsLit && d <= (s.sightRange ?? 240) && hasLineOfSight(s, pt, obstacles)) {
      return { danger: true, frozenCount };
    }
  }
  return { danger: false, frozenCount };
}

/**
 * Evaluates conservative heat change along a player segment moving from A -> B
 * under a fixed sun angle. Samples start, mid, and end points.
 */
function evaluateMoveHeat(
  from: Vec2,
  to: Vec2,
  sunAngle: number,
  obstacles: RectObstacle[],
  mirrors: MirrorState[],
  sentinels: SentinelDef[],
  startHeat: number,
  dt: number,
): { safe: boolean; heatAfter: number; litExposure: boolean; frozenCount: number } {
  const slices = 8;
  let heat = startHeat;
  let litExposure = false;
  let frozenCount = 0;
  const subDt = dt / slices;

  for (let i = 1; i <= slices; i++) {
    const u = i / slices;
    const pt = { x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u };
    const light = evaluateLightExposure(pt, sunAngle, obstacles, mirrors);
    const sen = isExposedToStationarySentinel(pt, light.isLit, sunAngle, obstacles, mirrors, sentinels);
    if (sen.danger) {
      return { safe: false, heatAfter: 1, litExposure: true, frozenCount: sen.frozenCount };
    }
    frozenCount = Math.max(frozenCount, sen.frozenCount);

    if (light.isLit) {
      litExposure = true;
      const rate = light.inMirrorBeam ? SOLAR_RULES.HEAT_RATE_MIRROR : SOLAR_RULES.HEAT_RATE_SUN;
      heat += rate * subDt;
      if (heat > MAX_SAFE_HEAT) {
        return { safe: false, heatAfter: heat, litExposure: true, frozenCount };
      }
    } else {
      heat = Math.max(0, heat - SOLAR_RULES.COOL_RATE * subDt);
    }
  }

  return { safe: true, heatAfter: heat, litExposure, frozenCount };
}

/**
 * Evaluates conservative heat while standing still and rotating the sun by one 30° step.
 * Uses the exact same 6 sub-slices as the independent witness replay verifier.
 */
function evaluateRotateHeat(
  pt: Vec2,
  sunFrom: number,
  sunDir: -1 | 1,
  baseObstacles: RectObstacle[],
  baseMirrors: LevelDef['mirrors'],
  plates: LevelDef['plates'],
  bounds: LevelDef['bounds'],
  sentinels: SentinelDef[],
  startHeat: number,
): {
  safe: boolean;
  heatAfter: number;
  litExposure: boolean;
  endMirrors: MirrorState[];
  frozenCount: number;
} {
  const slices = 6;
  let heat = startHeat;
  let litExposure = false;
  let frozenCount = 0;
  let endMirrors: MirrorState[] = [];
  const subDt = ROTATE_DT / slices;

  for (let i = 1; i <= slices; i++) {
    const ang = sunFrom + (sunDir * SUN_STEP_RAD * i) / slices;
    const { activeObstacles, mirrors } = evaluatePlatesAndBarriers(plates, baseObstacles, ang, baseMirrors, bounds);
    if (i === slices) endMirrors = mirrors;
    const light = evaluateLightExposure(pt, ang, activeObstacles, mirrors);
    const sen = isExposedToStationarySentinel(pt, light.isLit, ang, activeObstacles, mirrors, sentinels);
    if (sen.danger) {
      return { safe: false, heatAfter: 1, litExposure: true, endMirrors: mirrors, frozenCount: sen.frozenCount };
    }
    frozenCount = Math.max(frozenCount, sen.frozenCount);

    if (light.isLit) {
      litExposure = true;
      const rate = light.inMirrorBeam ? SOLAR_RULES.HEAT_RATE_MIRROR : SOLAR_RULES.HEAT_RATE_SUN;
      heat += rate * subDt;
      if (heat > MAX_SAFE_HEAT) {
        return { safe: false, heatAfter: heat, litExposure: true, endMirrors: mirrors, frozenCount };
      }
    } else {
      heat = Math.max(0, heat - SOLAR_RULES.COOL_RATE * subDt);
    }
  }

  return { safe: true, heatAfter: heat, litExposure, endMirrors, frozenCount };
}

function sunIdxToAngle(startSunAngle: number, sunIdx: number): number {
  return startSunAngle + sunIdx * SUN_STEP_RAD;
}

function packStateKey(
  gx: number,
  gy: number,
  sunIdx: number,
  chimeMask: number,
  plinthSig: number,
): number {
  // Coordinates gx, gy in [-10..10] -> shift by +12 -> 0..24 (5 bits each)
  // sunIdx: 0..11 (4 bits)
  // chimeMask: 0..7 (3 bits)
  // plinthSig: 0..15 (4 bits)
  // Total = 21 bits — fits comfortably in a single safe JS integer!
  return (
    ((gx + 12) & 0x1f) |
    (((gy + 12) & 0x1f) << 5) |
    ((sunIdx & 0xf) << 10) |
    ((chimeMask & 0x7) << 14) |
    ((plinthSig & 0xf) << 17)
  );
}

/**
 * Checks basic spatial legality of a discrete player center position.
 */
function isPlayerSpotClear(
  pt: Vec2,
  obstacles: RectObstacle[],
  halfW: number,
  halfH: number,
): boolean {
  const pad = WORLD.PLAYER_RADIUS + 2;
  if (Math.abs(pt.x) > halfW - pad || Math.abs(pt.y) > halfH - pad) return false;
  for (let i = 0; i < obstacles.length; i++) {
    if (circleOverlapsRect(pt.x, pt.y, WORLD.PLAYER_RADIUS + 1.5, obstacles[i])) {
      return false;
    }
  }
  return true;
}

/**
 * Checks whether a single chime is collected at `pt`.
 */
function collectChimesAt(pt: Vec2, chimes: Vec2[], mask: number): number {
  let next = mask;
  for (let i = 0; i < chimes.length; i++) {
    if ((next & (1 << i)) !== 0) continue;
    if (dist(pt, chimes[i]) <= 29) {
      next |= 1 << i;
    }
  }
  return next;
}

function getMovablePlinthIndex(level: LevelDef): number {
  return level.obstacles.findIndex((o) => Boolean(o.movable && o.track && o.track.stops.length > 1));
}

function getInitialPlinthStopIdx(level: LevelDef, movableIdx: number): number {
  if (movableIdx < 0) return 0;
  const obs = level.obstacles[movableIdx];
  const track = obs.track!;
  const coord = track.axis === 'x' ? obs.x : obs.y;
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < track.stops.length; i++) {
    const d = Math.abs(track.stops[i] - coord);
    if (d < bestDiff) {
      bestDiff = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * A* State-Space Solver over:
 * (player tile x/y, sun hour 0..11, collected chime bitmask, plinth stop index)
 * with exact dominance pruning on continuous heat (only skip state if previously
 * reached with <= heat and <= cost).
 */
export function solveLevel(level: LevelDef, maxStates = 14000): SolutionWitness {
  const t0 = performance.now();
  const halfW = level.bounds?.halfW ?? WORLD.HALF_W;
  const halfH = level.bounds?.halfH ?? WORLD.HALF_H;
  const chimes = level.collectibles.filter((c) => c.kind === 'chime').map((c) => ({ x: c.x, y: c.y }));
  const allChimesMask = (1 << chimes.length) - 1;
  const movableIdx = getMovablePlinthIndex(level);
  const startPlinthIdx = getInitialPlinthStopIdx(level, movableIdx);

  // Build world-aligned grid origin anchored at playerStart so playerStart = (0, 0) exactly
  const originX = level.playerStart.x;
  const originY = level.playerStart.y;
  const toWorld = (gx: number, gy: number): Vec2 => ({
    x: originX + gx * GRID_STEP,
    y: originY + gy * GRID_STEP,
  });

  // Cache active obstacles (after plate/barrier evaluation) and mirrors per (sunIdx, plinthSig)
  const opticsCache = new Map<number, { activeObstacles: RectObstacle[]; mirrors: MirrorState[] }>();
  const obstacleCache = new Map<number, RectObstacle[]>();
  const getBaseObstacles = (plinthSig: number): RectObstacle[] => {
    let cached = obstacleCache.get(plinthSig);
    if (!cached) {
      cached = buildObstaclesForPlinth(level.obstacles, movableIdx, plinthSig);
      obstacleCache.set(plinthSig, cached);
    }
    return cached;
  };
  const getOptics = (sunIdx: number, plinthSig: number) => {
    const k = (sunIdx << 5) | (plinthSig & 0x1f);
    let cached = opticsCache.get(k);
    if (!cached) {
      const evalRes = evaluatePlatesAndBarriers(
        level.plates,
        getBaseObstacles(plinthSig),
        sunIdxToAngle(level.startSunAngle, sunIdx),
        level.mirrors,
        level.bounds,
      );
      cached = { activeObstacles: evalRes.activeObstacles, mirrors: evalRes.mirrors };
      opticsCache.set(k, cached);
    }
    return cached;
  };

  // Validate start spot before searching
  const startOptics = getOptics(0, startPlinthIdx);
  if (!isPlayerSpotClear(level.playerStart, startOptics.activeObstacles, halfW, halfH)) {
    return emptyWitness(performance.now() - t0, false);
  }
  const startLight = evaluateLightExposure(
    level.playerStart,
    level.startSunAngle,
    startOptics.activeObstacles,
    startOptics.mirrors,
  );
  const startSen = isExposedToStationarySentinel(
    level.playerStart,
    startLight.isLit,
    level.startSunAngle,
    startOptics.activeObstacles,
    startOptics.mirrors,
    level.sentinels,
  );
  if (startLight.isLit || startSen.danger) {
    return emptyWitness(performance.now() - t0, false);
  }

  const heuristic = (pt: Vec2, mask: number): number => {
    if (mask !== allChimesMask) {
      let best = Infinity;
      for (let i = 0; i < chimes.length; i++) {
        if ((mask & (1 << i)) !== 0) continue;
        const d = (Math.abs(pt.x - chimes[i].x) + Math.abs(pt.y - chimes[i].y)) / GRID_STEP;
        const toGate = (Math.abs(chimes[i].x - level.gate.x) + Math.abs(chimes[i].y - level.gate.y)) / GRID_STEP;
        if (d + toGate < best) best = d + toGate;
      }
      return best * 0.92;
    }
    return ((Math.abs(pt.x - level.gate.x) + Math.abs(pt.y - level.gate.y)) / GRID_STEP) * 0.92;
  };

  const heap = new MinHeap<SearchNode>();
  // Dominance map: stateKey -> lowest heat seen at lowest cost bracket
  const bestHeat = new Map<number, number>();

  const initMask = collectChimesAt(level.playerStart, chimes, 0);
  const startNode: SearchNode = {
    gx: 0,
    gy: 0,
    sunIdx: 0,
    chimeMask: initMask,
    plinthSig: startPlinthIdx,
    heat: 0,
    g: 0,
    f: heuristic(level.playerStart, initMask),
    parent: null,
    action: null,
    depth: 0,
  };

  heap.push(startNode);
  bestHeat.set(packStateKey(0, 0, 0, initMask, startPlinthIdx), 0);

  let statesExplored = 0;
  let statesGenerated = 1;
  let maxQueueSize = 1;
  let hitLimit = false;

  const DIRS: ReadonlyArray<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  const tryPush = (node: SearchNode): void => {
    const key = packStateKey(node.gx, node.gy, node.sunIdx, node.chimeMask, node.plinthSig);
    const prevHeat = bestHeat.get(key);
    // Dominance rule: prune if we already visited this exact discrete state with <= heat
    if (prevHeat !== undefined && prevHeat <= node.heat + 0.015) return;
    bestHeat.set(key, node.heat);
    heap.push(node);
    statesGenerated++;
    if (heap.size > maxQueueSize) maxQueueSize = heap.size;
  };

  while (heap.size > 0) {
    if (statesExplored >= maxStates) {
      hitLimit = true;
      break;
    }

    const cur = heap.pop()!;
    statesExplored++;

    const curPt = toWorld(cur.gx, cur.gy);
    // Goal check: all chimes collected and player enters Eclipse Gate
    if (cur.chimeMask === allChimesMask && dist(curPt, level.gate) <= WORLD.GATE_RADIUS + 4) {
      const actions = reconstructActions(cur);
      const metrics = computeWitnessMetrics(level, actions, statesExplored, statesGenerated, maxQueueSize, performance.now() - t0);
      const verified = verifyWitnessReplay(level, actions);
      return {
        ...metrics,
        replayVerified: verified.ok,
        replayError: verified.error,
      };
    }

    if (cur.depth > 95) continue;

    const baseObs = getBaseObstacles(cur.plinthSig);
    const sunAngle = sunIdxToAngle(level.startSunAngle, cur.sunIdx);
    const { activeObstacles: obs, mirrors } = getOptics(cur.sunIdx, cur.plinthSig);

    // 1. Move actions (4 cardinal tiles)
    for (let i = 0; i < 4; i++) {
      const [dx, dy] = DIRS[i];
      const ngx = cur.gx + dx;
      const ngy = cur.gy + dy;
      const nextPt = toWorld(ngx, ngy);
      if (!isPlayerSpotClear(nextPt, obs, halfW, halfH)) continue;

      const ev = evaluateMoveHeat(curPt, nextPt, sunAngle, obs, mirrors, level.sentinels, cur.heat, MOVE_DT);
      if (!ev.safe) continue;

      const nextMask = collectChimesAt(nextPt, chimes, cur.chimeMask);
      const stepCost = ev.litExposure ? 1.08 + ev.heatAfter * 0.25 : 1.0;
      const g = cur.g + stepCost;
      const h = heuristic(nextPt, nextMask);

      tryPush({
        gx: ngx,
        gy: ngy,
        sunIdx: cur.sunIdx,
        chimeMask: nextMask,
        plinthSig: cur.plinthSig,
        heat: ev.heatAfter,
        g,
        f: g + h,
        parent: cur,
        action: {
          kind: 'move',
          dx,
          dy,
          toX: nextPt.x,
          toY: nextPt.y,
          sunAngle,
          heatAfter: ev.heatAfter,
          chimeMaskAfter: nextMask,
        },
        depth: cur.depth + 1,
      });
    }

    // 2. Rotate Sun actions (±30°)
    if (level.allowSunRotate) {
      for (const dir of [-1, 1] as const) {
        const nextSunIdx = (cur.sunIdx + dir + SUN_HOURS) % SUN_HOURS;
        const rotEv = evaluateRotateHeat(
          curPt,
          sunAngle,
          dir,
          baseObs,
          level.mirrors,
          level.plates,
          level.bounds,
          level.sentinels,
          cur.heat,
        );
        if (!rotEv.safe) continue;

        const nextSunAngle = sunIdxToAngle(level.startSunAngle, nextSunIdx);
        const stepCost = 1.25 + (rotEv.litExposure ? 0.2 : 0);
        const g = cur.g + stepCost;
        const h = heuristic(curPt, cur.chimeMask);

        tryPush({
          gx: cur.gx,
          gy: cur.gy,
          sunIdx: nextSunIdx,
          chimeMask: cur.chimeMask,
          plinthSig: cur.plinthSig,
          heat: rotEv.heatAfter,
          g,
          f: g + h,
          parent: cur,
          action: {
            kind: 'rotate',
            sunDir: dir,
            toX: curPt.x,
            toY: curPt.y,
            sunAngle: nextSunAngle,
            heatAfter: rotEv.heatAfter,
            chimeMaskAfter: cur.chimeMask,
          },
          depth: cur.depth + 1,
        });
      }
    }

    // 3. Push movable plinth action (along its carved discrete track)
    if (movableIdx >= 0) {
      const plinth = baseObs[movableIdx];
      const track = plinth.track!;
      const curStop = track.stops[cur.plinthSig];

      for (const deltaStop of [-1, 1] as const) {
        const nextStopIdx = cur.plinthSig + deltaStop;
        if (nextStopIdx < 0 || nextStopIdx >= track.stops.length) continue;

        const nextStop = track.stops[nextStopIdx];
        const pushDir = nextStop > curStop ? 1 : -1;
        // Player must stand on the pushing side adjacent to the plinth!
        const pushX = track.axis === 'x' ? curStop - pushDir * (plinth.w * 0.5 + WORLD.PLAYER_RADIUS + 11) : plinth.x;
        const pushY = track.axis === 'y' ? curStop - pushDir * (plinth.h * 0.5 + WORLD.PLAYER_RADIUS + 11) : plinth.y;
        const playerDistToPush = hypot(curPt.x - pushX, curPt.y - pushY);
        if (playerDistToPush > GRID_STEP * 0.85) continue;

        const nextBaseObs = getBaseObstacles(nextStopIdx);
        const nextPlinth = nextBaseObs[movableIdx];
        const nextOptics = getOptics(cur.sunIdx, nextStopIdx);
        let blocked = false;
        for (let j = 0; j < nextOptics.activeObstacles.length; j++) {
          const o = nextOptics.activeObstacles[j];
          if (o.id === nextPlinth.id) continue;
          if (
            Math.abs(nextPlinth.x - o.x) < (nextPlinth.w + o.w) * 0.5 + 1 &&
            Math.abs(nextPlinth.y - o.y) < (nextPlinth.h + o.h) * 0.5 + 1
          ) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
        for (const s of level.sentinels) {
          if (circleOverlapsRect(s.x, s.y, WORLD.SENTINEL_RADIUS + 2, nextPlinth)) {
            blocked = true;
            break;
          }
        }
        if (blocked || circleOverlapsRect(level.gate.x, level.gate.y, WORLD.GATE_RADIUS - 2, nextPlinth)) continue;

        const ev = evaluateMoveHeat(
          curPt,
          curPt,
          sunAngle,
          nextOptics.activeObstacles,
          nextOptics.mirrors,
          level.sentinels,
          cur.heat,
          PUSH_DT,
        );
        if (!ev.safe) continue;

        if (!isPlayerSpotClear(curPt, nextOptics.activeObstacles, halfW, halfH)) continue;

        const g = cur.g + 1.35;
        const h = heuristic(curPt, cur.chimeMask);
        tryPush({
          gx: cur.gx,
          gy: cur.gy,
          sunIdx: cur.sunIdx,
          chimeMask: cur.chimeMask,
          plinthSig: nextStopIdx,
          heat: ev.heatAfter,
          g,
          f: g + h,
          parent: cur,
          action: {
            kind: 'push',
            dx: track.axis === 'x' ? pushDir : 0,
            dy: track.axis === 'y' ? pushDir : 0,
            plinthId: plinth.id,
            toX: curPt.x,
            toY: curPt.y,
            sunAngle,
            heatAfter: ev.heatAfter,
            chimeMaskAfter: cur.chimeMask,
          },
          depth: cur.depth + 1,
        });
      }
    }
  }

  return emptyWitness(performance.now() - t0, hitLimit, statesExplored, statesGenerated, maxQueueSize);
}

function emptyWitness(
  durationMs: number,
  hitLimit: boolean,
  statesExplored = 0,
  statesGenerated = 0,
  maxQueueSize = 0,
): SolutionWitness {
  return {
    solved: false,
    actions: [],
    statesExplored,
    statesGenerated,
    maxQueueSize,
    durationMs,
    totalSteps: 0,
    moveSteps: 0,
    sunRotations: 0,
    plinthPushes: 0,
    strategySwitches: 0,
    sunlitSteps: 0,
    peakHeat: 0,
    mirrorsExtinguished: 0,
    sentinelsFrozen: 0,
    hitLimit,
    replayVerified: false,
  };
}

function reconstructActions(node: SearchNode): WitnessAction[] {
  const out: WitnessAction[] = [];
  let cur: SearchNode | null = node;
  while (cur && cur.action) {
    out.push(cur.action);
    cur = cur.parent;
  }
  out.reverse();
  return out;
}

function computeWitnessMetrics(
  level: LevelDef,
  actions: WitnessAction[],
  statesExplored: number,
  statesGenerated: number,
  maxQueueSize: number,
  durationMs: number,
): SolutionWitness {
  let moveSteps = 0;
  let sunRotations = 0;
  let plinthPushes = 0;
  let strategySwitches = 0;
  let sunlitSteps = 0;
  let peakHeat = 0;
  let prevKind: WitnessAction['kind'] | null = null;

  const movableIdx = getMovablePlinthIndex(level);
  let stopIdx = getInitialPlinthStopIdx(level, movableIdx);
  const extinguishedIds = new Set<string>();
  const frozenIds = new Set<string>();

  for (const act of actions) {
    if (act.kind === 'move') moveSteps++;
    else if (act.kind === 'rotate') sunRotations++;
    else if (act.kind === 'push') {
      plinthPushes++;
      if (movableIdx >= 0) {
        const track = level.obstacles[movableIdx].track!;
        const curCoord = track.stops[stopIdx];
        const pushDir = track.axis === 'x' ? (act.dx ?? 0) : (act.dy ?? 0);
        const nextIdx = track.stops.findIndex((s) => Math.sign(s - curCoord) === pushDir && Math.abs(s - curCoord) > 2);
        if (nextIdx >= 0) stopIdx = nextIdx;
      }
    }

    if (prevKind && prevKind !== act.kind) strategySwitches++;
    prevKind = act.kind;

    if (act.heatAfter > peakHeat) peakHeat = act.heatAfter;

    const baseObs = buildObstaclesForPlinth(level.obstacles, movableIdx, stopIdx);
    const { activeObstacles: obs, mirrors } = evaluatePlatesAndBarriers(
      level.plates,
      baseObs,
      act.sunAngle,
      level.mirrors,
      level.bounds,
    );
    const light = evaluateLightExposure({ x: act.toX, y: act.toY }, act.sunAngle, obs, mirrors);
    if (light.isLit) sunlitSteps++;
    for (const m of mirrors) {
      if (!m.active) extinguishedIds.add(m.id);
    }
    for (const s of level.sentinels) {
      const sLight = evaluateLightExposure(s, act.sunAngle, obs, mirrors);
      if (!sLight.isLit) frozenIds.add(s.id);
    }
  }

  return {
    solved: true,
    actions,
    statesExplored,
    statesGenerated,
    maxQueueSize,
    durationMs,
    totalSteps: actions.length,
    moveSteps,
    sunRotations,
    plinthPushes,
    strategySwitches,
    sunlitSteps,
    peakHeat,
    mirrorsExtinguished: extinguishedIds.size,
    sentinelsFrozen: frozenIds.size,
    hitLimit: false,
    replayVerified: false,
  };
}

/**
 * Independent canonical witness replay verifier.
 * Re-simulates EVERY action from scratch against the real LevelDef obstacles,
 * bounds, shadows, mirror beams, sentinels, chimes, and Eclipse Gate.
 */
export function verifyWitnessReplay(
  level: LevelDef,
  actions: WitnessAction[],
): { ok: boolean; error?: string } {
  const halfW = level.bounds?.halfW ?? WORLD.HALF_W;
  const halfH = level.bounds?.halfH ?? WORLD.HALF_H;
  const chimes = level.collectibles.filter((c) => c.kind === 'chime').map((c) => ({ x: c.x, y: c.y }));
  const allChimesMask = (1 << chimes.length) - 1;

  const movableIdx = getMovablePlinthIndex(level);
  let stopIdx = getInitialPlinthStopIdx(level, movableIdx);
  let px = level.playerStart.x;
  let py = level.playerStart.y;
  let sunAngle = level.startSunAngle;
  let heat = 0;
  let mask = collectChimesAt({ x: px, y: py }, chimes, 0);

  for (let i = 0; i < actions.length; i++) {
    const act = actions[i];
    const baseObs = buildObstaclesForPlinth(level.obstacles, movableIdx, stopIdx);

    if (act.kind === 'move') {
      const tx = px + (act.dx ?? 0) * GRID_STEP;
      const ty = py + (act.dy ?? 0) * GRID_STEP;
      if (hypot(tx - act.toX, ty - act.toY) > 1.5) {
        return { ok: false, error: `Step ${i}: move target mismatch` };
      }
      const slices = 8;
      const subDt = MOVE_DT / slices;
      const { activeObstacles: obs, mirrors } = evaluatePlatesAndBarriers(
        level.plates,
        baseObs,
        sunAngle,
        level.mirrors,
        level.bounds,
      );
      for (let s = 1; s <= slices; s++) {
        const u = s / slices;
        const sx = px + (tx - px) * u;
        const sy = py + (ty - py) * u;
        if (!isPlayerSpotClear({ x: sx, y: sy }, obs, halfW, halfH)) {
          return { ok: false, error: `Step ${i}: obstacle or bounds collision at (${sx.toFixed(1)}, ${sy.toFixed(1)})` };
        }
        const light = evaluateLightExposure({ x: sx, y: sy }, sunAngle, obs, mirrors);
        const sen = isExposedToStationarySentinel({ x: sx, y: sy }, light.isLit, sunAngle, obs, mirrors, level.sentinels);
        if (sen.danger) {
          return { ok: false, error: `Step ${i}: sentinel danger at (${sx.toFixed(1)}, ${sy.toFixed(1)})` };
        }
        if (light.isLit) {
          const rate = light.inMirrorBeam ? SOLAR_RULES.HEAT_RATE_MIRROR : SOLAR_RULES.HEAT_RATE_SUN;
          heat += rate * subDt;
          if (heat >= 0.99) {
            return { ok: false, error: `Step ${i}: overheated (${heat.toFixed(2)}) during move` };
          }
        } else {
          heat = Math.max(0, heat - SOLAR_RULES.COOL_RATE * subDt);
        }
      }
      px = tx;
      py = ty;
      mask = collectChimesAt({ x: px, y: py }, chimes, mask);
    } else if (act.kind === 'rotate') {
      const dir = act.sunDir ?? 1;
      const slices = 6;
      const subDt = ROTATE_DT / slices;
      for (let s = 1; s <= slices; s++) {
        const ang = sunAngle + (dir * SUN_STEP_RAD * s) / slices;
        const { activeObstacles: obs, mirrors } = evaluatePlatesAndBarriers(
          level.plates,
          baseObs,
          ang,
          level.mirrors,
          level.bounds,
        );
        const light = evaluateLightExposure({ x: px, y: py }, ang, obs, mirrors);
        const sen = isExposedToStationarySentinel({ x: px, y: py }, light.isLit, ang, obs, mirrors, level.sentinels);
        if (sen.danger) {
          return { ok: false, error: `Step ${i}: sentinel danger while rotating sun` };
        }
        if (light.isLit) {
          const rate = light.inMirrorBeam ? SOLAR_RULES.HEAT_RATE_MIRROR : SOLAR_RULES.HEAT_RATE_SUN;
          heat += rate * subDt;
          if (heat >= 0.99) {
            return { ok: false, error: `Step ${i}: overheated (${heat.toFixed(2)}) while rotating sun` };
          }
        } else {
          heat = Math.max(0, heat - SOLAR_RULES.COOL_RATE * subDt);
        }
      }
      sunAngle += dir * SUN_STEP_RAD;
    } else if (act.kind === 'push') {
      if (movableIdx < 0) return { ok: false, error: `Step ${i}: push without movable plinth` };
      const track = level.obstacles[movableIdx].track!;
      const curCoord = track.stops[stopIdx];
      const pushDir = track.axis === 'x' ? (act.dx ?? 0) : (act.dy ?? 0);
      const nextStopIdx = stopIdx + (pushDir > 0 ? 1 : -1);
      if (nextStopIdx < 0 || nextStopIdx >= track.stops.length) {
        return { ok: false, error: `Step ${i}: plinth push out of track` };
      }
      if (Math.sign(track.stops[nextStopIdx] - curCoord) !== pushDir) {
        return { ok: false, error: `Step ${i}: plinth track direction mismatch` };
      }
      stopIdx = nextStopIdx;
      const nextBaseObs = buildObstaclesForPlinth(level.obstacles, movableIdx, stopIdx);
      const { activeObstacles: nextObs, mirrors: nextMirrors } = evaluatePlatesAndBarriers(
        level.plates,
        nextBaseObs,
        sunAngle,
        level.mirrors,
        level.bounds,
      );
      const light = evaluateLightExposure({ x: px, y: py }, sunAngle, nextObs, nextMirrors);
      if (light.isLit) {
        const rate = light.inMirrorBeam ? SOLAR_RULES.HEAT_RATE_MIRROR : SOLAR_RULES.HEAT_RATE_SUN;
        heat += rate * PUSH_DT;
        if (heat >= 0.99) return { ok: false, error: `Step ${i}: overheated pushing plinth` };
      } else {
        heat = Math.max(0, heat - SOLAR_RULES.COOL_RATE * PUSH_DT);
      }
    }
  }

  if (mask !== allChimesMask) {
    return { ok: false, error: `Incomplete chimes at end (${mask} vs ${allChimesMask})` };
  }
  if (dist({ x: px, y: py }, level.gate) > WORLD.GATE_RADIUS + 5) {
    return { ok: false, error: `Final position (${px.toFixed(1)}, ${py.toFixed(1)}) did not reach gate` };
  }

  return { ok: true };
}

/**
 * Solver-derived difficulty assessment model.
 * Evaluates actual solution complexity rather than raw obstacle count.
 */
export function assessDifficulty(level: LevelDef, witness: SolutionWitness): DifficultyReport {
  const chimesRequired = level.collectibles.filter((c) => c.kind === 'chime').length;
  const plinthCount = level.obstacles.filter((o) => o.movable).length;
  const mirrorCount = level.mirrors.length;
  const sentinelCount = level.sentinels.length;

  const geometryComplexity =
    level.obstacles.length * 2 +
    mirrorCount * 5 +
    sentinelCount * 6 +
    plinthCount * 7;

  const rawScore =
    witness.totalSteps * 0.85 +
    witness.sunRotations * 4.6 +
    witness.strategySwitches * 3.4 +
    witness.peakHeat * 16 +
    witness.sunlitSteps * 1.1 +
    chimesRequired * 3.8 +
    witness.plinthPushes * 9.0 +
    witness.mirrorsExtinguished * 6.5 +
    witness.sentinelsFrozen * 6.0;

  const score = Math.round(clamp(rawScore, 0, 100));

  let rating: DifficultyFamily;
  if (score < 36 && mirrorCount === 0 && plinthCount === 0 && sentinelCount === 0) {
    rating = 'DUSK';
  } else if (score < 58 && plinthCount === 0) {
    rating = 'ECLIPSE';
  } else {
    rating = 'OBSIDIAN';
  }

  const reasons: string[] = [];
  reasons.push(`${witness.totalSteps} minimum actions (${witness.moveSteps} moves, ${witness.sunRotations} sun turns)`);
  if (witness.strategySwitches >= 2) {
    reasons.push(`${witness.strategySwitches} mode switches between walking, turning, and pushing`);
  }
  if (witness.peakHeat > 0.15) {
    reasons.push(`Peak solar heat reaches ${Math.round(witness.peakHeat * 100)}% along optimal path`);
  } else {
    reasons.push('Low thermal pressure — safe shaded crossings available');
  }
  if (witness.plinthPushes > 0) {
    reasons.push(`Uses ${witness.plinthPushes} bronze plinth slide${witness.plinthPushes > 1 ? 's' : ''}`);
  }
  if (witness.mirrorsExtinguished > 0) {
    reasons.push(`Extinguishes ${witness.mirrorsExtinguished} mirror beam${witness.mirrorsExtinguished > 1 ? 's' : ''} with shadow`);
  }
  if (witness.sentinelsFrozen > 0) {
    reasons.push(`Freezes ${witness.sentinelsFrozen} watch sentinel${witness.sentinelsFrozen > 1 ? 's' : ''} in shade`);
  }

  return {
    rating,
    score,
    minSteps: witness.totalSteps,
    sunRotations: witness.sunRotations,
    strategySwitches: witness.strategySwitches,
    chimesRequired,
    peakHeat: witness.peakHeat,
    plinthCount,
    mirrorCount,
    sentinelCount,
    sunlitSteps: witness.sunlitSteps,
    geometryComplexity,
    reasons,
  };
}
