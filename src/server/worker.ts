import { parentPort } from 'node:worker_threads';
import { DAILY_DIFFICULTY, generateCourtyard, getDailySeed } from '../game/architect';
import { isRecording, replay } from '../game/sim';
import { LevelDef } from '../game/types';

/**
 * Le côté serveur du classement, compilé en un seul fichier pour Atlas (`tools/deployer.mjs`). C'est la
 * même simulation que dans le navigateur : le serveur rejoue la partie et ne croit que son propre temps.
 * Il tourne dans un fil à part, qu'Atlas arrête s'il dépasse le temps accordé.
 */
type Request = { id: number; op: 'court'; day: string } | { id: number; op: 'replay'; day: string; recording: unknown };

const levels = new Map<string, LevelDef>();

function levelOf(day: string): LevelDef {
  let level = levels.get(day);
  if (!level) {
    level = generateCourtyard({ seed: getDailySeed(day), difficulty: DAILY_DIFFICULTY }).level;
    if (levels.size > 3) levels.clear();
    levels.set(day, level);
  }
  return level;
}

function answer(m: Request): object {
  const level = levelOf(m.day);
  if (m.op === 'court') return { seed: getDailySeed(m.day), title: level.title, parTime: level.parTime };
  if (!isRecording(m.recording)) return { ok: false, reason: 'format' };
  const sim = replay(level, m.recording, 'ARCHITECT');
  // Le pas où la partie finit fait foi, pas celui que le navigateur annonce.
  return sim.status === 'cleared' ? { ok: true, ticks: sim.tick } : { ok: false, reason: 'unfinished' };
}

parentPort?.on('message', (m: Request) => {
  try {
    parentPort!.postMessage({ id: m.id, result: answer(m) });
  } catch (err) {
    parentPort!.postMessage({ id: m.id, error: err instanceof Error ? err.message : 'error' });
  }
});
