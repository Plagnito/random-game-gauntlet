import { Trophy, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { UmbraEngine } from '../game/engine';
import { HudSnapshot } from '../game/types';
import { Lang, seconds, TextKey, TextValues } from '../i18n';
import { BoardData, loadBoard, openRun, SubmitResult, submitRun } from './api';

type T = (key: TextKey, values?: TextValues) => string;
type Sent = { state: 'none' | 'sending' } | { state: 'done'; result: SubmitResult } | { state: 'error' };

/**
 * Ouvre une partie côté serveur à chaque départ de la cour du jour, et envoie l'enregistrement à l'arrivée.
 * Un jeton ne sert qu'une fois : recommencer en demande un autre.
 */
export function useDailyBoard(engine: UmbraEngine | null, hud: HudSnapshot | null): { board: BoardData | null; sent: Sent; refresh: () => void } {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [sent, setSent] = useState<Sent>({ state: 'none' });
  const token = useRef<Promise<string | undefined>>(Promise.resolve(undefined));
  const refresh = useCallback(() => {
    loadBoard().then(setBoard, () => undefined);
  }, []);
  useEffect(refresh, [refresh]);

  const run = hud?.run.id;
  const daily = Boolean(hud?.run.daily);
  const signedIn = Boolean(board?.signedIn);
  useEffect(() => {
    setSent({ state: 'none' });
    token.current = daily && signedIn ? openRun().then((r) => r.token, () => undefined) : Promise.resolve(undefined);
  }, [run, daily, signedIn]);

  const cleared = daily && hud?.phase === 'ARCHITECT_CLEAR';
  useEffect(() => {
    if (!cleared || !engine || !signedIn) return;
    const recording = engine.getRecording();
    setSent({ state: 'sending' });
    token.current
      .then((t) => (t ? submitRun(t, recording) : Promise.reject(new Error('no token'))))
      .then(
        (result) => {
          setSent({ state: 'done', result });
          refresh();
        },
        () => setSent({ state: 'error' }),
      );
  }, [cleared, engine, signedIn, refresh]);

  return { board, sent, refresh };
}

export function BoardList({ board, lang, t }: { board: BoardData; lang: Lang; t: T }) {
  const outside = board.mine && !board.rows.some((r) => r.mine) ? board.mine : null;
  return (
    <div className="text-left text-xs">
      {board.rows.length === 0 ? (
        <p className="py-2 text-center text-[#9EB2C4]">{t('board.empty')}</p>
      ) : (
        <ol className="max-h-56 space-y-0.5 overflow-y-auto">
          {[...board.rows, ...(outside ? [outside] : [])].map((r) => (
            <li
              key={r.id}
              className={`flex items-center gap-2 rounded px-2 py-1 ${r.mine ? 'bg-[#2B9D94]/22 text-[#E8FDFB]' : 'text-[#C7D4E0]'}`}
            >
              <span className="font-mono-tabular w-7 shrink-0 text-right text-[#E7B962]">{r.rank}</span>
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="font-mono-tabular">{seconds(lang, r.seconds, 2)}</span>
            </li>
          ))}
        </ol>
      )}
      {!board.signedIn && (
        <p className="mt-2 text-center">
          <a href={`/compte?next=${encodeURIComponent('/umbra')}`} className="text-[#75EBE0] underline underline-offset-4 hover:text-[#A4FFF6]">
            {t('board.signIn')}
          </a>
        </p>
      )}
    </div>
  );
}

export function SentLine({ sent, signedIn, lang, t }: { sent: Sent; signedIn: boolean; lang: Lang; t: T }) {
  let message = '';
  if (!signedIn) message = t('board.notSaved');
  else if (sent.state === 'sending') message = t('board.sending');
  else if (sent.state === 'error') message = t('board.failed');
  else if (sent.state === 'done') {
    message = sent.result.ok
      ? t(sent.result.best ? 'board.saved' : 'board.kept', { time: seconds(lang, sent.result.seconds, 2), n: sent.result.rank })
      : t(sent.result.code === 'late' ? 'board.late' : 'board.refused');
  }
  return (
    <p role="status" className="min-h-4 text-xs text-[#F2C15A]">
      {message}
    </p>
  );
}

export function BoardPanel({ board, lang, t, onClose, onPlay }: { board: BoardData | null; lang: Lang; t: T; onClose: () => void; onPlay: () => void }) {
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0B121A]/86 p-4">
      <div className="animate-umbra-in w-full max-w-sm rounded-lg border border-[#C89A47]/38 bg-[#15202D] p-6">
        <div className="mb-4 flex items-start justify-between gap-4 border-b border-white/10 pb-3">
          <div>
            <h2 className="font-display flex items-center gap-2 text-xl font-semibold tracking-[0.08em] text-[#F2ECE0]">
              <Trophy className="h-4 w-4 text-[#E7B962]" />
              {t('board.title')}
            </h2>
            <p className="mt-1 text-[11px] text-[#9FB2C4]">{t('board.rule')}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t('stages.close')} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#9FB2C4] hover:bg-white/10 hover:text-[#F2ECE0]">
            <X className="h-4 w-4" />
          </button>
        </div>
        {board ? <BoardList board={board} lang={lang} t={t} /> : <p className="text-center text-xs text-[#9EB2C4]">{t('board.unavailable')}</p>}
        <button type="button" onClick={onPlay} className="mt-5 h-10 w-full rounded-md bg-[#2B9D94] text-sm font-semibold text-[#F4FFFD] transition-colors hover:bg-[#35B2A8]">
          {t('board.play')}
        </button>
      </div>
    </div>
  );
}
