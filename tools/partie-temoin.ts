import { writeFileSync } from 'node:fs';
import { DAILY_DIFFICULTY, generateCourtyard, getDailySeed } from '../src/game/architect';
import { IN, LogEntry, replay, UmbraSim } from '../src/game/sim';

/**
 * Joue la cour d'un jour donné en suivant la solution du solveur, et écrit la partie : de quoi essayer le
 * classement d'Atlas avec une vraie partie gagnée.   npx tsx tools/partie-temoin.ts <jour> <fichier>
 */
const [day, file] = process.argv.slice(2);
const court = generateCourtyard({ seed: getDailySeed(day), difficulty: DAILY_DIFFICULTY });
const sim = new UmbraSim(court.level, 'ARCHITECT');
const log: LogEntry[] = [];
const input = (kind: number, a = 0, b = 0): void => {
  log.push(b ? [sim.tick, kind, a, b] : a ? [sim.tick, kind, a] : [sim.tick, kind]);
  sim.input(kind, a, b);
};
const TURN = 5236; // 30°, en dix-millièmes de radian
for (const act of court.witness.actions) {
  if (act.kind === 'rotate') {
    for (let left = TURN; left > 0 && sim.status === 'running'; left -= 103) {
      input(IN.SUN, Math.min(103, left) * (act.sunDir ?? 1));
      sim.step();
    }
  } else if (act.kind === 'move') {
    let held = '';
    for (let i = 0; i < 240 && sim.status === 'running'; i++) {
      const dx = act.toX - sim.player.x;
      const dy = act.toY - sim.player.y;
      const d = Math.hypot(dx, dy);
      if (d < 3) break;
      const mv = [Math.round((dx / d) * 100), Math.round((dy / d) * 100)];
      if (mv.join() !== held) input(IN.MOVE, mv[0], mv[1]);
      held = mv.join();
      sim.step();
    }
    if (sim.status === 'running') input(IN.MOVE, 0, 0);
  }
}
if (sim.status !== 'cleared') throw new Error(`Partie témoin non terminée : ${sim.status} ${sim.failReason ?? ''}`);
const recording = { ticks: sim.tick, log };
if (replay(court.level, recording, 'ARCHITECT').status !== 'cleared') throw new Error('la partie rejouée diffère');
writeFileSync(file, JSON.stringify({ day, recording }) + '\n');
console.log(`${day} : ${log.length} entrées, ${sim.elapsed.toFixed(2)} s`);
