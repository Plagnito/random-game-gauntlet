import { isRecording, Recording } from '../game/sim';
import { GhostTrack } from '../game/ghost';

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

/** Une erreur du serveur est aussi du JSON : sans ce contrôle, elle passait pour un classement et la page restait blanche. */
export async function loadBoard(): Promise<BoardData> {
  const board = await call<BoardData>('/jour');
  if (!Array.isArray(board.rows)) throw new Error('board');
  return board;
}
/** La partie d'une personne classée aujourd'hui. Vérifiée ici aussi : elle vient d'un autre navigateur. */
export async function loadGhost(row: BoardRow): Promise<GhostTrack> {
  const r = await call<{ ok: boolean; recording?: unknown }>(`/fantome/${row.id}`);
  if (!r.ok || !isRecording(r.recording)) throw new Error('ghost');
  return { name: row.mine ? null : row.name, seconds: row.seconds, recording: r.recording };
}
export const openRun = (): Promise<{ ok: boolean; token?: string; day?: string }> => call('/partie', {});
export const submitRun = (token: string, recording: Recording): Promise<SubmitResult> => call('/temps', { token, recording });
