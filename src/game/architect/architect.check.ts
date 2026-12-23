import {
  circleOverlapsRect,
  computeMirrors,
  dist,
  evaluateLightExposure,
  evaluatePlatesAndBarriers,
  rectsOverlap,
} from '../geometry';
import { LEVELS } from '../levels';
import { WORLD } from '../types';
import {
  createFreshSeed,
  DifficultyFamily,
  finishWithoutTurning,
  GENERATOR_VERSION,
  generateCourtyard,
  getDailySeed,
  MIN_TURN_DEG,
  minTurnDeg,
  parisDay,
  hashSeed,
  normalizeSeed,
  SeededRng,
  SeedVersionError,
  solveLevel,
  SUN_STEP_RAD,
  verifyWitnessReplay,
} from './index';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    throw new Error(`ARCHITECT CHECK FAILED: ${msg}`);
  }
}

// =========================================================================
// 1. DETERMINISM & PRNG TESTS
// =========================================================================
{
  const a = new SeededRng('ARCH-TEST-0001');
  const b = new SeededRng('ARCH-TEST-0001');
  const c = new SeededRng('ARCH-TEST-0002');
  const seqA = Array.from({ length: 12 }, () => a.next());
  const seqB = Array.from({ length: 12 }, () => b.next());
  const seqC = Array.from({ length: 12 }, () => c.next());

  assert(JSON.stringify(seqA) === JSON.stringify(seqB), 'PRNG must reproduce identical sequence for same seed');
  assert(JSON.stringify(seqA) !== JSON.stringify(seqC), 'PRNG must diverge for different seeds');
  assert(normalizeSeed('  arch-ab12 cd  ') === `U${GENERATOR_VERSION}-ARCH-AB12CD`, 'Seed normalization should strip spaces and uppercase');
  assert(hashSeed('SUN-TEMPLE') === hashSeed('SUN-TEMPLE'), 'hashSeed must be deterministic');
  // Le jour change à minuit à Paris, pas à minuit chez le joueur ni en temps universel.
  assert(parisDay(new Date('2026-12-18T22:59:00Z')) === '2026-12-18', 'Winter: 23:59 in Paris');
  assert(parisDay(new Date('2026-12-18T23:00:00Z')) === '2026-12-19', 'Winter: midnight in Paris');
  assert(parisDay(new Date('2026-07-01T22:00:00Z')) === '2026-07-02', 'Summer: midnight in Paris');
  assert(getDailySeed('2026-12-18') === getDailySeed('2026-12-18'), 'Daily seed must be deterministic');
  assert(getDailySeed('2026-12-18') !== getDailySeed('2026-12-19'), 'Daily seed must change on a new day');
  // Les graines portent la version du générateur ; celles d'avant sont refusées, pas réinterprétées.
  const v = `U${GENERATOR_VERSION}-`;
  assert(getDailySeed().startsWith(v) && createFreshSeed().startsWith(v), 'Every seed carries the version');
  assert(normalizeSeed(createFreshSeed()).length > 10 && normalizeSeed(getDailySeed()) === getDailySeed(), 'Own seeds round-trip');
  for (const old of ['ARCH-7K4M-9P2Q', 'day-261218-abcd', 'U1-TEMPLE', `U${GENERATOR_VERSION + 1}-TEMPLE`]) {
    let refused = false;
    try {
      normalizeSeed(old);
    } catch (err) {
      refused = err instanceof SeedVersionError;
    }
    assert(refused, `${old} must be refused as another version`);
  }

  // Same seed + difficulty produces identical level, layout, and witness metrics
  const g1 = generateCourtyard({ seed: 'DEMO-7K4M', difficulty: 'ECLIPSE' });
  const g2 = generateCourtyard({ seed: 'DEMO-7K4M', difficulty: 'ECLIPSE' });
  assert(g1.archetype === g2.archetype, 'Archetype mismatch for identical seed');
  assert(g1.level.startSunAngle === g2.level.startSunAngle, 'Sun angle mismatch for identical seed');
  assert(
    JSON.stringify(g1.level.obstacles) === JSON.stringify(g2.level.obstacles),
    'Obstacles mismatch for identical seed',
  );
  assert(
    g1.witness.totalSteps === g2.witness.totalSteps &&
      g1.witness.sunRotations === g2.witness.sunRotations &&
      g1.witness.statesExplored === g2.witness.statesExplored,
    'Solver witness metrics must be 100% deterministic for same seed',
  );

  // Different seeds produce meaningful variation
  const g3 = generateCourtyard({ seed: 'DIFF-9P2Q', difficulty: 'ECLIPSE' });
  const differentLayout =
    JSON.stringify(g1.level.obstacles) !== JSON.stringify(g3.level.obstacles) ||
    g1.level.playerStart.x !== g3.level.playerStart.x ||
    g1.level.gate.x !== g3.level.gate.x;
  assert(differentLayout, 'Different seeds must produce meaningfully different courtyards');
}

// =========================================================================
// 2. SOLVER REJECTION & CONSTRAINT UNIT TESTS
// =========================================================================
{
  // Unsolvable sealed box around gate — solver MUST reject!
  const impossible = {
    id: 999,
    roman: 'X',
    title: 'Sealed Box',
    subtitle: 'Must fail solver',
    startSunAngle: Math.PI,
    allowSunRotate: true,
    parTime: 20,
    parTurns: 4,
    playerStart: { x: -250, y: 0 },
    gate: { x: 250, y: 0 },
    obstacles: [
      { id: 'shield', x: -340, y: 0, w: 50, h: 120, height: 40, kind: 'pillar' as const },
      { id: 'box-n', x: 250, y: -55, w: 120, h: 24, height: 40, kind: 'wall' as const },
      { id: 'box-s', x: 250, y: 55, w: 120, h: 24, height: 40, kind: 'wall' as const },
      { id: 'box-w', x: 195, y: 0, w: 24, h: 120, height: 40, kind: 'wall' as const },
      { id: 'box-e', x: 305, y: 0, w: 24, h: 120, height: 40, kind: 'wall' as const },
    ],
    mirrors: [],
    sentinels: [],
    collectibles: [{ id: 'c1', x: 0, y: 0, kind: 'chime' as const }],
    hints: [],
  };
  const wImpossible = solveLevel(impossible, 4000);
  assert(!wImpossible.solved, 'Solver MUST reject impossible sealed gate level');

  // Player spawning in direct sun — solver MUST reject!
  const litStart = {
    ...impossible,
    obstacles: [],
    playerStart: { x: 0, y: 0 },
    gate: { x: 150, y: 0 },
    collectibles: [{ id: 'c1', x: 50, y: 0, kind: 'chime' as const }],
  };
  const wLitStart = solveLevel(litStart, 1000);
  assert(!wLitStart.solved, 'Solver MUST reject level where playerStart is exposed to sunlight');

  // Mirror beam lethal corridor test
  const mirrorLevel = {
    id: 998,
    roman: 'M',
    title: 'Mirror Check',
    subtitle: 'Requires shading mirror',
    startSunAngle: Math.PI * 0.5, // South sun -> beam fires freely!
    allowSunRotate: true,
    parTime: 25,
    parTurns: 6,
    playerStart: { x: -200, y: -50 },
    gate: { x: 150, y: -50 },
    obstacles: [
      { id: 'shade-start', x: -200, y: 40, w: 60, h: 60, height: 40, kind: 'pillar' as const },
      { id: 'shade-mirror', x: 0, y: -135, w: 60, h: 60, height: 40, kind: 'pillar' as const },
    ],
    mirrors: [{ id: 'm1', x: 0, y: -50, beamAngle: 0, width: 42 }],
    sentinels: [],
    collectibles: [{ id: 'c1', x: -50, y: -50, kind: 'chime' as const }],
    hints: [],
  };
  const mActive = computeMirrors(mirrorLevel.mirrors, mirrorLevel.startSunAngle, mirrorLevel.obstacles)[0];
  assert(mActive.active, 'Mirror should be active under South sun');
  const mShaded = computeMirrors(mirrorLevel.mirrors, -Math.PI * 0.5, mirrorLevel.obstacles)[0];
  assert(!mShaded.active, 'Mirror should switch off under North sun when pillar shades it');
  const wMirror = solveLevel(mirrorLevel, 8000);
  assert(wMirror.solved && wMirror.replayVerified, 'Solver should solve mirror corridor and verify witness');

  // Corrupt witness MUST fail verifyWitnessReplay!
  const bogus = wMirror.actions.slice(0, 1);
  const badCheck = verifyWitnessReplay(mirrorLevel, bogus);
  assert(!badCheck.ok, 'Independent witness verifier MUST reject truncated witness');

  // Shade Plate -> Retractable Brass Barrier puzzle test
  // Player starts safely behind west pillar; barrier blocks the gate.
  // Solver MUST rotate sun to shade the plate, opening the barrier, then exit.
  const plateLevel = {
    id: 997,
    roman: 'P',
    title: 'Barrier Gate Check',
    subtitle: 'Requires shading plate to retract brass barrier',
    startSunAngle: Math.PI * 0.5, // South sun -> plate at (0, -50) is LIT -> barrier CLOSED
    allowSunRotate: true,
    parTime: 25,
    parTurns: 8,
    playerStart: { x: -150, y: -50 },
    gate: { x: 150, y: -50 },
    obstacles: [
      { id: 'shade-start', x: -150, y: 40, w: 60, h: 60, height: 48, kind: 'pillar' as const },
      { id: 'shade-plate', x: 0, y: -135, w: 60, h: 60, height: 48, kind: 'pillar' as const },
      { id: 'wall-n', x: 50, y: -175, w: 40, h: 170, height: 44, kind: 'wall' as const },
      { id: 'wall-s', x: 50, y: 125, w: 40, h: 250, height: 44, kind: 'wall' as const },
      { id: 'bar-gate', x: 50, y: -50, w: 30, h: 90, height: 48, kind: 'barrier' as const },
    ],
    mirrors: [],
    plates: [{ id: 'pl-shade', x: 0, y: -50, radius: 22, kind: 'shade_plate' as const, targetBarrierId: 'bar-gate' }],
    sentinels: [],
    collectibles: [{ id: 'c1', x: -50, y: -50, kind: 'chime' as const }],
    hints: [],
  };
  const wPlate = solveLevel(plateLevel, 10000);
  assert(wPlate.solved && wPlate.replayVerified, `Solver must solve & verify shade-plate barrier puzzle (err=${wPlate.replayError})`);
  assert(wPlate.sunRotations >= 1, 'Barrier puzzle must require turning the sun to shade the plate');
  assert(minTurnDeg(plateLevel) > 0, 'Barrier puzzle: proven impossible with a still sun');

  // Et l'inverse : sans barrière, le robot traverse la cour en vrai, soleil immobile.
  const open = { ...plateLevel, plates: undefined, obstacles: plateLevel.obstacles.filter((o) => o.kind !== 'barrier') };
  assert(minTurnDeg(open) === 0, 'No barrier: nothing proves a turn is needed');
  assert(finishWithoutTurning(open).answer === 'yes', 'No barrier: the robot finishes with a still sun');
}

// Le niveau I enseigne la rotation : impossible sans elle, facile avec.
{
  const first = LEVELS[0];
  assert(finishWithoutTurning(first).answer === 'no', 'Court I must need the sun');
  const w = solveLevel(first, 20000);
  assert(w.solved && w.replayVerified, `Court I must be solvable (${w.replayError})`);
  assert(w.sunRotations <= 2, `Court I must stay easy: ${w.sunRotations} turns`);
}

// =========================================================================
// 3. 600-SEED STRESS TEST BENCHMARK (200 per difficulty family!)
// =========================================================================
const FAMILIES: DifficultyFamily[] = ['DUSK', 'ECLIPSE', 'OBSIDIAN'];
const SEEDS_PER_FAMILY = 200; // 600 total generated courtyards!

let totalAccepted = 0;
let totalRejectedAttempts = 0;
let totalGenMs = 0;
let worstGenMs = 0;
let totalStates = 0;
let maxStates = 0;
let totalFailedSeeds = 0;

const rejectHistogram: Record<string, number> = {};
const archetypeCounts: Record<string, number> = {};
const familyStats: Record<
  DifficultyFamily,
  {
    accepted: number;
    failed: number;
    avgScore: number;
    avgSteps: number;
    avgSunTurns: number;
    avgAttempts: number;
    avgMs: number;
    worstMs: number;
    avgStates: number;
    maxStates: number;
    withMirrors: number;
    withPlinths: number;
    withSentinels: number;
    minDeg: number;
  }
> = {
  DUSK: { accepted: 0, failed: 0, avgScore: 0, avgSteps: 0, avgSunTurns: 0, avgAttempts: 0, avgMs: 0, worstMs: 0, avgStates: 0, maxStates: 0, withMirrors: 0, withPlinths: 0, withSentinels: 0, minDeg: Infinity },
  ECLIPSE: { accepted: 0, failed: 0, avgScore: 0, avgSteps: 0, avgSunTurns: 0, avgAttempts: 0, avgMs: 0, worstMs: 0, avgStates: 0, maxStates: 0, withMirrors: 0, withPlinths: 0, withSentinels: 0, minDeg: Infinity },
  OBSIDIAN: { accepted: 0, failed: 0, avgScore: 0, avgSteps: 0, avgSunTurns: 0, avgAttempts: 0, avgMs: 0, worstMs: 0, avgStates: 0, maxStates: 0, withMirrors: 0, withPlinths: 0, withSentinels: 0, minDeg: Infinity },
};

const suiteStart = performance.now();

for (const diff of FAMILIES) {
  const fs = familyStats[diff];
  for (let i = 1; i <= SEEDS_PER_FAMILY; i++) {
    const seed = `STRESS-${diff[0]}-${String(i).padStart(4, '0')}`;
    try {
      const res = generateCourtyard({ seed, difficulty: diff });

      // Rigorous invariants on every single accepted courtyard
      assert(res.witness.solved, `${seed}: not solved`);
      assert(res.witness.replayVerified, `${seed}: replay verification failed: ${res.witness.replayError}`);

      const bounds = res.level.bounds ?? { halfW: WORLD.HALF_W, halfH: WORLD.HALF_H };
      for (let a = 0; a < res.level.obstacles.length; a++) {
        const oa = res.level.obstacles[a];
        assert(
          Math.abs(oa.x) + oa.w * 0.5 <= bounds.halfW + 1 &&
            Math.abs(oa.y) + oa.h * 0.5 <= bounds.halfH + 1,
          `${seed}: obstacle ${oa.id} out of bounds`,
        );
        for (let b = a + 1; b < res.level.obstacles.length; b++) {
          assert(!rectsOverlap(oa, res.level.obstacles[b], 1), `${seed}: overlapping obstacles`);
        }
        assert(!circleOverlapsRect(res.level.playerStart.x, res.level.playerStart.y, WORLD.PLAYER_RADIUS, oa), `${seed}: start overlaps obstacle`);
        assert(!circleOverlapsRect(res.level.gate.x, res.level.gate.y, WORLD.GATE_RADIUS - 3, oa), `${seed}: gate overlaps obstacle`);
      }

      const startEval = evaluatePlatesAndBarriers(res.level.plates, res.level.obstacles, res.level.startSunAngle, res.level.mirrors, bounds);
      const startLight = evaluateLightExposure(res.level.playerStart, res.level.startSunAngle, startEval.activeObstacles, startEval.mirrors);
      assert(!startLight.isLit, `${seed}: start must be shaded`);
      assert(dist(res.level.playerStart, res.level.gate) > 200, `${seed}: gate too close to start`);

      // Tourner est nécessaire : preuve par la barrière, puis essai du robot soleil bloqué sur un échantillon.
      const need = minTurnDeg(res.level);
      assert(need === res.minTurnDeg && need >= MIN_TURN_DEG[diff] && need <= 180, `${seed}: proven turn ${need}°`);
      assert(res.witness.sunRotations >= FAMILIES.indexOf(diff) + 1, `${seed}: only ${res.witness.sunRotations} turns`);
      if (i % 10 === 0) assert(finishWithoutTurning(res.level).answer === 'no', `${seed}: finishable with a still sun`);
      fs.minDeg = Math.min(fs.minDeg, need);

      // Check witness sun angle steps match canonical SUN_STEP_RAD
      for (const act of res.witness.actions) {
        if (act.kind === 'rotate') {
          assert(Math.abs((act.sunAngle - res.level.startSunAngle) / SUN_STEP_RAD - Math.round((act.sunAngle - res.level.startSunAngle) / SUN_STEP_RAD)) < 1e-4, `${seed}: non-canonical sun angle`);
        }
      }

      // Accumulate real measured benchmarks
      totalAccepted++;
      fs.accepted++;
      fs.avgScore += res.assessment.score;
      fs.avgSteps += res.witness.totalSteps;
      fs.avgSunTurns += res.witness.sunRotations;
      fs.avgAttempts += res.attempts;
      fs.avgMs += res.totalGenerationMs;
      fs.worstMs = Math.max(fs.worstMs, res.totalGenerationMs);
      fs.avgStates += res.totalStatesExplored;
      fs.maxStates = Math.max(fs.maxStates, res.totalStatesExplored);
      if (res.level.mirrors.length > 0) fs.withMirrors++;
      if (res.level.obstacles.some((o) => o.movable)) fs.withPlinths++;
      if (res.level.sentinels.length > 0) fs.withSentinels++;

      totalGenMs += res.totalGenerationMs;
      worstGenMs = Math.max(worstGenMs, res.totalGenerationMs);
      totalStates += res.totalStatesExplored;
      maxStates = Math.max(maxStates, res.totalStatesExplored);

      archetypeCounts[res.archetype] = (archetypeCounts[res.archetype] ?? 0) + 1;
      for (const [k, v] of Object.entries(res.rejectedReasons)) {
        const count = v ?? 0;
        totalRejectedAttempts += count;
        rejectHistogram[k] = (rejectHistogram[k] ?? 0) + count;
      }
    } catch (err) {
      totalFailedSeeds++;
      fs.failed++;
      console.error(`FAILED ${seed}:`, err);
    }
  }
}

const totalCandidatesEvaluated = totalAccepted + totalRejectedAttempts;
const acceptanceRate = ((totalAccepted / Math.max(1, totalCandidatesEvaluated)) * 100).toFixed(1);
const suiteElapsedMs = performance.now() - suiteStart;

console.log('\n=== UMBRA INFINITE ARCHITECT — VERIFICATION & STRESS REPORT ===');
console.log(`Seeds requested: ${FAMILIES.length * SEEDS_PER_FAMILY} (${SEEDS_PER_FAMILY}/family)`);
console.log(`Seeds accepted (verified witness): ${totalAccepted}`);
console.log(`Seeds failed: ${totalFailedSeeds}`);
console.log(`Total candidates evaluated: ${totalCandidatesEvaluated} (${totalRejectedAttempts} rejected)`);
console.log(`Candidate acceptance rate: ${acceptanceRate}%`);
console.log(`Total benchmark wall time: ${(suiteElapsedMs / 1000).toFixed(2)}s`);
console.log(`Avg generation time: ${(totalGenMs / Math.max(1, totalAccepted)).toFixed(2)} ms`);
console.log(`Worst generation time: ${worstGenMs.toFixed(2)} ms`);
console.log(`Avg solver states/seed: ${Math.round(totalStates / Math.max(1, totalAccepted))}`);
console.log(`Max solver states/seed: ${maxStates}`);

console.log('\n--- By Difficulty Family ---');
for (const diff of FAMILIES) {
  const fs = familyStats[diff];
  const n = Math.max(1, fs.accepted);
  console.log(
    `${diff.padEnd(8)} | ok=${fs.accepted} fail=${fs.failed} | avgScore=${(fs.avgScore / n).toFixed(1)} | avgSteps=${(fs.avgSteps / n).toFixed(1)} | avgSunTurns=${(fs.avgSunTurns / n).toFixed(1)} (proven min ${fs.minDeg}°) | avgAttempts=${(fs.avgAttempts / n).toFixed(2)} | avgMs=${(fs.avgMs / n).toFixed(1)}ms (max ${fs.worstMs.toFixed(1)}ms) | avgStates=${Math.round(fs.avgStates / n)} (max ${fs.maxStates}) | mirrors=${fs.withMirrors} plinths=${fs.withPlinths} sentinels=${fs.withSentinels}`,
  );
}

console.log('\n--- Rejection Histogram ---');
console.log(rejectHistogram);

console.log('\n--- Archetype Distribution ---');
console.log(archetypeCounts);

assert(totalFailedSeeds === 0, `${totalFailedSeeds} seeds failed to generate a verified courtyard!`);
console.log('\nALL DETERMINISM, SOLVER, REPLAY, AND 600-SEED STRESS CHECKS PASSED!');
