import { cos, hypot, sin } from './detmath';
import { CourtyardBounds, MirrorDef, MirrorState, PlateDef, PlateState, RectObstacle, Vec2, WORLD } from './types';

/**
 * Canonical gameplay & thermal constants shared between live simulation engine
 * and the Infinite Architect solver so both always agree 1:1.
 */
export const SOLAR_RULES = {
  PLAYER_SPEED: 205,
  DASH_SPEED: 540,
  DASH_DURATION: 0.165,
  DASH_COOLDOWN: 0.88,
  SUN_ROTATE_SPEED: 1.24, // rad/s (~71°/s)
  SOLAR_TIDE_DRIFT: 0.25, // rad/s (~14.3°/s)
  HEAT_RATE_SUN: 0.37, // heat units/sec
  HEAT_RATE_MIRROR: 0.82, // heat units/sec
  COOL_RATE: 0.92, // heat units/sec
  WATCH_SENTINEL_HEAT_RATE: 1.15, // rapid solar lock beam rate when spotted
  PLINTH_PUSH_SPEED: 108,
  SOLAR_FLARE_MULT: 1.8, // 2P Duel heat intensity boost during flare
  SOLAR_FLARE_DURATION: 1.8, // seconds
  SOLAR_FLARE_COOLDOWN: 7.0, // seconds
  SHADE_CLOAK_DURATION: 2.0, // 2P Duel P1 defensive shadow veil
  SHADE_CLOAK_COOLDOWN: 6.5, // seconds
  TURN_BUDGET_STEP_DEG: 30, // degrees per discrete turn budget pip
} as const;

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function normalizeAngle(a: number): number {
  let r = a % (Math.PI * 2);
  if (r <= -Math.PI) r += Math.PI * 2;
  if (r > Math.PI) r -= Math.PI * 2;
  return r;
}

export function angleDiff(from: number, to: number): number {
  return normalizeAngle(to - from);
}

export function dist(a: Vec2, b: Vec2): number {
  return hypot(b.x - a.x, b.y - a.y);
}

export function distSq(a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return dx * dx + dy * dy;
}

/**
 * Unit vector pointing FROM the sun INTO the courtyard (direction shadows cast).
 * Sun sits at (cos(angle), sin(angle)), so rays travel (-cos(angle), -sin(angle)).
 */
export function getSunRayDir(sunAngle: number): Vec2 {
  return {
    x: -cos(sunAngle),
    y: -sin(sunAngle),
  };
}

/**
 * Returns the 4 corners of an axis-aligned rectangle obstacle in CW order.
 */
export function getRectCorners(r: RectObstacle): [Vec2, Vec2, Vec2, Vec2] {
  const hw = r.w * 0.5;
  const hh = r.h * 0.5;
  return [
    { x: r.x - hw, y: r.y - hh }, // TL
    { x: r.x + hw, y: r.y - hh }, // TR
    { x: r.x + hw, y: r.y + hh }, // BR
    { x: r.x - hw, y: r.y + hh }, // BL
  ];
}

/**
 * Computes the exact swept shadow polygon of a rectangle for parallel sunlight.
 * Extrudes the silhouette edges facing away from the sun along rayDir.
 */
export function computeShadowPolygon(
  rect: RectObstacle,
  sunAngle: number,
  distance = WORLD.SHADOW_DISTANCE,
): Vec2[] {
  const ray = getSunRayDir(sunAngle);
  const corners = getRectCorners(rect);
  // Perpendicular axis to sun ray
  const px = -ray.y;
  const py = ray.x;

  // Find extreme corners along the perpendicular axis (the silhouette bounds)
  const proj = corners.map((c, idx) => ({
    idx,
    c,
    perp: c.x * px + c.y * py,
    along: c.x * ray.x + c.y * ray.y,
  }));

  let minP = proj[0];
  let maxP = proj[0];
  for (let i = 1; i < 4; i++) {
    if (proj[i].perp < minP.perp) minP = proj[i];
    if (proj[i].perp > maxP.perp) maxP = proj[i];
  }

  // Gather corners from original rect + extruded endpoints of silhouette and front-most corners
  const pts: Vec2[] = [...corners];
  for (const c of corners) {
    pts.push({ x: c.x + ray.x * distance, y: c.y + ray.y * distance });
  }
  return convexHull(pts);
}

/**
 * Monotone chain convex hull for clean CCW/CW polygons without degenerate self-intersections.
 */
function convexHull(points: Vec2[]): Vec2[] {
  const sorted = points
    .slice()
    .sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  if (sorted.length <= 2) return sorted;

  const cross = (o: Vec2, a: Vec2, b: Vec2) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Vec2[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Ray-AABB slab intersection. Returns distance t >= 0 along ray(origin + t*dir) or null.
 * Assumes dir is normalized.
 */
export function intersectRayAABB(
  origin: Vec2,
  dir: Vec2,
  rect: RectObstacle,
  maxDist = Infinity,
  shrink = 0,
): number | null {
  const minX = rect.x - rect.w * 0.5 + shrink;
  const maxX = rect.x + rect.w * 0.5 - shrink;
  const minY = rect.y - rect.h * 0.5 + shrink;
  const maxY = rect.y + rect.h * 0.5 - shrink;

  if (minX >= maxX || minY >= maxY) return null;

  let tMin = 0;
  let tMax = maxDist;

  if (Math.abs(dir.x) < 1e-8) {
    if (origin.x < minX || origin.x > maxX) return null;
  } else {
    const invD = 1 / dir.x;
    let t1 = (minX - origin.x) * invD;
    let t2 = (maxX - origin.x) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dir.y) < 1e-8) {
    if (origin.y < minY || origin.y > maxY) return null;
  } else {
    const invD = 1 / dir.y;
    let t1 = (minY - origin.y) * invD;
    let t2 = (maxY - origin.y) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  return tMin >= 0 && tMin <= maxDist ? tMin : null;
}

/**
 * Exact analytical shadow check: shoots a ray from `point` TOWARD the sun.
 * If any shadow-casting obstacle intersects that ray, the point is shaded.
 */
export function isPointInCastShadow(
  point: Vec2,
  sunAngle: number,
  obstacles: RectObstacle[],
  ignoreId?: string,
): boolean {
  const towardSun = {
    x: cos(sunAngle),
    y: sin(sunAngle),
  };
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    if (obs.id === ignoreId) continue;
    const hit = intersectRayAABB(point, towardSun, obs, WORLD.SHADOW_DISTANCE, 0.25);
    if (hit !== null) return true;
  }
  return false;
}

/**
 * Checks whether line of sight between two points is unobstructed by obstacles.
 */
export function hasLineOfSight(a: Vec2, b: Vec2, obstacles: RectObstacle[]): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = hypot(dx, dy);
  if (length < 1e-4) return true;
  const dir = { x: dx / length, y: dy / length };
  for (let i = 0; i < obstacles.length; i++) {
    const hit = intersectRayAABB(a, dir, obstacles[i], length - 2, 0.2);
    if (hit !== null) return false;
  }
  return true;
}

/**
 * Intersect ray with courtyard outer boundary.
 */
export function intersectRayBounds(origin: Vec2, dir: Vec2, bounds?: CourtyardBounds): number {
  const hw = bounds?.halfW ?? WORLD.HALF_W;
  const hh = bounds?.halfH ?? WORLD.HALF_H;
  let best: number = WORLD.SHADOW_DISTANCE;
  if (dir.x > 1e-8) best = Math.min(best, (hw - origin.x) / dir.x);
  if (dir.x < -1e-8) best = Math.min(best, (-hw - origin.x) / dir.x);
  if (dir.y > 1e-8) best = Math.min(best, (hh - origin.y) / dir.y);
  if (dir.y < -1e-8) best = Math.min(best, (-hh - origin.y) / dir.y);
  return Math.max(0, best);
}

/**
 * Evaluates all brass mirrors including chained mirror-to-mirror relays:
 * A mirror fires its reflected sunbeam if EITHER:
 *  (a) its collector center is exposed to direct sunlight, OR
 *  (b) an already-active mirror beam strikes its collector before any obstacle.
 * Loop-safe fixed-point propagation bounded by `mirrors.length`.
 */
export function computeMirrors(
  mirrors: MirrorDef[],
  sunAngle: number,
  obstacles: RectObstacle[],
  bounds?: CourtyardBounds,
): MirrorState[] {
  const states: MirrorState[] = mirrors.map((m) => {
    const origin = { x: m.x, y: m.y };
    const shaded = isPointInCastShadow(origin, sunAngle, obstacles);
    const dir = { x: cos(m.beamAngle), y: sin(m.beamAngle) };
    let beamLength = intersectRayBounds(origin, dir, bounds);
    let blockedBy: string | undefined;

    for (const obs of obstacles) {
      const hit = intersectRayAABB(origin, dir, obs, beamLength, 0);
      if (hit !== null && hit < beamLength) {
        beamLength = hit;
        blockedBy = obs.id;
      }
    }

    return {
      ...m,
      width: m.width ?? 38,
      active: !shaded,
      beamLength,
      beamEnd: {
        x: origin.x + dir.x * beamLength,
        y: origin.y + dir.y * beamLength,
      },
      blockedBy,
    };
  });

  // Fixed-point propagation for mirror -> mirror relays (max N passes, zero cycles)
  for (let pass = 0; pass < states.length; pass++) {
    let changed = false;
    for (let i = 0; i < states.length; i++) {
      const target = states[i];
      if (target.active) continue;
      for (let j = 0; j < states.length; j++) {
        if (i === j) continue;
        const src = states[j];
        if (!src.active || src.beamLength < 4) continue;
        const halfW = (src.width ?? 38) * 0.5 + WORLD.MIRROR_RADIUS * 0.45;
        if (pointToSegmentDist({ x: target.x, y: target.y }, { x: src.x, y: src.y }, src.beamEnd) <= halfW) {
          target.active = true;
          target.relayedFrom = src.id;
          changed = true;
          break;
        }
      }
    }
    if (!changed) break;
  }

  return states;
}

/**
 * Shortest distance from point P to segment AB.
 */
export function pointToSegmentDist(p: Vec2, a: Vec2, b: Vec2): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-6) return hypot(p.x - a.x, p.y - a.y);
  const t = clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq, 0, 1);
  const px = a.x + t * vx;
  const py = a.y + t * vy;
  return hypot(p.x - px, p.y - py);
}

export function isPointInMirrorBeam(point: Vec2, mirrors: MirrorState[], pad = 0): boolean {
  for (let i = 0; i < mirrors.length; i++) {
    const m = mirrors[i];
    if (!m.active || m.beamLength < 4) continue;
    const halfW = (m.width ?? 38) * 0.5 + pad;
    const start = { x: m.x, y: m.y };
    if (pointToSegmentDist(point, start, m.beamEnd) <= halfW) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves circle vs AABB obstacle overlap, returning push-out vector.
 */
export function resolveCircleRect(
  cx: number,
  cy: number,
  radius: number,
  rect: RectObstacle,
): { x: number; y: number; collided: boolean; normal: Vec2 } {
  const hw = rect.w * 0.5;
  const hh = rect.h * 0.5;
  const closestX = clamp(cx, rect.x - hw, rect.x + hw);
  const closestY = clamp(cy, rect.y - hh, rect.y + hh);
  const dx = cx - closestX;
  const dy = cy - closestY;
  const dSq = dx * dx + dy * dy;

  if (dSq >= radius * radius) {
    return { x: cx, y: cy, collided: false, normal: { x: 0, y: 0 } };
  }

  if (dSq > 1e-6) {
    const d = Math.sqrt(dSq);
    const nx = dx / d;
    const ny = dy / d;
    const push = radius - d;
    return {
      x: cx + nx * push,
      y: cy + ny * push,
      collided: true,
      normal: { x: nx, y: ny },
    };
  }

  // Center is inside the rect; eject along minimum penetration axis
  const left = cx - (rect.x - hw);
  const right = rect.x + hw - cx;
  const top = cy - (rect.y - hh);
  const bottom = rect.y + hh - cy;
  const minPen = Math.min(left, right, top, bottom);

  if (minPen === left) return { x: rect.x - hw - radius, y: cy, collided: true, normal: { x: -1, y: 0 } };
  if (minPen === right) return { x: rect.x + hw + radius, y: cy, collided: true, normal: { x: 1, y: 0 } };
  if (minPen === top) return { x: cx, y: rect.y - hh - radius, collided: true, normal: { x: 0, y: -1 } };
  return { x: cx, y: rect.y + hh + radius, collided: true, normal: { x: 0, y: 1 } };
}

export type Rect = Pick<RectObstacle, 'x' | 'y' | 'w' | 'h'>;

export function rectsOverlap(a: Rect, b: Rect, pad = 0): boolean {
  return (
    Math.abs(a.x - b.x) < (a.w + b.w) * 0.5 + pad &&
    Math.abs(a.y - b.y) < (a.h + b.h) * 0.5 + pad
  );
}

export function circleOverlapsRect(cx: number, cy: number, radius: number, rect: RectObstacle): boolean {
  const closestX = clamp(cx, rect.x - rect.w * 0.5, rect.x + rect.w * 0.5);
  const closestY = clamp(cy, rect.y - rect.h * 0.5, rect.y + rect.h * 0.5);
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy < radius * radius;
}

export function clampToCourtyard(
  x: number,
  y: number,
  radius: number,
  bounds?: CourtyardBounds,
): Vec2 {
  const hw = bounds?.halfW ?? WORLD.HALF_W;
  const hh = bounds?.halfH ?? WORLD.HALF_H;
  return {
    x: clamp(x, -hw + radius, hw - radius),
    y: clamp(y, -hh + radius, hh - radius),
  };
}

/**
 * Checks whether a point is safe (either shaded from sun, AND not hit by any active mirror beam).
 */
export function evaluateLightExposure(
  point: Vec2,
  sunAngle: number,
  obstacles: RectObstacle[],
  mirrors: MirrorState[],
): { inCastShadow: boolean; inMirrorBeam: boolean; isLit: boolean } {
  const inCastShadow = isPointInCastShadow(point, sunAngle, obstacles);
  const inMirrorBeam = isPointInMirrorBeam(point, mirrors, -2);
  const isLit = !inCastShadow || inMirrorBeam;
  return { inCastShadow, inMirrorBeam, isLit };
}

/**
 * Filters out retracted (open) barrier obstacles so collision, raycasts, mirrors,
 * and cast shadows all agree 1:1 with the visual barrier state.
 */
export function getActiveObstacles(
  obstacles: RectObstacle[],
  openBarrierIds: ReadonlySet<string>,
): RectObstacle[] {
  if (openBarrierIds.size === 0) return obstacles;
  return obstacles.filter((o) => o.kind !== 'barrier' || !openBarrierIds.has(o.id));
}

/**
 * Evaluates Sun/Shade pressure plates deterministically against non-barrier obstacles
 * (preventing barrier-on-own-plate oscillation), returning live plate states and the set
 * of barrier IDs that are currently retracted (open).
 *
 * Rule: A barrier linked to one or more plates opens whenever ALL linked plates are active.
 * A barrier with no linked plates respects `startsOpen`.
 */
export function evaluatePlatesAndBarriers(
  plates: PlateDef[] | undefined,
  obstacles: RectObstacle[],
  sunAngle: number,
  mirrorsDef: MirrorDef[],
  bounds?: CourtyardBounds,
): { plateStates: PlateState[]; openBarrierIds: Set<string>; activeObstacles: RectObstacle[]; mirrors: MirrorState[] } {
  const plateList = plates ?? [];
  if (plateList.length === 0) {
    const openBarrierIds = new Set<string>();
    for (const o of obstacles) {
      if (o.kind === 'barrier' && o.startsOpen) openBarrierIds.add(o.id);
    }
    const activeObstacles = getActiveObstacles(obstacles, openBarrierIds);
    const mirrors = computeMirrors(mirrorsDef, sunAngle, activeObstacles, bounds);
    return { plateStates: [], openBarrierIds, activeObstacles, mirrors };
  }

  // Evaluate plates using non-barrier obstacles so barriers never flicker their own plate.
  const solidBase = obstacles.filter((o) => o.kind !== 'barrier');
  const baseMirrors = computeMirrors(mirrorsDef, sunAngle, solidBase, bounds);

  const plateStates: PlateState[] = plateList.map((p) => {
    const light = evaluateLightExposure({ x: p.x, y: p.y }, sunAngle, solidBase, baseMirrors);
    const active = p.kind === 'sun_plate' ? light.isLit : !light.isLit;
    return {
      ...p,
      radius: p.radius ?? 24,
      active,
    };
  });

  const openBarrierIds = new Set<string>();
  const barrierTargets = new Map<string, PlateState[]>();
  for (const ps of plateStates) {
    const arr = barrierTargets.get(ps.targetBarrierId) ?? [];
    arr.push(ps);
    barrierTargets.set(ps.targetBarrierId, arr);
  }

  for (const o of obstacles) {
    if (o.kind !== 'barrier') continue;
    const linked = barrierTargets.get(o.id);
    if (!linked || linked.length === 0) {
      if (o.startsOpen) openBarrierIds.add(o.id);
    } else if (linked.every((pl) => pl.active)) {
      openBarrierIds.add(o.id);
    }
  }

  const activeObstacles = getActiveObstacles(obstacles, openBarrierIds);
  const mirrors = computeMirrors(mirrorsDef, sunAngle, activeObstacles, bounds);
  return { plateStates, openBarrierIds, activeObstacles, mirrors };
}
