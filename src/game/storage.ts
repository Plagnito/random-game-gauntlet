import { SaveData, StageRecord } from './types';

/**
 * Strictly in-memory session state.
 * Per Random.plagnito.com standalone sandbox rules, this app uses
 * NO localStorage, IndexedDB, cookies, or persistent device storage.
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

let sessionSave: SaveData = defaultSaveData();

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
