import { computeShadowPolygon, getSunRayDir } from './geometry';
import {
  CollectibleState,
  FloatingCallout,
  GamePhase,
  HintDef,
  MirrorState,
  Particle,
  PlayerState,
  RectObstacle,
  SentinelState,
  Vec2,
  WORLD,
} from './types';

export interface RenderState {
  phase: GamePhase;
  time: number;
  sunAngle: number;
  allowSunRotate: boolean;
  sunDragging: boolean;
  sunHovering: boolean;
  solarTide: boolean;
  hasRotatedSun: boolean;
  hasCollectedChime: boolean;
  obstacles: RectObstacle[];
  mirrors: MirrorState[];
  sentinels: SentinelState[];
  collectibles: CollectibleState[];
  player: PlayerState;
  gate: Vec2;
  gateOpen: boolean;
  gateOpenBlend: number; // 0..1
  particles: Particle[];
  callouts: FloatingCallout[];
  hints: HintDef[];
  shake: number;
  reducedMotion: boolean;
  stageTitle?: string;
  bounds?: { halfW: number; halfH: number };
  witnessPath?: Array<{ x: number; y: number; kind: 'move' | 'rotate' | 'push' }>;
}

export interface ViewportTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
}

interface DustMote {
  x: number;
  y: number;
  r: number;
  speed: number;
  drift: number;
  phase: number;
}

export class GameRenderer {
  private floorCanvas: HTMLCanvasElement;
  private shadowCanvas: HTMLCanvasElement;
  private hatchPattern: CanvasPattern | null = null;
  private dust: DustMote[] = [];

  constructor() {
    this.floorCanvas = document.createElement('canvas');
    this.floorCanvas.width = WORLD.WIDTH;
    this.floorCanvas.height = WORLD.HEIGHT;

    this.shadowCanvas = document.createElement('canvas');
    this.shadowCanvas.width = WORLD.WIDTH;
    this.shadowCanvas.height = WORLD.HEIGHT;

    this.buildProceduralFloor();
    this.buildHatchPattern();
    this.initDust();
  }

  private initDust(): void {
    for (let i = 0; i < 42; i++) {
      this.dust.push({
        x: (Math.random() - 0.5) * WORLD.WIDTH,
        y: (Math.random() - 0.5) * WORLD.HEIGHT,
        r: 0.9 + Math.random() * 1.9,
        speed: 6 + Math.random() * 12,
        drift: (Math.random() - 0.5) * 8,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  private buildHatchPattern(): void {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const g = c.getContext('2d');
    if (!g) return;
    g.strokeStyle = 'rgba(130, 175, 200, 0.08)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(-2, 18);
    g.lineTo(18, -2);
    g.moveTo(-2, 10);
    g.lineTo(10, -2);
    g.moveTo(6, 18);
    g.lineTo(18, 6);
    g.stroke();
    this.hatchPattern = g.createPattern(c, 'repeat');
  }

  private buildProceduralFloor(): void {
    const ctx = this.floorCanvas.getContext('2d');
    if (!ctx) return;

    const w = WORLD.WIDTH;
    const h = WORLD.HEIGHT;

    // Base warm travertine limestone gradient
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#EBE0CA');
    bg.addColorStop(0.5, '#E2D4BA');
    bg.addColorStop(1, '#D7C5A5');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle limestone block paving grid
    const tile = 55;
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += tile) {
      for (let y = 0; y < h; y += tile) {
        const seed = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        const frac = seed - Math.floor(seed);
        if (frac > 0.62) {
          ctx.fillStyle = 'rgba(166, 141, 105, 0.08)';
          ctx.fillRect(x, y, tile, tile);
        } else if (frac < 0.25) {
          ctx.fillStyle = 'rgba(255, 249, 236, 0.14)';
          ctx.fillRect(x, y, tile, tile);
        }
        ctx.strokeStyle = 'rgba(128, 104, 72, 0.16)';
        ctx.strokeRect(x + 0.5, y + 0.5, tile, tile);
      }
    }

    // Organic fine stone speckle grain
    for (let i = 0; i < 2400; i++) {
      const gx = (Math.sin(i * 91.7) * 0.5 + 0.5) * w;
      const gy = (Math.cos(i * 47.3) * 0.5 + 0.5) * h;
      const light = i % 3 === 0;
      ctx.fillStyle = light ? 'rgba(255, 252, 244, 0.22)' : 'rgba(116, 94, 65, 0.12)';
      const s = i % 7 === 0 ? 2 : 1;
      ctx.fillRect(gx, gy, s, s);
    }

    // Inlaid antique brass astronomical floor plate lines
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.strokeStyle = 'rgba(148, 114, 58, 0.28)';
    ctx.lineWidth = 1.25;

    // Concentric astrolabe rings
    [95, 195, 290].forEach((r, idx) => {
      ctx.beginPath();
      if (idx === 1) ctx.setLineDash([6, 8]);
      else ctx.setLineDash([]);
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    });
    ctx.setLineDash([]);

    // Meridian crosshairs
    ctx.strokeStyle = 'rgba(148, 114, 58, 0.24)';
    ctx.beginPath();
    ctx.moveTo(-w * 0.48, 0);
    ctx.lineTo(w * 0.48, 0);
    ctx.moveTo(0, -h * 0.48);
    ctx.lineTo(0, h * 0.48);
    ctx.stroke();

    // Diagonal compass rays
    ctx.strokeStyle = 'rgba(148, 114, 58, 0.13)';
    for (let i = 0; i < 4; i++) {
      const a = Math.PI * 0.25 + i * Math.PI * 0.5;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 40, Math.sin(a) * 40);
      ctx.lineTo(Math.cos(a) * 320, Math.sin(a) * 320);
      ctx.stroke();
    }

    // Central small sundial rosette
    ctx.fillStyle = 'rgba(148, 114, 58, 0.16)';
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 114, 58, 0.35)';
    ctx.stroke();
    ctx.restore();

    // Inner stone curb vignette
    const edgeGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, h * 0.38, w * 0.5, h * 0.5, w * 0.65);
    edgeGrad.addColorStop(0, 'rgba(0,0,0,0)');
    edgeGrad.addColorStop(1, 'rgba(84, 65, 40, 0.22)');
    ctx.fillStyle = edgeGrad;
    ctx.fillRect(0, 0, w, h);
  }

  public computeTransform(width: number, height: number, isTitle: boolean): ViewportTransform {
    const padX = isTitle ? 56 : 70;
    const padTop = isTitle ? 52 : 76;
    const padBottom = isTitle ? 52 : 52;
    const availW = Math.max(240, width - padX * 2);
    const availH = Math.max(200, height - padTop - padBottom);
    const worldSpanW = WORLD.DIAL_RX * 2 + 84;
    const worldSpanH = WORLD.DIAL_RY * 2 + 84;
    const scale = Math.min(availW / worldSpanW, availH / worldSpanH);
    return {
      scale,
      offsetX: width * 0.5,
      offsetY: padTop + availH * 0.5,
      width,
      height,
    };
  }

  public screenToWorld(clientX: number, clientY: number, rect: DOMRect, tf: ViewportTransform): Vec2 {
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - tf.offsetX) / tf.scale,
      y: (sy - tf.offsetY) / tf.scale,
    };
  }

  public getSunEmblemPos(sunAngle: number): Vec2 {
    return {
      x: Math.cos(sunAngle) * WORLD.DIAL_RX,
      y: Math.sin(sunAngle) * WORLD.DIAL_RY,
    };
  }

  public render(
    ctx: CanvasRenderingContext2D,
    tf: ViewportTransform,
    state: RenderState,
  ): void {
    const { width, height, scale } = tf;

    // 1. Background slate observatory surround
    const bg = ctx.createRadialGradient(
      tf.offsetX,
      tf.offsetY,
      80,
      tf.offsetX,
      tf.offsetY,
      Math.max(width, height) * 0.72,
    );
    bg.addColorStop(0, '#223142');
    bg.addColorStop(0.58, '#17222F');
    bg.addColorStop(1, '#101821');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Subtle concentric drafting arcs on the dark surround
    ctx.save();
    ctx.translate(tf.offsetX, tf.offsetY);
    ctx.scale(scale, scale);

    // Apply micro camera shake on impacts
    if (state.shake > 0.01 && !state.reducedMotion) {
      const mag = state.shake * 7;
      ctx.translate(
        Math.sin(state.time * 62) * mag,
        Math.cos(state.time * 54) * mag,
      );
    }

    // Outer ambient blueprint circles
    ctx.strokeStyle = 'rgba(200, 154, 71, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, 0, WORLD.DIAL_RX + 68, WORLD.DIAL_RY + 68, 0, 0, Math.PI * 2);
    ctx.stroke();

    // 2. Brass Sundial Orbit Ring (interactive!)
    this.drawSundialRing(ctx, state);

    // 3. Recessed outer stone plinth border casting soft drop onto surround
    const courtHW = state.bounds?.halfW ?? WORLD.HALF_W;
    const courtHH = state.bounds?.halfH ?? WORLD.HALF_H;
    const courtW = courtHW * 2;
    const courtH = courtHH * 2;

    ctx.save();
    ctx.shadowColor = 'rgba(4, 10, 18, 0.65)';
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = '#332C24';
    ctx.beginPath();
    ctx.roundRect(-courtHW - 16, -courtHH - 16, courtW + 32, courtH + 32, 10);
    ctx.fill();
    ctx.restore();

    // Stone bezel frame
    const frameGrad = ctx.createLinearGradient(-courtHW, -courtHH, courtHW, courtHH);
    frameGrad.addColorStop(0, '#9E8561');
    frameGrad.addColorStop(0.5, '#6C5941');
    frameGrad.addColorStop(1, '#4C3D2B');
    ctx.fillStyle = frameGrad;
    ctx.beginPath();
    ctx.roundRect(-courtHW - 12, -courtHH - 12, courtW + 24, courtH + 24, 6);
    ctx.fill();

    // 4. Courtyard sunlit stone floor
    ctx.save();
    ctx.beginPath();
    ctx.rect(-courtHW, -courtHH, courtW, courtH);
    ctx.clip();

    ctx.drawImage(this.floorCanvas, -WORLD.HALF_W, -WORLD.HALF_H);

    // Subtle directional golden sunlight wash aligned to current sun angle
    const sunDir = getSunRayDir(state.sunAngle);
    const sunWash = ctx.createLinearGradient(
      -sunDir.x * courtHW,
      -sunDir.y * courtHH,
      sunDir.x * courtHW,
      sunDir.y * courtHH,
    );
    sunWash.addColorStop(0, 'rgba(255, 232, 174, 0.28)');
    sunWash.addColorStop(0.55, 'rgba(255, 224, 150, 0.06)');
    sunWash.addColorStop(1, 'rgba(180, 146, 98, 0.06)');
    ctx.fillStyle = sunWash;
    ctx.fillRect(-courtHW, -courtHH, courtW, courtH);

    // 5. UNIFIED CAST SHADOW PASS (prevents double-darkening overlap!)
    this.renderUnifiedShadows(ctx, state);

    // 5b. Recessed bronze floor tracks for tracked movable plinths
    this.drawPlinthTracks(ctx, state.obstacles);

    // 5c. Optional witness route preview (strictly off by default)
    if (state.witnessPath && state.witnessPath.length > 1) {
      this.drawWitnessPath(ctx, state.witnessPath);
    }

    // 6. Diegetic floor hints (clean etched typography on stone)
    if (state.phase === 'PLAYING') {
      this.drawHints(ctx, state);
    }

    // 7. Eclipse Gate floor seal
    this.drawGate(ctx, state);

    // 8. Mirror reflected solar beams (sit sharply over floor & shadows!)
    this.drawMirrorBeams(ctx, state);

    // 9. Collectibles (Astral Chimes + Star Motes)
    this.drawCollectibles(ctx, state);

    // 10. Player diegetic trail & thermal gauge ring under feet
    if (state.phase !== 'TITLE') {
      this.drawPlayerUnderlay(ctx, state);
    }

    // 11. Sentinels (sight wedges + live thermal lock beam for active watch posts)
    for (const sen of state.sentinels) {
      this.drawSentinelSight(ctx, sen, state.time);
      if (sen.stationary && sen.alerted && !sen.inShadow && state.phase === 'PLAYING') {
        this.drawWatchLockBeam(ctx, sen, state.player, state.time);
      }
    }

    // 12. Depth-sorted 2.5D actors & masonry (by Y coordinate for clean overlaps)
    type DrawItem = { y: number; draw: () => void };
    const queue: DrawItem[] = [];

    for (const obs of state.obstacles) {
      queue.push({
        y: obs.y + obs.h * 0.5,
        draw: () => this.drawObstacle(ctx, obs, state.sunAngle),
      });
    }

    for (const m of state.mirrors) {
      queue.push({
        y: m.y + WORLD.MIRROR_RADIUS,
        draw: () => this.drawMirrorPedestal(ctx, m, state.time),
      });
    }

    for (const sen of state.sentinels) {
      queue.push({
        y: sen.y + sen.radius,
        draw: () => this.drawSentinel(ctx, sen, state.time),
      });
    }

    if (state.phase !== 'TITLE') {
      queue.push({
        y: state.player.y + state.player.radius,
        draw: () => this.drawPlayer(ctx, state.player, state.time, state.reducedMotion),
      });
    }

    queue.sort((a, b) => a.y - b.y);
    for (const item of queue) item.draw();

    // 13. Atmospheric golden dust motes
    this.drawDust(ctx, state);

    // 14. Active gameplay particles & floating callouts
    this.drawParticles(ctx, state.particles);
    this.drawCallouts(ctx, state.callouts);

    ctx.restore(); // end courtyard clip

    // Thin inner brass trim border around courtyard
    ctx.strokeStyle = 'rgba(200, 154, 71, 0.52)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-courtHW - 0.75, -courtHH - 0.75, courtW + 1.5, courtH + 1.5);

    ctx.restore(); // end world transform

    // 15. Subtle edge heat vignette when overheating
    if (state.phase === 'PLAYING' && state.player.heat > 0.42) {
      const intensity = ((state.player.heat - 0.42) / 0.58) * 0.42;
      const pulse = state.reducedMotion ? 1 : 0.85 + Math.sin(state.time * 10) * 0.15;
      const vGrad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        Math.min(width, height) * 0.28,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.72,
      );
      vGrad.addColorStop(0, 'rgba(217, 98, 59, 0)');
      vGrad.addColorStop(1, `rgba(217, 98, 59, ${(intensity * pulse).toFixed(3)})`);
      ctx.fillStyle = vGrad;
      ctx.fillRect(0, 0, width, height);
    }
  }

  private renderUnifiedShadows(ctx: CanvasRenderingContext2D, state: RenderState): void {
    const sctx = this.shadowCanvas.getContext('2d');
    if (!sctx) return;

    sctx.clearRect(0, 0, WORLD.WIDTH, WORLD.HEIGHT);
    sctx.save();
    sctx.translate(WORLD.HALF_W, WORLD.HALF_H);

    // Draw every obstacle shadow polygon solidly onto the shadow layer
    sctx.fillStyle = '#1B2D3E';
    for (const obs of state.obstacles) {
      const poly = computeShadowPolygon(obs, state.sunAngle);
      if (poly.length < 3) continue;
      sctx.beginPath();
      sctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) {
        sctx.lineTo(poly[i].x, poly[i].y);
      }
      sctx.closePath();
      sctx.fill();
    }

    // Add delicate architectural blueprint hatching inside the merged umbra
    if (this.hatchPattern) {
      sctx.globalCompositeOperation = 'source-atop';
      sctx.fillStyle = this.hatchPattern;
      sctx.fillRect(-WORLD.HALF_W, -WORLD.HALF_H, WORLD.WIDTH, WORLD.HEIGHT);
    }

    sctx.restore();

    // Composite unified shadow layer cleanly onto the sunlit courtyard
    ctx.save();
    ctx.globalAlpha = 0.78;
    ctx.drawImage(this.shadowCanvas, -WORLD.HALF_W, -WORLD.HALF_H);
    ctx.restore();

    // Crisp cool rim along shadow edges for unmistakable legibility
    ctx.save();
    ctx.strokeStyle = 'rgba(43, 157, 148, 0.22)';
    ctx.lineWidth = 1.2;
    for (const obs of state.obstacles) {
      const poly = computeShadowPolygon(obs, state.sunAngle);
      if (poly.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) {
        ctx.lineTo(poly[i].x, poly[i].y);
      }
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawSundialRing(ctx: CanvasRenderingContext2D, state: RenderState): void {
    const { sunAngle, allowSunRotate, sunDragging, sunHovering, solarTide, time } = state;

    // Outer recessed brass track
    ctx.save();
    ctx.strokeStyle = 'rgba(200, 154, 71, 0.26)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, WORLD.DIAL_RX, WORLD.DIAL_RY, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(200, 154, 71, 0.12)';
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.ellipse(0, 0, WORLD.DIAL_RX, WORLD.DIAL_RY, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Azimuth degree ticks around the ellipse
    for (let deg = 0; deg < 360; deg += 5) {
      const a = (deg * Math.PI) / 180;
      const major = deg % 30 === 0;
      const cardinal = deg % 90 === 0;
      const inner = cardinal ? 0.945 : major ? 0.968 : 0.985;
      const outer = cardinal ? 1.032 : major ? 1.02 : 1.01;
      const x1 = Math.cos(a) * WORLD.DIAL_RX * inner;
      const y1 = Math.sin(a) * WORLD.DIAL_RY * inner;
      const x2 = Math.cos(a) * WORLD.DIAL_RX * outer;
      const y2 = Math.sin(a) * WORLD.DIAL_RY * outer;

      ctx.strokeStyle = cardinal
        ? 'rgba(232, 194, 118, 0.65)'
        : major
          ? 'rgba(200, 154, 71, 0.36)'
          : 'rgba(200, 154, 71, 0.15)';
      ctx.lineWidth = cardinal ? 1.8 : 1;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    // Subtle cardinal compass marks (N, E, S, W)
    const cardinals = [
      { label: 'N', angle: -Math.PI * 0.5 },
      { label: 'E', angle: 0 },
      { label: 'S', angle: Math.PI * 0.5 },
      { label: 'W', angle: Math.PI },
    ];
    ctx.font = '600 11px "Cinzel", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(222, 196, 144, 0.62)';
    for (const c of cardinals) {
      const lx = Math.cos(c.angle) * (WORLD.DIAL_RX + 24);
      const ly = Math.sin(c.angle) * (WORLD.DIAL_RY + 22);
      ctx.fillText(c.label, lx, ly);
    }

    // Subtle guiding rotation arrows flanking the sun before first rotation
    const sunPos = this.getSunEmblemPos(sunAngle);
    if (state.phase === 'PLAYING' && allowSunRotate && !state.hasRotatedSun) {
      const pulse = 0.45 + Math.sin(time * 3.8) * 0.25;
      ctx.strokeStyle = `rgba(244, 199, 108, ${pulse.toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.ellipse(0, 0, WORLD.DIAL_RX, WORLD.DIAL_RY, 0, sunAngle - 0.36, sunAngle - 0.11);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, 0, WORLD.DIAL_RX, WORLD.DIAL_RY, 0, sunAngle + 0.11, sunAngle + 0.36);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Solar Tide mode pulsing ring indicator
    if (solarTide && state.phase === 'PLAYING') {
      ctx.strokeStyle = 'rgba(217, 98, 59, 0.38)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(0, 0, WORLD.DIAL_RX, WORLD.DIAL_RY, 0, sunAngle - 0.65, sunAngle);
      ctx.stroke();
    }

    // Soft golden beam line pointing from the sun emblem into the courtyard edge
    const rayDir = getSunRayDir(sunAngle);
    ctx.strokeStyle = 'rgba(247, 208, 122, 0.4)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(sunPos.x, sunPos.y);
    ctx.lineTo(sunPos.x + rayDir.x * 28, sunPos.y + rayDir.y * 28);
    ctx.stroke();

    // Sun Emblem (draggable handle)
    const active = sunDragging || sunHovering;
    const emblemR = active ? 22 : 19;

    // Halo glow
    const halo = ctx.createRadialGradient(sunPos.x, sunPos.y, 4, sunPos.x, sunPos.y, emblemR + 22);
    halo.addColorStop(0, 'rgba(255, 224, 138, 0.72)');
    halo.addColorStop(0.5, 'rgba(229, 162, 68, 0.24)');
    halo.addColorStop(1, 'rgba(229, 162, 68, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(sunPos.x, sunPos.y, emblemR + 22, 0, Math.PI * 2);
    ctx.fill();

    // Rotating sunburst brass points
    ctx.save();
    ctx.translate(sunPos.x, sunPos.y);
    ctx.rotate(time * (solarTide ? 0.9 : 0.25));
    const rays = 8;
    ctx.fillStyle = solarTide ? '#E27147' : '#E7B962';
    for (let i = 0; i < rays; i++) {
      const a = (i * Math.PI * 2) / rays;
      ctx.save();
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(-3.2, -emblemR + 1);
      ctx.lineTo(0, -emblemR - 7);
      ctx.lineTo(3.2, -emblemR + 1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    // Core brass medallion
    const core = ctx.createRadialGradient(sunPos.x - 4, sunPos.y - 4, 2, sunPos.x, sunPos.y, emblemR);
    core.addColorStop(0, '#FFF6DA');
    core.addColorStop(0.55, '#F0BE62');
    core.addColorStop(1, '#B87F2E');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(sunPos.x, sunPos.y, emblemR * 0.76, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = active ? '#FFF4D4' : '#7A4F17';
    ctx.lineWidth = active ? 2.4 : 1.5;
    ctx.stroke();

    ctx.restore();
  }

  private drawObstacle(ctx: CanvasRenderingContext2D, obs: RectObstacle, sunAngle: number): void {
    const hw = obs.w * 0.5;
    const hh = obs.h * 0.5;
    const lift = Math.min(20, obs.height * 0.42);
    const sunDir = getSunRayDir(sunAngle);

    // Base grounded footprint
    const baseX = obs.x - hw;
    const baseY = obs.y - hh;

    // Slight top offset away from sun for convincing 2.5D architectural depth
    const offX = 0;
    const offY = -lift * 0.65;
    const topX = baseX + offX;
    const topY = baseY + offY;

    // South wall face (vertical masonry)
    ctx.fillStyle = obs.kind === 'plinth' ? '#4C3D2D' : '#6A5B49';
    ctx.beginPath();
    ctx.moveTo(baseX, baseY + obs.h);
    ctx.lineTo(baseX + obs.w, baseY + obs.h);
    ctx.lineTo(topX + obs.w, topY + obs.h);
    ctx.lineTo(topX, topY + obs.h);
    ctx.closePath();
    ctx.fill();

    // Vertical masonry flute lines on front face
    ctx.strokeStyle = 'rgba(30, 24, 18, 0.25)';
    ctx.lineWidth = 1;
    const flutes = Math.max(2, Math.floor(obs.w / 18));
    for (let i = 1; i < flutes; i++) {
      const fx = baseX + (obs.w * i) / flutes;
      ctx.beginPath();
      ctx.moveTo(fx, baseY + obs.h);
      ctx.lineTo(fx + offX, topY + obs.h);
      ctx.stroke();
    }

    // Subtle side face tint when sun leans strongly East/West
    if (obs.kind === 'plinth') {
      // Rich brushed bronze cap for pushable plinths
      const capGrad = ctx.createLinearGradient(topX, topY, topX + obs.w, topY + obs.h);
      capGrad.addColorStop(0, '#BC8D46');
      capGrad.addColorStop(0.55, '#9A6D30');
      capGrad.addColorStop(1, '#6E4B1E');
      ctx.fillStyle = capGrad;
      ctx.fillRect(topX, topY, obs.w, obs.h);

      // Recessed inner bronze plate
      ctx.strokeStyle = '#E6C27C';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(topX + 4, topY + 4, obs.w - 8, obs.h - 8);

      ctx.fillStyle = 'rgba(32, 22, 12, 0.24)';
      ctx.fillRect(topX + 9, topY + 9, obs.w - 18, obs.h - 18);

      // Engraved push arrows indicating movability (clear non-text affordance)
      const cx = topX + obs.w * 0.5;
      const cy = topY + obs.h * 0.5;
      ctx.strokeStyle = '#F5DEB0';
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const d = 10;
      const chev = 4;
      // Up, Down, Left, Right chevrons
      const dirs: Array<[number, number]> = [
        [0, -1],
        [0, 1],
        [-1, 0],
        [1, 0],
      ];
      for (const [dx, dy] of dirs) {
        const px = cx + dx * d;
        const py = cy + dy * d;
        ctx.beginPath();
        ctx.moveTo(px - dx * chev - dy * chev, py - dy * chev + dx * chev);
        ctx.lineTo(px, py);
        ctx.lineTo(px - dx * chev + dy * chev, py - dy * chev - dx * chev);
        ctx.stroke();
      }

      // Corner brass rivets
      ctx.fillStyle = '#F5DDA8';
      const rOff = 7;
      for (const rx of [topX + rOff, topX + obs.w - rOff]) {
        for (const ry of [topY + rOff, topY + obs.h - rOff]) {
          ctx.beginPath();
          ctx.arc(rx, ry, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      // Carved travertine stone pillar / wall cap
      const lightShiftX = -sunDir.x;
      const lightShiftY = -sunDir.y;
      const capGrad = ctx.createLinearGradient(
        topX + obs.w * 0.5 + lightShiftX * hw,
        topY + obs.h * 0.5 + lightShiftY * hh,
        topX + obs.w * 0.5 - lightShiftX * hw,
        topY + obs.h * 0.5 - lightShiftY * hh,
      );
      capGrad.addColorStop(0, '#F5ECE0');
      capGrad.addColorStop(0.55, '#DFD2BC');
      capGrad.addColorStop(1, '#B8A68B');
      ctx.fillStyle = capGrad;
      ctx.fillRect(topX, topY, obs.w, obs.h);

      // Architectural cornice molding
      ctx.strokeStyle = 'rgba(255, 252, 245, 0.72)';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(topX + 1, topY + 1, obs.w - 2, obs.h - 2);

      ctx.strokeStyle = 'rgba(92, 75, 52, 0.36)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(topX + 6, topY + 6, obs.w - 12, obs.h - 12);

      // Diagonal stone carving accent for tall square pillars
      if (obs.kind === 'pillar' && Math.abs(obs.w - obs.h) < 20) {
        ctx.strokeStyle = 'rgba(130, 108, 78, 0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(topX + 6, topY + 6);
        ctx.lineTo(topX + obs.w - 6, topY + obs.h - 6);
        ctx.moveTo(topX + obs.w - 6, topY + 6);
        ctx.lineTo(topX + 6, topY + obs.h - 6);
        ctx.stroke();

        ctx.fillStyle = '#C9B79C';
        ctx.beginPath();
        ctx.arc(topX + obs.w * 0.5, topY + obs.h * 0.5, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Grounded contact outline
    ctx.strokeStyle = 'rgba(25, 22, 18, 0.42)';
    ctx.lineWidth = 1;
    ctx.strokeRect(baseX, baseY, obs.w, obs.h);
  }

  private drawMirrorBeams(ctx: CanvasRenderingContext2D, state: RenderState): void {
    for (const m of state.mirrors) {
      const startX = m.x;
      const startY = m.y;
      const endX = m.beamEnd.x;
      const endY = m.beamEnd.y;
      const w = m.width ?? 38;

      if (!m.active) {
        // Extinguished mirror: crisp dotted blueprint line so players immediately grasp its path
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 178, 198, 0.34)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 8]);
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.lineTo(endX, endY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        continue;
      }

      // Active concentrated solar beam
      ctx.save();
      const angle = m.beamAngle;
      const len = m.beamLength;
      ctx.translate(startX, startY);
      ctx.rotate(angle);

      // Soft outer heat haze
      ctx.fillStyle = 'rgba(235, 134, 62, 0.24)';
      ctx.fillRect(0, -w * 0.62, len, w * 1.24);

      // Primary golden beam band
      const beamGrad = ctx.createLinearGradient(0, -w * 0.5, 0, w * 0.5);
      beamGrad.addColorStop(0, 'rgba(255, 176, 74, 0.1)');
      beamGrad.addColorStop(0.25, 'rgba(255, 212, 114, 0.66)');
      beamGrad.addColorStop(0.5, 'rgba(255, 248, 224, 0.92)');
      beamGrad.addColorStop(0.75, 'rgba(255, 212, 114, 0.66)');
      beamGrad.addColorStop(1, 'rgba(255, 176, 74, 0.1)');
      ctx.fillStyle = beamGrad;
      ctx.fillRect(0, -w * 0.5, len, w);

      // Animated light pulse dashes traveling along beam
      ctx.strokeStyle = 'rgba(255, 255, 245, 0.52)';
      ctx.lineWidth = 2;
      ctx.setLineDash([18, 26]);
      ctx.lineDashOffset = -state.time * 165;
      ctx.beginPath();
      ctx.moveTo(0, -w * 0.18);
      ctx.lineTo(len, -w * 0.18);
      ctx.moveTo(0, w * 0.18);
      ctx.lineTo(len, w * 0.18);
      ctx.stroke();
      ctx.setLineDash([]);

      // Bright scorch flare at termination point
      const flare = ctx.createRadialGradient(len, 0, 2, len, 0, w * 0.72);
      flare.addColorStop(0, 'rgba(255, 248, 220, 0.9)');
      flare.addColorStop(0.5, 'rgba(244, 152, 66, 0.4)');
      flare.addColorStop(1, 'rgba(244, 152, 66, 0)');
      ctx.fillStyle = flare;
      ctx.beginPath();
      ctx.arc(len, 0, w * 0.72, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  private drawMirrorPedestal(ctx: CanvasRenderingContext2D, m: MirrorState, time: number): void {
    const r = WORLD.MIRROR_RADIUS;
    ctx.save();
    ctx.translate(m.x, m.y);

    // Octagonal brass pedestal base
    ctx.fillStyle = m.active ? '#8F6429' : '#334657';
    ctx.strokeStyle = m.active ? '#F0C775' : '#6A8396';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + Math.PI / 8;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Central crystal solar collector lens
    ctx.rotate(m.beamAngle);
    const lensR = 10.5;
    if (m.active) {
      const glow = 0.85 + Math.sin(time * 9) * 0.15;
      const g = ctx.createRadialGradient(0, 0, 1, 0, 0, lensR + 4);
      g.addColorStop(0, '#FFFFFF');
      g.addColorStop(0.5, `rgba(255, 210, 108, ${glow.toFixed(2)})`);
      g.addColorStop(1, '#C97B2A');
      ctx.fillStyle = g;
    } else {
      ctx.fillStyle = '#223342';
    }
    ctx.beginPath();
    ctx.arc(0, 0, lensR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = m.active ? '#FFF5DA' : '#5F7C91';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Aimed aperture chevron pointing in beam direction
    ctx.fillStyle = m.active ? '#FFF3D1' : '#7D99AD';
    ctx.beginPath();
    ctx.moveTo(r + 4, 0);
    ctx.lineTo(r - 7, -7);
    ctx.lineTo(r - 4, 0);
    ctx.lineTo(r - 7, 7);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  private drawGate(ctx: CanvasRenderingContext2D, state: RenderState): void {
    const { gate, gateOpen, gateOpenBlend, time } = state;
    const r = WORLD.GATE_RADIUS;

    ctx.save();
    ctx.translate(gate.x, gate.y);

    // Subtle stone dais ring
    ctx.fillStyle = gateOpen ? 'rgba(43, 157, 148, 0.22)' : 'rgba(54, 48, 40, 0.35)';
    ctx.beginPath();
    ctx.arc(0, 0, r + 9, 0, Math.PI * 2);
    ctx.fill();

    // Pulsing guide rings when unlocked
    if (gateOpen) {
      const wave = (time * 0.9) % 1;
      ctx.strokeStyle = `rgba(43, 157, 148, ${((1 - wave) * 0.72).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r + 4 + wave * 28, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Inner luminous eclipse portal
    const portalGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, r);
    if (gateOpen) {
      portalGrad.addColorStop(0, '#E9FBF8');
      portalGrad.addColorStop(0.55, '#2B9D94');
      portalGrad.addColorStop(1, '#123F3D');
    } else {
      portalGrad.addColorStop(0, '#263442');
      portalGrad.addColorStop(1, '#141D26');
    }
    ctx.fillStyle = portalGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Sliding curved verdigris doors (part smoothly when unlocked)
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r - 1, 0, Math.PI * 2);
    ctx.clip();

    const slide = gateOpenBlend * (r + 2);
    ctx.fillStyle = '#334D4C';
    ctx.strokeStyle = '#9BC2BC';
    ctx.lineWidth = 1.4;

    ctx.fillRect(-r - slide, -r, r - 0.5, r * 2);
    ctx.strokeRect(-r - slide, -r, r - 0.5, r * 2);

    ctx.fillRect(0.5 + slide, -r, r, r * 2);
    ctx.strokeRect(0.5 + slide, -r, r, r * 2);

    // Locked emblem seam
    if (!gateOpen) {
      ctx.strokeStyle = 'rgba(200, 154, 71, 0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // Outer engraved brass rim
    ctx.strokeStyle = gateOpen ? '#78DFD5' : '#B99250';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    // Subtle cardinal studs
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.fillStyle = gateOpen ? '#E2FBF7' : '#D9B675';
      ctx.beginPath();
      ctx.arc(Math.cos(a) * (r + 4), Math.sin(a) * (r + 4), 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp unboxed label directly beneath gate
    ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = gateOpen ? '#9AECE4' : 'rgba(232, 224, 206, 0.72)';
    ctx.fillText(gateOpen ? 'EXIT OPEN' : 'SEALED', 0, r + 18);

    ctx.restore();
  }

  private drawCollectibles(ctx: CanvasRenderingContext2D, state: RenderState): void {
    for (const c of state.collectibles) {
      if (c.collected) continue;
      const bob = state.reducedMotion ? 0 : Math.sin(state.time * 3.4 + c.pulsePhase) * 3;
      ctx.save();
      ctx.translate(c.x, c.y + bob);

      if (c.kind === 'chime') {
        // Subtle radial shimmer ring on floor
        const ring = (state.time * 0.7 + c.pulsePhase) % 1;
        ctx.strokeStyle = `rgba(43, 184, 174, ${((1 - ring) * 0.52).toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, -bob, 10 + ring * 18, 0, Math.PI * 2);
        ctx.stroke();

        // Ground shadow disc
        ctx.fillStyle = 'rgba(15, 25, 34, 0.25)';
        ctx.beginPath();
        ctx.ellipse(0, 12 - bob, 9, 4, 0, 0, Math.PI * 2);
        ctx.fill();

        // Soft glowing backdrop
        const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 20);
        glow.addColorStop(0, 'rgba(116, 240, 228, 0.7)');
        glow.addColorStop(1, 'rgba(43, 157, 148, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, 20, 0, Math.PI * 2);
        ctx.fill();

        // Geometric rotating diamond chime
        ctx.rotate(state.reducedMotion ? 0 : Math.sin(state.time * 1.8 + c.pulsePhase) * 0.2);
        ctx.fillStyle = '#33B6AB';
        ctx.strokeStyle = '#E8FDFB';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(0, -14);
        ctx.lineTo(10.5, 0);
        ctx.lineTo(0, 14);
        ctx.lineTo(-10.5, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Inner crescent core
        ctx.fillStyle = '#E8FDFB';
        ctx.beginPath();
        ctx.moveTo(0, -6);
        ctx.lineTo(4.2, 0);
        ctx.lineTo(0, 6);
        ctx.lineTo(-4.2, 0);
        ctx.closePath();
        ctx.fill();
      } else {
        // Optional Star Mote: crisp antique-gold 4-point compass star
        ctx.fillStyle = 'rgba(20, 20, 16, 0.2)';
        ctx.beginPath();
        ctx.ellipse(0, 10 - bob, 6.5, 3, 0, 0, Math.PI * 2);
        ctx.fill();

        const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, 16);
        glow.addColorStop(0, 'rgba(255, 229, 148, 0.72)');
        glow.addColorStop(1, 'rgba(218, 165, 62, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, 16, 0, Math.PI * 2);
        ctx.fill();

        ctx.rotate(state.reducedMotion ? 0 : state.time * 0.7 + c.pulsePhase);
        ctx.fillStyle = '#F2C15A';
        ctx.strokeStyle = '#FFF7DF';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const r = i % 2 === 0 ? 11 : 3.6;
          const a = (i * Math.PI) / 4;
          if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private drawSentinelSight(ctx: CanvasRenderingContext2D, sen: SentinelState, time: number): void {
    if (sen.freezeBlend > 0.7) return;
    if (sen.stationary) {
      // Stationary watch post renders a crisp radial watch ring showing its exact sight range
      const alpha = (1 - sen.freezeBlend) * (sen.alerted ? 0.28 : 0.14);
      ctx.save();
      ctx.translate(sen.x, sen.y);
      ctx.fillStyle = `rgba(217, 98, 59, ${(alpha * 0.42).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(0, 0, sen.sightRange, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(242, 160, 92, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([7, 7]);
      ctx.beginPath();
      ctx.arc(0, 0, sen.sightRange, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      return;
    }

    const alpha = (1 - sen.freezeBlend) * (sen.alerted ? 0.22 : 0.11);
    ctx.save();
    ctx.translate(sen.x, sen.y);
    ctx.rotate(sen.facing);

    const cone = sen.alerted ? 0.55 : 0.42;
    const range = sen.sightRange * 0.62;
    const g = ctx.createRadialGradient(0, 0, sen.radius, 0, 0, range);
    g.addColorStop(0, `rgba(217, 98, 59, ${alpha.toFixed(3)})`);
    g.addColorStop(1, 'rgba(217, 98, 59, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, range, -cone, cone);
    ctx.closePath();
    ctx.fill();

    if (sen.alerted) {
      ctx.strokeStyle = `rgba(217, 98, 59, ${(0.35 + Math.sin(time * 12) * 0.15).toFixed(2)})`;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(0, 0, sen.radius + 6, -cone, cone);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawWatchLockBeam(
    ctx: CanvasRenderingContext2D,
    sen: SentinelState,
    player: PlayerState,
    time: number,
  ): void {
    ctx.save();
    ctx.strokeStyle = `rgba(255, 118, 72, ${(0.65 + Math.sin(time * 18) * 0.2).toFixed(2)})`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(sen.x, sen.y);
    ctx.lineTo(player.x, player.y);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 240, 210, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(sen.x, sen.y);
    ctx.lineTo(player.x, player.y);
    ctx.stroke();
    ctx.restore();
  }

  private drawPlinthTracks(ctx: CanvasRenderingContext2D, obstacles: RectObstacle[]): void {
    for (const obs of obstacles) {
      if (!obs.track) continue;
      const t = obs.track;
      ctx.save();
      ctx.strokeStyle = 'rgba(54, 38, 22, 0.55)';
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (t.axis === 'x') {
        ctx.moveTo(t.min, obs.y);
        ctx.lineTo(t.max, obs.y);
      } else {
        ctx.moveTo(obs.x, t.min);
        ctx.lineTo(obs.x, t.max);
      }
      ctx.stroke();

      ctx.strokeStyle = 'rgba(220, 178, 102, 0.55)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 6]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Stop rivets
      ctx.fillStyle = '#E6C27C';
      for (const s of t.stops) {
        const sx = t.axis === 'x' ? s : obs.x;
        const sy = t.axis === 'y' ? s : obs.y;
        ctx.beginPath();
        ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawWitnessPath(
    ctx: CanvasRenderingContext2D,
    steps: Array<{ x: number; y: number; kind: 'move' | 'rotate' | 'push' }>,
  ): void {
    ctx.save();
    ctx.strokeStyle = 'rgba(110, 240, 226, 0.68)';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    steps.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    for (const pt of steps) {
      if (pt.kind === 'rotate') {
        ctx.fillStyle = '#F2C15A';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (pt.kind === 'push') {
        ctx.fillStyle = '#FF9C78';
        ctx.beginPath();
        ctx.rect(pt.x - 4, pt.y - 4, 8, 8);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawSentinel(ctx: CanvasRenderingContext2D, sen: SentinelState, time: number): void {
    const r = sen.radius;
    const frozen = sen.inShadow;

    ctx.save();
    ctx.translate(sen.x, sen.y);

    // Contact shadow
    ctx.fillStyle = 'rgba(15, 22, 30, 0.36)';
    ctx.beginPath();
    ctx.ellipse(0, 6, r + 2, r * 0.68, 0, 0, Math.PI * 2);
    ctx.fill();

    // Outer gear cog ring (spins when sunlit, locks dead still in shade!)
    ctx.save();
    ctx.rotate(sen.gearPhase);
    const teeth = 10;
    ctx.fillStyle = frozen ? '#3C4F60' : sen.alerted ? '#B94A2A' : '#A67A34';
    ctx.strokeStyle = frozen ? '#7C93A6' : '#F2CA7A';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < teeth * 2; i++) {
      const rr = i % 2 === 0 ? r + 3.5 : r - 1.5;
      const a = (i * Math.PI) / teeth;
      if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Inner armored shell
    ctx.fillStyle = frozen ? '#243444' : '#3C2F26';
    ctx.beginPath();
    ctx.arc(0, 0, r - 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = frozen ? '#92B1C7' : sen.alerted ? '#FF8B63' : '#F0C775';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // State core glyph (non-hue-only: crescent lock when frozen vs burning eye when active)
    if (frozen) {
      // Static slate crescent moon = frozen / asleep
      ctx.fillStyle = '#9BC2DB';
      ctx.beginPath();
      ctx.arc(0, 0, 6.2, 0.35, Math.PI * 2 - 0.35);
      ctx.arc(2.8, -0.5, 4.8, Math.PI * 2 - 0.65, 0.65, true);
      ctx.closePath();
      ctx.fill();
    } else {
      // Glowing directional solar eye
      const eyeX = Math.cos(sen.facing) * 4;
      const eyeY = Math.sin(sen.facing) * 4;
      const pulse = sen.alerted ? 6.5 + Math.sin(time * 16) * 1.1 : 5.4;
      ctx.fillStyle = sen.alerted ? '#FF6B42' : '#F2BD57';
      ctx.beginPath();
      ctx.arc(eyeX, eyeY, pulse, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFF6DE';
      ctx.beginPath();
      ctx.arc(eyeX, eyeY, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Compact unboxed status tag above sentinel when frozen or alerted
    if (frozen) {
      ctx.font = '600 9px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#B4D6EC';
      ctx.fillText('FROZEN', 0, -r - 8);
    } else if (sen.alerted) {
      ctx.font = '700 9px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#FF9C78';
      ctx.fillText('ALERT', 0, -r - 8);
    }

    ctx.restore();
  }

  private drawPlayerUnderlay(ctx: CanvasRenderingContext2D, state: RenderState): void {
    const p = state.player;

    // Dash/movement afterimage trail
    for (const t of p.trail) {
      ctx.fillStyle = t.dash
        ? `rgba(43, 184, 174, ${(t.alpha * 0.45).toFixed(3)})`
        : `rgba(28, 45, 62, ${(t.alpha * 0.18).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(t.x, t.y, p.radius * (t.dash ? 0.92 : 0.65), 0, Math.PI * 2);
      ctx.fill();
    }

    // Diegetic thermal & shadow gauge right around player feet
    ctx.save();
    ctx.translate(p.x, p.y);
    const ringR = p.radius + 9;

    // Subtle track
    ctx.strokeStyle = 'rgba(20, 30, 42, 0.35)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(0, 0, ringR, 0, Math.PI * 2);
    ctx.stroke();

    // Cool verdigris aura when shaded, warm arc filling when exposed
    if (p.heat > 0.01) {
      const startA = -Math.PI * 0.5;
      const endA = startA + Math.PI * 2 * Math.min(1, p.heat);
      ctx.strokeStyle =
        p.heat > 0.72
          ? '#E65336'
          : p.inMirrorBeam
            ? '#FF8E3C'
            : '#F0B64C';
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, ringR, startA, endA);
      ctx.stroke();
    } else if (p.inShadow) {
      ctx.strokeStyle = 'rgba(62, 206, 194, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, ringR, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Dash readiness pip at bottom of ring
    const dashReady = p.dashCooldown <= 0;
    ctx.fillStyle = dashReady ? '#6DF2E5' : 'rgba(138, 160, 178, 0.45)';
    ctx.beginPath();
    ctx.arc(0, ringR + 5.5, dashReady ? 2.6 : 1.9, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    p: PlayerState,
    time: number,
    reducedMotion: boolean,
  ): void {
    const r = p.radius;
    ctx.save();
    ctx.translate(p.x, p.y);

    // Subtle grounding shadow
    ctx.fillStyle = 'rgba(12, 18, 26, 0.32)';
    ctx.beginPath();
    ctx.ellipse(0, 5, r + 1, r * 0.65, 0, 0, Math.PI * 2);
    ctx.fill();

    // Flowing cloak tail opposite facing
    ctx.save();
    ctx.rotate(p.facing);
    const sway = reducedMotion ? 0 : Math.sin(time * 12) * 2.5;
    ctx.fillStyle = p.inShadow ? '#1B3A4B' : '#402B2A';
    ctx.beginPath();
    ctx.moveTo(-4, -8);
    ctx.quadraticCurveTo(-18, sway, -22, sway * 0.6);
    ctx.quadraticCurveTo(-16, 6 + sway * 0.4, -4, 8);
    ctx.closePath();
    ctx.fill();

    // Main automaton cloak body
    const bodyGrad = ctx.createRadialGradient(2, -3, 2, 0, 0, r);
    if (p.heat > 0.65) {
      bodyGrad.addColorStop(0, '#FFF1D4');
      bodyGrad.addColorStop(0.55, '#D9623B');
      bodyGrad.addColorStop(1, '#682417');
    } else if (p.inShadow) {
      bodyGrad.addColorStop(0, '#D8FAF6');
      bodyGrad.addColorStop(0.45, '#2E9690');
      bodyGrad.addColorStop(1, '#163547');
    } else {
      bodyGrad.addColorStop(0, '#FFF2D6');
      bodyGrad.addColorStop(0.5, '#C9893C');
      bodyGrad.addColorStop(1, '#3D2B22');
    }
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#F7F1E5';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Ivory forward crest / visor dot for crisp directional readability
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(r - 1, 0);
    ctx.lineTo(3, -4.2);
    ctx.lineTo(5, 0);
    ctx.lineTo(3, 4.2);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
    ctx.restore();
  }

  private drawHints(ctx: CanvasRenderingContext2D, state: RenderState): void {
    ctx.save();
    ctx.textAlign = 'center';
    for (const h of state.hints) {
      if (h.condition === 'beforeSunRotate' && state.hasRotatedSun) continue;
      if (h.condition === 'beforeChime' && state.hasCollectedChime) continue;

      const fade = 0.88;
      ctx.globalAlpha = fade;
      // Clean dark hairline backing bar without thick border or pill spam
      ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
      const tw = ctx.measureText(h.text).width;
      const sw = h.subtext ? ctx.measureText(h.subtext).width * 0.88 : 0;
      const boxW = Math.max(tw, sw) + 22;
      const boxH = h.subtext ? 38 : 24;

      ctx.fillStyle = 'rgba(20, 30, 42, 0.78)';
      ctx.beginPath();
      ctx.roundRect(h.x - boxW * 0.5, h.y - boxH * 0.5, boxW, boxH, 4);
      ctx.fill();

      ctx.fillStyle = '#F4ECDC';
      ctx.fillText(h.text, h.x, h.y + (h.subtext ? -4 : 4));

      if (h.subtext) {
        ctx.font = '400 10.5px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = '#B8C9D8';
        ctx.fillText(h.subtext, h.x, h.y + 11);
      }
    }
    ctx.restore();
  }

  private drawDust(ctx: CanvasRenderingContext2D, state: RenderState): void {
    if (state.reducedMotion) return;
    const ray = getSunRayDir(state.sunAngle);
    ctx.save();
    for (const d of this.dust) {
      const px = ((d.x + ray.x * state.time * d.speed + WORLD.HALF_W * 3) % WORLD.WIDTH) - WORLD.HALF_W;
      const py = ((d.y + ray.y * state.time * d.speed + Math.sin(state.time + d.phase) * d.drift + WORLD.HALF_H * 3) % WORLD.HEIGHT) - WORLD.HALF_H;
      const alpha = 0.14 + Math.sin(state.time * 2 + d.phase) * 0.1;
      ctx.fillStyle = `rgba(255, 244, 208, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D, particles: Particle[]): void {
    ctx.save();
    for (const pt of particles) {
      const ratio = Math.max(0, pt.life / pt.maxLife);
      ctx.globalAlpha = ratio;
      if (pt.kind === 'ring') {
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = 2.4 * ratio;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * (1.8 - ratio * 0.8), 0, Math.PI * 2);
        ctx.stroke();
      } else if (pt.kind === 'shard') {
        ctx.fillStyle = pt.color;
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.life * 8);
        ctx.fillRect(-pt.size * 0.6, -pt.size * 0.3, pt.size * 1.2, pt.size * 0.6);
        ctx.restore();
      } else {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * (0.4 + ratio * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawCallouts(ctx: CanvasRenderingContext2D, callouts: FloatingCallout[]): void {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
    for (const c of callouts) {
      const ratio = Math.max(0, c.life / c.maxLife);
      ctx.globalAlpha = Math.min(1, ratio * 1.6);
      ctx.fillStyle = 'rgba(14, 22, 32, 0.72)';
      ctx.fillText(c.text, c.x + 1, c.y + 1);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, c.x, c.y);
    }
    ctx.restore();
  }
}
