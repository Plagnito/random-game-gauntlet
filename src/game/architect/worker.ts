import { generateCourtyard } from './generator';
import { SeedVersionError } from './prng';
import { GenerationOptions } from './types';

/** Construit une cour hors du fil principal : jusqu'à deux secondes de calcul sans figer l'image. */
self.onmessage = (e: MessageEvent<GenerationOptions>) => {
  try {
    self.postMessage({ court: generateCourtyard(e.data) });
  } catch (err) {
    self.postMessage({ oldSeed: err instanceof SeedVersionError ? err.seed : undefined });
  }
};
