import { generateCourtyard } from './generator';
import { SeedVersionError } from './prng';
import { GeneratedCourtyard, GenerationOptions } from './types';
import ArchitectWorker from './worker?worker&inline';

type Answer = { court: GeneratedCourtyard } | { court?: undefined; oldSeed?: string };

let current: { worker: Worker; cancel: () => void } | null = null;

/**
 * Construit une cour dans un fil à part. Une nouvelle demande annule la précédente, dont la promesse rend
 * null. Sans fil à part (cadre isolé, vieux navigateur), le calcul se fait ici, après une image.
 */
export function requestCourtyard(options: GenerationOptions): Promise<GeneratedCourtyard | null> {
  current?.cancel();
  return new Promise((resolve, reject) => {
    const settle = (a: Answer): void => {
      if (a.court) resolve(a.court);
      else reject(a.oldSeed ? new SeedVersionError(a.oldSeed) : new Error('no courtyard'));
    };
    const here = (): void => {
      window.setTimeout(() => {
        try {
          resolve(generateCourtyard(options));
        } catch (err) {
          reject(err);
        }
      }, 40);
    };
    let worker: Worker;
    try {
      worker = new ArchitectWorker();
    } catch {
      here();
      return;
    }
    const stop = (): void => {
      worker.terminate();
      if (current?.worker === worker) current = null;
    };
    current = {
      worker,
      cancel: () => {
        stop();
        resolve(null);
      },
    };
    worker.onmessage = (e: MessageEvent<Answer>) => {
      stop();
      settle(e.data);
    };
    worker.onerror = () => {
      stop();
      here();
    };
    worker.postMessage(options);
  });
}
