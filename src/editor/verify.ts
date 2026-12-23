import { finishWithoutTurning, solveLevel } from '../game/architect';
import { playWitness } from '../game/architect/witnessRun';
import { TICK_HZ } from '../game/sim';
import { LevelDef } from '../game/types';

export interface Verdict {
  /** played : un robot l'a finie dans le vrai jeu ; path : le solveur a un chemin que le robot n'a pas su
   *  suivre ; none : rien trouvé ; impossible : prouvé, aucune orientation du soleil n'ouvre le passage */
  finish: 'played' | 'path' | 'none' | 'impossible';
  seconds?: number;
  turns?: number;
  /** sans toucher au soleil */
  still: 'yes' | 'no' | 'unknown';
  /** si « no » : l'angle qu'il faut au moins */
  degrees?: number;
}

const MAX_STATES = 60000;

export function verifyLevel(level: LevelDef): Verdict {
  const still = finishWithoutTurning(level);
  if (still.answer === 'no' && still.degrees === Infinity) return { finish: 'impossible', still: 'no' };
  const rest = still.answer === 'no' ? { still: still.answer, degrees: still.degrees } : { still: still.answer };
  if (still.answer === 'yes') return { finish: 'played', seconds: still.seconds, turns: 0, ...rest };
  const w = solveLevel(level, MAX_STATES);
  if (!w.solved || !w.replayVerified || (level.sunTurnBudget && w.sunRotations > level.sunTurnBudget)) return { finish: 'none', ...rest };
  const run = playWitness(level, w.actions);
  return run ? { finish: 'played', seconds: run.ticks / TICK_HZ, turns: w.sunRotations, ...rest } : { finish: 'path', turns: w.sunRotations, ...rest };
}
