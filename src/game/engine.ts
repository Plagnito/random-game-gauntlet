import { SoundEngine } from './audio';
import {
  DifficultyFamily,
  GeneratedCourtyard,
  generateCourtyard,
  getDailySeed,
} from './architect';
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
import { LEVELS } from './levels';
import { GameRenderer3D } from './renderer3d';
import { getStageRecord, loadSaveData, persistSaveData } from './storage';
import {
  CameraMode,
  CollectibleState,
  FloatingCallout,
  GameMode,
  GamePhase,
  HudSnapshot,
  LevelDef,
  MirrorDef,
  MirrorState,
  Particle,
  PlateState,
  PlayerState,
  RectObstacle,
  SaveData,
  SentinelState,
  Vec2,
  WORLD,
} from './types';

const PLAYER_SPEED = SOLAR_RULES.PLAYER_SPEED;
const DASH_SPEED = SOLAR_RULES.DASH_SPEED;
const DASH_DURATION = SOLAR_RULES.DASH_DURATION;
const DASH_COOLDOWN = SOLAR_RULES.DASH_COOLDOWN;
const SUN_ROTATE_SPEED = SOLAR_RULES.SUN_ROTATE_SPEED;
const SOLAR_TIDE_DRIFT = SOLAR_RULES.SOLAR_TIDE_DRIFT;
const TURN_STEP_RAD = (SOLAR_RULES.TURN_BUDGET_STEP_DEG * Math.PI) / 180;

export class UmbraEngine {
  private mountEl: HTMLElement;
  private domCanvas: HTMLCanvasElement | null = null;
  private renderer: GameRenderer3D;
  private sound: SoundEngine;
  private onSnapshot: (snap: HudSnapshot) => void;

  private loopId: number | null = null;
  private disposed = false;
  private lastTs = 0;
  private time = 0;
  private lastHudEmit = 0;

  private save: SaveData;
  private phase: GamePhase = 'TITLE';
  private mode: GameMode = 'STANDARD';
  private cameraMode: CameraMode = 'OBLIQUE';
  private currentStageIndex = 0;
  private level: LevelDef = LEVELS[0];
  private levelKey = 'init';
  private levelGenCounter = 0;

  private sunAngle = LEVELS[0].startSunAngle;
  private sunRotatedRad = 0;
  private hasRotatedSun = false;
  private hasCollectedChime = false;
  private elapsedTime = 0;
  private failReason?: 'sun' | 'mirror' | 'sentinel';
  private stageSummary?: HudSnapshot['stageSummary'];
  private architectResult?: GeneratedCourtyard;
  private architectSummary?: HudSnapshot['architectSummary'];
  private architectDifficulty: DifficultyFamily = 'DUSK';
  private showHintPath = false;
  private generationError?: string;
  private architectStats = {
    completed: 0,
    bestScore: 0,
    byDifficulty: { DUSK: 0, ECLIPSE: 0, OBSIDIAN: 0 } as Record<DifficultyFamily, number>,
    recentSeeds: [] as Array<{ seed: string; difficulty: DifficultyFamily; archetype: string; time: number }>,
  };

  // 2P Duel (in-memory only — zero persistent storage)
  private p1Wins = 0;
  private p2Wins = 0;
  private bestOf: 3 | 5 = 3;
  private matchWinner: 'P1' | 'P2' | null = null;
  private lastWinner: 'P1' | 'P2' | null = null;
  private flareTimer = 0;
  private flareCooldown = 0;
  private cloakTimer = 0;
  private cloakCooldown = 0;

  // Undo history (bounded in-memory stack)
  private undoStack: Array<{
    sunAngle: number;
    sunRotatedRad: number;
    playerX: number;
    playerY: number;
    mirrorAngles: Record<string, number>;
  }> = [];
  private sunKeyUndoCaptured = false;

  // Step-by-step witness ghost index (-1 = hidden)
  private witnessGhostStep = -1;

  // Subtle camera orbit yaw (radians, right-drag)
  private cameraYaw = 0;
  private orbitDragging = false;
  private orbitLastX = 0;

  private obstacles: RectObstacle[] = [];
  private activeObstacles: RectObstacle[] = [];
  private openBarrierIds = new Set<string>();
  private plateStates: PlateState[] = [];
  private mirrorsDef: MirrorDef[] = [];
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
  private plinthDustAt = 0;
  private remoteMirrorIndex = 0;

  // Input state
  private keys = new Set<string>();
  private touchMove: Vec2 = { x: 0, y: 0 };
  private touchRotate = 0;
  private padMove: Vec2 = { x: 0, y: 0 };
  private padRotate = 0;
  private padPrevButtons: Record<string, boolean> = {};
  private sunDragging = false;
  private sunHovering = false;
  private dragOffsetAngle = 0;

  constructor(container: HTMLElement, onSnapshot: (snap: HudSnapshot) => void) {
    this.mountEl = container;
    this.renderer = new GameRenderer3D();
    this.renderer.mount(container);
    this.domCanvas = this.renderer.getDomElement();
    this.sound = new SoundEngine();
    this.onSnapshot = onSnapshot;

    this.save = loadSaveData();
    this.sound.configure(this.save.muted, this.save.volume);

    // Load showcase Stage VII (Twin Equinox) or VI (Grand Orrery) for live 3D title diorama
    this.loadLevel(5, false);
    this.phase = 'TITLE';

    this.handleResize();
    this.bindEvents();
    this.emitSnapshot(true);
    this.startLoop();
  }

  private isTwoPlayer(): boolean {
    return this.mode === 'COOP_2P' || this.mode === 'VERSUS_2P';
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

  private syncWorldOptics(triggerAudio: boolean): void {
    const prevOpen = new Set(this.openBarrierIds);
    const res = evaluatePlatesAndBarriers(
      this.level.plates,
      this.obstacles,
      this.sunAngle,
      this.mirrorsDef,
      this.level.bounds,
    );
    this.plateStates = res.plateStates;
    this.openBarrierIds = res.openBarrierIds;
    this.activeObstacles = res.activeObstacles;
    this.mirrors = res.mirrors;

    if (triggerAudio && this.phase === 'PLAYING') {
      for (const id of this.openBarrierIds) {
        if (!prevOpen.has(id)) {
          this.sound.playPlateToggle(true);
          const bar = this.obstacles.find((o) => o.id === id);
          if (bar) this.spawnRing(bar.x, bar.y, '#72EFE2', 34);
        }
      }
      for (const id of prevOpen) {
        if (!this.openBarrierIds.has(id)) {
          this.sound.playPlateToggle(false);
        }
      }
    }
  }

  private loadLevel(index: number, resetProgressFlags = true, overrideLevel?: LevelDef): void {
    const safeIdx = clamp(index, 0, LEVELS.length - 1);
    this.currentStageIndex = safeIdx;
    this.level = overrideLevel ?? LEVELS[safeIdx];
    this.levelGenCounter += 1;
    this.levelKey = `${this.level.id}-${this.level.architectMeta?.seed ?? 'std'}-${this.levelGenCounter}`;
    this.sunAngle = this.level.startSunAngle;
    this.sunRotatedRad = 0;
    this.elapsedTime = 0;
    this.flareTimer = 0;
    this.flareCooldown = 0;
    this.cloakTimer = 0;
    this.cloakCooldown = 0;
    this.undoStack = [];
    this.sunKeyUndoCaptured = false;
    this.witnessGhostStep = -1;
    this.cameraYaw = 0;
    this.failReason = undefined;
    this.stageSummary = undefined;
    this.architectSummary = undefined;
    this.gateOpen = false;
    this.gateOpenBlend = 0;
    this.particles = [];
    this.callouts = [];
    this.shake = 0;
    this.remoteMirrorIndex = 0;

    if (resetProgressFlags) {
      this.hasRotatedSun = false;
      this.hasCollectedChime = false;
      this.showHintPath = false;
    }

    this.obstacles = this.level.obstacles.map((o) => ({
      ...o,
      track: o.track ? { ...o.track, stops: o.track.stops.slice() } : undefined,
    }));
    this.mirrorsDef = this.level.mirrors.map((m) => ({ ...m }));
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
      stationary: Boolean(s.stationary),
      inShadow: false,
      alerted: false,
      freezeBlend: 0,
      gearPhase: 0,
      lastAlertAt: -10,
    }));
    this.player = this.createPlayer(this.level.playerStart);
    this.openBarrierIds.clear();
    this.syncWorldOptics(false);

    for (const sen of this.sentinels) {
      const lit = evaluateLightExposure(sen, this.sunAngle, this.activeObstacles, this.mirrors);
      sen.inShadow = !lit.isLit;
      sen.freezeBlend = sen.inShadow ? 1 : 0;
    }
    const pLight = evaluateLightExposure(this.player, this.sunAngle, this.activeObstacles, this.mirrors);
    this.player.inShadow = !pLight.isLit;
    this.player.inMirrorBeam = pLight.inMirrorBeam;
  }

  // ---- Public UI API ----

  public startGame(stageId?: number, mode?: GameMode): void {
    this.sound.unlock();
    if (mode) this.mode = mode;
    if (this.mode === 'ARCHITECT') this.mode = 'STANDARD';
    this.architectResult = undefined;
    this.generationError = undefined;
    const target = stageId ? stageId - 1 : Math.max(0, (this.save.lastStage || 1) - 1);
    this.loadLevel(target);
    this.phase = 'PLAYING';
    this.save.lastStage = this.level.id;
    persistSaveData(this.save);
    this.emitSnapshot(true);
  }

  public startArchitect(difficulty?: DifficultyFamily, customSeed?: string): boolean {
    this.sound.unlock();
    if (difficulty) this.architectDifficulty = difficulty;
    this.generationError = undefined;
    try {
      const gen = generateCourtyard({
        difficulty: this.architectDifficulty,
        seed: customSeed && customSeed.trim().length > 0 ? customSeed : undefined,
      });
      this.architectResult = gen;
      this.mode = 'ARCHITECT';
      this.loadLevel(0, true, gen.level);
      this.phase = 'PLAYING';
      this.emitSnapshot(true);
      return true;
    } catch (err) {
      this.generationError = err instanceof Error ? err.message : 'Unable to generate a verified courtyard.';
      this.emitSnapshot(true);
      return false;
    }
  }

  public startDailyArchitect(difficulty?: DifficultyFamily): boolean {
    const diff = difficulty ?? this.architectDifficulty;
    return this.startArchitect(diff, getDailySeed());
  }

  public setArchitectDifficulty(diff: DifficultyFamily): void {
    this.architectDifficulty = diff;
    this.emitSnapshot(true);
  }

  public toggleWitnessPreview(): void {
    this.showHintPath = !this.showHintPath;
    if (!this.showHintPath) {
      this.witnessGhostStep = -1;
    } else if (this.level.architectMeta?.witnessActions?.length) {
      this.witnessGhostStep = 0;
    }
    this.emitSnapshot(true);
  }

  public stepWitnessGhost(delta: number): void {
    const total = this.level.architectMeta?.witnessActions?.length ?? 0;
    if (total === 0) return;
    if (this.witnessGhostStep < 0) {
      this.witnessGhostStep = delta >= 0 ? 0 : total;
    } else {
      this.witnessGhostStep = clamp(this.witnessGhostStep + delta, 0, total);
    }
    this.showHintPath = true;
    this.emitSnapshot(true);
  }

  public clearWitnessGhost(): void {
    this.witnessGhostStep = -1;
    this.emitSnapshot(true);
  }

  public toggleCameraMode(): void {
    this.cameraMode = this.cameraMode === 'OBLIQUE' ? 'TOPDOWN' : 'OBLIQUE';
    this.emitSnapshot(true);
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.emitSnapshot(true);
  }

  public resetCameraYaw(): void {
    this.cameraYaw = 0;
    this.emitSnapshot(true);
  }

  public setMode(mode: GameMode): void {
    this.sound.unlock();
    this.mode = mode;
    this.emitSnapshot(true);
  }

  public restartStage(): void {
    this.sound.unlock();
    if (this.mode === 'VERSUS_2P' && this.matchWinner !== null) {
      this.p1Wins = 0;
      this.p2Wins = 0;
      this.matchWinner = null;
      this.lastWinner = null;
    }
    if (this.mode === 'ARCHITECT' && this.architectResult) {
      this.loadLevel(0, true, this.architectResult.level);
    } else {
      this.loadLevel(this.currentStageIndex);
    }
    this.phase = 'PLAYING';
    this.emitSnapshot(true);
  }

  public resetDuelScores(): void {
    this.p1Wins = 0;
    this.p2Wins = 0;
    this.matchWinner = null;
    this.lastWinner = null;
    this.emitSnapshot(true);
  }

  public setDuelBestOf(bo: 3 | 5): void {
    this.bestOf = bo;
    this.matchWinner = null;
    const needed = Math.ceil(bo / 2);
    if (this.p1Wins >= needed) this.matchWinner = 'P1';
    else if (this.p2Wins >= needed) this.matchWinner = 'P2';
    this.emitSnapshot(true);
  }

  private pushUndoSnapshot(): void {
    const mirrorAngles: Record<string, number> = {};
    for (const m of this.mirrorsDef) {
      mirrorAngles[m.id] = m.beamAngle;
    }
    this.undoStack.push({
      sunAngle: this.sunAngle,
      sunRotatedRad: this.sunRotatedRad,
      playerX: this.player.x,
      playerY: this.player.y,
      mirrorAngles,
    });
    if (this.undoStack.length > 20) {
      this.undoStack.shift();
    }
  }

  public undo(): void {
    if (this.phase !== 'PLAYING' || this.undoStack.length === 0) return;
    this.sound.unlock();
    const snap = this.undoStack.pop()!;
    this.sunAngle = snap.sunAngle;
    this.sunRotatedRad = snap.sunRotatedRad;
    this.player.x = snap.playerX;
    this.player.y = snap.playerY;
    for (const m of this.mirrorsDef) {
      if (m.id in snap.mirrorAngles) {
        m.beamAngle = snap.mirrorAngles[m.id];
      }
    }
    this.syncWorldOptics(false);
    this.sound.playDialTick();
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
    this.architectResult = undefined;
    this.showHintPath = false;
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
    this.pushUndoSnapshot();
    this.applySunDelta(deltaRad);
    this.emitSnapshot(true);
  }

  public triggerRotateMirror(): void {
    if (this.phase !== 'PLAYING') return;
    this.sound.unlock();
    this.tryRotateNearbyMirror(false);
  }

  public triggerSolarFlare(): void {
    if (this.phase !== 'PLAYING' || this.mode !== 'VERSUS_2P') return;
    if (this.flareCooldown > 0 || this.flareTimer > 0) return;
    this.sound.unlock();
    this.flareTimer = SOLAR_RULES.SOLAR_FLARE_DURATION;
    this.flareCooldown = SOLAR_RULES.SOLAR_FLARE_COOLDOWN;
    this.shake = 0.55;
    this.sound.playSolarFlare();
    const sunPos = this.renderer.getSunEmblemPos(this.sunAngle);
    this.spawnRing(sunPos.x, sunPos.y, '#FF7B3A', 56);
    this.spawnBurst(sunPos.x, sunPos.y, '#FFBA52', 14);
    this.emitSnapshot(true);
  }

  public triggerShadeCloak(): void {
    if (this.phase !== 'PLAYING' || this.mode !== 'VERSUS_2P') return;
    if (this.cloakCooldown > 0 || this.cloakTimer > 0) return;
    this.sound.unlock();
    this.cloakTimer = SOLAR_RULES.SHADE_CLOAK_DURATION;
    this.cloakCooldown = SOLAR_RULES.SHADE_CLOAK_COOLDOWN;
    this.player.heat = Math.max(0, this.player.heat - 0.25);
    this.sound.playDash(true);
    this.spawnRing(this.player.x, this.player.y, '#72EFE2', 36);
    this.emitSnapshot(true);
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
    this.disposed = true;
    if (this.loopId !== null) this.renderer.cancelScheduledFrame(this.loopId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    if (this.domCanvas) {
      this.domCanvas.removeEventListener('pointerdown', this.handlePointerDown);
      this.domCanvas.removeEventListener('wheel', this.handleWheel);
      this.domCanvas.removeEventListener('contextmenu', this.handleContextMenu);
      this.domCanvas.removeEventListener('dblclick', this.handleDblClick);
    }
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.renderer.dispose();
  }

  // ---- Events ----

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    if (this.domCanvas) {
      this.domCanvas.addEventListener('pointerdown', this.handlePointerDown);
      this.domCanvas.addEventListener('wheel', this.handleWheel, { passive: false });
      this.domCanvas.addEventListener('contextmenu', this.handleContextMenu);
      this.domCanvas.addEventListener('dblclick', this.handleDblClick);
    }
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
  }

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleDblClick = (): void => {
    if (this.phase === 'PLAYING' && Math.abs(this.cameraYaw) > 0.01) {
      this.resetCameraYaw();
    }
  };

  private handleResize = (): void => {
    const width = this.mountEl.clientWidth || window.innerWidth;
    const height = this.mountEl.clientHeight || window.innerHeight;
    this.renderer.resize(width, height);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.sunDragging = false;
    this.orbitDragging = false;
    this.touchRotate = 0;
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }

    this.sound.unlock();

    if (code === 'KeyM') {
      this.setMuted(!this.save.muted);
      return;
    }

    if (code === 'KeyV' || code === 'KeyC') {
      this.toggleCameraMode();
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

    if (this.phase === 'ARCHITECT_CLEAR' && (code === 'Enter' || code === 'Space')) {
      this.startArchitect(this.architectDifficulty);
      return;
    }

    if (this.phase === 'STAGE_CLEAR' && (code === 'Enter' || code === 'Space')) {
      if (this.mode === 'VERSUS_2P') {
        this.restartStage();
      } else {
        this.nextStage();
      }
      return;
    }

    if (this.phase === 'PLAYING') {
      if (code === 'KeyR') {
        this.restartStage();
        return;
      }
      if ((code === 'Backspace' || (!this.isTwoPlayer() && code === 'KeyU')) && !e.repeat) {
        e.preventDefault();
        this.undo();
        return;
      }
      if (code === 'Space' && !e.repeat) {
        this.tryDash();
      }
      if ((code === 'ShiftLeft' || code === 'ShiftRight') && !e.repeat) {
        if (this.mode === 'VERSUS_2P') {
          this.triggerShadeCloak();
        } else {
          this.tryDash();
        }
      }
      if (code === 'KeyF' && !e.repeat) {
        if (this.getNearestRotatableMirror()) {
          this.tryRotateNearbyMirror(false);
        } else if (this.mode === 'VERSUS_2P') {
          this.triggerShadeCloak();
        }
      }
      if (this.mode === 'COOP_2P' && (code === 'Enter' || code === 'KeyU') && !e.repeat) {
        this.tryRotateNearbyMirror(true);
      }
      if (this.mode === 'VERSUS_2P' && (code === 'Enter' || code === 'KeyU') && !e.repeat) {
        this.triggerSolarFlare();
      }
    }

    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private isNearSunDial(worldPt: Vec2): boolean {
    const sunPos = this.renderer.getSunEmblemPos(this.sunAngle);
    if (dist(worldPt, sunPos) <= 52) return true;
    const normDist = Math.hypot(worldPt.x / WORLD.DIAL_RX, worldPt.y / WORLD.DIAL_RY);
    return normDist >= 0.84 && normDist <= 1.18;
  }

  private pointerAngleOnDial(worldPt: Vec2): number {
    return Math.atan2(worldPt.y / WORLD.DIAL_RY, worldPt.x / WORLD.DIAL_RX);
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.phase !== 'PLAYING' || !this.domCanvas) return;
    this.sound.unlock();

    // Right-drag subtle 3D camera yaw orbit
    if (e.button === 2) {
      this.orbitDragging = true;
      this.orbitLastX = e.clientX;
      this.domCanvas.style.cursor = 'ew-resize';
      return;
    }

    const rect = this.domCanvas.getBoundingClientRect();

    // Direct click-to-rotate on rotatable 3D mirrors (works solo & P2 in 2P Coop!)
    if (e.button === 0 && this.mode !== 'VERSUS_2P') {
      const pickedMirrorId = this.renderer.pickMirrorAt(e.clientX, e.clientY, rect, this.mirrorsDef);
      if (pickedMirrorId) {
        const target = this.mirrorsDef.find((m) => m.id === pickedMirrorId);
        if (target) {
          this.rotateMirrorDef(target);
          return;
        }
      }
    }

    if (!this.level.allowSunRotate) return;
    const pt = this.renderer.screenToWorld(e.clientX, e.clientY, rect);
    if (!this.isNearSunDial(pt)) return;

    this.pushUndoSnapshot();
    this.sunDragging = true;
    const pAngle = this.pointerAngleOnDial(pt);
    const sunPos = this.renderer.getSunEmblemPos(this.sunAngle);
    if (dist(pt, sunPos) <= 52) {
      this.dragOffsetAngle = angleDiff(pAngle, this.sunAngle);
    } else {
      this.dragOffsetAngle = 0;
      const diff = angleDiff(this.sunAngle, pAngle);
      this.applySunDelta(diff);
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.domCanvas) return;

    if (this.orbitDragging && this.phase === 'PLAYING') {
      const dx = e.clientX - this.orbitLastX;
      this.orbitLastX = e.clientX;
      this.cameraYaw = clamp(this.cameraYaw - dx * 0.006, -1.1, 1.1);
      this.domCanvas.style.cursor = 'ew-resize';
      return;
    }

    const rect = this.domCanvas.getBoundingClientRect();
    const pt = this.renderer.screenToWorld(e.clientX, e.clientY, rect);

    if (this.sunDragging && this.phase === 'PLAYING' && this.level.allowSunRotate) {
      const target = this.pointerAngleOnDial(pt) + this.dragOffsetAngle;
      const diff = angleDiff(this.sunAngle, target);
      if (Math.abs(diff) > 0.002) {
        this.applySunDelta(diff);
      }
      this.domCanvas.style.cursor = 'grabbing';
      return;
    }

    const hoveringMirror =
      this.phase === 'PLAYING' &&
      this.mode !== 'VERSUS_2P' &&
      Boolean(this.renderer.pickMirrorAt(e.clientX, e.clientY, rect, this.mirrorsDef));
    const hovering = this.phase === 'PLAYING' && this.level.allowSunRotate && this.isNearSunDial(pt);
    this.sunHovering = hovering;
    this.domCanvas.style.cursor = hoveringMirror ? 'pointer' : hovering ? 'grab' : 'default';
  };

  private handlePointerUp = (): void => {
    if (this.orbitDragging) {
      this.orbitDragging = false;
      if (this.domCanvas) this.domCanvas.style.cursor = this.sunHovering ? 'grab' : 'default';
    }
    if (this.sunDragging) {
      this.sunDragging = false;
      if (this.domCanvas) {
        this.domCanvas.style.cursor = this.sunHovering ? 'grab' : 'default';
      }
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
    const tick = () => {
      if (this.disposed) return;
      const ts = performance.now();
      const rawDt = (ts - this.lastTs) / 1000;
      this.lastTs = ts;
      const dt = Math.min(rawDt, 0.05);

      this.update(dt);
      this.render();

      if (ts - this.lastHudEmit > 60) {
        this.emitSnapshot(false);
        this.lastHudEmit = ts;
      }

      this.loopId = this.renderer.afterDraw(tick);
    };
    this.loopId = this.renderer.afterDraw(tick);
  }

  private getRemainingSunRad(): number | null {
    if (!this.level.sunTurnBudget || this.mode === 'VERSUS_2P') return null;
    return Math.max(0, this.level.sunTurnBudget * TURN_STEP_RAD - this.sunRotatedRad);
  }

  private applySunDelta(delta: number): void {
    let actual = delta;
    const rem = this.getRemainingSunRad();
    if (rem !== null) {
      if (rem <= 0.001) return;
      if (Math.abs(actual) > rem) {
        actual = Math.sign(actual) * rem;
      }
    }

    const prev = this.sunAngle;
    this.sunAngle = normalizeAngle(this.sunAngle + actual);
    const moved = Math.abs(angleDiff(prev, this.sunAngle));
    if (moved > 0.001) {
      this.sunRotatedRad += moved;
      if (this.sunRotatedRad > 0.14) this.hasRotatedSun = true;
      this.sound.playDialTick();
    }
  }

  private getNearestRotatableMirror(): MirrorDef | null {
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

  private rotateMirrorDef(target: MirrorDef): void {
    this.pushUndoSnapshot();
    const step = target.rotationStep ?? Math.PI * 0.5;
    target.beamAngle = normalizeAngle(target.beamAngle + step);
    this.sound.playMirrorRotate();
    this.spawnRing(target.x, target.y, '#72EFE2', 32);
    this.syncWorldOptics(true);
    this.emitSnapshot(true);
  }

  private tryRotateNearbyMirror(remote: boolean): void {
    let target: MirrorDef | null = null;
    if (remote) {
      const rotatables = this.mirrorsDef.filter((m) => m.rotatable);
      if (rotatables.length === 0) return;
      target = rotatables[this.remoteMirrorIndex % rotatables.length];
      this.remoteMirrorIndex += 1;
    } else {
      target = this.getNearestRotatableMirror();
    }
    if (!target) return;
    this.rotateMirrorDef(target);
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
    let x = this.touchMove.x + this.padMove.x;
    let y = this.touchMove.y + this.padMove.y;
    // KeyW/KeyA/KeyS/KeyD automatically match physical ZQSD on AZERTY & WASD on QWERTY
    if (this.keys.has('KeyA')) x -= 1;
    if (this.keys.has('KeyD')) x += 1;
    if (this.keys.has('KeyW')) y -= 1;
    if (this.keys.has('KeyS')) y += 1;

    // In 1P modes, arrow keys also move the character
    if (!this.isTwoPlayer()) {
      if (this.keys.has('ArrowLeft')) x -= 1;
      if (this.keys.has('ArrowRight')) x += 1;
      if (this.keys.has('ArrowUp')) y -= 1;
      if (this.keys.has('ArrowDown')) y += 1;
    }

    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x, y };
  }

  private pollGamepads(): void {
    const getPads = navigator.getGamepads?.bind(navigator);
    if (!getPads) return;
    const pads = getPads();
    const dead = 0.22;

    const justPressed = (key: string, pressed: boolean): boolean => {
      const was = Boolean(this.padPrevButtons[key]);
      this.padPrevButtons[key] = pressed;
      return pressed && !was;
    };

    this.padMove = { x: 0, y: 0 };
    this.padRotate = 0;

    // Pad 0 -> P1 Runner
    const p1 = pads[0];
    if (p1) {
      const ax = Math.abs(p1.axes[0] ?? 0) > dead ? (p1.axes[0] ?? 0) : 0;
      const ay = Math.abs(p1.axes[1] ?? 0) > dead ? (p1.axes[1] ?? 0) : 0;
      this.padMove = { x: ax, y: ay };
      if (justPressed('p1-dash', Boolean(p1.buttons[0]?.pressed))) this.tryDash();
      if (justPressed('p1-mirror', Boolean(p1.buttons[2]?.pressed))) this.tryRotateNearbyMirror(false);
      if (this.mode === 'VERSUS_2P' && justPressed('p1-cloak', Boolean(p1.buttons[4]?.pressed || p1.buttons[5]?.pressed))) {
        this.triggerShadeCloak();
      }
      if (!this.isTwoPlayer()) {
        if (p1.buttons[4]?.pressed) this.padRotate -= 1;
        if (p1.buttons[5]?.pressed) this.padRotate += 1;
      }
    }

    // Pad 1 -> P2 Sun Keeper (when 2P mode active)
    const p2 = this.isTwoPlayer() ? pads[1] : null;
    if (p2) {
      const rx = Math.abs(p2.axes[0] ?? 0) > dead ? (p2.axes[0] ?? 0) : 0;
      let r = rx;
      if (p2.buttons[4]?.pressed || p2.buttons[14]?.pressed) r -= 1;
      if (p2.buttons[5]?.pressed || p2.buttons[15]?.pressed) r += 1;
      this.padRotate = clamp(r, -1, 1);
      if (justPressed('p2-act', Boolean(p2.buttons[0]?.pressed || p2.buttons[2]?.pressed))) {
        if (this.mode === 'VERSUS_2P') this.triggerSolarFlare();
        else if (this.mode === 'COOP_2P') this.tryRotateNearbyMirror(true);
      }
    }
  }

  private update(dt: number): void {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 3.8);

    // Live animated 3D title diorama
    if (this.phase === 'TITLE') {
      this.sunAngle = normalizeAngle(this.sunAngle + dt * 0.16);
      this.syncWorldOptics(false);
      for (const sen of this.sentinels) {
        const lit = evaluateLightExposure(sen, this.sunAngle, this.activeObstacles, this.mirrors);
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

    // Poll Web Gamepads (zero external deps, 100% standalone)
    this.pollGamepads();

    // Solar Flare & Shade Cloak timers (2P Duel)
    if (this.flareTimer > 0) this.flareTimer = Math.max(0, this.flareTimer - dt);
    if (this.flareCooldown > 0) this.flareCooldown = Math.max(0, this.flareCooldown - dt);
    if (this.cloakTimer > 0) this.cloakTimer = Math.max(0, this.cloakTimer - dt);
    if (this.cloakCooldown > 0) this.cloakCooldown = Math.max(0, this.cloakCooldown - dt);

    // 1. Sun rotation (1P Q/E or 2P ArrowLeft/ArrowRight + J/L + touch + gamepad + Solar Tide drift)
    if (this.level.allowSunRotate) {
      let rotDir = this.touchRotate + this.padRotate;
      if (this.isTwoPlayer()) {
        if (this.keys.has('ArrowLeft') || this.keys.has('KeyJ')) rotDir -= 1;
        if (this.keys.has('ArrowRight') || this.keys.has('KeyL')) rotDir += 1;
      } else {
        if (this.keys.has('KeyQ') || this.keys.has('KeyZ')) rotDir -= 1;
        if (this.keys.has('KeyE') || this.keys.has('KeyX')) rotDir += 1;
      }
      rotDir = clamp(rotDir, -1, 1);

      if (Math.abs(rotDir) > 0.05) {
        if (!this.sunKeyUndoCaptured) {
          this.pushUndoSnapshot();
          this.sunKeyUndoCaptured = true;
        }
        this.applySunDelta(rotDir * SUN_ROTATE_SPEED * dt);
      } else {
        this.sunKeyUndoCaptured = false;
        if (this.mode === 'SOLAR_TIDE' && !this.sunDragging) {
          this.sunAngle = normalizeAngle(this.sunAngle + SOLAR_TIDE_DRIFT * dt);
        }
      }
    }

    // 2. Update plates/barriers/mirrors BEFORE player collision so barriers react instantly
    this.syncWorldOptics(true);

    // 3. Update player movement & pushable plinth physics
    this.updatePlayer(dt);

    // 4. Recompute optics after any plinth push
    this.syncWorldOptics(true);

    // 5. Evaluate player light & thermal state (Shade Cloak shields P1 completely!)
    const pLight = evaluateLightExposure(this.player, this.sunAngle, this.activeObstacles, this.mirrors);
    const cloaked = this.cloakTimer > 0;
    this.player.inShadow = cloaked || !pLight.isLit;
    this.player.inMirrorBeam = !cloaked && pLight.inMirrorBeam;

    if (this.player.burnGrace > 0) {
      this.player.burnGrace -= dt;
    }

    if (!cloaked && pLight.isLit && this.player.burnGrace <= 0) {
      const flareMult = this.flareTimer > 0 ? SOLAR_RULES.SOLAR_FLARE_MULT : 1;
      const rate = (pLight.inMirrorBeam ? SOLAR_RULES.HEAT_RATE_MIRROR : SOLAR_RULES.HEAT_RATE_SUN) * flareMult;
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
      this.player.heat = Math.max(0, this.player.heat - SOLAR_RULES.COOL_RATE * dt);
    }

    // 6. Sentinels
    if (!this.updateSentinels(dt)) return;

    // 7. Collectibles
    this.checkCollectibles();

    // 8. Gate opening animation & victory check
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

    let speed: number = PLAYER_SPEED;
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

    // Resolve collisions against ACTIVE obstacles only (open barriers let player walk through!)
    for (let i = 0; i < this.activeObstacles.length; i++) {
      const obs = this.activeObstacles[i];
      const res = resolveCircleRect(p.x, p.y, p.radius, obs);
      if (!res.collided) continue;

      if (obs.movable && p.dashTimer <= 0 && (Math.abs(mx) > 0.1 || Math.abs(my) > 0.1)) {
        const pushSpeed = SOLAR_RULES.PLINTH_PUSH_SPEED;
        let pdx = 0;
        let pdy = 0;
        if (obs.track) {
          if (obs.track.axis === 'x' && Math.abs(res.normal.x) > Math.abs(res.normal.y)) {
            pdx = -Math.sign(res.normal.x) * pushSpeed * dt;
          } else if (obs.track.axis === 'y' && Math.abs(res.normal.y) > Math.abs(res.normal.x)) {
            pdy = -Math.sign(res.normal.y) * pushSpeed * dt;
          }
        } else if (Math.abs(res.normal.x) > Math.abs(res.normal.y)) {
          pdx = -Math.sign(res.normal.x) * pushSpeed * dt;
        } else {
          pdy = -Math.sign(res.normal.y) * pushSpeed * dt;
        }

        const hw = this.level.bounds?.halfW ?? WORLD.HALF_W;
        const hh = this.level.bounds?.halfH ?? WORLD.HALF_H;
        const minX = obs.track?.axis === 'x' ? obs.track.min : -hw + obs.w * 0.5;
        const maxX = obs.track?.axis === 'x' ? obs.track.max : hw - obs.w * 0.5;
        const minY = obs.track?.axis === 'y' ? obs.track.min : -hh + obs.h * 0.5;
        const maxY = obs.track?.axis === 'y' ? obs.track.max : hh - obs.h * 0.5;

        const candidate: RectObstacle = {
          ...obs,
          x: clamp(obs.x + pdx, minX, maxX),
          y: clamp(obs.y + pdy, minY, maxY),
        };

        let blocked = false;
        for (let j = 0; j < this.activeObstacles.length; j++) {
          const other = this.activeObstacles[j];
          if (other.id === obs.id) continue;
          if (rectsOverlap(candidate, other, 2)) {
            blocked = true;
            break;
          }
        }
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
          if (!this.save.reducedMotion && now - this.plinthDustAt > 95) {
            this.plinthDustAt = now;
            this.particles.push({
              x: obs.x + (Math.random() - 0.5) * obs.w * 0.7,
              y: obs.y + (Math.random() - 0.5) * obs.h * 0.7,
              vx: -pdx * 28 + (Math.random() - 0.5) * 20,
              vy: -pdy * 28 + (Math.random() - 0.5) * 20,
              life: 0.45,
              maxLife: 0.45,
              size: 4.5,
              color: '#D4B88B',
              kind: 'dust',
            });
          }
        }
      }

      const finalRes = resolveCircleRect(p.x, p.y, p.radius, obs);
      p.x = finalRes.x;
      p.y = finalRes.y;
    }

    const clamped = clampToCourtyard(p.x, p.y, p.radius, this.level.bounds);
    p.x = clamped.x;
    p.y = clamped.y;

    for (let i = p.trail.length - 1; i >= 0; i--) {
      p.trail[i].alpha -= dt * 3.4;
      if (p.trail[i].alpha <= 0) p.trail.splice(i, 1);
    }
  }

  private updateSentinels(dt: number): boolean {
    for (const sen of this.sentinels) {
      const lit = evaluateLightExposure(sen, this.sunAngle, this.activeObstacles, this.mirrors);
      const wasFrozen = sen.inShadow;
      sen.inShadow = !lit.isLit;
      sen.freezeBlend += ((sen.inShadow ? 1 : 0) - sen.freezeBlend) * Math.min(1, dt * 10);

      if (sen.inShadow && !wasFrozen) {
        sen.alerted = false;
        this.sound.playSentinelFreeze();
        this.spawnRing(sen.x, sen.y, '#9BC2DB', 22);
      } else if (!sen.inShadow && wasFrozen) {
        this.sound.playSentinelWake();
        this.spawnRing(sen.x, sen.y, '#F2BD57', 20);
      }

      if (sen.inShadow) {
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

      sen.gearPhase += dt * (sen.alerted ? 3.8 : 1.7);

      const distToPlayer = dist(sen, this.player);
      const canSee =
        !this.player.inShadow &&
        distToPlayer <= sen.sightRange &&
        hasLineOfSight(sen, this.player, this.activeObstacles);

      if (canSee) {
        sen.alerted = true;
      } else if (distToPlayer > sen.sightRange * 1.15 || this.player.inShadow) {
        sen.alerted = false;
      }

      if (sen.stationary) {
        if (sen.alerted) {
          sen.facing = Math.atan2(this.player.y - sen.y, this.player.x - sen.x);
          this.player.heat = Math.min(1, this.player.heat + SOLAR_RULES.WATCH_SENTINEL_HEAT_RATE * dt);
          this.sound.playHeatWarning(Math.max(0.7, this.player.heat));
          if (this.player.heat >= 1) {
            this.triggerFail('sentinel');
            return false;
          }
        }
        if (dist(this.player, sen) < this.player.radius + sen.radius - 2) {
          this.triggerFail('sentinel');
          return false;
        }
        continue;
      }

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

      for (const obs of this.activeObstacles) {
        const res = resolveCircleRect(sen.x, sen.y, sen.radius, obs);
        sen.x = res.x;
        sen.y = res.y;
      }
      const cl = clampToCourtyard(sen.x, sen.y, sen.radius, this.level.bounds);
      sen.x = cl.x;
      sen.y = cl.y;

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
        } else {
          this.sound.playStarMote();
          this.spawnBurst(c.x, c.y, '#F6CE70', 12);
          this.spawnRing(c.x, c.y, '#FFE8A6', 22);
        }
      }
    }

    if (!this.gateOpen && chimesTotal > 0 && chimesDone >= chimesTotal) {
      this.gateOpen = true;
      this.sound.playGateOpen();
      this.spawnRing(this.level.gate.x, this.level.gate.y, '#72EFE2', 42);
    }
  }

  private triggerFail(reason: 'sun' | 'mirror' | 'sentinel'): void {
    this.failReason = reason;
    if (this.mode === 'VERSUS_2P') {
      this.p2Wins += 1;
      this.lastWinner = 'P2';
      if (this.p2Wins >= Math.ceil(this.bestOf / 2)) {
        this.matchWinner = 'P2';
      }
    }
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
    const rotatedDeg = Math.round((this.sunRotatedRad * 180) / Math.PI);

    if (this.mode === 'VERSUS_2P') {
      this.p1Wins += 1;
      this.lastWinner = 'P1';
      if (this.p1Wins >= Math.ceil(this.bestOf / 2)) {
        this.matchWinner = 'P1';
      }
      this.stageSummary = {
        time: this.elapsedTime,
        parTime: this.level.parTime,
        starsEarned: 1 + (motesTotal === 0 || motesCollected >= motesTotal ? 1 : 0) + (this.elapsedTime <= this.level.parTime ? 1 : 0),
        gotClear: true,
        gotAllMotes: motesTotal === 0 || motesCollected >= motesTotal,
        gotParTime: this.elapsedTime <= this.level.parTime,
        motesCollected,
        motesTotal,
        sunRotatedDeg: rotatedDeg,
        isNewBestTime: false,
      };
      this.phase = 'STAGE_CLEAR';
      this.emitSnapshot(true);
      return;
    }

    if (this.mode === 'ARCHITECT' && this.architectResult) {
      const gen = this.architectResult;
      const parBonus = Math.max(0, Math.round((this.level.parTime - this.elapsedTime) * 15));
      const moteBonus = motesCollected * 150;
      const challengeScore = Math.max(100, gen.assessment.score * 10 + parBonus + moteBonus);

      this.architectStats.completed += 1;
      this.architectStats.byDifficulty[gen.difficulty] += 1;
      if (challengeScore > this.architectStats.bestScore) {
        this.architectStats.bestScore = challengeScore;
      }
      this.architectStats.recentSeeds = [
        {
          seed: gen.seed,
          difficulty: gen.difficulty,
          archetype: gen.level.architectMeta?.archetype ?? gen.archetype,
          time: this.elapsedTime,
        },
        ...this.architectStats.recentSeeds.filter((s) => s.seed !== gen.seed),
      ].slice(0, 6);

      this.architectSummary = {
        seed: gen.seed,
        difficulty: gen.difficulty,
        archetype: gen.level.architectMeta?.archetype ?? gen.archetype,
        time: this.elapsedTime,
        parTime: this.level.parTime,
        sunRotatedDeg: rotatedDeg,
        motesCollected,
        motesTotal,
        challengeScore,
        minSteps: gen.witness.totalSteps,
        minSunTurns: gen.witness.sunRotations,
        difficultyScore: gen.assessment.score,
        witnessVerified: gen.witness.replayVerified,
        reasons: gen.assessment.reasons,
      };
      this.phase = 'ARCHITECT_CLEAR';
      this.emitSnapshot(true);
      return;
    }

    const gotAllMotes = motesTotal === 0 || motesCollected >= motesTotal;
    const gotParTime = this.elapsedTime <= this.level.parTime;
    const starsEarned = 1 + (gotAllMotes ? 1 : 0) + (gotParTime ? 1 : 0);

    const prev = getStageRecord(this.save, this.level.id);
    const isNewBestTime = prev.bestTime === null || this.elapsedTime < prev.bestTime;

    this.save.records[this.level.id] = {
      cleared: true,
      bestTime: isNewBestTime ? this.elapsedTime : prev.bestTime,
      bestStars: Math.max(prev.bestStars, starsEarned),
      collectedAllMotes: prev.collectedAllMotes || gotAllMotes,
      bestRotations: prev.bestRotations === null ? rotatedDeg : Math.min(prev.bestRotations, rotatedDeg),
    };
    this.save.unlockedStage = Math.max(this.save.unlockedStage, Math.min(LEVELS.length, this.level.id + 1));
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
    this.particles.push({ x, y, vx: 0, vy: 0, life: 0.42, maxLife: 0.42, size, color, kind: 'ring' });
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
    let witnessGhostPos: Vec2 | null = null;
    const wActions = this.level.architectMeta?.witnessActions;
    if (this.showHintPath && this.witnessGhostStep >= 0 && wActions && wActions.length > 0) {
      if (this.witnessGhostStep === 0) {
        witnessGhostPos = this.level.playerStart;
      } else {
        const step = wActions[Math.min(this.witnessGhostStep - 1, wActions.length - 1)];
        witnessGhostPos = { x: step.toX, y: step.toY };
      }
    }

    this.renderer.render({
      phase: this.phase,
      time: this.time,
      sunAngle: this.sunAngle,
      allowSunRotate: this.level.allowSunRotate,
      sunDragging: this.sunDragging,
      sunHovering: this.sunHovering,
      solarTide: this.mode === 'SOLAR_TIDE',
      flareActive: this.flareTimer > 0,
      flareTimer: this.flareTimer,
      cloakActive: this.cloakTimer > 0,
      hasRotatedSun: this.hasRotatedSun,
      hasCollectedChime: this.hasCollectedChime,
      obstacles: this.obstacles,
      openBarrierIds: this.openBarrierIds,
      plates: this.plateStates,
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
      bounds: this.level.bounds,
      cameraMode: this.cameraMode,
      cameraYaw: this.cameraYaw,
      levelKey: this.levelKey,
      witnessPath:
        this.showHintPath && wActions
          ? [
              { x: this.level.playerStart.x, y: this.level.playerStart.y, kind: 'move' },
              ...wActions.map((a) => ({
                x: a.toX,
                y: a.toY,
                kind: a.kind,
              })),
            ]
          : undefined,
      witnessGhostPos,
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
    const platesActive = this.plateStates.filter((p) => p.active).length;
    const hasRotatableMirrors = this.mirrorsDef.some((m) => m.rotatable);
    const nearRotatableMirror = this.getNearestRotatableMirror() !== null;
    const remRad = this.getRemainingSunRad();
    const sunTurnsRemaining = remRad === null ? null : Math.ceil(remRad / TURN_STEP_RAD - 1e-4);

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
      cameraMode: this.cameraMode,
      cameraYawDeg: Math.round((this.cameraYaw * 180) / Math.PI),
      canUndo: this.undoStack.length > 0,
      sunTurnBudget: this.level.sunTurnBudget && this.mode !== 'VERSUS_2P' ? this.level.sunTurnBudget : null,
      sunTurnsRemaining,
      platesActive,
      platesTotal: this.plateStates.length,
      hasRotatableMirrors,
      nearRotatableMirror,
      witnessGhostStep: this.witnessGhostStep,
      witnessGhostTotal: this.level.architectMeta?.witnessActions?.length ?? 0,
      versus:
        this.mode === 'VERSUS_2P'
          ? {
              p1Wins: this.p1Wins,
              p2Wins: this.p2Wins,
              bestOf: this.bestOf,
              matchWinner: this.matchWinner,
              flareActive: this.flareTimer > 0,
              flareTimer: this.flareTimer,
              flareCooldown: this.flareCooldown,
              flareCooldownMax: SOLAR_RULES.SOLAR_FLARE_COOLDOWN,
              cloakActive: this.cloakTimer > 0,
              cloakTimer: this.cloakTimer,
              cloakCooldown: this.cloakCooldown,
              cloakCooldownMax: SOLAR_RULES.SHADE_CLOAK_COOLDOWN,
              lastWinner: this.lastWinner,
            }
          : undefined,
      failReason: this.failReason,
      stageSummary: this.stageSummary,
      architect: this.architectResult
        ? {
            seed: this.architectResult.seed,
            difficulty: this.architectResult.difficulty,
            archetype:
              this.architectResult.level.architectMeta?.archetype ??
              this.architectResult.archetype,
            score: this.architectResult.assessment.score,
            minSteps: this.architectResult.witness.totalSteps,
            minSunTurns: this.architectResult.witness.sunRotations,
            peakHeat: this.architectResult.witness.peakHeat,
            statesExplored: this.architectResult.witness.statesExplored,
            witnessVerified: this.architectResult.witness.replayVerified,
            reasons: this.architectResult.assessment.reasons,
            attempts: this.architectResult.attempts,
            generationMs: this.architectResult.totalGenerationMs,
            showHintPath: this.showHintPath,
          }
        : undefined,
      architectSummary: this.architectSummary,
      architectStats: {
        ...this.architectStats,
        byDifficulty: { ...this.architectStats.byDifficulty },
        recentSeeds: this.architectStats.recentSeeds.slice(),
      },
      generationError: this.generationError,
      save: { ...this.save, records: { ...this.save.records } },
    });
  }
}
