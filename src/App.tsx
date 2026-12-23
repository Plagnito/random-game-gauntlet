import { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Copy,
  Flame,
  Languages,
  Lock,
  Pause,
  PencilRuler,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  Star,
  Trophy,
  Undo2,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { DAILY_DIFFICULTY, DifficultyFamily, getDailySeed } from './game/architect';
import { UmbraEngine } from './game/engine';
import { BoardList, BoardPanel, SentLine, useDailyBoard } from './hosted/Board';
import type { BoardRow } from './hosted/api';
import { LEVELS } from './game/levels';
import { progressionGardee } from './game/atlas';
import { getStageRecord, totalStarsEarned } from './game/storage';
import { GameMode, HudSnapshot } from './game/types';
import { EditorView } from './editor/EditorView';
import { decodeDraft, Draft, emptyDraft, encodeDraft, isCourtLink, toLevel } from './editor/format';
import { Lang, preferredLang, seconds, text, TextKey, TextValues } from './i18n';
import { keyLabel, keyValues, watchKeyboard } from './keyboard';

export default function App() {
  const [lang, setLang] = useState<Lang>(preferredLang);
  const [isTouch, setIsTouch] = useState(false);
  const [, relabel] = useState(0);
  useEffect(() => watchKeyboard(() => relabel((n) => n + 1)), []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  /** Un texte de la table. Les touches citées ({move}, {left}…) sont déjà remplies. */
  const keys = isTouch ? { ...keyValues(), move: '↑ ← ↓ →', left: '↺', right: '↻' } : keyValues();
  const t = (key: TextKey, values?: TextValues): string => text(lang, key, { ...keys, ...values });
  /** Un texte dont la clé vient des données du jeu. */
  const td = (key: string, values?: TextValues): string => text(lang, key, { ...keys, ...values });
  const formatTime = (sec: number): string => seconds(lang, sec);
  const par = (sec: number): string => seconds(lang, sec, 0);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<UmbraEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [showStages, setShowStages] = useState(false);
  const [showArchitect, setShowArchitect] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [architectDiff, setArchitectDiff] = useState<DifficultyFamily>('DUSK');
  const [seedInput, setSeedInput] = useState('');
  const [copiedSeed, setCopiedSeed] = useState(false);
  const [showBoard, setShowBoard] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [shared, setShared] = useState<Draft | 'broken' | null>(null);
  const [unlockAllPreview, setUnlockAllPreview] = useState(false);

  useEffect(() => {
    setIsTouch(window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768);
    const onResize = () => {
      setIsTouch(window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const mountEl = mountRef.current;
    if (!mountEl) return;
    const engine = new UmbraEngine(mountEl, (snap) => {
      setHud(snap);
    });
    engineRef.current = engine;
    // Prise pour les mesures : `vite build --mode banc` seulement, absente de la version publiée.
    if (import.meta.env.MODE.endsWith('banc')) (window as unknown as { __umbra: UmbraEngine }).__umbra = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Une cour partagée tient tout entière dans l'ancre du lien.
  useEffect(() => {
    const read = () => {
      if (isCourtLink(window.location.hash)) setShared(decodeDraft(window.location.hash) ?? 'broken');
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  const playDraft = (d: Draft) => {
    setDraft(d);
    setShared(null);
    setShowEditor(false);
    engineRef.current?.startCustom(toLevel(d), encodeDraft(d));
  };
  const openEditor = (d = draft) => {
    setDraft(d);
    setShared(null);
    engineRef.current?.goToTitle();
    setShowEditor(true);
  };

  const handleStart = (stageId?: number, modeOverride?: GameMode) => {
    setShowStages(false);
    setShowArchitect(false);
    engineRef.current?.startGame(stageId, modeOverride);
  };

  const handleLaunchArchitect = async (diff: DifficultyFamily, customSeed?: string) => {
    if (await engineRef.current?.startArchitect(diff, customSeed)) {
      setShowArchitect(false);
      setShowStages(false);
    }
  };

  // `__HOSTED__` ne change jamais dans une version donnée : l'ordre des hooks est stable.
  const daily = __HOSTED__ ? useDailyBoard(engineRef.current, hud) : null;

  const raceGhost = async (row: BoardRow): Promise<boolean> => {
    if (!(await daily?.choose(row))) return false;
    void handleLaunchDaily();
    return true;
  };

  const handleLaunchDaily = async () => {
    // Le jour est celui du serveur quand il répond : l'horloge de l'appareil peut être fausse.
    setShowBoard(false);
    if (await engineRef.current?.startDaily(daily?.board?.day)) {
      setShowArchitect(false);
      setShowStages(false);
    } else {
      setShowArchitect(true);
    }
  };

  const dailySeed = getDailySeed(daily?.board?.day);

  const handleCopySeed = (seed: string) => {
    try {
      void navigator.clipboard?.writeText(seed);
      setCopiedSeed(true);
      window.setTimeout(() => setCopiedSeed(false), 1600);
    } catch {
      // Clipboard may be unavailable inside sandboxed frames
    }
  };

  const handleMode = (mode: GameMode) => {
    engineRef.current?.setMode(mode);
  };

  const totalStars = hud ? totalStarsEarned(hud.save) : 0;
  const maxStars = LEVELS.length * 3;
  const stageName = !hud ? '' : hud.custom ? hud.stageTitle || t('edit.untitled') : `${hud.stageRoman}. ${td(hud.stageTitle)}`;
  const isPlaying = hud?.phase === 'PLAYING';
  const isTitle = hud?.phase === 'TITLE';
  const isArchitect = hud?.mode === 'ARCHITECT' && Boolean(hud.architect);
  const isTwoPlayer = hud?.mode === 'COOP_2P' || hud?.mode === 'VERSUS_2P';
  const isVersus = hud?.mode === 'VERSUS_2P';

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#162230] text-[#F2ECE0]">
      {/* Isolated full-viewport Three.js WebGL mount container */}
      <div ref={mountRef} className="h-full w-full" aria-label={t('hud.courtyard')} />

      {/* Active Play Top HUD Bar — solid translucent slate (zero backdrop-filter over WebGL) */}
      {hud && !isTitle && (
        <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-[#C89A47]/25 bg-[#121C27]/92 px-4 sm:px-6">
          {/* Left: Wordmark & Stage */}
          <div className="pointer-events-auto flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setShowStages(false);
                engineRef.current?.goToTitle();
              }}
              className="font-display shrink-0 whitespace-nowrap text-base font-semibold tracking-[0.16em] text-[#F2ECE0] transition-colors hover:text-[#E7B962] focus-visible:outline-2 focus-visible:outline-[#2B9D94]"
            >
              UMBRA
            </button>
            <span className="text-[#9EB0C2]/45" aria-hidden="true">/</span>
            <span className="truncate text-sm font-medium text-[#D8E2EC]">
              {isArchitect && hud.architect
                ? `${td(`diff.${hud.architect.difficulty}`)} · ${td(hud.stageTitle)}`
                : stageName}
            </span>
            {isArchitect && hud.architect && (
              <button
                type="button"
                onClick={() => handleCopySeed(hud.architect!.seed)}
                title={t('hud.copySeed')}
                className="font-mono-tabular hidden shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] text-[#E7B962] transition-colors hover:bg-white/10 lg:inline-flex"
              >
                {hud.architect.seed}
                {copiedSeed ? <Check className="h-3 w-3 text-[#75EBE0]" /> : <Copy className="h-3 w-3 opacity-70" />}
              </button>
            )}
            {hud.mode === 'SOLAR_TIDE' && (
              <span className="hidden shrink-0 whitespace-nowrap text-xs font-medium text-[#F08E6B] sm:inline">
                {t('mode.SOLAR_TIDE')}
              </span>
            )}
            {hud.mode === 'COOP_2P' && (
              <span className="hidden shrink-0 whitespace-nowrap text-xs font-medium text-[#75EBE0] sm:inline">
                {t('mode.COOP_2P')}
              </span>
            )}
            {hud.mode === 'VERSUS_2P' && hud.versus && (
              <span className="font-mono-tabular hidden shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-semibold sm:inline-flex">
                <span className="text-[#75EBE0]">{t('hud.p1')} {hud.versus.p1Wins}</span>
                <span className="text-[#6F8499]">—</span>
                <span className="text-[#FF9C6B]">{t('hud.p2')} {hud.versus.p2Wins}</span>
                <span className="text-[11px] font-normal text-[#8DA2B5]">{t('hud.bestOf', { n: hud.versus.bestOf })}</span>
              </span>
            )}
          </div>

          {/* Center: Clean unboxed tabular progress */}
          <div className="hidden items-center gap-3 text-xs text-[#C7D4E0] md:flex">
            <span className="whitespace-nowrap">
              {t('hud.chimes')}{' '}
              <strong className="font-mono-tabular font-semibold text-[#75EBE0]">
                {hud.chimesCollected}/{hud.chimesTotal}
              </strong>
            </span>
            {hud.platesTotal > 0 && (
              <>
                <span className="text-[#9EB0C2]/40" aria-hidden="true">·</span>
                <span className="whitespace-nowrap">
                  {t('hud.plates')}{' '}
                  <strong className="font-mono-tabular font-semibold text-[#F2C15A]">
                    {hud.platesActive}/{hud.platesTotal}
                  </strong>
                </span>
              </>
            )}
            {hud.sunTurnBudget !== null && hud.sunTurnsRemaining !== null && (
              <>
                <span className="text-[#9EB0C2]/40" aria-hidden="true">·</span>
                <span className="whitespace-nowrap">
                  {t('hud.turns')}{' '}
                  <strong
                    className={`font-mono-tabular font-semibold ${
                      hud.sunTurnsRemaining <= 3 ? 'text-[#FF8A65]' : 'text-[#E7B962]'
                    }`}
                  >
                    {hud.sunTurnsRemaining}/{hud.sunTurnBudget}
                  </strong>
                </span>
              </>
            )}
            <span className="text-[#9EB0C2]/40" aria-hidden="true">·</span>
            <span className="whitespace-nowrap">
              <strong className="font-mono-tabular font-semibold text-[#F2ECE0]">
                {formatTime(hud.elapsedTime)}
              </strong>{' '}
              <span className="text-[#8DA2B5]">/ {par(hud.parTime)}</span>
            </span>
            <span className="text-[#9EB0C2]/40" aria-hidden="true">·</span>
            <span
              className={`whitespace-nowrap font-medium ${
                hud.inMirrorBeam
                  ? 'text-[#FF9D6B]'
                  : hud.inShadow
                    ? 'text-[#75EBE0]'
                    : 'text-[#F2C15A]'
              }`}
            >
              {t(hud.inMirrorBeam ? 'hud.beam' : hud.inShadow ? 'hud.shaded' : 'hud.sunlit')}
            </span>
          </div>

          {/* Right: Crisp functional controls */}
          <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
            {Math.abs(hud.cameraYawDeg) > 3 && (
              <button
                type="button"
                onClick={() => engineRef.current?.resetCameraYaw()}
                title={t('hud.recenter')}
                className="flex h-9 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[11px] font-medium text-[#E7B962] transition-colors hover:bg-white/10"
              >
                {hud.cameraYawDeg}°
              </button>
            )}
            <button
              type="button"
              onClick={() => engineRef.current?.toggleCameraMode()}
              title={t('hud.camera', { key: keyLabel('KeyV') })}
              className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs font-medium text-[#E5DAC5] transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-[#2B9D94]"
            >
              <Camera className="h-3.5 w-3.5 text-[#E7B962]" />
              <span className="hidden sm:inline">{t(hud.cameraMode === 'OBLIQUE' ? 'hud.camera3d' : 'hud.cameraTop')}</span>
            </button>
            <button
              type="button"
              disabled={!hud.canUndo}
              onClick={() => engineRef.current?.undo()}
              aria-label={t('hud.undo', { key: keyLabel('KeyU') })}
              title={t('hud.undo', { key: keyLabel('KeyU') })}
              className={`flex h-9 w-9 items-center justify-center rounded-md transition-colors ${
                hud.canUndo
                  ? 'text-[#C7D4E0] hover:bg-white/10 hover:text-[#F2ECE0]'
                  : 'cursor-not-allowed text-[#4F6377]'
              }`}
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => engineRef.current?.setMuted(!hud.save.muted)}
              aria-label={t(hud.save.muted ? 'hud.unmute' : 'hud.mute', { key: keyLabel('KeyM') })}
              title={t(hud.save.muted ? 'hud.unmute' : 'hud.mute', { key: keyLabel('KeyM') })}
              className="flex h-9 w-9 items-center justify-center rounded-md text-[#C7D4E0] transition-colors hover:bg-white/10 hover:text-[#F2ECE0]"
            >
              {hud.save.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowStages(false);
                engineRef.current?.restartStage();
              }}
              aria-label={t('hud.restart', { key: keyLabel('KeyR') })}
              title={t('hud.restart', { key: keyLabel('KeyR') })}
              className="flex h-9 w-9 items-center justify-center rounded-md text-[#C7D4E0] transition-colors hover:bg-white/10 hover:text-[#F2ECE0]"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
            {isArchitect ? (
              <button
                type="button"
                onClick={() => void handleLaunchArchitect(hud.architect!.difficulty)}
                className="h-9 shrink-0 whitespace-nowrap rounded-md px-3 text-xs font-medium text-[#E7B962] transition-colors hover:bg-white/10 hover:text-[#F6D693]"
              >
                {hud.generating ? t('arch.building') : t('hud.new')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowStages((v) => !v)}
                className="h-9 shrink-0 whitespace-nowrap rounded-md px-3 text-xs font-medium text-[#C7D4E0] transition-colors hover:bg-white/10 hover:text-[#F2ECE0]"
              >
                {t('title.stages')}
              </button>
            )}
            <button
              type="button"
              onClick={() => engineRef.current?.togglePause()}
              aria-label={t(hud.phase === 'PAUSED' ? 'hud.resume' : 'hud.pause')}
              title={t(hud.phase === 'PAUSED' ? 'hud.resume' : 'hud.pause')}
              className="flex h-9 w-9 items-center justify-center rounded-md border border-[#C89A47]/35 bg-[#1B2836] text-[#F2ECE0] transition-colors hover:bg-[#243446]"
            >
              {hud.phase === 'PAUSED' ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </button>
          </div>
        </header>
      )}

      {/* Conseils du niveau */}
      {hud && isPlaying && hud.ghost.track && (
        <p className="pointer-events-none fixed left-4 top-16 z-10 flex items-center gap-1.5 rounded bg-[#0F1721]/70 px-2 py-1 text-[11px] text-[#D5C9FF] sm:left-6">
          <span className="h-2 w-2 rounded-full bg-[#B9A4FF]" aria-hidden="true" />
          {hud.ghost.track.name === null
            ? t('ghost.mine', { time: seconds(lang, hud.ghost.track.seconds, 2) })
            : t('ghost.other', { name: hud.ghost.track.name, time: seconds(lang, hud.ghost.track.seconds, 2) })}
        </p>
      )}

      {hud && isPlaying && hud.hints.length > 0 && (showControls || isTouch) && (
        <div className="pointer-events-none absolute inset-x-0 top-16 z-10 flex flex-wrap items-start justify-center gap-2 px-4">
          {hud.hints.map((id, i) => (
            <div
              key={id}
              className={`rounded-md border bg-[#121C27]/88 px-3 py-1.5 text-center ${
                i === 0 ? 'border-[#E7B962]/55' : 'hidden border-[#C89A47]/20 md:block'
              }`}
            >
              <p className="text-xs font-semibold text-[#F4D99B]">{td(`hint.${id}.text`)}</p>
              <p className="text-[11px] text-[#C7D4E0]">{td(`hint.${id}.sub`)}</p>
            </div>
          ))}
        </div>
      )}

      {/* Compact Collapsible Bottom Control Dock (never blocks side sightlines) */}
      {hud && isPlaying && !isTouch && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-center pb-2.5">
          {showControls ? (
            <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-3 rounded-lg border border-[#C89A47]/28 bg-[#121C27]/92 px-3 py-1.5 text-xs text-[#C7D4E0]">
              {/* Sun Dial Step Controls */}
              <div className="flex items-center gap-1 pr-2 border-r border-white/10">
                <button
                  type="button"
                  onClick={() => engineRef.current?.nudgeSun(-Math.PI / 12)}
                  aria-label={t('dock.sunLeft')}
                  className="flex h-7 items-center gap-0.5 rounded px-2 text-xs font-medium text-[#E5DAC5] hover:bg-white/10"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  {isTwoPlayer ? '←' : keyLabel('KeyQ')}
                </button>
                <span className="font-mono-tabular min-w-[44px] text-center text-[11px] font-medium text-[#E7B962]">
                  {hud.sunAngleDeg}°
                </span>
                <button
                  type="button"
                  onClick={() => engineRef.current?.nudgeSun(Math.PI / 12)}
                  aria-label={t('dock.sunRight')}
                  className="flex h-7 items-center gap-0.5 rounded px-2 text-xs font-medium text-[#E5DAC5] hover:bg-white/10"
                >
                  {isTwoPlayer ? '→' : keyLabel('KeyE')}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Rotate Mirror Action */}
              {hud.hasRotatableMirrors && (
                <button
                  type="button"
                  onClick={() => engineRef.current?.triggerRotateMirror()}
                  className={`flex h-7 items-center gap-1.5 rounded px-2.5 text-[11px] font-medium transition-colors ${
                    hud.nearRotatableMirror
                      ? 'bg-[#2B9D94] text-[#F4FFFD]'
                      : 'bg-white/8 text-[#AFC0D0] hover:bg-white/14'
                  }`}
                >
                  <RefreshCw className="h-3 w-3" />
                  {t('dock.mirror', { key: keyLabel('KeyF') })}
                </button>
              )}

              {/* Infinite Architect step-by-step Witness Ghost preview */}
              {isArchitect && hud.architect?.showHintPath && hud.witnessGhostTotal > 0 && (
                <div className="flex items-center gap-1 border-r border-white/10 pr-2">
                  <button
                    type="button"
                    onClick={() => engineRef.current?.stepWitnessGhost(-1)}
                    aria-label={t('dock.solutionPrev')}
                    className="flex h-7 w-7 items-center justify-center rounded text-[#75EBE0] hover:bg-white/10"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="font-mono-tabular min-w-[54px] text-center text-[11px] text-[#75EBE0]">
                    {t('dock.solution', { a: Math.max(0, hud.witnessGhostStep), b: hud.witnessGhostTotal })}
                  </span>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.stepWitnessGhost(1)}
                    aria-label={t('dock.solutionNext')}
                    className="flex h-7 w-7 items-center justify-center rounded text-[#75EBE0] hover:bg-white/10"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* 2P Duel P1 Shade Cloak & P2 Solar Flare Actions */}
              {isVersus && hud.versus && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={hud.versus.cloakCooldown > 0 || hud.versus.cloakActive}
                    onClick={() => engineRef.current?.triggerShadeCloak()}
                    className={`flex h-7 items-center gap-1.5 rounded px-2.5 text-[11px] font-semibold transition-colors ${
                      hud.versus.cloakActive
                        ? 'bg-[#2B9D94] text-white'
                        : hud.versus.cloakCooldown > 0
                          ? 'cursor-not-allowed bg-white/8 text-[#8DA2B5]'
                          : 'bg-[#1D5E5B] text-[#E6FFFC] hover:bg-[#2B9D94]'
                    }`}
                  >
                    <Shield className="h-3.5 w-3.5" />
                    {hud.versus.cloakActive
                      ? t('dock.cloakTime', { time: formatTime(hud.versus.cloakTimer) })
                      : hud.versus.cloakCooldown > 0
                        ? t('dock.cloakTime', { time: formatTime(hud.versus.cloakCooldown) })
                        : t('dock.cloak')}
                  </button>
                  <button
                    type="button"
                    disabled={hud.versus.flareCooldown > 0 || hud.versus.flareActive}
                    onClick={() => engineRef.current?.triggerSolarFlare()}
                    className={`flex h-7 items-center gap-1.5 rounded px-2.5 text-[11px] font-semibold transition-colors ${
                      hud.versus.flareActive
                        ? 'bg-[#FF6B35] text-white'
                        : hud.versus.flareCooldown > 0
                          ? 'cursor-not-allowed bg-white/8 text-[#8DA2B5]'
                          : 'bg-[#D9623B] text-[#FFF6EC] hover:bg-[#EA744B]'
                    }`}
                  >
                    <Flame className="h-3.5 w-3.5" />
                    {hud.versus.flareActive
                      ? t('dock.flareTime', { time: formatTime(hud.versus.flareTimer) })
                      : hud.versus.flareCooldown > 0
                        ? t('dock.flareTime', { time: formatTime(hud.versus.flareCooldown) })
                        : t('dock.flare')}
                  </button>
                </div>
              )}

              {/* Concise Legend */}
              <div className="hidden items-center gap-2 text-[11px] text-[#9FB2C4] lg:flex">
                {isTwoPlayer ? (
                  <>
                    <span className="text-[#75EBE0]">
                      {t(isVersus ? 'dock.p1duel' : 'dock.p1coop')}
                    </span>
                    <span aria-hidden="true">|</span>
                    <span className="text-[#F2C15A]">
                      {t(isVersus ? 'dock.p2duel' : 'dock.p2coop')}
                    </span>
                  </>
                ) : (
                  <>
                    <span>{t('dock.move')}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t('dock.sun')}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t('dock.orbit')}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t('dock.dash')}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t('dock.undo')}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t('dock.view', { key: keyLabel('KeyV') })}</span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowControls(false)}
                title={t('dock.hide')}
                className="flex h-7 items-center gap-1 rounded px-2 text-[11px] text-[#8DA2B5] hover:bg-white/10 hover:text-[#F2ECE0]"
              >
                <ChevronDown className="h-3.5 w-3.5" />
                {t('dock.hide')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowControls(true)}
              className="pointer-events-auto flex h-7 items-center gap-1 rounded-md border border-[#C89A47]/28 bg-[#121C27]/92 px-3 text-[11px] font-medium text-[#C7D4E0] hover:text-[#F2ECE0]"
            >
              <ChevronUp className="h-3.5 w-3.5" />
              {t('dock.show')}
            </button>
          )}
        </div>
      )}

      {/* Touch Controls */}
      {hud && isPlaying && isTouch && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex items-end justify-between px-4">
          <div className="pointer-events-auto grid grid-cols-3 gap-1.5">
            <div />
            <TouchMoveButton
              label="↑"
              name={t('touch.move', { dir: '↑' })}
              onStart={() => engineRef.current?.setTouchMove(0, -1)}
              onEnd={() => engineRef.current?.setTouchMove(0, 0)}
            />
            <div />
            <TouchMoveButton
              label="←"
              name={t('touch.move', { dir: '←' })}
              onStart={() => engineRef.current?.setTouchMove(-1, 0)}
              onEnd={() => engineRef.current?.setTouchMove(0, 0)}
            />
            <TouchMoveButton
              label="↓"
              name={t('touch.move', { dir: '↓' })}
              onStart={() => engineRef.current?.setTouchMove(0, 1)}
              onEnd={() => engineRef.current?.setTouchMove(0, 0)}
            />
            <TouchMoveButton
              label="→"
              name={t('touch.move', { dir: '→' })}
              onStart={() => engineRef.current?.setTouchMove(1, 0)}
              onEnd={() => engineRef.current?.setTouchMove(0, 0)}
            />
          </div>

          <div className="pointer-events-auto flex flex-col items-end gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onPointerDown={() => engineRef.current?.setTouchRotate(-1)}
                onPointerUp={() => engineRef.current?.setTouchRotate(0)}
                onPointerLeave={() => engineRef.current?.setTouchRotate(0)}
                className="flex h-11 w-11 items-center justify-center rounded-md border border-[#C89A47]/40 bg-[#121C27]/92 text-sm font-semibold text-[#F2D594]"
                aria-label={t('dock.sunLeft')}
              >
                ↺
              </button>
              <button
                type="button"
                onPointerDown={() => engineRef.current?.setTouchRotate(1)}
                onPointerUp={() => engineRef.current?.setTouchRotate(0)}
                onPointerLeave={() => engineRef.current?.setTouchRotate(0)}
                className="flex h-11 w-11 items-center justify-center rounded-md border border-[#C89A47]/40 bg-[#121C27]/92 text-sm font-semibold text-[#F2D594]"
                aria-label={t('dock.sunRight')}
              >
                ↻
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              {hud.hasRotatableMirrors && (
                <button
                  type="button"
                  onPointerDown={() => engineRef.current?.triggerRotateMirror()}
                  className="h-11 rounded-md border border-[#C89A47]/50 bg-[#252019]/92 px-3.5 text-xs font-semibold text-[#F4D99B]"
                >
                  {t('touch.mirror')}
                </button>
              )}
              <button
                type="button"
                onPointerDown={() => engineRef.current?.triggerDash()}
                className="h-11 whitespace-nowrap rounded-md border border-[#2B9D94]/60 bg-[#1A3C42]/92 px-5 text-xs font-semibold text-[#E8FDFB]"
              >
                {t('touch.dash')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TITLE SCREEN OVERLAY — Poised over the live rotating 3D observatory */}
      {hud && isTitle && !showStages && !showArchitect && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center bg-gradient-to-b from-[#0E1722]/40 via-[#0E1722]/55 to-[#0E1722]/78 px-6">
          <div className="animate-umbra-in pointer-events-auto flex max-w-2xl flex-col items-center text-center">
            <h1 className="font-display text-5xl font-semibold tracking-[0.26em] text-[#F5EFE3] drop-shadow-[0_6px_24px_rgba(0,0,0,0.65)] sm:text-7xl">
              UMBRA
            </h1>
            <p className="mt-3.5 max-w-md text-balance text-sm leading-relaxed text-[#DCE5EE] sm:text-base">
              {t('title.tagline')}
            </p>

            {/* Mode selector: Standard / Solar Tide / 2P Coop / 2P Duel */}
            <div className="mt-6 inline-flex flex-wrap items-center justify-center gap-1 rounded-md border border-[#C89A47]/30 bg-[#121C27]/92 p-1">
              {(
                [
                  { id: 'STANDARD', activeClass: 'bg-[#E6DAC2] text-[#17222F]' },
                  { id: 'SOLAR_TIDE', activeClass: 'bg-[#D9623B] text-[#FFF6EC]' },
                  { id: 'COOP_2P', activeClass: 'bg-[#2B9D94] text-[#F4FFFD]' },
                  { id: 'VERSUS_2P', activeClass: 'bg-[#C95036] text-[#FFF6EC]' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleMode(m.id)}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    hud.mode === m.id ? m.activeClass : 'text-[#B9C8D7] hover:text-[#F2ECE0]'
                  }`}
                >
                  {(m.id === 'COOP_2P' || m.id === 'VERSUS_2P') && <Users className="h-3.5 w-3.5" />}
                  {t(`mode.${m.id}`)}
                </button>
              ))}
            </div>
            <p className="mt-2 min-h-4 text-[11px] text-[#B4C4D4]">
              {t(hud.mode === 'ARCHITECT' ? 'mode.STANDARD.desc' : `mode.${hud.mode}.desc`, { n: LEVELS.length })}
            </p>

            {/* Primary CTA */}
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() =>
                  handleStart(
                    hud.mode === 'COOP_2P' || hud.mode === 'VERSUS_2P'
                      ? Math.max(1, hud.save.lastStage)
                      : hud.save.lastStage > 1
                        ? hud.save.lastStage
                        : 1,
                  )
                }
                className="flex h-11 items-center gap-2 whitespace-nowrap rounded-md bg-[#2B9D94] px-7 text-sm font-semibold text-[#F4FFFD] transition-colors hover:bg-[#35B2A8]"
              >
                <Play className="h-4 w-4 fill-current" />
                {t(isTwoPlayer ? 'title.start2p' : hud.save.unlockedStage > 1 ? 'title.continue' : 'title.play')}
              </button>
              <button
                type="button"
                onClick={() => setShowArchitect(true)}
                className="flex h-11 items-center gap-2 whitespace-nowrap rounded-md border border-[#E7B962]/55 bg-[#2A2218]/92 px-5 text-sm font-semibold text-[#F4D99B] transition-colors hover:bg-[#3A2E1E]"
              >
                <Compass className="h-4 w-4" />
                {t('title.architect')}
              </button>
              <button
                type="button"
                disabled={hud.generating}
                onClick={() => void handleLaunchDaily()}
                className="flex h-11 items-center gap-2 whitespace-nowrap rounded-md border border-[#E7B962]/55 bg-[#2A2218]/92 px-5 text-sm font-semibold text-[#F4D99B] transition-colors hover:bg-[#3A2E1E]"
              >
                <Calendar className="h-4 w-4" />
                {hud.generating && !showArchitect ? t('arch.building') : t('title.daily')}
              </button>
              {__HOSTED__ && (
                <button
                  type="button"
                  onClick={() => {
                    daily?.refresh();
                    setShowBoard(true);
                  }}
                  className="flex h-11 items-center gap-2 whitespace-nowrap rounded-md border border-[#C89A47]/42 bg-[#121C27]/92 px-5 text-sm font-medium text-[#EBDDC0] transition-colors hover:bg-[#1E2D3E]"
                >
                  <Trophy className="h-4 w-4 text-[#E7B962]" />
                  {t('board.open')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowStages(true)}
                className="h-11 whitespace-nowrap rounded-md border border-[#C89A47]/42 bg-[#121C27]/92 px-5 text-sm font-medium text-[#EBDDC0] transition-colors hover:bg-[#1E2D3E]"
              >
                {t('title.stages')}
              </button>
              <button
                type="button"
                onClick={() => openEditor()}
                className="flex h-11 items-center gap-2 whitespace-nowrap rounded-md border border-[#C89A47]/42 bg-[#121C27]/92 px-5 text-sm font-medium text-[#EBDDC0] transition-colors hover:bg-[#1E2D3E]"
              >
                <PencilRuler className="h-4 w-4 text-[#E7B962]" />
                {t('title.editor')}
              </button>
            </div>

            {/* Quiet unboxed metadata */}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5 text-xs text-[#C2D1DF]">
              <span>{t('title.courtyards', { n: LEVELS.length })}</span>
              <span aria-hidden="true">·</span>
              <span>{t(__HOSTED__ ? 'title.hosted' : progressionGardee() ? 'title.saved' : 'title.offline')}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                {t('title.crowns', { a: totalStars, b: maxStars })}
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => engineRef.current?.setMuted(!hud.save.muted)}
                className="underline decoration-[#9EB0C2]/40 underline-offset-4 transition-colors hover:text-[#F2ECE0]"
              >
                {t(hud.save.muted ? 'title.soundOff' : 'title.soundOn')}
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setLang(lang === 'fr' ? 'en' : 'fr')}
                aria-label={t('lang.label')}
                className="inline-flex items-center gap-1 underline decoration-[#9EB0C2]/40 underline-offset-4 transition-colors hover:text-[#F2ECE0]"
              >
                <Languages className="h-3.5 w-3.5" />
                {t('lang.switch')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* INFINITE ARCHITECT PANEL (solid surface — no backdrop-blur over WebGL) */}
      {hud && showArchitect && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0B121A]/86 p-4">
          <div className="animate-umbra-in w-full max-w-xl rounded-lg border border-[#C89A47]/38 bg-[#15202D] p-6">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h2 className="font-display text-2xl font-semibold tracking-[0.1em] text-[#F2ECE0]">
                  {t('title.architect')}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#9FB2C4]">
                  {t('arch.intro')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowArchitect(false)}
                aria-label={t('arch.close')}
                className="flex h-8 w-8 items-center justify-center rounded-md text-[#9FB2C4] hover:bg-white/10 hover:text-[#F2ECE0]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {(['DUSK', 'ECLIPSE', 'OBSIDIAN'] as const).map((id) => {
                const active = architectDiff === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setArchitectDiff(id)}
                    className={`rounded-md border p-3.5 text-left transition-colors ${
                      active
                        ? 'border-[#E7B962] bg-[#243140] text-[#F5EFE3]'
                        : 'border-white/12 bg-[#121B26] text-[#B8C7D6] hover:border-[#C89A47]/45'
                    }`}
                  >
                    <div className="font-display text-sm font-semibold tracking-[0.08em] text-[#E7B962]">
                      {t(`diff.${id}`)}
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-[#9EB2C4]">{t(`diff.${id}.desc`)}</p>
                  </button>
                );
              })}
            </div>

            <div className="mt-5">
              <label htmlFor="umbra-seed-input" className="block text-xs font-medium text-[#C8D6E4]">
                {t('arch.seedLabel')}
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  id="umbra-seed-input"
                  type="text"
                  value={seedInput}
                  onChange={(e) => setSeedInput(e.target.value.toUpperCase())}
                  placeholder="U2-ARCH-7K4M-9P2Q"
                  maxLength={40}
                  spellCheck={false}
                  className="font-mono-tabular h-10 flex-1 rounded-md border border-white/15 bg-[#101822] px-3 text-sm text-[#F2ECE0] placeholder:text-[#5F7488] focus:border-[#2B9D94] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={hud.generating}
                  onClick={() => void handleLaunchArchitect(architectDiff, seedInput)}
                  className="flex h-10 items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2B9D94] px-5 text-sm font-semibold text-[#F4FFFD] transition-colors hover:bg-[#35B2A8]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {t(hud.generating ? 'arch.building' : 'arch.build')}
                </button>
              </div>
              {hud.generationError && (
                <p className="mt-2 text-xs text-[#FF9D7D]">{t(hud.generationError.key, { seed: hud.generationError.seed })}</p>
              )}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#E7B962]/25 bg-[#121B26] px-3 py-2 text-xs">
                <div className="flex items-center gap-2 text-[#C8D6E4]">
                  <Calendar className="h-3.5 w-3.5 text-[#E7B962]" />
                  <span>
                    {t('arch.daily')} · {t(`diff.${DAILY_DIFFICULTY}`)}
                  </span>
                  <span className="font-mono-tabular text-[#E7B962]">{dailySeed}</span>
                </div>
                <button
                  type="button"
                  disabled={hud.generating}
                  onClick={() => void handleLaunchDaily()}
                  className="font-medium text-[#75EBE0] hover:text-[#A4FFF6] hover:underline"
                >
                  {t('arch.playDaily')}
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-[#7D95AA]">{t('arch.dailyRule')}</p>
            </div>

            {hud.architectStats && (hud.architectStats.completed > 0 || hud.architectStats.recentSeeds.length > 0) && (
              <div className="mt-5 border-t border-white/10 pt-4 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-[#B8C7D6]">
                  <span>
                    {t('arch.completed')} <strong className="font-mono-tabular text-[#75EBE0]">{hud.architectStats.completed}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {t('arch.bestScore')} <strong className="font-mono-tabular text-[#F2C15A]">{hud.architectStats.bestScore}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-[#8DA2B5]">
                    {(['DUSK', 'ECLIPSE', 'OBSIDIAN'] as const).map((d) => `${t(`diff.${d}`)} ${hud.architectStats!.byDifficulty[d]}`).join(' / ')}
                  </span>
                </div>
                {hud.architectStats.recentSeeds.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-[#7D95AA]">{t('arch.recent')}</span>
                    {hud.architectStats.recentSeeds.map((entry) => (
                      <button
                        key={entry.seed}
                        type="button"
                        onClick={() => void handleLaunchArchitect(entry.difficulty, entry.seed)}
                        className="font-mono-tabular text-[11px] text-[#E7B962] underline decoration-[#E7B962]/35 underline-offset-4 hover:text-[#FFF0C8]"
                      >
                        {entry.seed}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {__HOSTED__ && showBoard && daily && (
        <BoardPanel board={daily.board} lang={lang} t={t} solved={daily.solved} onRace={raceGhost} onClose={() => setShowBoard(false)} onPlay={() => void handleLaunchDaily()} />
      )}

      {/* COUR REÇUE PAR UN LIEN */}
      {hud && shared && !showEditor && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0B121A]/86 p-4">
          <div role="dialog" aria-label={t('shared.title')} className="animate-umbra-in w-full max-w-sm rounded-lg border border-[#C89A47]/38 bg-[#15202D] p-6 text-center">
            <p className="text-[11px] uppercase tracking-[0.14em] text-[#E7B962]">{t('shared.title')}</p>
            {shared === 'broken' ? (
              <p className="mt-3 text-sm leading-relaxed text-[#D4DFEA]">{t('shared.broken')}</p>
            ) : (
              <>
                <h2 className="font-display mt-2 break-words text-2xl font-semibold text-[#F2ECE0]">{shared.title || t('edit.untitled')}</h2>
                <p className="mt-2 text-xs text-[#9EB2C4]">{t('shared.note')}</p>
              </>
            )}
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              {shared !== 'broken' && (
                <>
                  <button type="button" onClick={() => playDraft(shared)} className="h-10 rounded-md bg-[#2B9D94] px-6 text-sm font-semibold text-[#F4FFFD] hover:bg-[#35B2A8]">
                    {t('title.play')}
                  </button>
                  <button type="button" onClick={() => openEditor(shared)} className="h-10 rounded-md border border-white/15 px-4 text-sm font-medium text-[#E5DAC5] hover:bg-white/10">
                    {t('shared.edit')}
                  </button>
                </>
              )}
              <button type="button" onClick={() => setShared(null)} className="h-10 rounded-md px-3 text-sm font-medium text-[#9EB2C4] hover:text-[#F2ECE0]">
                {t('stages.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showEditor && <EditorView lang={lang} t={t} draft={draft} onDraft={setDraft} onClose={() => setShowEditor(false)} onPlay={playDraft} />}

      {/* STAGE SELECTOR */}
      {hud && showStages && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0B121A]/86 p-4">
          <div className="animate-umbra-in max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-[#C89A47]/35 bg-[#15202D] p-6">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h2 className="font-display text-2xl font-semibold tracking-[0.1em] text-[#F2ECE0]">
                  {t('stages.title')}
                </h2>
                <p className="mt-1 text-xs text-[#9FB2C4]">
                  {t('stages.intro', { a: totalStars, b: maxStars })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStages(false)}
                aria-label={t('stages.close')}
                className="flex h-8 w-8 items-center justify-center rounded-md text-[#9FB2C4] hover:bg-white/10 hover:text-[#F2ECE0]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {LEVELS.map((lvl) => {
                const rec = getStageRecord(hud.save, lvl.id);
                const unlocked = unlockAllPreview || isTwoPlayer || lvl.id <= hud.save.unlockedStage;
                return (
                  <button
                    key={lvl.id}
                    type="button"
                    disabled={!unlocked}
                    onClick={() => handleStart(lvl.id)}
                    className={`flex flex-col items-start rounded-md border p-4 text-left transition-colors ${
                      unlocked
                        ? 'border-[#C89A47]/22 bg-[#1A2837] hover:border-[#2B9D94]/65 hover:bg-[#1F3143]'
                        : 'cursor-not-allowed border-white/8 bg-[#121B25] opacity-55'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="font-display text-sm font-semibold tracking-[0.08em] text-[#E7B962]">
                        {lvl.roman}. {td(lvl.title)}
                      </span>
                      {unlocked ? (
                        <div className="flex items-center gap-0.5" aria-label={t('stages.crowns', { a: rec.bestStars })}>
                          {[1, 2, 3].map((idx) => (
                            <Star
                              key={idx}
                              className={`h-3.5 w-3.5 ${
                                idx <= rec.bestStars ? 'fill-[#F2C15A] text-[#F2C15A]' : 'text-[#4B6175]'
                              }`}
                            />
                          ))}
                        </div>
                      ) : (
                        <Lock className="h-3.5 w-3.5 text-[#708598]" />
                      )}
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#9EB2C4]">{td(lvl.subtitle)}</p>
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-[#7D95AA]">
                      <span className="font-mono-tabular">{t('stages.par', { time: par(lvl.parTime) })}</span>
                      {lvl.sunTurnBudget && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-[#E7B962]">{t('stages.budget', { n: lvl.sunTurnBudget })}</span>
                        </>
                      )}
                      {lvl.plates && lvl.plates.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#75EBE0]">{t('hud.plates')}</span>
                        </>
                      )}
                      {rec.bestTime !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-[#75EBE0]">{t('stages.best', { time: formatTime(rec.bestTime) })}</span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-4 text-xs text-[#9EB2C4]">
              <button
                type="button"
                onClick={() => setUnlockAllPreview((v) => !v)}
                className="underline decoration-[#9EB2C4]/40 underline-offset-4 transition-colors hover:text-[#F2ECE0]"
              >
                {t(unlockAllPreview ? 'stages.relock' : 'stages.unlock')}
              </button>
              <button
                type="button"
                onClick={() => setShowStages(false)}
                className="rounded-md px-4 py-1.5 font-medium text-[#E5DAC5] hover:bg-white/10"
              >
                {t('stages.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PAUSE & SETTINGS OVERLAY */}
      {hud && hud.phase === 'PAUSED' && !showStages && !showArchitect && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0B121A]/82 p-4">
          <div className="animate-umbra-in w-full max-w-sm rounded-lg border border-[#C89A47]/35 bg-[#15202D] p-6">
            <h2 className="font-display text-2xl font-semibold tracking-[0.12em] text-[#F2ECE0]">
              {t('pause.title')}
            </h2>
            <p className="mt-1 text-xs text-[#9EB2C4]">
              {isArchitect && hud.architect
                ? `${t(`diff.${hud.architect.difficulty}`)} · ${td(hud.stageTitle)} · ${hud.architect.seed}`
                : stageName}
            </p>

            <div className="mt-5 space-y-4 border-y border-white/10 py-4 text-xs">
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#D4DFEA]">{t('pause.camera')}</span>
                <button
                  type="button"
                  onClick={() => engineRef.current?.toggleCameraMode()}
                  className="font-medium text-[#E7B962] hover:underline"
                >
                  {t(hud.cameraMode === 'OBLIQUE' ? 'pause.oblique' : 'pause.top')}
                </button>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#D4DFEA]">{t('pause.sound')}</span>
                <button
                  type="button"
                  onClick={() => engineRef.current?.setMuted(!hud.save.muted)}
                  className="font-medium text-[#75EBE0] hover:underline"
                >
                  {t(hud.save.muted ? 'pause.soundOff' : 'pause.soundOn')}
                </button>
              </div>
              <label className="flex flex-col gap-1.5 text-[#D4DFEA]">
                <div className="flex items-center justify-between">
                  <span>{t('pause.volume')}</span>
                  <span className="font-mono-tabular text-[#9EB2C4]">
                    {Math.round(hud.save.volume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={hud.save.volume}
                  onChange={(e) => engineRef.current?.setVolume(Number(e.target.value))}
                  className="accent-[#2B9D94]"
                />
              </label>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#D4DFEA]">{t('pause.motion')}</span>
                <button
                  type="button"
                  onClick={() => engineRef.current?.setReducedMotion(!hud.save.reducedMotion)}
                  className="font-medium text-[#E7B962] hover:underline"
                >
                  {t(hud.save.reducedMotion ? 'on' : 'off')}
                </button>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#D4DFEA]">{t('pause.quality')}</span>
                <div className="flex items-center gap-1.5">
                  {(['auto', 'high', 'low'] as const).map((q) => (
                    <button
                      key={q}
                      type="button"
                      aria-pressed={hud.quality.choice === q}
                      onClick={() => engineRef.current?.setQuality(q)}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        hud.quality.choice === q ? 'bg-[#C89A47] text-[#17222F]' : 'bg-white/10 text-[#C7D4E0] hover:bg-white/18'
                      }`}
                    >
                      {t(`quality.${q}`)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#D4DFEA]">{t('ghost.label')}</span>
                <button
                  type="button"
                  aria-pressed={hud.ghost.on}
                  onClick={() => engineRef.current?.setGhost(!hud.ghost.on)}
                  className="font-medium text-[#75EBE0] hover:underline"
                >
                  {t(hud.ghost.on ? 'ghost.on' : 'ghost.off')}
                </button>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#D4DFEA]">{t('pause.language')}</span>
                <button
                  type="button"
                  onClick={() => setLang(lang === 'fr' ? 'en' : 'fr')}
                  aria-label={t('lang.label')}
                  className="font-medium text-[#E7B962] hover:underline"
                >
                  {t('lang.switch')}
                </button>
              </div>
              {isArchitect && hud.architect && (
                <>
                  <div className="flex items-center justify-between gap-4 pt-1">
                    <span className="text-[#D4DFEA]">{t('pause.solution')}</span>
                    <button
                      type="button"
                      onClick={() => engineRef.current?.toggleWitnessPreview()}
                      className="font-medium text-[#75EBE0] hover:underline"
                    >
                      {t(hud.architect.showHintPath ? 'pause.shown' : 'pause.hidden')}
                    </button>
                  </div>
                  <div className="rounded bg-[#101822] p-2.5 text-[11px] leading-relaxed text-[#9EB2C4]">
                    <div className="font-medium text-[#E7B962]">
                      {t('pause.rating', { a: hud.architect.score, b: hud.architect.minSteps })}
                    </div>
                    <p className="mt-1">{td(hud.architect.reasons[0].key, { ...hud.architect.reasons[0] })}</p>
                  </div>
                </>
              )}
              {isVersus && hud.versus && (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-[#D4DFEA]">{t('pause.format')}</span>
                    <div className="flex items-center gap-1.5">
                      {([3, 5] as const).map((bo) => (
                        <button
                          key={bo}
                          type="button"
                          onClick={() => engineRef.current?.setDuelBestOf(bo)}
                          className={`rounded px-2 py-0.5 font-mono-tabular text-[11px] font-medium ${
                            hud.versus!.bestOf === bo
                              ? 'bg-[#D9623B] text-[#FFF6EC]'
                              : 'bg-white/10 text-[#C7D4E0] hover:bg-white/18'
                          }`}
                        >
                          {t('hud.bestOf', { n: bo })}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-[#D4DFEA]">
                      {t('pause.duelScore', { a: hud.versus.p1Wins, b: hud.versus.p2Wins })}
                    </span>
                    <button
                      type="button"
                      onClick={() => engineRef.current?.resetDuelScores()}
                      className="font-medium text-[#FF9C6B] hover:underline"
                    >
                      {t('pause.reset')}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => engineRef.current?.togglePause()}
                className="h-10 w-full rounded-md bg-[#2B9D94] text-sm font-semibold text-[#F4FFFD] transition-colors hover:bg-[#35B2A8]"
              >
                {t('pause.resume')}
              </button>
              {hud.custom && (
                <button type="button" onClick={() => openEditor()} className="h-9 w-full rounded-md border border-[#C89A47]/42 text-xs font-medium text-[#EBDDC0] hover:bg-white/10">
                  {t('edit.back')}
                </button>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => engineRef.current?.restartStage()}
                  className="h-9 rounded-md border border-white/15 text-xs font-medium text-[#E5DAC5] hover:bg-white/10"
                >
                  {t('pause.restart')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowStages(true)}
                  className="h-9 rounded-md border border-white/15 text-xs font-medium text-[#E5DAC5] hover:bg-white/10"
                >
                  {t('pause.stages')}
                </button>
              </div>
              <button
                type="button"
                onClick={() => engineRef.current?.goToTitle()}
                className="mt-1 h-8 text-xs text-[#9EB2C4] hover:text-[#F2ECE0]"
              >
                {t('pause.menu')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GAME OVER / P2 DUEL ROUND WIN */}
      {hud && hud.phase === 'GAME_OVER' && !showStages && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0B121A]/82 p-4">
          <div className="animate-umbra-in w-full max-w-sm rounded-lg border border-[#D9623B]/45 bg-[#16202C] p-6 text-center">
            <h2 className="font-display text-2xl font-semibold tracking-[0.1em] text-[#FFAD8C]">
              {t(isVersus ? (hud.versus?.matchWinner === 'P2' ? 'fail.matchP2' : 'fail.roundP2') : `fail.${hud.failReason ?? 'sun'}`)}
            </h2>
            {isVersus && hud.versus ? (
              <p className="font-mono-tabular mt-2 text-sm text-[#E5DAC5]">
                {t('duel.score', { a: hud.versus.p1Wins, b: hud.versus.p2Wins })}{' '}
                <span className="text-xs text-[#8DA2B5]">({t('hud.bestOf', { n: hud.versus.bestOf })})</span>
              </p>
            ) : (
              <p className="mt-2 text-sm leading-relaxed text-[#C4D2DF]">
                {t(`fail.${hud.failReason ?? 'sun'}.tip`)}
              </p>
            )}
            <div className="mt-6 flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => engineRef.current?.restartStage()}
                className="h-10 whitespace-nowrap rounded-md bg-[#D9623B] px-6 text-sm font-semibold text-[#FFF7F0] transition-colors hover:bg-[#E4714A]"
              >
                {t(isVersus ? (hud.versus?.matchWinner ? 'duel.newMatch' : 'duel.nextRound') : 'fail.retry')}
              </button>
              <button
                type="button"
                onClick={() => setShowStages(true)}
                className="h-10 whitespace-nowrap rounded-md border border-white/15 px-4 text-sm font-medium text-[#DCE5EE] hover:bg-white/10"
              >
                {t('title.stages')}
              </button>
            </div>
            <p className="mt-3 text-[11px] text-[#8DA2B5]">{t('fail.keys', { key: keyLabel('KeyR') })}</p>
          </div>
        </div>
      )}

      {/* INFINITE ARCHITECT COMPLETION SCREEN */}
      {hud && hud.phase === 'ARCHITECT_CLEAR' && hud.architectSummary && !showStages && !showArchitect && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0B121A]/85 p-4">
          <div className="animate-umbra-in w-full max-w-md rounded-lg border border-[#C89A47]/45 bg-[#15202D] p-7 text-center">
            <h2 className="font-display text-3xl font-semibold tracking-[0.1em] text-[#F2ECE0]">
              {t('clear.architect')}
            </h2>
            <p className="mt-1 text-xs text-[#9EB2C4]">
              {t(`diff.${hud.architectSummary.difficulty}`)} · {td(`archetype.${hud.architectSummary.archetype}`)}
            </p>
            <button
              type="button"
              onClick={() => handleCopySeed(hud.architectSummary!.seed)}
              className="font-mono-tabular mt-2 inline-flex items-center gap-1.5 text-xs text-[#E7B962] hover:text-[#FFF0C8]"
            >
              {hud.architectSummary.seed}
              {copiedSeed ? <Check className="h-3.5 w-3.5 text-[#75EBE0]" /> : <Copy className="h-3.5 w-3.5 opacity-75" />}
            </button>

            <div className="mt-5 space-y-2 border-y border-white/10 py-4 text-left text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#C7D4E0]">{t('clear.score')}</span>
                <span className="font-mono-tabular font-semibold text-[#F2C15A]">{hud.architectSummary.challengeScore}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#C7D4E0]">{t('clear.time')}</span>
                <span className="font-mono-tabular text-[#75EBE0]">
                  {t('clear.timePar', { time: formatTime(hud.architectSummary.time), par: par(hud.architectSummary.parTime) })}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#C7D4E0]">{t('clear.rotation')}</span>
                <span className="font-mono-tabular text-[#F2ECE0]">{hud.architectSummary.sunRotatedDeg}°</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#C7D4E0]">{t('clear.stars')}</span>
                <span className="font-mono-tabular text-[#F2C15A]">
                  {hud.architectSummary.motesCollected}/{hud.architectSummary.motesTotal}
                </span>
              </div>
              <div className="flex items-center justify-between pt-1 text-[#95A9BC]">
                <span>{t('clear.shortest')}</span>
                <span className="font-mono-tabular">
                  {t('clear.shortestValue', { a: hud.architectSummary.minSteps, b: hud.architectSummary.minSunTurns })}
                </span>
              </div>
            </div>
            {__HOSTED__ && hud.run.daily && daily?.board && (
              <div className="mt-4 space-y-2">
                <SentLine sent={daily.sent} signedIn={daily.board.signedIn} lang={lang} t={t} />
                <BoardList board={daily.board} lang={lang} t={t} solved={daily.solved} onRace={raceGhost} />
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleLaunchArchitect(hud.architectSummary!.difficulty)}
                className="h-10 whitespace-nowrap rounded-md bg-[#2B9D94] px-6 text-sm font-semibold text-[#F4FFFD] transition-colors hover:bg-[#35B2A8]"
              >
                {t(hud.generating ? 'arch.building' : 'clear.next')}
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.restartStage()}
                className="h-10 whitespace-nowrap rounded-md border border-white/15 px-4 text-sm font-medium text-[#E5DAC5] hover:bg-white/10"
              >
                {t('clear.replaySeed')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSeedInput(hud.architectSummary!.seed);
                  setShowArchitect(true);
                }}
                className="h-10 whitespace-nowrap rounded-md px-3 text-sm font-medium text-[#9EB2C4] hover:text-[#F2ECE0]"
              >
                {t('clear.changeSeed')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STAGE CLEAR / FINAL VICTORY / P1 DUEL ROUND WIN */}
      {hud && (hud.phase === 'STAGE_CLEAR' || hud.phase === 'VICTORY') && hud.stageSummary && !showStages && !showArchitect && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0B121A]/82 p-4">
          <div className="animate-umbra-in w-full max-w-md rounded-lg border border-[#2B9D94]/45 bg-[#15202D] p-7 text-center">
            <h2 className="font-display text-3xl font-semibold tracking-[0.12em] text-[#F2ECE0]">
              {t(
                isVersus
                  ? hud.versus?.matchWinner === 'P1'
                    ? 'duel.matchP1'
                    : 'duel.roundP1'
                  : hud.phase === 'VICTORY'
                    ? 'clear.victory'
                    : 'clear.stage',
              )}
            </h2>
            <p className="mt-1 text-xs text-[#9EB2C4]">
              {isVersus && hud.versus
                ? `${t('duel.score', { a: hud.versus.p1Wins, b: hud.versus.p2Wins })} (${t('hud.bestOf', { n: hud.versus.bestOf })})`
                : `${stageName}${hud.stageSummary.isNewBestTime ? ` · ${t('clear.newBest')}` : ''}`}
            </p>

            {!isVersus && (
              <div className="mt-5 flex items-center justify-center gap-3">
                {[1, 2, 3].map((idx) => (
                  <Star
                    key={idx}
                    className={`h-8 w-8 transition-transform ${
                      idx <= hud.stageSummary!.starsEarned ? 'fill-[#F2C15A] text-[#F2C15A]' : 'text-[#3C5063]'
                    }`}
                  />
                ))}
              </div>
            )}

            <div className="mt-6 space-y-2 border-y border-white/10 py-4 text-left text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#C7D4E0]">{t('clear.gate')}</span>
                <span className="font-medium text-[#75EBE0]">{t('clear.earned')}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#C7D4E0]">
                  {t('clear.stars')} ({hud.stageSummary.motesCollected}/{hud.stageSummary.motesTotal})
                </span>
                <span className={`font-medium ${hud.stageSummary.gotAllMotes ? 'text-[#F2C15A]' : 'text-[#758A9E]'}`}>
                  {t(hud.stageSummary.gotAllMotes ? 'clear.earned' : 'clear.missed')}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#C7D4E0]">{t('clear.time')}</span>
                <span className="font-mono-tabular text-[#E7B962]">
                  {t('clear.timePar', { time: formatTime(hud.stageSummary.time), par: par(hud.stageSummary.parTime) })}
                </span>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              {isVersus ? (
                <>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.restartStage()}
                    className="h-10 whitespace-nowrap rounded-md bg-[#2B9D94] px-6 text-sm font-semibold text-[#F4FFFD] hover:bg-[#35B2A8]"
                  >
                    {t(hud.versus?.matchWinner ? 'duel.newMatch' : 'duel.rematch')}
                  </button>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.nextStage()}
                    className="h-10 whitespace-nowrap rounded-md border border-white/15 px-4 text-sm font-medium text-[#E5DAC5] hover:bg-white/10"
                  >
                    {t('duel.nextCourt')}
                  </button>
                </>
              ) : (
                <>
                  {hud.custom ? (
                    <button
                      type="button"
                      onClick={() => openEditor()}
                      className="h-10 whitespace-nowrap rounded-md bg-[#2B9D94] px-6 text-sm font-semibold text-[#F4FFFD] hover:bg-[#35B2A8]"
                    >
                      {t('edit.back')}
                    </button>
                  ) : hud.phase === 'STAGE_CLEAR' ? (
                    <button
                      type="button"
                      onClick={() => engineRef.current?.nextStage()}
                      className="h-10 whitespace-nowrap rounded-md bg-[#2B9D94] px-6 text-sm font-semibold text-[#F4FFFD] hover:bg-[#35B2A8]"
                    >
                      {t(hud.generating ? 'arch.building' : 'clear.next')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowArchitect(true)}
                      className="h-10 whitespace-nowrap rounded-md bg-[#2B9D94] px-6 text-sm font-semibold text-[#F4FFFD] hover:bg-[#35B2A8]"
                    >
                      {t('title.architect')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => engineRef.current?.restartStage()}
                    className="h-10 whitespace-nowrap rounded-md border border-white/15 px-4 text-sm font-medium text-[#E5DAC5] hover:bg-white/10"
                  >
                    {t('clear.replay')}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => engineRef.current?.goToTitle()}
                className="h-10 whitespace-nowrap rounded-md px-3 text-sm font-medium text-[#9EB2C4] hover:text-[#F2ECE0]"
              >
                {t('clear.menu')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TouchMoveButton({
  label,
  name,
  onStart,
  onEnd,
}: {
  label: string;
  name: string;
  onStart: () => void;
  onEnd: () => void;
}) {
  return (
    <button
      type="button"
      onPointerDown={(e) => {
        e.preventDefault();
        onStart();
      }}
      onPointerUp={onEnd}
      onPointerLeave={onEnd}
      onPointerCancel={onEnd}
      aria-label={name}
      className="flex h-12 w-12 items-center justify-center rounded-md border border-white/20 bg-[#121C27]/92 text-base font-semibold text-[#F2ECE0] active:bg-[#2B9D94]/45"
    >
      {label}
    </button>
  );
}
