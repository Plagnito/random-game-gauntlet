import { Recording } from '../game/sim';

/** Le classement du jour, tenu par Atlas. Ce dossier n'entre que dans la version hébergée (`__HOSTED__`). */
export interface BoardRow {
  id: number;
  rank: number;
  name: string;
  seconds: number;
  mine: boolean;
}
export interface BoardData {
  day: string;
  signedIn: boolean;
  players: number;
  rows: BoardRow[];
  mine: BoardRow | null;
}
export type SubmitResult = { ok: true; seconds: number; best: boolean; rank: number } | { ok: false; code: string };

const BASE = '/api/umbra';

async function call<T>(path: string, body?: object): Promise<T> {
  const res = await fetch(BASE + path, {
    credentials: 'same-origin',
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json().catch(() => null)) as T | null;
  if (json === null) throw new Error(`HTTP ${res.status}`);
  return json;
}

export const loadBoard = (): Promise<BoardData> => call('/jour');
export const openRun = (): Promise<{ ok: boolean; token?: string; day?: string }> => call('/partie', {});
export const submitRun = (token: string, recording: Recording): Promise<SubmitResult> => call('/temps', { token, recording });
