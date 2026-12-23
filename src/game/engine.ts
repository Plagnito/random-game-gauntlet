import { SoundEngine } from './audio';
import {
  DAILY_DIFFICULTY,
  DifficultyFamily,
  GeneratedCourtyard,
  getDailySeed,
  parisDay,
  SeedVersionError,
} from './architect';
import { requestCourtyard } from './architect/request';
import { SimClock } from './clock';
import { GhostRun, GhostTrack } from './ghost';
import { angleDiff, clamp, dist, evaluateLightExposure, evaluatePlatesAndBarriers, normalizeAngle, SOLAR_RULES } from './geometry';
import { LEVELS } from './levels';
import { Quality } from './renderFx';
import { GameRenderer3D } from './renderer3d';
import { IN, Recording, SimEvent, SUN_UNIT, TURN_STEP_RAD, UmbraSim } from './sim';
import { getStageRecord, loadSaveData, persistSaveData } from './storage';
import {
  CameraMode,
  FloatingCallout,
  GameMode,
  GamePhase,
  HudSnapshot,
  LevelDef,
  Particle,
  SaveData,
  PlayerState,
  Vec2,
  WORLD,
} from './types';

/** Positions avant le dernier pas, pour l'interpolation à l'affichage. */
interface Before {
  sunAngle: number;
  player: Vec2;
  sentinels: Vec2[];
  obstacles: Vec2[];
}

export class UmbraEngine {
  private mountEl: HTMLElement;
  private domCanvas: HTMLCanvasElement | null = null;
  private renderer: GameRenderer3D;
  private sound: SoundEngine;
  private onSnapshot: (snap: HudSnapshot) => void;

  private loopId: number | null = null;
  private lastTs = 0;
  private frameMs = 16;
  private sim!: UmbraSim;
  private clock!: SimClock;
  private before!: Before;
  private blend = 1;
  private trail: PlayerState['trail'] = [];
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

  private stageSummary?: HudSnapshot['stageSummary'];
  private architectResult?: GeneratedCourtyard;
  private architectSummary?: HudSnapshot['architectSummary'];
  private architectDifficulty: DifficultyFamily = 'DUSK';
  private showHintPath = false;
  private generationError?: HudSnapshot['generationError'];
  private generating = false;
  private dailyDay = '';
  /** La cour de l'éditeur ou d'un lien ; `key` : son lien, qui la distingue d'une autre. */
  private custom: { level: LevelDef; key: string } | null = null;
  // Fantômes de la visite : le meilleur essai de chaque cour, et un adversaire choisi pour la cour du jour.
  private bestRuns = new Map<string, GhostTrack>();
  private rival: { day: string; track: GhostTrack } | null = null;
  private ghost: { run: GhostRun; track: GhostTrack } | null = null;
  private generation = 0;
  private disposed = false;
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
  // Step-by-step witness ghost index (-1 = hidden)
  private witnessGhostStep = -1;

  // Subtle camera orbit yaw (radians, right-drag)
  private cameraYaw = 0;
  private orbitDragging = false;
  private orbitLastX = 0;

  private particles: Particle[] = [];
  private callouts: FloatingCallout[] = [];
  private shake = 0;
  private plinthSlideSoundAt = 0;
  private plinthDustAt = 0;

  // Input state
  private keys = new Set<string>();
  private touchMove: Vec2 = { x: 0, y: 0 };
  private touchRotate = 0;
  private padMove: Vec2 = { x: 0, y: 0 };
  private padRotate = 0;
  private sentMove = '0,0';
  private sentRotate = 0;
  private padPrevButtons: Record<string, boolean> = {};
  private sunDragging = false;
  private sunHovering = false;
  private dragOffsetAngle = 0;

  constructor(container: HTMLElement, onSnapshot: (snap: HudSnapshot) => void) {
    this.mountEl = container;
    this.renderer = new GameRenderer3D();
    this.save = loadSaveData();
    this.renderer.mount(container, this.save.quality);
    this.renderer.onContextLost = () => {
      if (this.phase === 'PLAYING') this.togglePause();
    };
    this.domCanvas = this.renderer.getDomElement();
    this.sound = new SoundEngine();
    this.onSnapshot = onSnapshot;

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

  private loadLevel(index: number, resetProgressFlags = true, overrideLevel?: LevelDef): void {
    const safeIdx = clamp(index, 0, LEVELS.length - 1);
    this.currentStageIndex = safeIdx;
    this.level = overrideLevel ?? LEVELS[safeIdx];
    this.levelGenCounter += 1;
    this.levelKey = `${this.level.id}-${this.level.architectMeta?.seed ?? 'std'}-${this.levelGenCounter}`;
    this.sim = new UmbraSim(this.level, this.mode);
    this.clock = new SimClock(this.sim, performance.now());
    this.before = this.positions();
    this.blend = 1;
    this.trail = [];
    this.sentMove = '0,0';
    this.sentRotate = 0;
    this.startGhost();
    this.witnessGhostStep = -1;
    this.cameraYaw = 0;
    this.stageSummary = undefined;
    this.architectSummary = undefined;
    this.particles = [];
    this.callouts = [];
    this.shake = 0;
    if (resetProgressFlags) this.showHintPath = false;
    this.sendHeld(performance.now());
  }

  /** Le jour de la cour du jour, si c'est elle qu'on joue. */
  private playedDay(): string | null {
    const gen = this.mode === 'ARCHITECT' ? this.architectResult : undefined;
    return gen && this.dailyDay && gen.seed === getDailySeed(this.dailyDay) && gen.difficulty === DAILY_DIFFICULTY ? this.dailyDay : null;
  }

  /** Ce qui distingue une cour d'une autre pour comparer deux essais ; null à deux. */
  private runKey(): string | null {
    if (this.isTwoPlayer()) return null;
    if (this.custom) return `custom ${this.custom.key}`;
    const gen = this.mode === 'ARCHITECT' ? this.architectResult : undefined;
    return gen ? `${gen.difficulty} ${gen.seed}` : `${this.mode} ${this.level.id}`;
  }

  private startGhost(): void {
    const key = this.runKey();
    const day = this.playedDay();
    const track = key === null ? undefined : day && this.rival?.day === day ? this.rival.track : this.bestRuns.get(key);
    this.ghost = track && this.save.ghost ? { track, run: new GhostRun(this.level, track.recording, this.mode) } : null;
  }

  private keepBestRun(): void {
    const key = this.runKey();
    const best = key === null ? undefined : this.bestRuns.get(key);
    if (key !== null && (!best || this.sim.elapsed < best.seconds)) {
      this.bestRuns.set(key, { name: null, seconds: this.sim.elapsed, recording: this.getRecording() });
    }
  }

  /** Éteindre agit tout de suite ; allumé en pleine partie, le fantôme rattrape son retard. */
  public setGhost(on: boolean): void {
    this.save.ghost = on;
    persistSaveData(this.save);
    this.startGhost();
    this.emitSnapshot(true);
  }

  /** L'adversaire de la cour du jour, dès le prochain départ ; null : son propre meilleur essai. */
  public setRival(day: string, track: GhostTrack | null): void {
    this.rival = track && { day, track };
  }

  /** L'enregistrement de la partie en cours, ou de celle qui vient de finir. */
  public getRecording(): Recording {
    return this.clock.recording();
  }

  private positions(): Before {
    const xy = ({ x, y }: Vec2): Vec2 => ({ x, y });
    return {
      sunAngle: this.sim.sunAngle,
      player: xy(this.sim.player),
      sentinels: this.sim.sentinels.map(xy),
      obstacles: this.sim.obstacles.map(xy),
    };
  }

  // ---- Public UI API ----

  public startGame(stageId?: number, mode?: GameMode): void {
    this.sound.unlock();
    if (mode) this.mode = mode;
    if (this.mode === 'ARCHITECT') this.mode = 'STANDARD';
    this.cancelGeneration();
    this.custom = null;
    this.architectResult = undefined;
    this.generationError = undefined;
    const target = stageId ? stageId - 1 : Math.max(0, (this.save.lastStage || 1) - 1);
    this.loadLevel(target);
    this.phase = 'PLAYING';
    this.save.lastStage = this.level.id;
    persistSaveData(this.save);
    this.emitSnapshot(true);
  }

  /** Joue une cour de l'éditeur ou d'un lien, seul et sans rien ajouter aux records. */
  public startCustom(level: LevelDef, key: string): void {
    this.sound.unlock();
    this.cancelGeneration();
    this.architectResult = undefined;
    this.generationError = undefined;
    this.mode = 'STANDARD';
    this.custom = { level, key };
    this.loadLevel(0, true, level);
    this.phase = 'PLAYING';
    this.emitSnapshot(true);
  }

  /** Construit une cour, puis la lance. Rend vrai si la partie a commencé. */
  public async startArchitect(difficulty?: DifficultyFamily, customSeed?: string): Promise<boolean> {
    this.sound.unlock();
    if (difficulty) this.architectDifficulty = difficulty;
    const seed = customSeed?.trim() || undefined;
    this.generationError = undefined;
    const ticket = ++this.generation;
    this.generating = true;
    this.emitSnapshot(true);
    try {
      const gen = await requestCourtyard({ difficulty: this.architectDifficulty, seed });
      if (this.disposed || !gen || ticket !== this.generation) return false;
      this.architectResult = gen;
      this.custom = null;
      this.mode = 'ARCHITECT';
      this.loadLevel(0, true, gen.level);
      this.phase = 'PLAYING';
      return true;
    } catch (err) {
      if (ticket === this.generation) {
        this.generationError =
          err instanceof SeedVersionError
            ? { key: 'error.oldSeed', seed: err.seed }
            : { key: 'error.generation', seed: seed ?? '' };
      }
      return false;
    } finally {
      if (ticket === this.generation) {
        this.generating = false;
        this.emitSnapshot(true);
      }
    }
  }

  /** La cour du jour : même graine et même difficulté pour tout le monde. */
  public startDaily(day = parisDay()): Promise<boolean> {
    this.dailyDay = day;
    return this.startArchitect(DAILY_DIFFICULTY, getDailySeed(day));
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
    } else if (this.custom) {
      this.loadLevel(0, true, this.custom.level);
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

  public undo(): void {
    this.act(IN.UNDO);
  }

  public nextStage(): void {
    if (this.custom) {
      this.restartStage();
      return;
    }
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

  private cancelGeneration(): void {
    this.generation++;
    this.generating = false;
  }

  public goToTitle(): void {
    this.cancelGeneration();
    this.custom = null;
    this.architectResult = undefined;
    this.showHintPath = false;
    this.loadLevel(5, false);
    this.phase = 'TITLE';
    this.emitSnapshot(true);
  }

  public togglePause(): void {
    if (this.phase === 'PLAYING') {
      this.phase = 'PAUSED';
      this.releaseAll();
      this.emitSnapshot(true);
    } else if (this.phase === 'PAUSED') {
      this.sound.unlock();
      this.phase = 'PLAYING';
      this.clock.resume(performance.now());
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

  /** Pour les mesures de fuite. */
  public getRendererMemory(): ReturnType<GameRenderer3D['getMemory']> {
    return this.renderer.getMemory();
  }

  public setQuality(quality: Quality): void {
    this.save.quality = quality;
    this.renderer.setQuality(quality);
    persistSaveData(this.save);
    this.emitSnapshot(true);
  }

  public setReducedMotion(reduced: boolean): void {
    this.save.reducedMotion = reduced;
    persistSaveData(this.save);
    this.emitSnapshot(true);
  }

  /** Une action de la partie, à l'instant où elle a lieu. */
  private act(kind: number, a = 0, at = performance.now()): void {
    if (this.phase !== 'PLAYING') return;
    this.sound.unlock();
    this.clock.push(at, kind, a);
  }

  public nudgeSun(deltaRad: number): void {
    if (!this.level.allowSunRotate) return;
    this.act(IN.MARK);
    this.act(IN.SUN, deltaRad / SUN_UNIT);
  }

  public triggerRotateMirror(): void {
    this.act(IN.MIRROR_NEAR);
  }

  public triggerSolarFlare(): void {
    this.act(IN.FLARE);
  }

  public triggerShadeCloak(): void {
    this.act(IN.CLOAK);
  }

  public setTouchMove(dx: number, dy: number): void {
    this.touchMove = { x: clamp(dx, -1, 1), y: clamp(dy, -1, 1) };
    this.sendHeld(performance.now());
  }

  public setTouchRotate(dir: number): void {
    this.touchRotate = clamp(dir, -1, 1);
    this.sendHeld(performance.now());
  }

  public triggerDash(): void {
    this.act(IN.DASH);
  }

  public dispose(): void {
    this.disposed = true;
    this.generation++;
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
    this.releaseAll();
  };

  private releaseAll(): void {
    this.keys.clear();
    this.orbitDragging = false;
    this.touchRotate = 0;
    if (this.sunDragging) this.clock.push(performance.now(), IN.DRAG, 0);
    this.sunDragging = false;
    this.sendHeld(performance.now());
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    // Ctrl+R recharge la page, et une graine se tape sans couper le son : ces touches ne sont pas au jeu.
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target instanceof HTMLElement && e.target.closest('input[type="text"], textarea, select')) return;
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
      if (!this.generating) void this.startArchitect(this.architectDifficulty);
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
      if (!e.repeat) {
        const at = e.timeStamp;
        const duel = this.mode === 'VERSUS_2P';
        if (code === 'Space') this.act(IN.DASH, 0, at);
        if (code === 'ShiftLeft' || code === 'ShiftRight') this.act(duel ? IN.CLOAK : IN.DASH, 0, at);
        if (code === 'KeyF') this.act(IN.MIRROR_NEAR, 0, at);
        if (code === 'Enter' || code === 'KeyU') {
          if (this.mode === 'COOP_2P') this.act(IN.MIRROR_NEXT, 0, at);
          else if (duel) this.act(IN.FLARE, 0, at);
        }
      }
    }

    this.keys.add(code);
    this.sendHeld(e.timeStamp);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    this.sendHeld(e.timeStamp);
  };

  private isNearSunDial(worldPt: Vec2): boolean {
    const sunPos = this.renderer.getSunEmblemPos(this.sunAhead());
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
      const pickedMirrorId = this.renderer.pickMirrorAt(e.clientX, e.clientY, rect, this.sim.mirrorsDef);
      if (pickedMirrorId) {
        const index = this.sim.mirrorsDef.findIndex((m) => m.id === pickedMirrorId);
        if (index >= 0) {
          this.act(IN.MIRROR_AT, index, e.timeStamp);
          return;
        }
      }
    }

    if (!this.level.allowSunRotate) return;
    const pt = this.renderer.screenToWorld(e.clientX, e.clientY, rect);
    if (!this.isNearSunDial(pt)) return;

    this.act(IN.MARK, 0, e.timeStamp);
    this.act(IN.DRAG, 1, e.timeStamp);
    this.sunDragging = true;
    const pAngle = this.pointerAngleOnDial(pt);
    const sunPos = this.renderer.getSunEmblemPos(this.sunAhead());
    if (dist(pt, sunPos) <= 52) {
      this.dragOffsetAngle = angleDiff(pAngle, this.sunAhead());
    } else {
      this.dragOffsetAngle = 0;
      this.act(IN.SUN, angleDiff(this.sunAhead(), pAngle) / SUN_UNIT, e.timeStamp);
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
      const diff = angleDiff(this.sunAhead(), target);
      if (Math.abs(diff) > 0.002) this.act(IN.SUN, diff / SUN_UNIT, e.timeStamp);
      this.domCanvas.style.cursor = 'grabbing';
      return;
    }

    const hoveringMirror =
      this.phase === 'PLAYING' &&
      this.mode !== 'VERSUS_2P' &&
      Boolean(this.renderer.pickMirrorAt(e.clientX, e.clientY, rect, this.sim.mirrorsDef));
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
      this.act(IN.DRAG, 0);
      this.sunDragging = false;
      if (this.domCanvas) {
        this.domCanvas.style.cursor = this.sunHovering ? 'grab' : 'default';
      }
    }
  };

  private handleWheel = (e: WheelEvent): void => {
    if (this.phase !== 'PLAYING' || !this.level.allowSunRotate) return;
    e.preventDefault();
    this.act(IN.SUN, (clamp(e.deltaY, -120, 120) * 0.0025) / SUN_UNIT, e.timeStamp);
  };

  // ---- Simulation ----

  private startLoop(): void {
    this.lastTs = performance.now();
    const tick = () => {
      if (this.disposed) return;
      const ts = performance.now();
      this.frameMs = ts - this.lastTs;
      const dt = Math.min(this.frameMs / 1000, 0.05);
      this.lastTs = ts;

      this.update(ts, dt);
      this.render();

      if (ts - this.lastHudEmit > 60) {
        this.emitSnapshot(false);
        this.lastHudEmit = ts;
      }

      this.loopId = this.renderer.afterDraw(tick);
    };
    this.loopId = this.renderer.afterDraw(tick);
  }

  /** L'angle du soleil une fois jouées les rotations déjà demandées. */
  private sunAhead(): number {
    return normalizeAngle(this.sim.sunAngle + this.clock.pendingSum(IN.SUN) * SUN_UNIT);
  }

  /** Envoie ce qui est tenu (direction, rotation) s'il a changé. */
  private sendHeld(at: number): void {
    const mv = this.getMoveInput();
    const x = Math.round(clamp(mv.x, -1, 1) * 100);
    const y = Math.round(clamp(mv.y, -1, 1) * 100);
    if (`${x},${y}` !== this.sentMove) {
      this.sentMove = `${x},${y}`;
      this.clock.push(at, IN.MOVE, x, y);
    }
    const rotate = Math.round(this.getRotateInput() * 100);
    if (rotate !== this.sentRotate) {
      this.sentRotate = rotate;
      this.clock.push(at, IN.ROTATE, rotate);
    }
  }

  private getRotateInput(): number {
    let dir = this.touchRotate + this.padRotate;
    if (this.isTwoPlayer()) {
      if (this.keys.has('ArrowLeft') || this.keys.has('KeyJ')) dir -= 1;
      if (this.keys.has('ArrowRight') || this.keys.has('KeyL')) dir += 1;
    } else {
      if (this.keys.has('KeyQ') || this.keys.has('KeyZ')) dir -= 1;
      if (this.keys.has('KeyE') || this.keys.has('KeyX')) dir += 1;
    }
    return clamp(dir, -1, 1);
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
      if (justPressed('p1-dash', Boolean(p1.buttons[0]?.pressed))) this.act(IN.DASH);
      if (justPressed('p1-mirror', Boolean(p1.buttons[2]?.pressed))) this.act(IN.MIRROR_NEAR);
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
        else if (this.mode === 'COOP_2P') this.act(IN.MIRROR_NEXT);
      }
    }
  }

  private update(now: number, dt: number): void {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 3.8);
    this.updateParticles(dt);
    this.updateCallouts(dt);
    for (let i = this.trail.length - 1; i >= 0; i--) {
      this.trail[i].alpha -= dt * 3.4;
      if (this.trail[i].alpha <= 0) this.trail.splice(i, 1);
    }

    if (this.phase === 'TITLE') {
      this.updateTitle(dt);
      return;
    }
    if (this.phase !== 'PLAYING') return;

    this.pollGamepads();
    this.sendHeld(now);
    this.blend = this.clock.advance(now, () => {
      this.before = this.positions();
    });

    const events = this.sim.events;
    this.sim.events = [];
    this.playEvents(events);
    this.playerEffects(dt);
  }

  /** L'écran titre : la cour tourne toute seule, sans partie. */
  private updateTitle(dt: number): void {
    const sim = this.sim;
    sim.sunAngle = normalizeAngle(sim.sunAngle + dt * 0.16);
    const optics = evaluatePlatesAndBarriers(this.level.plates, sim.obstacles, sim.sunAngle, sim.mirrorsDef, this.level.bounds);
    sim.plateStates = optics.plateStates;
    sim.openBarrierIds = optics.openBarrierIds;
    sim.activeObstacles = optics.activeObstacles;
    sim.mirrors = optics.mirrors;
    for (const sen of sim.sentinels) {
      sen.inShadow = !evaluateLightExposure(sen, sim.sunAngle, sim.activeObstacles, sim.mirrors).isLit;
      sen.freezeBlend += ((sen.inShadow ? 1 : 0) - sen.freezeBlend) * Math.min(1, dt * 8);
      if (!sen.inShadow) sen.gearPhase += dt * 1.4;
    }
    this.blend = 1;
  }

  /** Sons et étincelles de ce qui vient de se passer. */
  private playEvents(events: SimEvent[]): void {
    const p = this.sim.player;
    const once = new Set<string>();
    for (const e of events) {
      // Plusieurs pas par image : un cran de cadran ou une alerte de chaleur ne sonne qu'une fois.
      if (e.type === 'dial' || e.type === 'heat' || e.type === 'push') {
        if (once.has(e.type)) continue;
        once.add(e.type);
      }
      switch (e.type) {
        case 'barrier':
          this.sound.playPlateToggle(e.open);
          if (e.open) this.spawnRing(e.x, e.y, '#72EFE2', 34);
          break;
        case 'dial':
          this.sound.playDialTick();
          break;
        case 'undo':
          this.sound.playDialTick();
          this.before = this.positions();
          break;
        case 'mirror':
          this.sound.playMirrorRotate();
          this.spawnRing(e.x, e.y, '#72EFE2', 32);
          break;
        case 'freeze':
          this.sound.playSentinelFreeze();
          this.spawnRing(e.x, e.y, '#9BC2DB', 22);
          break;
        case 'wake':
          this.sound.playSentinelWake();
          this.spawnRing(e.x, e.y, '#F2BD57', 20);
          break;
        case 'step':
          this.sound.playStep(p.inShadow);
          this.trail.push({ x: p.x, y: p.y, alpha: 0.7, dash: false });
          break;
        case 'dash':
          this.sound.playDash(e.shaded);
          this.spawnRing(e.x, e.y, e.shaded ? '#6DF2E5' : '#F2C15A', 18);
          this.spawnDashSparks(e.x, e.y, e.dx, e.dy, e.shaded);
          break;
        case 'cloak':
          this.sound.playDash(true);
          this.spawnRing(p.x, p.y, '#72EFE2', 36);
          break;
        case 'flare': {
          this.shake = 0.55;
          this.sound.playSolarFlare();
          const sun = this.renderer.getSunEmblemPos(this.sim.sunAngle);
          this.spawnRing(sun.x, sun.y, '#FF7B3A', 56);
          this.spawnBurst(sun.x, sun.y, '#FFBA52', 14);
          break;
        }
        case 'push':
          this.plinthEffects(e);
          break;
        case 'heat':
          this.sound.playHeatWarning(e.level);
          break;
        case 'chime':
          this.sound.playChime(e.index);
          this.spawnBurst(e.x, e.y, '#6DF2E5', 14);
          this.spawnRing(e.x, e.y, '#9AFBF1', 26);
          break;
        case 'star':
          this.sound.playStarMote();
          this.spawnBurst(e.x, e.y, '#F6CE70', 12);
          this.spawnRing(e.x, e.y, '#FFE8A6', 22);
          break;
        case 'gate':
          this.sound.playGateOpen();
          this.spawnRing(e.x, e.y, '#72EFE2', 42);
          break;
        case 'fail':
          this.failStage(e.reason);
          break;
        case 'clear':
          this.completeStage();
          break;
      }
    }
  }

  private playerEffects(dt: number): void {
    const p = this.sim.player;
    if (p.dashTimer > 0) this.trail.push({ x: p.x, y: p.y, alpha: 1, dash: true });
    const heating = !p.inShadow && p.burnGrace <= 0;
    if (heating && p.heat > 0.25 && !this.save.reducedMotion && Math.random() < dt * (8 + p.heat * 18)) {
      this.particles.push({
        x: p.x + (Math.random() - 0.5) * 18,
        y: p.y + (Math.random() - 0.5) * 14,
        vx: (Math.random() - 0.5) * 24,
        vy: -30 - Math.random() * 36,
        life: 0.28 + Math.random() * 0.16,
        maxLife: 0.44,
        size: p.inMirrorBeam ? 3.2 : 2.3,
        color: p.heat > 0.7 ? '#FF7547' : '#F6C667',
        kind: 'spark',
      });
    }
  }

  private spawnDashSparks(x: number, y: number, dx: number, dy: number, shaded: boolean): void {
    for (let i = 0; i < 6; i++) {
      this.particles.push({
        x,
        y,
        vx: -dx * (60 + Math.random() * 90) + (Math.random() - 0.5) * 60,
        vy: -dy * (60 + Math.random() * 90) + (Math.random() - 0.5) * 60,
        life: 0.28 + Math.random() * 0.12,
        maxLife: 0.4,
        size: 3.5,
        color: shaded ? '#6DF2E5' : '#F4CE7C',
        kind: 'spark',
      });
    }
  }

  private plinthEffects(e: { x: number; y: number; w: number; h: number; dx: number; dy: number }): void {
    const now = performance.now();
    if (now - this.plinthSlideSoundAt > 180) {
      this.sound.playPlinthSlide();
      this.plinthSlideSoundAt = now;
    }
    if (this.save.reducedMotion || now - this.plinthDustAt <= 95) return;
    this.plinthDustAt = now;
    this.particles.push({
      x: e.x + (Math.random() - 0.5) * e.w * 0.7,
      y: e.y + (Math.random() - 0.5) * e.h * 0.7,
      vx: -Math.sign(e.dx) * 50 + (Math.random() - 0.5) * 20,
      vy: -Math.sign(e.dy) * 50 + (Math.random() - 0.5) * 20,
      life: 0.45,
      maxLife: 0.45,
      size: 4.5,
      color: '#D4B88B',
      kind: 'dust',
    });
  }

  private failStage(reason: 'sun' | 'mirror' | 'sentinel'): void {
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
    const p = this.sim.player;
    this.spawnBurst(p.x, p.y, reason === 'sentinel' ? '#FF8C61' : '#F6BA59', 22);
    this.spawnRing(p.x, p.y, '#E86541', 36);
    this.emitSnapshot(true);
  }

  private completeStage(): void {
    this.keepBestRun();
    this.sound.playStageClear();
    this.spawnBurst(this.level.gate.x, this.level.gate.y, '#7DF5E8', 24);

    const motesTotal = this.sim.collectibles.filter((c) => c.kind === 'star').length;
    const motesCollected = this.sim.collectibles.filter((c) => c.kind === 'star' && c.collected).length;
    const rotatedDeg = Math.round((this.sim.sunRotatedRad * 180) / Math.PI);

    if (this.mode === 'VERSUS_2P') {
      this.p1Wins += 1;
      this.lastWinner = 'P1';
      if (this.p1Wins >= Math.ceil(this.bestOf / 2)) {
        this.matchWinner = 'P1';
      }
      this.stageSummary = {
        time: this.sim.elapsed,
        parTime: this.level.parTime,
        starsEarned: 1 + (motesTotal === 0 || motesCollected >= motesTotal ? 1 : 0) + (this.sim.elapsed <= this.level.parTime ? 1 : 0),
        gotClear: true,
        gotAllMotes: motesTotal === 0 || motesCollected >= motesTotal,
        gotParTime: this.sim.elapsed <= this.level.parTime,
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
      const parBonus = Math.max(0, Math.round((this.level.parTime - this.sim.elapsed) * 15));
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
          time: this.sim.elapsed,
        },
        ...this.architectStats.recentSeeds.filter((s) => s.seed !== gen.seed),
      ].slice(0, 6);

      this.architectSummary = {
        seed: gen.seed,
        difficulty: gen.difficulty,
        archetype: gen.level.architectMeta?.archetype ?? gen.archetype,
        time: this.sim.elapsed,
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
    const gotParTime = this.sim.elapsed <= this.level.parTime;
    const starsEarned = 1 + (gotAllMotes ? 1 : 0) + (gotParTime ? 1 : 0);

    if (this.custom) {
      this.stageSummary = { time: this.sim.elapsed, parTime: this.level.parTime, starsEarned, gotClear: true, gotAllMotes, gotParTime, motesCollected, motesTotal, sunRotatedDeg: rotatedDeg, isNewBestTime: false };
      this.phase = 'STAGE_CLEAR';
      this.emitSnapshot(true);
      return;
    }

    const prev = getStageRecord(this.save, this.level.id);
    const isNewBestTime = prev.bestTime === null || this.sim.elapsed < prev.bestTime;

    this.save.records[this.level.id] = {
      cleared: true,
      bestTime: isNewBestTime ? this.sim.elapsed : prev.bestTime,
      bestStars: Math.max(prev.bestStars, starsEarned),
      collectedAllMotes: prev.collectedAllMotes || gotAllMotes,
      bestRotations: prev.bestRotations === null ? rotatedDeg : Math.min(prev.bestRotations, rotatedDeg),
    };
    this.save.unlockedStage = Math.max(this.save.unlockedStage, Math.min(LEVELS.length, this.level.id + 1));
    persistSaveData(this.save);

    this.stageSummary = {
      time: this.sim.elapsed,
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

    // Entre deux pas : la partie est jouée jusqu'au dernier, l'image se place un peu avant.
    const sim = this.sim;
    const k = this.blend;
    const at = <T extends Vec2>(now: T, was: Vec2 | undefined): T =>
      k >= 1 || !was || (now.x === was.x && now.y === was.y)
        ? now
        : { ...now, x: was.x + (now.x - was.x) * k, y: was.y + (now.y - was.y) * k };
    const sunAngle = k >= 1 ? sim.sunAngle : normalizeAngle(this.before.sunAngle + angleDiff(this.before.sunAngle, sim.sunAngle) * k);

    this.renderer.render({
      phase: this.phase,
      time: this.time,
      frameMs: this.frameMs,
      sunAngle,
      allowSunRotate: this.level.allowSunRotate,
      sunDragging: this.sunDragging,
      sunHovering: this.sunHovering,
      solarTide: this.mode === 'SOLAR_TIDE',
      flareActive: sim.flareTimer > 0,
      flareTimer: sim.flareTimer,
      cloakActive: sim.cloakTimer > 0,
      hasRotatedSun: sim.hasRotatedSun,
      hasCollectedChime: sim.hasCollectedChime,
      obstacles: sim.obstacles.map((o, i) => (o.movable ? at(o, this.before.obstacles[i]) : o)),
      openBarrierIds: sim.openBarrierIds,
      plates: sim.plateStates,
      mirrors: sim.mirrors,
      sentinels: sim.sentinels.map((sen, i) => at(sen, this.before.sentinels[i])),
      collectibles: sim.collectibles,
      player: { ...at(sim.player, this.before.player), trail: this.trail },
      gate: this.level.gate,
      gateOpen: sim.gateOpen,
      gateOpenBlend: sim.gateOpenBlend,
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
      rivalPos: this.phase === 'PLAYING' || this.phase === 'PAUSED' ? (this.ghost?.run.at(sim.tick, k) ?? null) : null,
    });
  }

  private activeHints(): string[] {
    const { hasRotatedSun, hasCollectedChime, gateOpen } = this.sim;
    const allOpen = this.level.obstacles.every((o) => o.kind !== 'barrier' || this.sim.openBarrierIds.has(o.id));
    if (gateOpen && allOpen) return [];
    return this.level.hints
      .filter((h) => !(h.condition === 'beforeSunRotate' && hasRotatedSun) && !(h.condition === 'whileBarred' && allOpen) && !(h.condition === 'beforeChime' && hasCollectedChime))
      .map((h) => h.id);
  }

  private emitSnapshot(force: boolean): void {
    if (!force && this.phase === 'TITLE') return;

    const chimesTotal = this.sim.collectibles.filter((c) => c.kind === 'chime').length;
    const chimesCollected = this.sim.collectibles.filter((c) => c.kind === 'chime' && c.collected).length;
    const starsTotal = this.sim.collectibles.filter((c) => c.kind === 'star').length;
    const starsCollected = this.sim.collectibles.filter((c) => c.kind === 'star' && c.collected).length;
    const frozenSentinels = this.sim.sentinels.filter((s) => s.inShadow).length;
    const activeMirrors = this.sim.mirrors.filter((m) => m.active).length;
    const platesActive = this.sim.plateStates.filter((p) => p.active).length;
    const hasRotatableMirrors = this.sim.mirrorsDef.some((m) => m.rotatable);
    const nearRotatableMirror = this.sim.nearestRotatableMirror() !== null;
    const remRad = this.sim.remainingSunRad();
    const sunTurnsRemaining = remRad === null ? null : Math.ceil(remRad / TURN_STEP_RAD - 1e-4);

    const deg = (((this.sim.sunAngle * 180) / Math.PI) % 360 + 360) % 360;

    this.onSnapshot({
      phase: this.phase,
      mode: this.mode,
      stageId: this.level.id,
      stageRoman: this.level.roman,
      stageTitle: this.level.title,
      totalStages: LEVELS.length,
      elapsedTime: this.sim.elapsed,
      parTime: this.level.parTime,
      heat: this.sim.player.heat,
      inShadow: this.sim.player.inShadow,
      inMirrorBeam: this.sim.player.inMirrorBeam,
      chimesCollected,
      chimesTotal,
      starsCollected,
      starsTotal,
      gateOpen: this.sim.gateOpen,
      sunAngleDeg: Math.round(deg),
      allowSunRotate: this.level.allowSunRotate,
      sunRotatedDeg: Math.round((this.sim.sunRotatedRad * 180) / Math.PI),
      dashReady: clamp(1 - this.sim.player.dashCooldown / SOLAR_RULES.DASH_COOLDOWN, 0, 1),
      frozenSentinels,
      totalSentinels: this.sim.sentinels.length,
      activeMirrors,
      totalMirrors: this.sim.mirrors.length,
      cameraMode: this.cameraMode,
      cameraYawDeg: Math.round((this.cameraYaw * 180) / Math.PI),
      canUndo: this.sim.canUndo,
      sunTurnBudget: this.level.sunTurnBudget && this.mode !== 'VERSUS_2P' ? this.level.sunTurnBudget : null,
      sunTurnsRemaining,
      platesActive,
      platesTotal: this.sim.plateStates.length,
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
              flareActive: this.sim.flareTimer > 0,
              flareTimer: this.sim.flareTimer,
              flareCooldown: this.sim.flareCooldown,
              flareCooldownMax: SOLAR_RULES.SOLAR_FLARE_COOLDOWN,
              cloakActive: this.sim.cloakTimer > 0,
              cloakTimer: this.sim.cloakTimer,
              cloakCooldown: this.sim.cloakCooldown,
              cloakCooldownMax: SOLAR_RULES.SHADE_CLOAK_COOLDOWN,
              lastWinner: this.lastWinner,
            }
          : undefined,
      failReason: this.sim.failReason,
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
      quality: { choice: this.save.quality, tier: this.renderer.getTier() },
      run: {
        id: this.levelGenCounter,
        daily: this.playedDay(),
      },
      custom: this.custom !== null,
      ghost: { on: this.save.ghost, track: this.ghost && { name: this.ghost.track.name, seconds: this.ghost.track.seconds } },
      generating: this.generating,
      generationError: this.generationError,
      hints: this.phase === 'PLAYING' ? this.activeHints() : [],
      save: { ...this.save, records: { ...this.save.records } },
    });
  }
}
