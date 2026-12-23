import { atan2, cos, hypot, sin } from './detmath';
import {
  angleDiff,
  clamp,
  clampToCourtyard,
  dist,
  evaluateLightExposure,
  evaluatePlatesAndBarriers,
  hasLineOfSight,
  normalizeAngle,
  rectsOverlap,
  resolveCircleRect,
  SOLAR_RULES,
} from './geometry';
import {
  CollectibleState,
  GameMode,
  LevelDef,
  MirrorDef,
  MirrorState,
  PlateState,
  PlayerState,
  RectObstacle,
  SentinelState,
  Vec2,
  WORLD,
} from './types';

/**
 * Toute la logique d'une partie, sans écran, sans son et sans horloge. Elle avance d'un pas FIXE
 * (1/120 s) : la même suite d'entrées donne la même partie sur tous les écrans, et peut être rejouée
 * sous Node. Le moteur (engine.ts) lui donne les entrées et dessine ; `events` raconte ce qui s'est passé
 * pour les sons et les étincelles, et ne sert jamais à la partie.
 */
export const TICK_HZ = 120;
export const DT = 1 / TICK_HZ;
export const TURN_STEP_RAD = (SOLAR_RULES.TURN_BUDGET_STEP_DEG * Math.PI) / 180;
/** Une rotation à la souris se mesure en dix-millièmes de radian : un entier se transmet et se rejoue exactement. */
export const SUN_UNIT = 1e-4;

/** Entrées. Les trois premières durent jusqu'au prochain changement ; les autres ont lieu une fois. */
export const IN = {
  /** a, b : -100…100 (gauche/droite, haut/bas) */
  MOVE: 0,
  /** a : -100…100, vitesse de rotation du soleil */
  ROTATE: 1,
  /** a : 1 tant que le cadran est tenu à la souris */
  DRAG: 2,
  /** a : rotation immédiate, en SUN_UNIT */
  SUN: 3,
  DASH: 4,
  /** le miroir le plus proche (en duel, sinon : la cape) */
  MIRROR_NEAR: 5,
  /** a : rang du miroir dans le niveau */
  MIRROR_AT: 6,
  /** le miroir suivant, à distance (coopération) */
  MIRROR_NEXT: 7,
  UNDO: 8,
  /** retient l'état pour « annuler » */
  MARK: 9,
  FLARE: 10,
  CLOAK: 11,
} as const;

/** [pas écoulés depuis le début, entrée, a, b] */
export type LogEntry = [tick: number, kind: number, a?: number, b?: number];

export type SimStatus = 'running' | 'failed' | 'cleared';
export type FailReason = 'sun' | 'mirror' | 'sentinel';

export type SimEvent =
  | { type: 'barrier'; open: boolean; x: number; y: number }
  | { type: 'dial' }
  | { type: 'mirror' | 'freeze' | 'wake' | 'gate' | 'star'; x: number; y: number }
  | { type: 'chime'; x: number; y: number; index: number }
  | { type: 'dash'; x: number; y: number; dx: number; dy: number; shaded: boolean }
  | { type: 'cloak' | 'step' }
  | { type: 'flare' }
  | { type: 'push'; x: number; y: number; w: number; h: number; dx: number; dy: number }
  | { type: 'heat'; level: number }
  | { type: 'undo' }
  | { type: 'fail'; reason: FailReason }
  | { type: 'clear' };

interface UndoSnapshot {
  sunAngle: number;
  sunRotatedRad: number;
  x: number;
  y: number;
  mirrorAngles: number[];
}

const MAX_UNDO = 20;

export class UmbraSim {
  public readonly level: LevelDef;
  public readonly mode: GameMode;
  public tick = 0;
  public status: SimStatus = 'running';
  public failReason?: FailReason;
  public events: SimEvent[] = [];

  public sunAngle: number;
  public sunRotatedRad = 0;
  public hasRotatedSun = false;
  public hasCollectedChime = false;
  public flareTimer = 0;
  public flareCooldown = 0;
  public cloakTimer = 0;
  public cloakCooldown = 0;

  public obstacles: RectObstacle[];
  public activeObstacles: RectObstacle[] = [];
  public openBarrierIds = new Set<string>();
  public plateStates: PlateState[] = [];
  public mirrorsDef: MirrorDef[];
  public mirrors: MirrorState[] = [];
  public sentinels: SentinelState[];
  public collectibles: CollectibleState[];
  public player: PlayerState;
  public gateOpen = false;
  public gateOpenBlend = 0;

  private undoStack: UndoSnapshot[] = [];
  private rotateMarked = false;
  private nextRemoteMirror = 0;
  private move: Vec2 = { x: 0, y: 0 };
  private rotate = 0;
  private dragging = false;

  constructor(level: LevelDef, mode: GameMode = 'STANDARD') {
    this.level = level;
    this.mode = mode;
    this.sunAngle = level.startSunAngle;
    this.obstacles = level.obstacles.map((o) => ({
      ...o,
      track: o.track ? { ...o.track, stops: o.track.stops.slice() } : undefined,
    }));
    this.mirrorsDef = level.mirrors.map((m) => ({ ...m }));
    this.collectibles = level.collectibles.map((c, idx) => ({ ...c, collected: false, pulsePhase: idx * 1.3 }));
    this.sentinels = level.sentinels.map((s) => ({
      id: s.id,
      x: s.x,
      y: s.y,
      vx: 0,
      vy: 0,
      radius: WORLD.SENTINEL_RADIUS,
      facing: 0,
      patrol: s.patrol ? s.patrol.map((pt) => ({ ...pt })) : [{ x: s.x, y: s.y }],
      patrolIndex: s.patrol && s.patrol.length > 1 ? 1 : 0,
      speed: s.speed ?? 88,
      sightRange: s.sightRange ?? 280,
      stationary: Boolean(s.stationary),
      inShadow: false,
      alerted: false,
      freezeBlend: 0,
      gearPhase: 0,
      lastAlertAt: -10,
    }));
    this.player = createPlayer(level.playerStart);
    this.syncWorldOptics();
    this.events = [];

    for (const sen of this.sentinels) {
      const lit = evaluateLightExposure(sen, this.sunAngle, this.activeObstacles, this.mirrors);
      sen.inShadow = !lit.isLit;
      sen.freezeBlend = sen.inShadow ? 1 : 0;
    }
    const light = evaluateLightExposure(this.player, this.sunAngle, this.activeObstacles, this.mirrors);
    this.player.inShadow = !light.isLit;
    this.player.inMirrorBeam = light.inMirrorBeam;
  }

  public get elapsed(): number {
    return this.tick / TICK_HZ;
  }

  public get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  /** Une entrée, appliquée avant le prochain pas. Des valeurs hors bornes sont ramenées, jamais refusées. */
  public input(kind: number, a = 0, b = 0): void {
    if (this.status !== 'running') return;
    switch (kind) {
      case IN.MOVE:
        this.move = { x: clamp(a, -100, 100) / 100, y: clamp(b, -100, 100) / 100 };
        break;
      case IN.ROTATE:
        this.rotate = clamp(a, -100, 100) / 100;
        break;
      case IN.DRAG:
        this.dragging = a === 1;
        break;
      case IN.SUN:
        if (this.level.allowSunRotate) this.applySunDelta(clamp(a, -31415, 31415) * SUN_UNIT);
        break;
      case IN.DASH:
        this.dash();
        break;
      case IN.MIRROR_NEAR: {
        const near = this.nearestRotatableMirror();
        if (near) this.rotateMirror(near);
        else if (this.mode === 'VERSUS_2P') this.cloak();
        break;
      }
      case IN.MIRROR_AT:
        if (this.mode !== 'VERSUS_2P' && this.mirrorsDef[a]?.rotatable) this.rotateMirror(this.mirrorsDef[a]);
        break;
      case IN.MIRROR_NEXT: {
        const all = this.mirrorsDef.filter((m) => m.rotatable);
        if (all.length > 0) this.rotateMirror(all[this.nextRemoteMirror++ % all.length]);
        break;
      }
      case IN.UNDO:
        this.undo();
        break;
      case IN.MARK:
        this.mark();
        break;
      case IN.FLARE:
        this.flare();
        break;
      case IN.CLOAK:
        this.cloak();
        break;
    }
  }

  /** Avance d'un pas de 1/120 s. */
  public step(): void {
    if (this.status !== 'running') return;
    this.tick += 1;

    this.flareTimer = Math.max(0, this.flareTimer - DT);
    this.flareCooldown = Math.max(0, this.flareCooldown - DT);
    this.cloakTimer = Math.max(0, this.cloakTimer - DT);
    this.cloakCooldown = Math.max(0, this.cloakCooldown - DT);

    // 1. Rotation du soleil
    if (this.level.allowSunRotate) {
      if (Math.abs(this.rotate) > 0.05) {
        if (!this.rotateMarked) {
          this.mark();
          this.rotateMarked = true;
        }
        this.applySunDelta(this.rotate * SOLAR_RULES.SUN_ROTATE_SPEED * DT);
      } else {
        this.rotateMarked = false;
        if (this.mode === 'SOLAR_TIDE' && !this.dragging) {
          this.sunAngle = normalizeAngle(this.sunAngle + SOLAR_RULES.SOLAR_TIDE_DRIFT * DT);
        }
      }
    }

    // 2. Dalles, barrières et miroirs AVANT le déplacement : une barrière réagit tout de suite.
    this.syncWorldOptics();
    // 3. Déplacement et socles poussés, puis 4. la lumière qui en résulte.
    this.stepPlayer();
    this.syncWorldOptics();

    // 5. Chaleur
    const p = this.player;
    const light = evaluateLightExposure(p, this.sunAngle, this.activeObstacles, this.mirrors);
    const cloaked = this.cloakTimer > 0;
    p.inShadow = cloaked || !light.isLit;
    p.inMirrorBeam = !cloaked && light.inMirrorBeam;
    if (p.burnGrace > 0) p.burnGrace -= DT;

    if (!cloaked && light.isLit && p.burnGrace <= 0) {
      const flare = this.flareTimer > 0 ? SOLAR_RULES.SOLAR_FLARE_MULT : 1;
      const rate = (light.inMirrorBeam ? SOLAR_RULES.HEAT_RATE_MIRROR : SOLAR_RULES.HEAT_RATE_SUN) * flare;
      p.heat = Math.min(1, p.heat + rate * (p.dashTimer > 0 ? 0.35 : 1) * DT);
      if (p.heat > 0.38) this.emit({ type: 'heat', level: p.heat });
      if (p.heat >= 1) return this.fail(light.inMirrorBeam ? 'mirror' : 'sun');
    } else {
      p.heat = Math.max(0, p.heat - SOLAR_RULES.COOL_RATE * DT);
    }

    // 6. Sentinelles, 7. carillons et étoiles, 8. porte
    if (!this.stepSentinels()) return;
    this.collect();
    if (this.gateOpen) {
      this.gateOpenBlend = Math.min(1, this.gateOpenBlend + DT * 2.4);
      if (dist(p, this.level.gate) <= WORLD.GATE_RADIUS - 2) {
        this.status = 'cleared';
        this.emit({ type: 'clear' });
      }
    }
  }

  public remainingSunRad(): number | null {
    if (!this.level.sunTurnBudget || this.mode === 'VERSUS_2P') return null;
    return Math.max(0, this.level.sunTurnBudget * TURN_STEP_RAD - this.sunRotatedRad);
  }

  public nearestRotatableMirror(): MirrorDef | null {
    let best: MirrorDef | null = null;
    let bestD = 76;
    for (const m of this.mirrorsDef) {
      if (!m.rotatable) continue;
      const d = dist(this.player, m);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    return best;
  }

  private emit(e: SimEvent): void {
    // Rejouée sans moteur, personne ne lit les événements : on ne les entasse pas.
    if (this.events.length < 256) this.events.push(e);
  }

  private syncWorldOptics(): void {
    const before = this.openBarrierIds;
    const res = evaluatePlatesAndBarriers(this.level.plates, this.obstacles, this.sunAngle, this.mirrorsDef, this.level.bounds);
    this.plateStates = res.plateStates;
    this.openBarrierIds = res.openBarrierIds;
    this.activeObstacles = res.activeObstacles;
    this.mirrors = res.mirrors;
    for (const o of this.obstacles) {
      if (o.kind !== 'barrier') continue;
      const open = this.openBarrierIds.has(o.id);
      if (open !== before.has(o.id)) this.emit({ type: 'barrier', open, x: o.x, y: o.y });
    }
  }

  private applySunDelta(delta: number): void {
    let actual = delta;
    const rem = this.remainingSunRad();
    if (rem !== null) {
      if (rem <= 0.001) return;
      if (Math.abs(actual) > rem) actual = Math.sign(actual) * rem;
    }
    const before = this.sunAngle;
    this.sunAngle = normalizeAngle(before + actual);
    const moved = Math.abs(angleDiff(before, this.sunAngle));
    if (moved === 0) return;
    this.sunRotatedRad += moved;
    if (this.sunRotatedRad > 0.14) this.hasRotatedSun = true;
    this.emit({ type: 'dial' });
  }

  private rotateMirror(target: MirrorDef): void {
    this.mark();
    target.beamAngle = normalizeAngle(target.beamAngle + (target.rotationStep ?? Math.PI * 0.5));
    this.emit({ type: 'mirror', x: target.x, y: target.y });
    this.syncWorldOptics();
  }

  private mark(): void {
    this.undoStack.push({
      sunAngle: this.sunAngle,
      sunRotatedRad: this.sunRotatedRad,
      x: this.player.x,
      y: this.player.y,
      mirrorAngles: this.mirrorsDef.map((m) => m.beamAngle),
    });
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
  }

  private undo(): void {
    const snap = this.undoStack.pop();
    if (!snap) return;
    this.sunAngle = snap.sunAngle;
    this.sunRotatedRad = snap.sunRotatedRad;
    this.player.x = snap.x;
    this.player.y = snap.y;
    this.mirrorsDef.forEach((m, i) => (m.beamAngle = snap.mirrorAngles[i]));
    this.syncWorldOptics();
    this.emit({ type: 'undo' });
  }

  private flare(): void {
    if (this.mode !== 'VERSUS_2P' || this.flareCooldown > 0 || this.flareTimer > 0) return;
    this.flareTimer = SOLAR_RULES.SOLAR_FLARE_DURATION;
    this.flareCooldown = SOLAR_RULES.SOLAR_FLARE_COOLDOWN;
    this.emit({ type: 'flare' });
  }

  private cloak(): void {
    if (this.mode !== 'VERSUS_2P' || this.cloakCooldown > 0 || this.cloakTimer > 0) return;
    this.cloakTimer = SOLAR_RULES.SHADE_CLOAK_DURATION;
    this.cloakCooldown = SOLAR_RULES.SHADE_CLOAK_COOLDOWN;
    this.player.heat = Math.max(0, this.player.heat - 0.25);
    this.emit({ type: 'cloak' });
  }

  private moveDir(): Vec2 {
    const len = hypot(this.move.x, this.move.y);
    return len > 1 ? { x: this.move.x / len, y: this.move.y / len } : this.move;
  }

  private dash(): void {
    const p = this.player;
    if (p.dashCooldown > 0 || p.dashTimer > 0) return;
    const mv = this.moveDir();
    const l = hypot(mv.x, mv.y);
    const dx = l < 0.05 ? cos(p.facing) : mv.x / l;
    const dy = l < 0.05 ? sin(p.facing) : mv.y / l;
    p.dashDir = { x: dx, y: dy };
    p.facing = atan2(dy, dx);
    p.dashTimer = SOLAR_RULES.DASH_DURATION;
    p.dashCooldown = SOLAR_RULES.DASH_COOLDOWN;
    this.emit({ type: 'dash', x: p.x, y: p.y, dx, dy, shaded: p.inShadow });
  }

  private stepPlayer(): void {
    const p = this.player;
    p.dashCooldown = Math.max(0, p.dashCooldown - DT * (p.inShadow ? 1.25 : 1));

    let speed: number = SOLAR_RULES.PLAYER_SPEED;
    let mx: number;
    let my: number;
    if (p.dashTimer > 0) {
      p.dashTimer -= DT;
      mx = p.dashDir.x;
      my = p.dashDir.y;
      speed = SOLAR_RULES.DASH_SPEED;
    } else {
      ({ x: mx, y: my } = this.moveDir());
      if (hypot(mx, my) > 0.05) {
        p.facing = atan2(my, mx);
        p.stepAccum += DT;
        if (p.stepAccum > 0.24) {
          p.stepAccum = 0;
          this.emit({ type: 'step' });
        }
      }
    }

    p.vx = mx * speed;
    p.vy = my * speed;
    p.x += p.vx * DT;
    p.y += p.vy * DT;

    // Les barrières ouvertes ne sont pas dans `activeObstacles` : on passe au travers.
    for (const obs of this.activeObstacles) {
      const res = resolveCircleRect(p.x, p.y, p.radius, obs);
      if (!res.collided) continue;
      if (obs.movable && p.dashTimer <= 0 && (Math.abs(mx) > 0.1 || Math.abs(my) > 0.1)) this.push(obs, res.normal);
      const out = resolveCircleRect(p.x, p.y, p.radius, obs);
      p.x = out.x;
      p.y = out.y;
    }
    const c = clampToCourtyard(p.x, p.y, p.radius, this.level.bounds);
    p.x = c.x;
    p.y = c.y;
  }

  private push(obs: RectObstacle, normal: Vec2): void {
    const reach = SOLAR_RULES.PLINTH_PUSH_SPEED * DT;
    const alongX = Math.abs(normal.x) > Math.abs(normal.y);
    const alongY = obs.track ? Math.abs(normal.y) > Math.abs(normal.x) : !alongX;
    const dx = alongX && obs.track?.axis !== 'y' ? -Math.sign(normal.x) * reach : 0;
    const dy = alongY && obs.track?.axis !== 'x' ? -Math.sign(normal.y) * reach : 0;

    const hw = this.level.bounds?.halfW ?? WORLD.HALF_W;
    const hh = this.level.bounds?.halfH ?? WORLD.HALF_H;
    const minX = obs.track?.axis === 'x' ? obs.track.min : -hw + obs.w * 0.5;
    const maxX = obs.track?.axis === 'x' ? obs.track.max : hw - obs.w * 0.5;
    const minY = obs.track?.axis === 'y' ? obs.track.min : -hh + obs.h * 0.5;
    const maxY = obs.track?.axis === 'y' ? obs.track.max : hh - obs.h * 0.5;
    const next: RectObstacle = { ...obs, x: clamp(obs.x + dx, minX, maxX), y: clamp(obs.y + dy, minY, maxY) };

    if (next.x === obs.x && next.y === obs.y) return;
    if (this.activeObstacles.some((o) => o.id !== obs.id && rectsOverlap(next, o, 2))) return;
    if (this.sentinels.some((s) => resolveCircleRect(s.x, s.y, s.radius, next).collided)) return;
    this.emit({ type: 'push', x: next.x, y: next.y, w: obs.w, h: obs.h, dx, dy });
    obs.x = next.x;
    obs.y = next.y;
  }

  private stepSentinels(): boolean {
    const p = this.player;
    for (const sen of this.sentinels) {
      const lit = evaluateLightExposure(sen, this.sunAngle, this.activeObstacles, this.mirrors);
      const wasFrozen = sen.inShadow;
      sen.inShadow = !lit.isLit;
      sen.freezeBlend += ((sen.inShadow ? 1 : 0) - sen.freezeBlend) * Math.min(1, DT * 10);
      if (sen.inShadow !== wasFrozen) {
        if (sen.inShadow) sen.alerted = false;
        this.emit({ type: sen.inShadow ? 'freeze' : 'wake', x: sen.x, y: sen.y });
      }

      if (sen.inShadow) {
        // Figée, elle n'est plus qu'un obstacle.
        const d = dist(p, sen);
        const min = p.radius + sen.radius;
        if (d < min && d > 0.01) {
          p.x = sen.x + ((p.x - sen.x) / d) * min;
          p.y = sen.y + ((p.y - sen.y) / d) * min;
        }
        continue;
      }

      sen.gearPhase += DT * (sen.alerted ? 3.8 : 1.7);
      const d = dist(sen, p);
      if (!p.inShadow && d <= sen.sightRange && hasLineOfSight(sen, p, this.activeObstacles)) sen.alerted = true;
      else if (d > sen.sightRange * 1.15 || p.inShadow) sen.alerted = false;

      if (sen.stationary) {
        if (sen.alerted) {
          sen.facing = atan2(p.y - sen.y, p.x - sen.x);
          p.heat = Math.min(1, p.heat + SOLAR_RULES.WATCH_SENTINEL_HEAT_RATE * DT);
          this.emit({ type: 'heat', level: Math.max(0.7, p.heat) });
          if (p.heat >= 1) return this.fail('sentinel'), false;
        }
        if (dist(p, sen) < p.radius + sen.radius - 2) return this.fail('sentinel'), false;
        continue;
      }

      let target: Vec2 = p;
      let speed = sen.speed * 1.22;
      if (!sen.alerted) {
        speed = sen.speed;
        target = sen.patrol[sen.patrolIndex] ?? { x: sen.x, y: sen.y };
        if (dist(sen, target) < 6 && sen.patrol.length > 1) {
          sen.patrolIndex = (sen.patrolIndex + 1) % sen.patrol.length;
          target = sen.patrol[sen.patrolIndex];
        }
      }
      const dx = target.x - sen.x;
      const dy = target.y - sen.y;
      const len = hypot(dx, dy);
      if (len > 2) {
        sen.x += (dx / len) * speed * DT;
        sen.y += (dy / len) * speed * DT;
        sen.facing = atan2(dy, dx);
      }
      for (const obs of this.activeObstacles) {
        const res = resolveCircleRect(sen.x, sen.y, sen.radius, obs);
        sen.x = res.x;
        sen.y = res.y;
      }
      const c = clampToCourtyard(sen.x, sen.y, sen.radius, this.level.bounds);
      sen.x = c.x;
      sen.y = c.y;
      if (dist(p, sen) < p.radius + sen.radius - 3) return this.fail('sentinel'), false;
    }
    return true;
  }

  private collect(): void {
    let done = 0;
    let total = 0;
    for (const c of this.collectibles) {
      const chime = c.kind === 'chime';
      if (chime) total++;
      if (!c.collected && dist(this.player, c) <= (chime ? 25 : 22)) {
        c.collected = true;
        if (chime) {
          this.hasCollectedChime = true;
          this.emit({ type: 'chime', x: c.x, y: c.y, index: done });
        } else {
          this.emit({ type: 'star', x: c.x, y: c.y });
        }
      }
      if (chime && c.collected) done++;
    }
    if (!this.gateOpen && total > 0 && done >= total) {
      this.gateOpen = true;
      this.emit({ type: 'gate', x: this.level.gate.x, y: this.level.gate.y });
    }
  }

  private fail(reason: FailReason): void {
    this.status = 'failed';
    this.failReason = reason;
    this.emit({ type: 'fail', reason });
  }
}

export function createPlayer(start: Vec2): PlayerState {
  return {
    x: start.x,
    y: start.y,
    vx: 0,
    vy: 0,
    radius: WORLD.PLAYER_RADIUS,
    facing: 0,
    heat: 0,
    inShadow: true,
    inMirrorBeam: false,
    dashTimer: 0,
    dashCooldown: 0,
    dashDir: { x: 1, y: 0 },
    trail: [],
    stepAccum: 0,
    invulnTimer: 0,
    burnGrace: 0.25,
  };
}

/** Une partie enregistrée : ses entrées, et le nombre de pas joués. */
export interface Recording {
  ticks: number;
  log: LogEntry[];
}

/** Ce qu'on accepte de rejouer : dix minutes, et bien plus d'entrées qu'une main n'en produit. */
export const MAX_REPLAY_TICKS = 10 * 60 * TICK_HZ;
export const MAX_REPLAY_ENTRIES = 30000;

/** Vérifie la forme d'un enregistrement reçu d'ailleurs, sans rien exécuter. */
export function isRecording(r: unknown): r is Recording {
  const rec = r as Recording | null;
  if (!rec || typeof rec !== 'object' || !Array.isArray(rec.log) || rec.log.length > MAX_REPLAY_ENTRIES) return false;
  if (!Number.isInteger(rec.ticks) || rec.ticks < 0 || rec.ticks > MAX_REPLAY_TICKS) return false;
  let last = 0;
  return rec.log.every((e) => {
    if (!Array.isArray(e) || e.length < 2 || e.length > 4 || !e.every(Number.isInteger)) return false;
    if (e[0] < last || e[0] > rec.ticks || e[1] < IN.MOVE || e[1] > IN.CLOAK) return false;
    last = e[0];
    return true;
  });
}

/** Rejoue une partie. `onStep` est appelé après chaque pas (fantôme, sondes de test). */
export function replay(level: LevelDef, rec: Recording, mode: GameMode = 'STANDARD', onStep?: (sim: UmbraSim) => void): UmbraSim {
  const sim = new UmbraSim(level, mode);
  let i = 0;
  while (sim.status === 'running' && sim.tick < rec.ticks) {
    for (; i < rec.log.length && rec.log[i][0] <= sim.tick; i++) sim.input(rec.log[i][1], rec.log[i][2], rec.log[i][3]);
    sim.step();
    sim.events.length = 0;
    onStep?.(sim);
  }
  return sim;
}
