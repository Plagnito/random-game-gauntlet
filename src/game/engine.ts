import { SoundEngine } from './audio';
import {
  angleDiff,
  clamp,
  clampToCourtyard,
  computeMirrors,
  dist,
  evaluateLightExposure,
  hasLineOfSight,
  normalizeAngle,
  rectsOverlap,
  resolveCircleRect,
} from './geometry';
import { LEVELS } from './levels';
import { GameRenderer, ViewportTransform } from './renderer';
import { getStageRecord, loadSaveData, persistSaveData } from './storage';
import {
  CollectibleState,
  FloatingCallout,
  GameMode,
  GamePhase,
  HudSnapshot,
  LevelDef,
  MirrorState,
  Particle,
  PlayerState,
  RectObstacle,
  SaveData,
  SentinelState,
  Vec2,
  WORLD,
} from './types';

const PLAYER_SPEED = 205;
const DASH_SPEED = 540;
const DASH_DURATION = 0.165;
const DASH_COOLDOWN = 0.88;
const SUN_ROTATE_SPEED = 1.24; // rad/s (~71°/s)
const SOLAR_TIDE_DRIFT = 0.25; // rad/s (~14.3°/s)

export class UmbraEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private renderer: GameRenderer;
  private sound: SoundEngine;
  private onSnapshot: (snap: HudSnapshot) => void;

  private rafId: number | null = null;
  private lastTs = 0;
  private time = 0;
  private lastHudEmit = 0;

  private tf: ViewportTransform = {
    scale: 1,
    offsetX: 600,
    offsetY: 360,
    width: 1200,
    height: 720,
  };

  private save: SaveData;
  private phase: GamePhase = 'TITLE';
  private mode: GameMode = 'STANDARD';
  private currentStageIndex = 0;
  private level: LevelDef = LEVELS[0];

  private sunAngle = LEVELS[0].startSunAngle;
  private sunRotatedRad = 0;
  private hasRotatedSun = false;
  private hasCollectedChime = false;
  private elapsedTime = 0;
  private failReason?: 'sun' | 'mirror' | 'sentinel';
  private stageSummary?: HudSnapshot['stageSummary'];

  private obstacles: RectObstacle[] = [];
  private mirrors: MirrorState[] = [];
  private sentinels: SentinelState[] = [];
  private collectibles: CollectibleState[] = [];
  private player: PlayerState = this.createPlayer({ x: 0, y: 0 });
  private gateOpen = false;
  private gateOpenBlend = 0;
  private particles: Particle[] = [];
  private callouts: FloatingCallout[] = [];
  private shake = 0;
  private plinthSlideSoundAt = 0;

  // Input state
  private keys = new Set<string>();
  private touchMove: Vec2 = { x: 0, y: 0 };
  private touchRotate = 0; // -1, 0, +1
  private sunDragging = false;
  private sunHovering = false;
  private dragOffsetAngle = 0;

  constructor(canvas: HTMLCanvasElement, onSnapshot: (snap: HudSnapshot) => void) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.renderer = new GameRenderer();
    this.sound = new SoundEngine();
    this.onSnapshot = onSnapshot;

    this.save = loadSaveData();
    this.sound.configure(this.save.muted, this.save.volume);

    // Load showcase stage for live title diorama
    this.loadLevel(5, false); // Grand Orrery looks majestic rotating on the title screen!
    this.phase = 'TITLE';

    this.handleResize();
    this.bindEvents();
    this.emitSnapshot(true);
    this.startLoop();
  }

  private createPlayer(start: Vec2): PlayerState {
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

  private loadLevel(index: number, resetProgressFlags = true): void {
    const safeIdx = clamp(index, 0, LEVELS.length - 1);
    this.currentStageIndex = safeIdx;
    this.level = LEVELS[safeIdx];
    this.sunAngle = this.level.startSunAngle;
    this.sunRotatedRad = 0;
    this.elapsedTime = 0;
    this.failReason = undefined;
    this.stageSummary = undefined;
    this.gateOpen = false;
    this.gateOpenBlend = 0;
    this.particles = [];
    this.callouts = [];
    this.shake = 0;

    if (resetProgressFlags) {
      this.hasRotatedSun = false;
      this.hasCollectedChime = false;
    }

    this.obstacles = this.level.obstacles.map((o) => ({ ...o }));
    this.collectibles = this.level.collectibles.map((c, idx) => ({
      ...c,
      collected: false,
      pulsePhase: idx * 1.3,
    }));
    this.sentinels = this.level.sentinels.map((s) => ({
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
      inShadow: false,
      alerted: false,
      freezeBlend: 0,
      gearPhase: 0,
      lastAlertAt: -10,
    }));
    this.player = this.createPlayer(this.level.playerStart);
    this.mirrors = computeMirrors(this.level.mirrors, this.sunAngle, this.obstacles);

    // Sync initial sentinel shadow states cleanly without triggering audio
    for (const sen of this.sentinels) {
      const lit = evaluateLightExposure(sen, this.sunAngle, this.obstacles, this.mirrors);
      sen.inShadow = !lit.isLit;
      sen.freezeBlend = sen.inShadow ? 1 : 0;
    }
    const pLight = evaluateLightExposure(this.player, this.sunAngle, this.obstacles, this.mirrors);
    this.player.inShadow = !pLight.isLit;
    this.player.inMirrorBeam = pLight.inMirrorBeam;
  }

  // ---- Public UI API ----

  public startGame(stageId?: number, mode?: GameMode): void {
    this.sound.unlock();
    if (mode) this.mode = mode;
    const target = stageId ? stageId - 1 : Math.max(0, (this.save.lastStage || 1) - 1);
    this.loadLevel(target);
    this.phase = 'PLAYING';
    this.save.lastStage = this.level.id;
    persistSaveData(this.save);
    this.emitSnapshot(true);
  }

  public setMode(mode: GameMode): void {
    this.sound.unlock();
    this.mode = mode;
    this.emitSnapshot(true);
  }

  public restartStage(): void {
    this.sound.unlock();
    this.loadLevel(this.currentStageIndex);
    this.phase = 'PLAYING';
    this.emitSnapshot(true);
  }

  public nextStage(): void {
    this.sound.unlock();
    if (this.currentStageIndex + 1 < LEVELS.length) {
      this.loadLevel(this.currentStageIndex + 1);
      this.phase = 'PLAYING';
      this.save.lastStage = this.level.id;
      persistSaveData(this.save);
    } else {
      this.phase = 'VICTORY';
    }
    this.emitSnapshot(true);
  }

  public goToTitle(): void {
    this.loadLevel(5, false);
    this.phase = 'TITLE';
    this.emitSnapshot(true);
  }

  public togglePause(): void {
    if (this.phase === 'PLAYING') {
      this.phase = 'PAUSED';
      this.keys.clear();
      this.sunDragging = false;
      this.emitSnapshot(true);
    } else if (this.phase === 'PAUSED') {
      this.sound.unlock();
      this.phase = 'PLAYING';
      this.emitSnapshot(true);
    }
  }

  public setMuted(muted: boolean): void {
    this.save.muted = muted;
    this.sound.configure(muted, this.save.volume);
    persistSaveData(this.save);
    this.emitSnapshot(true);
  }

  public setVolume(volume: number): void {
    this.save.volume = clamp(volume, 0, 1);
    this.sound.configure(this.save.muted, this.save.volume);
    persistSaveData(this.save);
    this.emitSnapshot(true);
  }

  public setReducedMotion(reduced: boolean): void {
    this.save.reducedMotion = reduced;
    persistSaveData(this.save);
    this.emitSnapshot(true);
  }

  public nudgeSun(deltaRad: number): void {
    if (this.phase !== 'PLAYING' || !this.level.allowSunRotate) return;
    this.sound.unlock();
    this.applySunDelta(deltaRad);
  }

  public setTouchMove(dx: number, dy: number): void {
    this.touchMove = { x: clamp(dx, -1, 1), y: clamp(dy, -1, 1) };
  }

  public setTouchRotate(dir: number): void {
    this.touchRotate = clamp(dir, -1, 1);
  }

  public triggerDash(): void {
    if (this.phase !== 'PLAYING') return;
    this.sound.unlock();
    this.tryDash();
  }

  public dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('wheel', this.handleWheel);
  }

  // ---- Events ----

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  private handleResize = (): void => {
    const parent = this.canvas.parentElement;
    const width = parent ? parent.clientWidth : window.innerWidth;
    const height = parent ? parent.clientHeight : window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(width * dpr));
    this.canvas.height = Math.max(1, Math.floor(height * dpr));
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.tf = this.renderer.computeTransform(width, height, this.phase === 'TITLE');
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.sunDragging = false;
    this.touchRotate = 0;
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)
    ) {
      e.preventDefault();
    }

    this.sound.unlock();

    if (code === 'KeyM') {
      this.setMuted(!this.save.muted);
      return;
    }

    if (code === 'Escape' || code === 'KeyP') {
      if (this.phase === 'PLAYING' || this.phase === 'PAUSED') {
        this.togglePause();
      }
      return;
    }

    if (this.phase === 'GAME_OVER' && (code === 'KeyR' || code === 'Enter' || code === 'Space')) {
      this.restartStage();
      return;
    }

    if (this.phase === 'STAGE_CLEAR' && (code === 'Enter' || code === 'Space')) {
      this.nextStage();
      return;
    }

    if (this.phase === 'PLAYING') {
      if (code === 'KeyR') {
        this.restartStage();
        return;
      }
      if ((code === 'Space' || code === 'ShiftLeft' || code === 'ShiftRight') && !e.repeat) {
        this.tryDash();
      }
    }

    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private isNearSunDial(worldPt: Vec2): boolean {
    const sunPos = this.renderer.getSunEmblemPos(this.sunAngle);
    if (dist(worldPt, sunPos) <= 44) return true;
    const normDist = Math.hypot(worldPt.x / WORLD.DIAL_RX, worldPt.y / WORLD.DIAL_RY);
    return normDist >= 0.87 && normDist <= 1.15;
  }

  private pointerAngleOnDial(worldPt: Vec2): number {
    return Math.atan2(worldPt.y / WORLD.DIAL_RY, worldPt.x / WORLD.DIAL_RX);
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.phase !== 'PLAYING' || !this.level.allowSunRotate) return;
    this.sound.unlock();
    const rect = this.canvas.getBoundingClientRect();
    const pt = this.renderer.screenToWorld(e.clientX, e.clientY, rect, this.tf);
    if (!this.isNearSunDial(pt)) return;

    this.sunDragging = true;
    const pAngle = this.pointerAngleOnDial(pt);
    const sunPos = this.renderer.getSunEmblemPos(this.sunAngle);
    if (dist(pt, sunPos) <= 44) {
      this.dragOffsetAngle = angleDiff(pAngle, this.sunAngle);
    } else {
      this.dragOffsetAngle = 0;
      const diff = angleDiff(this.sunAngle, pAngle);
      this.applySunDelta(diff);
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const pt = this.renderer.screenToWorld(e.clientX, e.clientY, rect, this.tf);

    if (this.sunDragging && this.phase === 'PLAYING' && this.level.allowSunRotate) {
      const target = this.pointerAngleOnDial(pt) + this.dragOffsetAngle;
      const diff = angleDiff(this.sunAngle, target);
      if (Math.abs(diff) > 0.002) {
        this.applySunDelta(diff);
      }
      this.canvas.style.cursor = 'grabbing';
      return;
    }

    const hovering = this.phase === 'PLAYING' && this.level.allowSunRotate && this.isNearSunDial(pt);
    this.sunHovering = hovering;
    this.canvas.style.cursor = hovering ? 'grab' : 'default';
  };

  private handlePointerUp = (): void => {
    if (this.sunDragging) {
      this.sunDragging = false;
      this.canvas.style.cursor = this.sunHovering ? 'grab' : 'default';
    }
  };

  private handleWheel = (e: WheelEvent): void => {
    if (this.phase !== 'PLAYING' || !this.level.allowSunRotate) return;
    e.preventDefault();
    this.sound.unlock();
    const step = clamp(e.deltaY, -120, 120) * 0.0025;
    this.applySunDelta(step);
  };

  // ---- Simulation ----

  private startLoop(): void {
    this.lastTs = performance.now();
    const tick = (ts: number) => {
      const rawDt = (ts - this.lastTs) / 1000;
      this.lastTs = ts;
      const dt = Math.min(rawDt, 0.05);

      this.update(dt);
      this.render();

      if (ts - this.lastHudEmit > 60) {
        this.emitSnapshot(false);
        this.lastHudEmit = ts;
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private applySunDelta(delta: number): void {
    const prev = this.sunAngle;
    this.sunAngle = normalizeAngle(this.sunAngle + delta);
    const moved = Math.abs(angleDiff(prev, this.sunAngle));
    if (moved > 0.001) {
      this.sunRotatedRad += moved;
      if (this.sunRotatedRad > 0.14) this.hasRotatedSun = true;
      this.sound.playDialTick();
    }
  }

  private tryDash(): void {
    const p = this.player;
    if (p.dashCooldown > 0 || p.dashTimer > 0) return;

    const mv = this.getMoveInput();
    let dx = mv.x;
    let dy = mv.y;
    if (Math.hypot(dx, dy) < 0.05) {
      dx = Math.cos(p.facing);
      dy = Math.sin(p.facing);
    } else {
      const l = Math.hypot(dx, dy);
      dx /= l;
      dy /= l;
    }

    p.dashDir = { x: dx, y: dy };
    p.facing = Math.atan2(dy, dx);
    p.dashTimer = DASH_DURATION;
    p.dashCooldown = DASH_COOLDOWN;
    this.sound.playDash(p.inShadow);

    this.spawnRing(p.x, p.y, p.inShadow ? '#6DF2E5' : '#F2C15A', 18);
    for (let i = 0; i < 6; i++) {
      this.particles.push({
        x: p.x,
        y: p.y,
        vx: -dx * (60 + Math.random() * 90) + (Math.random() - 0.5) * 60,
        vy: -dy * (60 + Math.random() * 90) + (Math.random() - 0.5) * 60,
        life: 0.28 + Math.random() * 0.12,
        maxLife: 0.4,
        size: 3.5,
        color: p.inShadow ? '#6DF2E5' : '#F4CE7C',
        kind: 'spark',
      });
    }
  }

  private getMoveInput(): Vec2 {
    let x = this.touchMove.x;
    let y = this.touchMove.y;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y += 1;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x, y };
  }

  private update(dt: number): void {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 3.8);

    // Live animated title diorama
    if (this.phase === 'TITLE') {
      this.sunAngle = normalizeAngle(this.sunAngle + dt * 0.18);
      this.mirrors = computeMirrors(this.level.mirrors, this.sunAngle, this.obstacles);
      for (const sen of this.sentinels) {
        const lit = evaluateLightExposure(sen, this.sunAngle, this.obstacles, this.mirrors);
        sen.inShadow = !lit.isLit;
        sen.freezeBlend += ((sen.inShadow ? 1 : 0) - sen.freezeBlend) * Math.min(1, dt * 8);
        if (!sen.inShadow) sen.gearPhase += dt * 1.4;
      }
      return;
    }

    if (this.phase !== 'PLAYING') {
      this.updateParticles(dt);
      this.updateCallouts(dt);
      return;
    }

    this.elapsedTime += dt;

    // 1. Sun rotation (keyboard + touch + optional Solar Tide drift)
    if (this.level.allowSunRotate) {
      let rotDir = this.touchRotate;
      if (this.keys.has('KeyQ') || this.keys.has('KeyZ')) rotDir -= 1;
      if (this.keys.has('KeyE') || this.keys.has('KeyX')) rotDir += 1;
      if (rotDir !== 0) {
        this.applySunDelta(rotDir * SUN_ROTATE_SPEED * dt);
      } else if (this.mode === 'SOLAR_TIDE' && !this.sunDragging) {
        this.sunAngle = normalizeAngle(this.sunAngle + SOLAR_TIDE_DRIFT * dt);
      }
    }

    // 2. Update player movement & pushable plinth physics
    this.updatePlayer(dt);

    // 3. Recompute exact mirror rays after any sun/plinth change
    this.mirrors = computeMirrors(this.level.mirrors, this.sunAngle, this.obstacles);

    // 4. Re-evaluate player light & thermal state
    const pLight = evaluateLightExposure(this.player, this.sunAngle, this.obstacles, this.mirrors);
    this.player.inShadow = !pLight.isLit;
    this.player.inMirrorBeam = pLight.inMirrorBeam;

    if (this.player.burnGrace > 0) {
      this.player.burnGrace -= dt;
    }

    if (pLight.isLit && this.player.burnGrace <= 0) {
      const rate = pLight.inMirrorBeam ? 0.82 : 0.37;
      const dashShield = this.player.dashTimer > 0 ? 0.35 : 1;
      this.player.heat = Math.min(1, this.player.heat + rate * dashShield * dt);
      if (this.player.heat > 0.25 && !this.save.reducedMotion && Math.random() < dt * (8 + this.player.heat * 18)) {
        this.particles.push({
          x: this.player.x + (Math.random() - 0.5) * 18,
          y: this.player.y + (Math.random() - 0.5) * 14,
          vx: (Math.random() - 0.5) * 24,
          vy: -30 - Math.random() * 36,
          life: 0.28 + Math.random() * 0.16,
          maxLife: 0.44,
          size: pLight.inMirrorBeam ? 3.2 : 2.3,
          color: this.player.heat > 0.7 ? '#FF7547' : '#F6C667',
          kind: 'spark',
        });
      }
      if (this.player.heat > 0.38) {
        this.sound.playHeatWarning(this.player.heat);
      }
      if (this.player.heat >= 1) {
        this.triggerFail(pLight.inMirrorBeam ? 'mirror' : 'sun');
        return;
      }
    } else {
      this.player.heat = Math.max(0, this.player.heat - 0.92 * dt);
    }

    // 5. Update sentinels (freeze instantly when shadow falls across them!)
    if (!this.updateSentinels(dt)) {
      return;
    }

    // 6. Check collectibles
    this.checkCollectibles();

    // 7. Gate opening animation & victory check
    if (this.gateOpen) {
      this.gateOpenBlend = Math.min(1, this.gateOpenBlend + dt * 2.4);
      if (dist(this.player, this.level.gate) <= WORLD.GATE_RADIUS - 2) {
        this.completeStage();
        return;
      }
    }

    this.updateParticles(dt);
    this.updateCallouts(dt);
  }

  private updatePlayer(dt: number): void {
    const p = this.player;
    p.dashCooldown = Math.max(0, p.dashCooldown - dt * (p.inShadow ? 1.25 : 1));
    p.invulnTimer = Math.max(0, p.invulnTimer - dt);

    let speed = PLAYER_SPEED;
    let mx = 0;
    let my = 0;

    if (p.dashTimer > 0) {
      p.dashTimer -= dt;
      mx = p.dashDir.x;
      my = p.dashDir.y;
      speed = DASH_SPEED;
      p.trail.push({ x: p.x, y: p.y, alpha: 1, dash: true });
    } else {
      const mv = this.getMoveInput();
      mx = mv.x;
      my = mv.y;
      if (Math.hypot(mx, my) > 0.05) {
        p.facing = Math.atan2(my, mx);
        p.stepAccum += dt;
        if (p.stepAccum > 0.24) {
          p.stepAccum = 0;
          this.sound.playStep(p.inShadow);
          p.trail.push({ x: p.x, y: p.y, alpha: 0.7, dash: false });
        }
      }
    }

    p.vx = mx * speed;
    p.vy = my * speed;
    p.x += p.vx * dt;
    p.y += p.vy * dt;

    // Resolve collisions & push movable bronze plinths!
    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      const res = resolveCircleRect(p.x, p.y, p.radius, obs);
      if (!res.collided) continue;

      if (obs.movable && p.dashTimer <= 0 && (Math.abs(mx) > 0.1 || Math.abs(my) > 0.1)) {
        // Push along dominant contact axis
        const pushSpeed = 108;
        let pdx = 0;
        let pdy = 0;
        if (Math.abs(res.normal.x) > Math.abs(res.normal.y)) {
          pdx = -Math.sign(res.normal.x) * pushSpeed * dt;
        } else {
          pdy = -Math.sign(res.normal.y) * pushSpeed * dt;
        }

        const candidate: RectObstacle = {
          ...obs,
          x: clamp(obs.x + pdx, -WORLD.HALF_W + obs.w * 0.5, WORLD.HALF_W - obs.w * 0.5),
          y: clamp(obs.y + pdy, -WORLD.HALF_H + obs.h * 0.5, WORLD.HALF_H - obs.h * 0.5),
        };

        let blocked = false;
        for (let j = 0; j < this.obstacles.length; j++) {
          if (i === j) continue;
          if (rectsOverlap(candidate, this.obstacles[j], 2)) {
            blocked = true;
            break;
          }
        }
        // Keep plinth from overlapping gate or sentinel
        if (!blocked) {
          for (const sen of this.sentinels) {
            const sr = resolveCircleRect(sen.x, sen.y, sen.radius, candidate);
            if (sr.collided) {
              blocked = true;
              break;
            }
          }
        }

        if (!blocked && (Math.abs(candidate.x - obs.x) > 0.01 || Math.abs(candidate.y - obs.y) > 0.01)) {
          obs.x = candidate.x;
          obs.y = candidate.y;
          const now = performance.now();
          if (now - this.plinthSlideSoundAt > 180) {
            this.sound.playPlinthSlide();
            this.plinthSlideSoundAt = now;
          }
        }
      }

      // Eject player cleanly outside obstacle
      const finalRes = resolveCircleRect(p.x, p.y, p.radius, obs);
      p.x = finalRes.x;
      p.y = finalRes.y;
    }

    // Clamp to courtyard bounds
    const clamped = clampToCourtyard(p.x, p.y, p.radius);
    p.x = clamped.x;
    p.y = clamped.y;

    // Fade afterimage trail
    for (let i = p.trail.length - 1; i >= 0; i--) {
      p.trail[i].alpha -= dt * 3.4;
      if (p.trail[i].alpha <= 0) p.trail.splice(i, 1);
    }
  }

  private updateSentinels(dt: number): boolean {
    for (const sen of this.sentinels) {
      const lit = evaluateLightExposure(sen, this.sunAngle, this.obstacles, this.mirrors);
      const wasFrozen = sen.inShadow;
      sen.inShadow = !lit.isLit;
      sen.freezeBlend += ((sen.inShadow ? 1 : 0) - sen.freezeBlend) * Math.min(1, dt * 10);

      if (sen.inShadow && !wasFrozen) {
        sen.alerted = false;
        this.sound.playSentinelFreeze();
        this.spawnRing(sen.x, sen.y, '#9BC2DB', 22);
        this.callouts.push({
          x: sen.x,
          y: sen.y - 26,
          text: 'Frozen',
          color: '#B4D6EC',
          life: 0.9,
          maxLife: 0.9,
        });
      } else if (!sen.inShadow && wasFrozen) {
        this.sound.playSentinelWake();
        this.spawnRing(sen.x, sen.y, '#F2BD57', 20);
      }

      if (sen.inShadow) {
        // Solid frozen statue — player can safely brush past it
        const d = dist(this.player, sen);
        const minDist = this.player.radius + sen.radius;
        if (d < minDist && d > 0.01) {
          const nx = (this.player.x - sen.x) / d;
          const ny = (this.player.y - sen.y) / d;
          this.player.x = sen.x + nx * minDist;
          this.player.y = sen.y + ny * minDist;
        }
        continue;
      }

      // Active sunlit sentinel
      sen.gearPhase += dt * (sen.alerted ? 3.8 : 1.7);

      const distToPlayer = dist(sen, this.player);
      const canSee =
        !this.player.inShadow &&
        distToPlayer <= sen.sightRange &&
        hasLineOfSight(sen, this.player, this.obstacles);

      if (canSee) {
        if (!sen.alerted && this.time - sen.lastAlertAt > 1.2) {
          sen.lastAlertAt = this.time;
          this.callouts.push({
            x: sen.x,
            y: sen.y - 26,
            text: 'Spotted',
            color: '#FF9C78',
            life: 0.75,
            maxLife: 0.75,
          });
        }
        sen.alerted = true;
      } else if (distToPlayer > sen.sightRange * 1.15 || this.player.inShadow) {
        sen.alerted = false;
      }

      // Pick target waypoint
      let target: Vec2;
      let moveSpeed = sen.speed;
      if (sen.alerted) {
        target = { x: this.player.x, y: this.player.y };
        moveSpeed = sen.speed * 1.22;
      } else {
        target = sen.patrol[sen.patrolIndex] ?? { x: sen.x, y: sen.y };
        if (dist(sen, target) < 6 && sen.patrol.length > 1) {
          sen.patrolIndex = (sen.patrolIndex + 1) % sen.patrol.length;
          target = sen.patrol[sen.patrolIndex];
        }
      }

      const dx = target.x - sen.x;
      const dy = target.y - sen.y;
      const d = Math.hypot(dx, dy);
      if (d > 2) {
        const vx = (dx / d) * moveSpeed;
        const vy = (dy / d) * moveSpeed;
        sen.x += vx * dt;
        sen.y += vy * dt;
        sen.facing = Math.atan2(dy, dx);
      }

      for (const obs of this.obstacles) {
        const res = resolveCircleRect(sen.x, sen.y, sen.radius, obs);
        sen.x = res.x;
        sen.y = res.y;
      }
      const cl = clampToCourtyard(sen.x, sen.y, sen.radius);
      sen.x = cl.x;
      sen.y = cl.y;

      // Capture check (active sentinel only!)
      if (dist(this.player, sen) < this.player.radius + sen.radius - 3) {
        this.triggerFail('sentinel');
        return false;
      }
    }
    return true;
  }

  private checkCollectibles(): void {
    let chimesDone = 0;
    let chimesTotal = 0;

    for (const c of this.collectibles) {
      if (c.kind === 'chime') chimesTotal++;
      if (c.collected) {
        if (c.kind === 'chime') chimesDone++;
        continue;
      }
      const pickupR = c.kind === 'chime' ? 25 : 22;
      if (dist(this.player, c) <= pickupR) {
        c.collected = true;
        if (c.kind === 'chime') {
          this.hasCollectedChime = true;
          this.sound.playChime(chimesDone);
          chimesDone++;
          this.spawnBurst(c.x, c.y, '#6DF2E5', 14);
          this.spawnRing(c.x, c.y, '#9AFBF1', 26);
          this.callouts.push({
            x: c.x,
            y: c.y - 20,
            text: 'Chime',
            color: '#9AFBF1',
            life: 0.85,
            maxLife: 0.85,
          });
        } else {
          this.sound.playStarMote();
          this.spawnBurst(c.x, c.y, '#F6CE70', 12);
          this.spawnRing(c.x, c.y, '#FFE8A6', 22);
          this.callouts.push({
            x: c.x,
            y: c.y - 20,
            text: 'Star Mote',
            color: '#FFE59B',
            life: 0.85,
            maxLife: 0.85,
          });
        }
      }
    }

    if (!this.gateOpen && chimesTotal > 0 && chimesDone >= chimesTotal) {
      this.gateOpen = true;
      this.sound.playGateOpen();
      this.spawnRing(this.level.gate.x, this.level.gate.y, '#72EFE2', 42);
      this.callouts.push({
        x: this.level.gate.x,
        y: this.level.gate.y - 38,
        text: 'Gate Unsealed',
        color: '#9AFBF1',
        life: 1.4,
        maxLife: 1.4,
      });
    }
  }

  private triggerFail(reason: 'sun' | 'mirror' | 'sentinel'): void {
    this.failReason = reason;
    this.phase = 'GAME_OVER';
    this.shake = 1.0;
    this.sound.playFail();
    this.spawnBurst(this.player.x, this.player.y, reason === 'sentinel' ? '#FF8C61' : '#F6BA59', 22);
    this.spawnRing(this.player.x, this.player.y, '#E86541', 36);
    this.emitSnapshot(true);
  }

  private completeStage(): void {
    this.sound.playStageClear();
    this.spawnBurst(this.level.gate.x, this.level.gate.y, '#7DF5E8', 24);

    const motesTotal = this.collectibles.filter((c) => c.kind === 'star').length;
    const motesCollected = this.collectibles.filter((c) => c.kind === 'star' && c.collected).length;
    const gotAllMotes = motesTotal === 0 || motesCollected >= motesTotal;
    const gotParTime = this.elapsedTime <= this.level.parTime;
    const starsEarned = 1 + (gotAllMotes ? 1 : 0) + (gotParTime ? 1 : 0);

    const prev = getStageRecord(this.save, this.level.id);
    const isNewBestTime = prev.bestTime === null || this.elapsedTime < prev.bestTime;
    const rotatedDeg = Math.round((this.sunRotatedRad * 180) / Math.PI);

    this.save.records[this.level.id] = {
      cleared: true,
      bestTime: isNewBestTime ? this.elapsedTime : prev.bestTime,
      bestStars: Math.max(prev.bestStars, starsEarned),
      collectedAllMotes: prev.collectedAllMotes || gotAllMotes,
      bestRotations:
        prev.bestRotations === null ? rotatedDeg : Math.min(prev.bestRotations, rotatedDeg),
    };
    this.save.unlockedStage = Math.max(
      this.save.unlockedStage,
      Math.min(LEVELS.length, this.level.id + 1),
    );
    persistSaveData(this.save);

    this.stageSummary = {
      time: this.elapsedTime,
      parTime: this.level.parTime,
      starsEarned,
      gotClear: true,
      gotAllMotes,
      gotParTime,
      motesCollected,
      motesTotal,
      sunRotatedDeg: rotatedDeg,
      isNewBestTime,
    };

    this.phase = this.level.id === LEVELS.length ? 'VICTORY' : 'STAGE_CLEAR';
    this.emitSnapshot(true);
  }

  private spawnRing(x: number, y: number, color: string, size: number): void {
    this.particles.push({
      x,
      y,
      vx: 0,
      vy: 0,
      life: 0.42,
      maxLife: 0.42,
      size,
      color,
      kind: 'ring',
    });
  }

  private spawnBurst(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.3;
      const spd = 45 + Math.random() * 145;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
        size: 3.5 + Math.random() * 3,
        color,
        kind: i % 2 === 0 ? 'shard' : 'spark',
      });
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.94;
      pt.vy *= 0.94;
    }
  }

  private updateCallouts(dt: number): void {
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.life -= dt;
      c.y -= dt * 22;
      if (c.life <= 0) this.callouts.splice(i, 1);
    }
  }

  private render(): void {
    this.tf = this.renderer.computeTransform(
      this.tf.width,
      this.tf.height,
      this.phase === 'TITLE',
    );
    this.renderer.render(this.ctx, this.tf, {
      phase: this.phase,
      time: this.time,
      sunAngle: this.sunAngle,
      allowSunRotate: this.level.allowSunRotate,
      sunDragging: this.sunDragging,
      sunHovering: this.sunHovering,
      solarTide: this.mode === 'SOLAR_TIDE',
      hasRotatedSun: this.hasRotatedSun,
      hasCollectedChime: this.hasCollectedChime,
      obstacles: this.obstacles,
      mirrors: this.mirrors,
      sentinels: this.sentinels,
      collectibles: this.collectibles,
      player: this.player,
      gate: this.level.gate,
      gateOpen: this.gateOpen,
      gateOpenBlend: this.gateOpenBlend,
      particles: this.particles,
      callouts: this.callouts,
      hints: this.level.hints,
      shake: this.shake,
      reducedMotion: this.save.reducedMotion,
      stageTitle: this.level.title,
    });
  }

  private emitSnapshot(force: boolean): void {
    if (!force && this.phase === 'TITLE') return;

    const chimesTotal = this.collectibles.filter((c) => c.kind === 'chime').length;
    const chimesCollected = this.collectibles.filter((c) => c.kind === 'chime' && c.collected).length;
    const starsTotal = this.collectibles.filter((c) => c.kind === 'star').length;
    const starsCollected = this.collectibles.filter((c) => c.kind === 'star' && c.collected).length;
    const frozenSentinels = this.sentinels.filter((s) => s.inShadow).length;
    const activeMirrors = this.mirrors.filter((m) => m.active).length;

    const deg = (((this.sunAngle * 180) / Math.PI) % 360 + 360) % 360;

    this.onSnapshot({
      phase: this.phase,
      mode: this.mode,
      stageId: this.level.id,
      stageRoman: this.level.roman,
      stageTitle: this.level.title,
      stageSubtitle: this.level.subtitle,
      totalStages: LEVELS.length,
      elapsedTime: this.elapsedTime,
      parTime: this.level.parTime,
      heat: this.player.heat,
      inShadow: this.player.inShadow,
      inMirrorBeam: this.player.inMirrorBeam,
      chimesCollected,
      chimesTotal,
      starsCollected,
      starsTotal,
      gateOpen: this.gateOpen,
      sunAngleDeg: Math.round(deg),
      allowSunRotate: this.level.allowSunRotate,
      sunRotatedDeg: Math.round((this.sunRotatedRad * 180) / Math.PI),
      dashReady: clamp(1 - this.player.dashCooldown / DASH_COOLDOWN, 0, 1),
      frozenSentinels,
      totalSentinels: this.sentinels.length,
      activeMirrors,
      totalMirrors: this.mirrors.length,
      failReason: this.failReason,
      stageSummary: this.stageSummary,
      save: { ...this.save, records: { ...this.save.records } },
    });
  }
}
