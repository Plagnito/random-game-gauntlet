import { LevelDef } from '../game/types';
import { Verdict } from './verify';
import VerifyWorker from './verify.worker?worker&inline';

const LIMIT_MS = 30000;

/**
 * Vérifie une cour dans un fil à part, arrêté au bout de 30 secondes. Pas de repli sur le fil principal :
 * une cour reçue d'un lien peut demander un très long calcul. `null` : pas de réponse.
 */
export function requestVerdict(level: LevelDef, onAnswer: (v: Verdict | null) => void): () => void {
  let worker: Worker;
  try {
    worker = new VerifyWorker();
  } catch {
    onAnswer(null);
    return () => undefined;
  }
  const end = (v: Verdict | null): void => {
    window.clearTimeout(timer);
    worker.terminate();
    onAnswer(v);
  };
  const timer = window.setTimeout(() => end(null), LIMIT_MS);
  worker.onmessage = (e: MessageEvent<Verdict>) => end(e.data);
  worker.onerror = () => end(null);
  worker.postMessage(level);
  return () => {
    window.clearTimeout(timer);
    worker.terminate();
  };
}
