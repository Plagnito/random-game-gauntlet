import { ecrireSauvegarde, envoyerScore, lireSauvegarde } from './atlas';
import { LEVELS } from './levels';
import { SaveData, StageRecord } from './types';

/**
 * L'état de la visite, en mémoire. Le jeu n'utilise ni localStorage, ni IndexedDB, ni cookie : sur
 * random.plagnito.com, c'est le site qui garde une copie de la progression (atlas.ts).
 */
export function defaultSaveData(): SaveData {
  return {
    unlockedStage: 1,
    records: {},
    muted: false,
    volume: 0.65,
    reducedMotion:
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    quality: 'auto',
    ghost: true,
    lastStage: 1,
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const positive = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** Relit une sauvegarde sans lui faire confiance. Les réglages propres à un appareil n'y sont pas. */
export function readSave(raw: unknown): SaveData {
  const save = defaultSaveData();
  if (!isObject(raw)) return save;
  const records = isObject(raw.records) ? raw.records : {};
  for (const { id } of LEVELS) {
    const r = records[id];
    if (!isObject(r) || r.cleared !== true) continue;
    save.records[id] = {
      cleared: true,
      bestTime: positive(r.bestTime),
      bestStars: Math.min(3, Math.max(1, Math.floor(positive(r.bestStars) ?? 1))),
      collectedAllMotes: r.collectedAllMotes === true,
      bestRotations: positive(r.bestRotations),
    };
    save.unlockedStage = Math.max(save.unlockedStage, Math.min(LEVELS.length, id + 1));
  }
  const last = positive(raw.lastStage);
  if (last !== null && Number.isInteger(last) && last >= 1 && last <= save.unlockedStage) save.lastStage = last;
  save.volume = Math.min(1, positive(raw.volume) ?? save.volume);
  save.muted = raw.muted === true;
  save.ghost = raw.ghost !== false;
  return save;
}

/** Points du classement : 100 par couronne, et jusqu'à 100 de plus par cour selon la vitesse. */
export function totalPoints(save: SaveData): number {
  return LEVELS.reduce((sum, { id, parTime }) => {
    const r = save.records[id];
    if (!r?.cleared) return sum;
    const speed = r.bestTime === null ? 0 : Math.max(0, 1 - r.bestTime / (2 * parTime));
    return sum + 100 * r.bestStars + Math.round(100 * speed);
  }, 0);
}

let sessionSave: SaveData = readSave(lireSauvegarde());

export function loadSaveData(): SaveData {
  return {
    ...sessionSave,
    records: { ...sessionSave.records },
  };
}

export function persistSaveData(data: SaveData): void {
  sessionSave = {
    ...data,
    records: { ...data.records },
  };
  const { unlockedStage, records, muted, volume, ghost, lastStage } = sessionSave;
  ecrireSauvegarde({ unlockedStage, records, muted, volume, ghost, lastStage });
  envoyerScore(totalPoints(sessionSave));
}

export function getStageRecord(save: SaveData, stageId: number): StageRecord {
  return (
    save.records[stageId] ?? {
      cleared: false,
      bestTime: null,
      bestStars: 0,
      collectedAllMotes: false,
      bestRotations: null,
    }
  );
}

export function totalStarsEarned(save: SaveData): number {
  return Object.values(save.records).reduce((sum, rec) => sum + (rec.bestStars || 0), 0);
}
