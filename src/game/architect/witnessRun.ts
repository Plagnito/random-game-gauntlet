import { hypot } from '../detmath';
import { IN, LogEntry, Recording, UmbraSim } from '../sim';
import { LevelDef } from '../types';
import { WitnessAction } from './types';

const TURN = 5236; // 30°, en dix-millièmes de radian
const SUN_PER_STEP = 103; // la vitesse du soleil au clavier

/**
 * Joue la solution du solveur dans la vraie simulation, d'un trait. Rend la partie si elle va jusqu'à la
 * porte : le solveur avance par cases et ne compte pas les sentinelles en marche, la simulation si.
 */
export function playWitness(level: LevelDef, actions: readonly WitnessAction[]): Recording | null {
  const sim = new UmbraSim(level, 'ARCHITECT');
  const log: LogEntry[] = [];
  const input = (kind: number, a = 0, b = 0): void => {
    log.push(b ? [sim.tick, kind, a, b] : a ? [sim.tick, kind, a] : [sim.tick, kind]);
    sim.input(kind, a, b);
  };
  const step = (): void => {
    sim.step();
    sim.events.length = 0;
  };
  for (const act of actions) {
    if (sim.status !== 'running') break;
    if (act.kind === 'rotate') {
      for (let left = TURN; left > 0 && sim.status === 'running'; left -= SUN_PER_STEP) {
        input(IN.SUN, Math.min(SUN_PER_STEP, left) * (act.sunDir ?? 1));
        step();
      }
      continue;
    }
    let held = '';
    for (let i = 0; i < 240 && sim.status === 'running'; i++) {
      const dx = act.toX - sim.player.x;
      const dy = act.toY - sim.player.y;
      const d = hypot(dx, dy);
      if (d < 3) break;
      const mv = [Math.round((dx / d) * 100), Math.round((dy / d) * 100)];
      if (mv.join() !== held) input(IN.MOVE, mv[0], mv[1]);
      held = mv.join();
      step();
    }
    if (sim.status === 'running') input(IN.MOVE);
  }
  return sim.status === 'cleared' ? { ticks: sim.tick, log } : null;
}
