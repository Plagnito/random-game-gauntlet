import { hypot } from '../detmath';
import { circleOverlapsRect, clamp, dist, evaluateLightExposure, evaluatePlatesAndBarriers, SOLAR_RULES } from '../geometry';
import { DT, IN, UmbraSim } from '../sim';
import { CourtyardBounds, LevelDef, MirrorDef, RectObstacle, Vec2, WORLD } from '../types';

/**
 * Faut-il vraiment tourner le soleil ? « La solution trouvée le tourne trois fois » ne dit pas qu'on ne
 * peut pas s'en passer. Ici, deux questions séparées :
 *  - `minTurnDeg` : une borne PROUVÉE. En dessous de cet angle, une barrière reste fermée devant la porte
 *    ou un carillon, quoi que fasse le joueur (ni la chaleur, ni les sentinelles ne sont comptées contre lui).
 *  - `finishWithoutTurning` : soleil bloqué, un robot essaie pour de bon dans la vraie simulation.
 */

const CELL = 4;
const boundsOf = (level: LevelDef): CourtyardBounds => level.bounds ?? { halfW: WORLD.HALF_W, halfH: WORLD.HALF_H };

/** Toutes les orientations que le joueur peut donner aux miroirs (au plus 256 combinaisons). */
function mirrorSettings(mirrors: MirrorDef[]): MirrorDef[][] {
  let out: MirrorDef[][] = [mirrors];
  mirrors.forEach((m, i) => {
    if (!m.rotatable) return;
    const step = m.rotationStep ?? Math.PI * 0.5;
    const turns = Math.min(12, Math.max(1, Math.round((Math.PI * 2) / Math.abs(step || 1))));
    if (out.length * turns > 256) return;
    out = out.flatMap((set) =>
      Array.from({ length: turns }, (_, k) => set.map((x, j) => (j === i ? { ...x, beamAngle: x.beamAngle + step * k } : x))),
    );
  });
  return out;
}

/** Les positions d'un socle sur son rail, tous les 10 unités. */
function plinthSettings(obstacles: RectObstacle[]): RectObstacle[][] {
  let out: RectObstacle[][] = [obstacles];
  obstacles.forEach((o, i) => {
    if (!o.movable || !o.track) return;
    const { axis, min, max } = o.track;
    const n = Math.max(1, Math.ceil((max - min) / 10));
    if (out.length * (n + 1) > 128) return;
    out = out.flatMap((set) =>
      Array.from({ length: n + 1 }, (_, k) => set.map((x, j) => (j === i ? { ...x, [axis]: min + ((max - min) * k) / n } : x))),
    );
  });
  return out;
}

/** Les barrières qu'on peut avoir ouvertes avec ce soleil, en étant toujours généreux avec le joueur. */
function openableAt(level: LevelDef, sunAngle: number, plinths: RectObstacle[][], mirrors: MirrorDef[][]): Set<string> {
  const open = new Set<string>();
  // Un socle sans rail va partout : il peut faire de l'ombre à n'importe quelle dalle.
  const freePlinth = level.obstacles.some((o) => o.movable && !o.track);
  const satisfied = new Map<string, boolean>();
  for (const obs of plinths) {
    const base = freePlinth ? obs.filter((o) => !o.movable || o.track) : obs;
    for (const mir of mirrors) {
      const res = evaluatePlatesAndBarriers(level.plates, base, sunAngle, mir, level.bounds);
      if (!freePlinth) res.openBarrierIds.forEach((id) => open.add(id));
      for (const p of res.plateStates) if (p.active || (freePlinth && p.kind === 'shade_plate')) satisfied.set(p.id, true);
    }
  }
  if (freePlinth) {
    for (const o of level.obstacles) {
      if (o.kind !== 'barrier') continue;
      const linked = (level.plates ?? []).filter((p) => p.targetBarrierId === o.id);
      if (linked.length > 0 ? linked.every((p) => satisfied.get(p.id)) : o.startsOpen) open.add(o.id);
    }
  }
  return open;
}

/** Peut-on aller du départ à tous les carillons et à la porte, ces barrières ouvertes ? */
function connected(level: LevelDef, open: Set<string>): boolean {
  const { halfW, halfH } = boundsOf(level);
  const solid = level.obstacles.filter((o) => !o.movable && !(o.kind === 'barrier' && open.has(o.id)));
  const nx = Math.floor((halfW * 2) / CELL) + 1;
  const ny = Math.floor((halfH * 2) / CELL) + 1;
  // Un point du joueur est à 2,9 unités au plus d'une case : on retire autant à son rayon, pour qu'un vrai
  // passage ne soit jamais manqué.
  const slack = CELL * 0.71;
  const radius = WORLD.PLAYER_RADIUS - slack;
  const free = (i: number, j: number): boolean => {
    const x = -halfW + i * CELL;
    const y = -halfH + j * CELL;
    if (Math.abs(x) > halfW - radius || Math.abs(y) > halfH - radius) return false;
    return solid.every((o) => !circleOverlapsRect(x, y, radius, o));
  };
  const seen = new Uint8Array(nx * ny);
  const goals: Array<Vec2 & { reach: number }> = level.collectibles
    .filter((c) => c.kind === 'chime')
    .map((c) => ({ x: c.x, y: c.y, reach: 25 }));
  goals.push({ ...level.gate, reach: WORLD.GATE_RADIUS });
  const si = clamp(Math.round((level.playerStart.x + halfW) / CELL), 0, nx - 1);
  const sj = clamp(Math.round((level.playerStart.y + halfH) / CELL), 0, ny - 1);
  const stack = [sj * nx + si];
  seen[stack[0]] = 1;
  const missing = new Set(goals);
  while (stack.length > 0 && missing.size > 0) {
    const c = stack.pop()!;
    const i = c % nx;
    const j = (c - i) / nx;
    const x = -halfW + i * CELL;
    const y = -halfH + j * CELL;
    for (const g of missing) if (hypot(g.x - x, g.y - y) <= g.reach + slack) missing.delete(g);
    for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
      if (a < 0 || b < 0 || a >= nx || b >= ny || seen[b * nx + a]) continue;
      seen[b * nx + a] = 1;
      if (free(a, b)) stack.push(b * nx + a);
    }
  }
  return missing.size === 0;
}

/**
 * Le plus petit angle, en degrés entiers, dont il faut tourner le soleil pour que la porte et les carillons
 * soient seulement atteignables. 0 : rien ne prouve qu'il faille le tourner. Infinity : jamais atteignables.
 */
export function minTurnDeg(level: LevelDef): number {
  const plinths = plinthSettings(level.obstacles);
  const mirrors = mirrorSettings(level.mirrors);
  const open = new Set<string>();
  let known = -1;
  for (let deg = 0; deg <= 180; deg++) {
    if (deg > 0 && !level.allowSunRotate) break;
    for (const side of deg === 0 ? [0] : [-deg, deg]) {
      openableAt(level, level.startSunAngle + (side * Math.PI) / 180, plinths, mirrors).forEach((id) => open.add(id));
    }
    if (open.size === known) continue;
    known = open.size;
    if (connected(level, open)) return deg;
  }
  return Infinity;
}

const STEP = 20;
/** Distance au soleil d'une seule traite, élans compris, avant de brûler (chaleur 0,85 pour garder une marge). */
const LIT_REACH = 640;
const NEIGHBOURS: ReadonlyArray<[number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
  [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2],
];

/** Un trajet qui va d'ombre en ombre, soleil immobile, ou null. */
function planStill(level: LevelDef, reach: number): Vec2[] | null {
  const { halfW, halfH } = boundsOf(level);
  const optics = evaluatePlatesAndBarriers(level.plates, level.obstacles, level.startSunAngle, level.mirrors, level.bounds);
  const obs = optics.activeObstacles;
  const o0 = level.playerStart;
  const i0 = Math.floor((o0.x + halfW - 15) / STEP);
  const j0 = Math.floor((o0.y + halfH - 15) / STEP);
  const nx = i0 + Math.floor((halfW - 15 - o0.x) / STEP) + 1;
  const ny = j0 + Math.floor((halfH - 15 - o0.y) / STEP) + 1;
  const at = (c: number): Vec2 => ({ x: o0.x + ((c % nx) - i0) * STEP, y: o0.y + (Math.floor(c / nx) - j0) * STEP });
  // 0 : bloqué, 1 : ombre, 2 : soleil. Rayons des miroirs et vue des sentinelles en marche : bloqués.
  const kind = new Uint8Array(nx * ny);
  for (let c = 0; c < kind.length; c++) {
    const p = at(c);
    if (obs.some((o) => circleOverlapsRect(p.x, p.y, WORLD.PLAYER_RADIUS + 2, o))) continue;
    const light = evaluateLightExposure(p, level.startSunAngle, obs, optics.mirrors);
    if (light.inMirrorBeam) continue;
    if (level.sentinels.some((s) => dist(p, s) < 45)) continue;
    kind[c] = light.isLit ? 2 : 1;
  }
  const chimes = level.collectibles.filter((c) => c.kind === 'chime');
  const full = (1 << chimes.length) - 1;
  const grab = (p: Vec2, mask: number): number => chimes.reduce((m, c, i) => (dist(p, c) <= 20 ? m | (1 << i) : m), mask);
  const n = nx * ny;
  const lit = new Float64Array(n * (full + 1)).fill(Infinity);
  const s0 = grab(o0, 0) * n + (j0 * nx + i0);
  if (kind[s0 % n] !== 1) return null;
  lit[s0] = 0;
  // Chaque visite garde la sienne d'avant : une case rejointe deux fois (au soleil, puis depuis l'ombre)
  // ne doit pas réécrire le trajet qui y menait.
  const queue: Array<{ s: number; cost: number; prev: number }> = [{ s: s0, cost: 0, prev: -1 }];
  for (let head = 0; head < queue.length; head++) {
    const { s, cost: here } = queue[head];
    if (here > lit[s]) continue;
    const c = s % n;
    const mask = (s - c) / n;
    const p = at(c);
    if (mask === full && dist(p, level.gate) <= 22) {
      const path: Vec2[] = [];
      for (let k = head; k >= 0; k = queue[k].prev) path.push(at(queue[k].s % n));
      return path.reverse();
    }
    const i = c % nx;
    const j = (c - i) / nx;
    for (const [di, dj] of NEIGHBOURS) {
      const a = i + di;
      const b = j + dj;
      if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
      const d = b * nx + a;
      if (!kind[d]) continue;
      const q = at(d);
      const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      if (obs.some((o) => circleOverlapsRect(mid.x, mid.y, WORLD.PLAYER_RADIUS + 1, o))) continue;
      const cost = kind[d] === 1 ? 0 : here + hypot(di, dj) * STEP;
      const t = grab(q, mask) * n + d;
      if (cost > reach || cost >= lit[t]) continue;
      lit[t] = cost;
      queue.push({ s: t, cost, prev: head });
    }
  }
  return null;
}

/** Fait suivre ce trajet au personnage dans la vraie partie. Rend le temps mis, ou null s'il n'arrive pas. */
function walk(level: LevelDef, path: Vec2[]): number | null {
  const sim = new UmbraSim(level);
  let k = 1;
  const limit = 90 / DT;
  while (sim.status === 'running' && sim.tick < limit && k < path.length + 1) {
    const p = sim.player;
    const goal = path[Math.min(k, path.length - 1)];
    const dx = goal.x - p.x;
    const dy = goal.y - p.y;
    const d = hypot(dx, dy);
    if (d < 4) {
      k++;
      continue;
    }
    // À l'ombre, on attend d'être froid et d'avoir son élan avant de repartir au soleil.
    const wait = p.inShadow && (p.heat > 0 || p.dashCooldown > 0);
    sim.input(IN.MOVE, wait ? 0 : Math.round((dx / d) * 100), wait ? 0 : Math.round((dy / d) * 100));
    if (!wait && !p.inShadow && p.dashCooldown <= 0) {
      // Un élan seulement s'il reste assez de ligne droite devant.
      const far = path[Math.min(k + 4, path.length - 1)];
      const fx = far.x - p.x;
      const fy = far.y - p.y;
      const f = hypot(fx, fy);
      if (f > SOLAR_RULES.DASH_SPEED * SOLAR_RULES.DASH_DURATION && (fx * dx + fy * dy) / (f * d) > 0.995) {
        sim.input(IN.DASH);
      }
    }
    sim.step();
    sim.events.length = 0;
    // Un élan dépasse parfois des points du trajet : on reprend au plus proche devant.
    for (let m = Math.min(k + 6, path.length - 1); m > k; m--) if (dist(sim.player, path[m]) < 14) k = m;
  }
  return sim.status === 'cleared' ? sim.elapsed : null;
}

export type StillVerdict =
  /** un robot l'a fini, soleil immobile */
  | { answer: 'yes'; seconds: number }
  /** prouvé impossible : il faut tourner d'au moins `degrees` */
  | { answer: 'no'; degrees: number }
  /** ni l'un ni l'autre */
  | { answer: 'unknown' };

export function finishWithoutTurning(level: LevelDef): StillVerdict {
  const degrees = minTurnDeg(level);
  if (degrees > 0) return { answer: 'no', degrees };
  for (const reach of [LIT_REACH, LIT_REACH * 0.7, LIT_REACH * 0.45]) {
    const path = planStill(level, reach);
    const seconds = path && walk(level, path);
    if (seconds) return { answer: 'yes', seconds };
  }
  return { answer: 'unknown' };
}
