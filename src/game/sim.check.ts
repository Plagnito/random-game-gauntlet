import { generateCourtyard } from './architect';
import { SimClock } from './clock';
import { atan2, cos, sin } from './detmath';
import { LEVELS } from './levels';
import { DT, IN, isRecording, MAX_REPLAY_TICKS, replay, TICK_HZ, UmbraSim } from './sim';
import { GameMode, LevelDef } from './types';

let count = 0;
function assert(cond: boolean, msg: string): void {
  count++;
  if (!cond) throw new Error(`SIMULATION CHECK FAILED: ${msg}`);
}

// --- Fonctions trigonométriques : justes, et sans Math.* ----------------------------------------
{
  let worst = 0;
  for (let i = -4000; i <= 4000; i++) {
    const x = i * 0.0071;
    worst = Math.max(worst, Math.abs(sin(x) - Math.sin(x)), Math.abs(cos(x) - Math.cos(x)));
    worst = Math.max(worst, Math.abs(atan2(Math.sin(x) * 3, Math.cos(x) * 3) - Math.atan2(Math.sin(x) * 3, Math.cos(x) * 3)));
  }
  assert(worst < 1e-14, `detmath s'écarte de Math.* de ${worst}`);
  assert(atan2(0, -1) === Math.PI && atan2(1, 0) === Math.PI / 2 && atan2(0, 0) === 0, 'atan2 aux axes');
}

/** Un joueur au hasard mais reproductible : des touches tenues, des élans, des miroirs, le soleil à la souris. */
interface Press {
  at: number;
  kind: number;
  a?: number;
  b?: number;
}
function script(seed: number, seconds: number, mode: GameMode): Press[] {
  let s = seed;
  const rnd = (): number => ((s = (s * 48271) % 2147483647) / 2147483647);
  const out: Press[] = [];
  for (let at = 5; at < seconds * 1000; at += 20 + rnd() * 260) {
    const r = rnd();
    if (r < 0.5) out.push({ at, kind: IN.MOVE, a: Math.round(rnd() * 2 - 1) * 100, b: Math.round(rnd() * 2 - 1) * 100 });
    else if (r < 0.7) out.push({ at, kind: IN.ROTATE, a: Math.round(rnd() * 2 - 1) * 100 });
    else if (r < 0.8) out.push({ at, kind: IN.SUN, a: Math.round((rnd() - 0.5) * 4000) });
    else if (r < 0.9) out.push({ at, kind: IN.DASH });
    else if (r < 0.95) out.push({ at, kind: IN.MIRROR_NEAR });
    else if (r < 0.97) out.push({ at, kind: IN.UNDO });
    else out.push({ at, kind: mode === 'VERSUS_2P' ? (rnd() < 0.5 ? IN.FLARE : IN.CLOAK) : IN.MIRROR_NEXT });
  }
  return out;
}

const stateOf = (sim: UmbraSim): string =>
  JSON.stringify([
    sim.tick, sim.status, sim.failReason, sim.sunAngle, sim.sunRotatedRad, sim.player,
    sim.obstacles.map((o) => [o.x, o.y]), sim.sentinels, sim.collectibles, sim.mirrorsDef, [...sim.openBarrierIds], sim.gateOpenBlend,
  ]);

/** La même partie vue par un écran donné : les images tombent toutes les `1000/fps` ms, avec ou sans à-coups. */
function playAt(level: LevelDef, mode: GameMode, presses: Press[], seconds: number, fps: number, jitter = 0): { state: string; clock: SimClock } {
  const sim = new UmbraSim(level, mode);
  const clock = new SimClock(sim, 0);
  let i = 0;
  let k = 1;
  let now = 0;
  while (now < seconds * 1000) {
    now = Math.min(seconds * 1000, now + (1000 / fps) * (1 + jitter * Math.sin(k++ * 1.7)));
    for (; i < presses.length && presses[i].at <= now; i++) clock.push(presses[i].at, presses[i].kind, presses[i].a, presses[i].b);
    clock.advance(now);
    sim.events = [];
  }
  return { state: stateOf(sim), clock };
}

// --- 30, 60, 165 images par seconde et une cadence irrégulière : la même partie --------------------
const samples: Array<[LevelDef, GameMode]> = [
  ...LEVELS.map((l): [LevelDef, GameMode] => [l, 'STANDARD']),
  [LEVELS[4], 'SOLAR_TIDE'],
  [LEVELS[8], 'COOP_2P'],
  [LEVELS[6], 'VERSUS_2P'],
  [generateCourtyard({ seed: 'SIM-CHECK-0001', difficulty: 'OBSIDIAN' }).level, 'ARCHITECT'],
];
let ended = 0;
for (const [level, mode] of samples) {
  for (let seed = 1; seed <= 12; seed++) {
    const presses = script(seed * 7919 + level.id, 20, mode);
    const ref = playAt(level, mode, presses, 20, 60);
    for (const [fps, jitter] of [[30, 0], [165, 0], [47, 0.6]] as const) {
      const other = playAt(level, mode, presses, 20, fps, jitter);
      assert(other.state === ref.state, `niveau ${level.id} ${mode}, essai ${seed} : ${fps} images/s ne donne pas la même partie que 60`);
      assert(JSON.stringify(other.clock.recording()) === JSON.stringify(ref.clock.recording()), `niveau ${level.id} : enregistrement différent à ${fps} images/s`);
    }
    // … et l'enregistrement, passé par du JSON, redonne la partie au bit près.
    const rec = JSON.parse(JSON.stringify(ref.clock.recording())) as unknown;
    assert(isRecording(rec), 'un vrai enregistrement est accepté');
    if (isRecording(rec)) assert(stateOf(replay(level, rec, mode)) === ref.state, `niveau ${level.id} ${mode} : la partie rejouée diffère`);
    if (ref.clock.sim.status !== 'running') ended++;
  }
}
assert(ended > 20, `les parties d'essai doivent aussi se finir (${ended})`);

// --- La sensation d'avant : mêmes vitesses, même élan, même chaleur ---------------------------------
{
  const open: LevelDef = { ...LEVELS[0], startSunAngle: 0, obstacles: [], collectibles: [], hints: [], playerStart: { x: -300, y: 0 } };
  const sim = new UmbraSim(open);
  sim.input(IN.MOVE, 100, 0);
  for (let i = 0; i < TICK_HZ; i++) sim.step();
  assert(Math.abs(sim.player.x - (-300 + 205)) < 1e-6, `une seconde de marche : 205 unités (${sim.player.x + 300})`);
  assert(Math.abs(sim.player.heat - 0.37 * 0.75) < 0.01, `une seconde au soleil, moins la grâce de 0,25 s (${sim.player.heat})`);
  const dash = new UmbraSim(open);
  dash.input(IN.MOVE, 100, 100);
  dash.input(IN.DASH);
  const x0 = dash.player.x;
  let steps = 0;
  while (dash.player.dashTimer > 0) {
    dash.step();
    steps++;
  }
  assert(Math.abs(steps * DT - 0.165) < DT, `un élan dure 0,165 s (${steps * DT})`);
  assert(Math.abs(Math.hypot(dash.player.x - x0, dash.player.y) - 540 * steps * DT) < 1e-6, 'un élan en diagonale va aussi vite que tout droit');
  const turn = new UmbraSim(open);
  turn.input(IN.ROTATE, 100);
  for (let i = 0; i < TICK_HZ; i++) turn.step();
  assert(Math.abs(turn.sunRotatedRad - 1.24) < 1e-9, 'le soleil tourne de 1,24 radian par seconde');
}

// --- Le budget de rotation ne se contourne pas par petites touches -------------------------------------
{
  const sim = new UmbraSim({ ...LEVELS[7], sunTurnBudget: 1 });
  for (let i = 0; i < 20000; i++) sim.input(IN.SUN, 9);
  assert(sim.sunRotatedRad <= Math.PI / 6 + 1e-6, `au plus 30° (${(sim.sunRotatedRad * 180) / Math.PI})`);
}

// --- Un enregistrement venu d'ailleurs --------------------------------------------------------------------
for (const bad of [
  null, 1, 'x', [], {}, { ticks: 10 }, { ticks: 1.5, log: [] }, { ticks: -1, log: [] }, { ticks: MAX_REPLAY_TICKS + 1, log: [] },
  { ticks: 10, log: [[0]] }, { ticks: 10, log: [[5, 0], [4, 0]] }, { ticks: 10, log: [[11, 0]] }, { ticks: 10, log: [[0, 12]] },
  { ticks: 10, log: [[0, 3, 1e400]] }, { ticks: 10, log: [[0, 3, '1']] }, { ticks: 10, log: [[0, 3, 0.5]] }, { ticks: 10, log: new Array(40000).fill([0, 0]) },
]) assert(!isRecording(bad), `refusé : ${JSON.stringify(bad)?.slice(0, 60)}`);
{
  const wild = replay(LEVELS[0], { ticks: 5, log: [[0, IN.MOVE, 1e9, -1e9], [0, IN.ROTATE, -1e9], [0, IN.SUN, 1e9], [0, IN.MIRROR_AT, 99]] });
  assert(Math.abs(wild.player.vx) <= 205 && Number.isFinite(wild.sunAngle), 'des valeurs démesurées sont ramenées aux bornes du jeu');
}

const t0 = performance.now();
const long = replay(LEVELS[8], { ticks: MAX_REPLAY_TICKS, log: [] });
console.log(`Simulation : ${count} contrôles réussis. Rejouer ${(long.elapsed / 60).toFixed(0)} minutes prend ${(performance.now() - t0).toFixed(0)} ms.`);
