import { SaveData, StageRecord } from './types';

const STORAGE_KEY = 'umbra_save_v1';

export function defaultSaveData(): SaveData {
  return {
    unlockedStage: 1,
    records: {},
    muted: false,
    volume: 0.65,
    reducedMotion:
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    lastStage: 1,
  };
}

export function loadSaveData(): SaveData {
  if (typeof window === 'undefined') return defaultSaveData();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSaveData();
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return {
      ...defaultSaveData(),
      ...parsed,
      records: parsed.records ?? {},
    };
  } catch {
    return defaultSaveData();
  }
}

export function persistSaveData(data: SaveData): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota / privacy mode failures
  }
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
