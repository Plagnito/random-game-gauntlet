import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Lock,
  Pause,
  Play,
  RotateCcw,
  Star,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { UmbraEngine } from './game/engine';
import { LEVELS } from './game/levels';
import { getStageRecord, totalStarsEarned } from './game/storage';
import { GameMode, HudSnapshot } from './game/types';

function formatTime(sec: number): string {
  return `${sec.toFixed(1)}s`;
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<UmbraEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [showStages, setShowStages] = useState(false);
  const [unlockAllPreview, setUnlockAllPreview] = useState(false);
  const [isTouch, setIsTouch] = useState(false);

  useEffect(() => {
    setIsTouch(window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768);
    const onResize = () => {
      setIsTouch(window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new UmbraEngine(canvas, (snap) => {
      setHud(snap);
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleStart = (stageId?: number) => {
    setShowStages(false);
    engineRef.current?.startGame(stageId);
  };

  const handleMode = (mode: GameMode) => {
    engineRef.current?.setMode(mode);
  };

  const totalStars = hud ? totalStarsEarned(hud.save) : 0;
  const maxStars = LEVELS.length * 3;
  const isPlaying = hud?.phase === 'PLAYING';
  const isTitle = hud?.phase === 'TITLE';

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#101821] text-[#F2ECE0]">
      {/* Full-viewport live game canvas */}
      <canvas ref={canvasRef} className="block h-full w-full" aria-label="UMBRA game courtyard" />

      {/* Active Play Top HUD Bar — single line, unboxed metadata, minimal footprint */}
      {hud && !isTitle && (
        <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-[#C89A47]/20 bg-[#141E2A]/82 px-4 backdrop-blur-sm sm:px-6">
          {/* Left: Wordmark & Stage */}
          <div className="pointer-events-auto flex min-w-0 items-center gap-3">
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
            <span className="text-[#9EB0C2]/45" aria-hidden="true">
              /
            </span>
            <span className="truncate text-sm font-medium text-[#D8E2EC]">
              {hud.stageRoman}. {hud.stageTitle}
            </span>
            <span className="font-mono-tabular shrink-0 text-xs font-medium text-[#75EBE0] md:hidden">
              {hud.chimesCollected}/{hud.chimesTotal}
            </span>
            {hud.mode === 'SOLAR_TIDE' && (
              <>
                <span className="hidden text-[#9EB0C2]/45 sm:inline" aria-hidden="true">
                  ·
                </span>
                <span className="hidden shrink-0 whitespace-nowrap text-xs font-medium text-[#F08E6B] sm:inline">
                  Solar Tide
                </span>
              </>
            )}
          </div>

          {/* Center: Clean unboxed tabular progress */}
          <div className="hidden items-center gap-3 text-xs text-[#C7D4E0] md:flex">
            <span className="whitespace-nowrap">
              Chimes{' '}
              <strong className="font-mono-tabular font-semibold text-[#75EBE0]">
                {hud.chimesCollected}/{hud.chimesTotal}
              </strong>
            </span>
            <span className="text-[#9EB0C2]/40" aria-hidden="true">
              ·
            </span>
            <span className="whitespace-nowrap">
              Motes{' '}
              <strong className="font-mono-tabular font-semibold text-[#F2C15A]">
                {hud.starsCollected}/{hud.starsTotal}
              </strong>
            </span>
            <span className="text-[#9EB0C2]/40" aria-hidden="true">
              ·
            </span>
            <span className="whitespace-nowrap">
              <strong className="font-mono-tabular font-semibold text-[#F2ECE0]">
                {formatTime(hud.elapsedTime)}
              </strong>{' '}
              <span className="text-[#8DA2B5]">/ {hud.parTime}s par</span>
            </span>
            <span className="text-[#9EB0C2]/40" aria-hidden="true">
              ·
            </span>
            <span
              className={`whitespace-nowrap font-medium ${
                hud.inMirrorBeam
                  ? 'text-[#FF9D6B]'
                  : hud.inShadow
                    ? 'text-[#75EBE0]'
                    : 'text-[#F2C15A]'
              }`}
            >
              {hud.inMirrorBeam ? 'Beam' : hud.inShadow ? 'Shaded' : 'Sunlit'}
            </span>
          </div>

          {/* Right: Crisp functional controls */}
          <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => engineRef.current?.setMuted(!hud.save.muted)}
              aria-label={hud.save.muted ? 'Unmute audio' : 'Mute audio'}
              title={hud.save.muted ? 'Unmute (M)' : 'Mute (M)'}
              className="flex h-9 w-9 items-center justify-center rounded-md text-[#C7D4E0] transition-colors hover:bg-white/10 hover:text-[#F2ECE0] focus-visible:outline-2 focus-visible:outline-[#2B9D94]"
            >
              {hud.save.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowStages(false);
                engineRef.current?.restartStage();
              }}
              aria-label="Restart stage"
              title="Restart (R)"
              className="flex h-9 w-9 items-center justify-center rounded-md text-[#C7D4E0] transition-colors hover:bg-white/10 hover:text-[#F2ECE0] focus-visible:outline-2 focus-visible:outline-[#2B9D94]"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowStages((v) => !v)}
              className="h-9 shrink-0 whitespace-nowrap rounded-md px-3 text-xs font-medium text-[#C7D4E0] transition-colors hover:bg-white/10 hover:text-[#F2ECE0] focus-visible:outline-2 focus-visible:outline-[#2B9D94]"
            >
              Stages
            </button>
            <button
              type="button"
              onClick={() => engineRef.current?.togglePause()}
              aria-label={hud.phase === 'PAUSED' ? 'Resume game' : 'Pause game'}
              title="Pause (Esc)"
              className="flex h-9 w-9 items-center justify-center rounded-md border border-[#C89A47]/30 bg-white/5 text-[#F2ECE0] transition-colors hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-[#2B9D94]"
            >
              {hud.phase === 'PAUSED' ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </button>
          </div>
        </header>
      )}

      {/* Subtle Bottom Gameplay Control Bar */}
      {hud && isPlaying && !isTouch && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-center justify-between gap-4 px-5 pb-3 pt-2 text-xs text-[#AFC0D0]">
          {/* Accessible Sun Dial Step Buttons */}
          <div className="pointer-events-auto flex items-center gap-1 rounded-md border border-[#C89A47]/25 bg-[#141E2A]/82 px-1 py-1 backdrop-blur-sm">
            <button
              type="button"
              onClick={() => engineRef.current?.nudgeSun(-Math.PI / 12)}
              aria-label="Rotate sun counter-clockwise"
              className="flex h-7 items-center gap-1 whitespace-nowrap rounded px-2 text-xs font-medium text-[#E5DAC5] transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-[#2B9D94]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Q
            </button>
            <span className="font-mono-tabular min-w-[46px] text-center text-[11px] font-medium text-[#E7B962]">
              {hud.sunAngleDeg}°
            </span>
            <button
              type="button"
              onClick={() => engineRef.current?.nudgeSun(Math.PI / 12)}
              aria-label="Rotate sun clockwise"
              className="flex h-7 items-center gap-1 whitespace-nowrap rounded px-2 text-xs font-medium text-[#E5DAC5] transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-[#2B9D94]"
            >
              E
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Compact unboxed controls line */}
          <div className="hidden items-center gap-2.5 text-[11px] text-[#9FB2C4] sm:flex">
            <span>WASD Move</span>
            <span aria-hidden="true">·</span>
            <span>Drag Dial / Q E Sun</span>
            <span aria-hidden="true">·</span>
            <span>Space Dash</span>
            <span aria-hidden="true">·</span>
            <span>R Reset</span>
          </div>
        </div>
      )}

      {/* Touch Controls (shown only on coarse-pointer / narrow mobile screens) */}
      {hud && isPlaying && isTouch && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex items-end justify-between px-4">
          {/* Directional pad */}
          <div className="pointer-events-auto grid grid-cols-3 gap-1.5">
            <div />
            <TouchMoveButton
              label="↑"
              onStart={() => engineRef.current?.setTouchMove(0, -1)}
              onEnd={() => engineRef.current?.setTouchMove(0, 0)}
            />
            <div />
            <TouchMoveButton
              label="←"
              onStart={() => engineRef.current?.setTouchMove(-1, 0)}
              onEnd={() => engineRef.current?.setTouchMove(0, 0)}
            />
            <TouchMoveButton
              label="↓"
              onStart={() => engineRef.current?.setTouchMove(0, 1)}
              onEnd={() => engineRef.current?.setTouchMove(0, 0)}
            />
            <TouchMoveButton
              label="→"
              onStart={() => engineRef.current?.setTouchMove(1, 0)}
              onEnd={() => engineRef.current?.setTouchMove(0, 0)}
            />
          </div>

          {/* Sun turn & dash */}
          <div className="pointer-events-auto flex flex-col items-end gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onPointerDown={() => engineRef.current?.setTouchRotate(-1)}
                onPointerUp={() => engineRef.current?.setTouchRotate(0)}
                onPointerLeave={() => engineRef.current?.setTouchRotate(0)}
                className="flex h-11 w-11 items-center justify-center rounded-md border border-[#C89A47]/40 bg-[#141E2A]/85 text-sm font-semibold text-[#F2D594] active:bg-[#C89A47]/25"
                aria-label="Turn sun left"
              >
                ↺
              </button>
              <button
                type="button"
                onPointerDown={() => engineRef.current?.setTouchRotate(1)}
                onPointerUp={() => engineRef.current?.setTouchRotate(0)}
                onPointerLeave={() => engineRef.current?.setTouchRotate(0)}
                className="flex h-11 w-11 items-center justify-center rounded-md border border-[#C89A47]/40 bg-[#141E2A]/85 text-sm font-semibold text-[#F2D594] active:bg-[#C89A47]/25"
                aria-label="Turn sun right"
              >
                ↻
              </button>
            </div>
            <button
              type="button"
              onPointerDown={() => engineRef.current?.triggerDash()}
              className="h-11 whitespace-nowrap rounded-md border border-[#2B9D94]/60 bg-[#1A3C42]/90 px-5 text-xs font-semibold text-[#E8FDFB] active:bg-[#2B9D94]/50"
            >
              Dash
            </button>
          </div>
        </div>
      )}

      {/* TITLE SCREEN OVERLAY — Poised over the live rotating Grand Orrery diorama */}
      {hud && isTitle && !showStages && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center bg-gradient-to-b from-[#101821]/45 via-[#101821]/58 to-[#101821]/78 px-6">
          <div className="animate-umbra-in pointer-events-auto flex max-w-xl flex-col items-center text-center">
            <h1 className="font-display text-5xl font-semibold tracking-[0.26em] text-[#F5EFE3] drop-shadow-[0_6px_28px_rgba(0,0,0,0.6)] sm:text-7xl">
              UMBRA
            </h1>
            <p className="mt-4 max-w-md text-balance text-sm leading-relaxed text-[#DCE5EE] sm:text-base">
              Turn the sundial to cast shadow bridges across stone, freeze solar sentinels in shade,
              and darken mirror beams.
            </p>

            {/* Mode segmented control */}
            <div className="mt-7 inline-flex items-center gap-1 rounded-md border border-[#C89A47]/28 bg-[#121B26]/82 p-1">
              <button
                type="button"
                onClick={() => handleMode('STANDARD')}
                className={`whitespace-nowrap rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  hud.mode === 'STANDARD'
                    ? 'bg-[#E6DAC2] text-[#17222F]'
                    : 'text-[#B9C8D7] hover:text-[#F2ECE0]'
                }`}
              >
                Standard
              </button>
              <button
                type="button"
                onClick={() => handleMode('SOLAR_TIDE')}
                className={`whitespace-nowrap rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  hud.mode === 'SOLAR_TIDE'
                    ? 'bg-[#D9623B] text-[#FFF6EC]'
                    : 'text-[#B9C8D7] hover:text-[#F2ECE0]'
                }`}
              >
                Solar Tide
              </button>
            </div>
            <p className="mt-2 h-4 text-[11px] text-[#9EB2C4]">
              {hud.mode === 'SOLAR_TIDE'
                ? 'The sun drifts steadily clockwise while you move.'
                : 'Rotate the sun freely to plan and sculpt every crossing.'}
            </p>

            {/* Primary CTA */}
            <div className="mt-5 flex items-center gap-3">
              <button
                type="button"
                onClick={() => handleStart(hud.save.lastStage > 1 ? hud.save.lastStage : 1)}
                className="flex h-11 items-center gap-2 whitespace-nowrap rounded-md bg-[#2B9D94] px-7 text-sm font-semibold text-[#F4FFFD] transition-colors hover:bg-[#35B2A8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E7B962]"
              >
                <Play className="h-4 w-4 fill-current" />
                {hud.save.unlockedStage > 1 ? 'Continue' : 'Play'}
              </button>
              <button
                type="button"
                onClick={() => setShowStages(true)}
                className="h-11 whitespace-nowrap rounded-md border border-[#C89A47]/42 bg-[#141E2A]/82 px-5 text-sm font-medium text-[#EBDDC0] transition-colors hover:bg-[#1E2D3E] focus-visible:outline-2 focus-visible:outline-[#2B9D94]"
              >
                Stages
              </button>
            </div>

            {/* Quiet unboxed summary metadata */}
            <div className="mt-7 flex items-center gap-2.5 text-xs text-[#AFC0D0]">
              <span>6 courtyards</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                {totalStars}/{maxStars} crowns
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => engineRef.current?.setMuted(!hud.save.muted)}
                className="underline decoration-[#9EB0C2]/40 underline-offset-4 transition-colors hover:text-[#F2ECE0]"
              >
                {hud.save.muted ? 'Sound off' : 'Sound on'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STAGE SELECTOR */}
      {hud && showStages && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0D141D]/78 p-4 backdrop-blur-sm">
          <div className="animate-umbra-in w-full max-w-2xl rounded-lg border border-[#C89A47]/30 bg-[#15202D] p-6">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h2 className="font-display text-2xl font-semibold tracking-[0.1em] text-[#F2ECE0]">
                  Courtyards
                </h2>
                <p className="mt-1 text-xs text-[#9FB2C4]">
                  {totalStars} of {maxStars} crowns earned · Clear, collect Star Motes, and beat par time.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStages(false)}
                aria-label="Close stages"
                className="flex h-8 w-8 items-center justify-center rounded-md text-[#9FB2C4] hover:bg-white/10 hover:text-[#F2ECE0]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {LEVELS.map((lvl) => {
                const rec = getStageRecord(hud.save, lvl.id);
                const unlocked = unlockAllPreview || lvl.id <= hud.save.unlockedStage;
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
                        {lvl.roman}. {lvl.title}
                      </span>
                      {unlocked ? (
                        <div className="flex items-center gap-0.5" aria-label={`${rec.bestStars} of 3 crowns`}>
                          {[1, 2, 3].map((idx) => (
                            <Star
                              key={idx}
                              className={`h-3.5 w-3.5 ${
                                idx <= rec.bestStars
                                  ? 'fill-[#F2C15A] text-[#F2C15A]'
                                  : 'text-[#4B6175]'
                              }`}
                            />
                          ))}
                        </div>
                      ) : (
                        <Lock className="h-3.5 w-3.5 text-[#708598]" />
                      )}
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#9EB2C4]">{lvl.subtitle}</p>
                    <div className="mt-3 flex items-center gap-2 text-[11px] text-[#7D95AA]">
                      <span className="font-mono-tabular">Par {lvl.parTime}s</span>
                      {rec.bestTime !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-[#75EBE0]">
                            Best {formatTime(rec.bestTime)}
                          </span>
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
                {unlockAllPreview ? 'Restore normal unlocks' : 'Unlock all courtyards'}
              </button>
              <button
                type="button"
                onClick={() => setShowStages(false)}
                className="rounded-md px-4 py-1.5 font-medium text-[#E5DAC5] hover:bg-white/10"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PAUSE & SETTINGS OVERLAY */}
      {hud && hud.phase === 'PAUSED' && !showStages && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0D141D]/74 p-4 backdrop-blur-sm">
          <div className="animate-umbra-in w-full max-w-sm rounded-lg border border-[#C89A47]/30 bg-[#15202D] p-6">
            <h2 className="font-display text-2xl font-semibold tracking-[0.12em] text-[#F2ECE0]">
              Paused
            </h2>
            <p className="mt-1 text-xs text-[#9EB2C4]">
              {hud.stageRoman}. {hud.stageTitle}
            </p>

            {/* Audio & Motion controls */}
            <div className="mt-5 space-y-4 border-y border-white/10 py-4 text-xs">
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#D4DFEA]">Sound</span>
                <button
                  type="button"
                  onClick={() => engineRef.current?.setMuted(!hud.save.muted)}
                  className="font-medium text-[#75EBE0] hover:underline"
                >
                  {hud.save.muted ? 'Muted' : 'Active'}
                </button>
              </div>
              <label className="flex flex-col gap-1.5 text-[#D4DFEA]">
                <div className="flex items-center justify-between">
                  <span>Volume</span>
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
                <span className="text-[#D4DFEA]">Reduced motion</span>
                <button
                  type="button"
                  onClick={() => engineRef.current?.setReducedMotion(!hud.save.reducedMotion)}
                  className="font-medium text-[#E7B962] hover:underline"
                >
                  {hud.save.reducedMotion ? 'On' : 'Off'}
                </button>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#D4DFEA]">Mode</span>
                <div className="flex items-center gap-1 rounded border border-white/10 bg-[#101822] p-0.5">
                  <button
                    type="button"
                    onClick={() => handleMode('STANDARD')}
                    className={`rounded px-2 py-1 text-[11px] font-medium ${
                      hud.mode === 'STANDARD' ? 'bg-[#E6DAC2] text-[#15202D]' : 'text-[#9EB2C4]'
                    }`}
                  >
                    Standard
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMode('SOLAR_TIDE')}
                    className={`rounded px-2 py-1 text-[11px] font-medium ${
                      hud.mode === 'SOLAR_TIDE' ? 'bg-[#D9623B] text-[#FFF6EC]' : 'text-[#9EB2C4]'
                    }`}
                  >
                    Solar Tide
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => engineRef.current?.togglePause()}
                className="h-10 w-full rounded-md bg-[#2B9D94] text-sm font-semibold text-[#F4FFFD] transition-colors hover:bg-[#35B2A8]"
              >
                Resume
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => engineRef.current?.restartStage()}
                  className="h-9 rounded-md border border-white/15 text-xs font-medium text-[#E5DAC5] hover:bg-white/10"
                >
                  Restart
                </button>
                <button
                  type="button"
                  onClick={() => setShowStages(true)}
                  className="h-9 rounded-md border border-white/15 text-xs font-medium text-[#E5DAC5] hover:bg-white/10"
                >
                  Stages
                </button>
              </div>
              <button
                type="button"
                onClick={() => engineRef.current?.goToTitle()}
                className="mt-1 h-8 text-xs text-[#9EB2C4] hover:text-[#F2ECE0]"
              >
                Main Menu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GAME OVER OVERLAY */}
      {hud && hud.phase === 'GAME_OVER' && !showStages && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0D141D]/72 p-4 backdrop-blur-sm">
          <div className="animate-umbra-in w-full max-w-sm rounded-lg border border-[#D9623B]/45 bg-[#16202C] p-6 text-center">
            <h2 className="font-display text-2xl font-semibold tracking-[0.1em] text-[#FFAD8C]">
              {hud.failReason === 'sentinel'
                ? 'Intercepted'
                : hud.failReason === 'mirror'
                  ? 'Scorched by Mirror'
                  : 'Overheated'}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#C4D2DF]">
              {hud.failReason === 'sentinel'
                ? 'Turn the sun to sweep a shadow over the sentinel and freeze it in place.'
                : hud.failReason === 'mirror'
                  ? 'Shade the mirror collector with a pillar or push a bronze plinth into its beam.'
                  : 'Cool down inside cast shadows and dash quickly across sunlit gaps.'}
            </p>
            <div className="mt-6 flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => engineRef.current?.restartStage()}
                className="h-10 whitespace-nowrap rounded-md bg-[#D9623B] px-6 text-sm font-semibold text-[#FFF7F0] transition-colors hover:bg-[#E4714A]"
              >
                Try Again
              </button>
              <button
                type="button"
                onClick={() => setShowStages(true)}
                className="h-10 whitespace-nowrap rounded-md border border-white/15 px-4 text-sm font-medium text-[#DCE5EE] hover:bg-white/10"
              >
                Stages
              </button>
            </div>
            <p className="mt-3 text-[11px] text-[#8DA2B5]">Press Enter or R to restart instantly</p>
          </div>
        </div>
      )}

      {/* STAGE CLEAR / FINAL VICTORY OVERLAY */}
      {hud && (hud.phase === 'STAGE_CLEAR' || hud.phase === 'VICTORY') && hud.stageSummary && !showStages && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0D141D]/76 p-4 backdrop-blur-sm">
          <div className="animate-umbra-in w-full max-w-md rounded-lg border border-[#2B9D94]/45 bg-[#15202D] p-7 text-center">
            <h2 className="font-display text-3xl font-semibold tracking-[0.12em] text-[#F2ECE0]">
              {hud.phase === 'VICTORY' ? 'Eclipse Complete' : 'Courtyard Cleared'}
            </h2>
            <p className="mt-1 text-xs text-[#9EB2C4]">
              {hud.stageRoman}. {hud.stageTitle}
              {hud.stageSummary.isNewBestTime ? ' · New best time' : ''}
            </p>

            {/* 3 Earned Crowns */}
            <div className="mt-5 flex items-center justify-center gap-3">
              {[1, 2, 3].map((idx) => (
                <Star
                  key={idx}
                  className={`h-8 w-8 transition-transform ${
                    idx <= hud.stageSummary!.starsEarned
                      ? 'fill-[#F2C15A] text-[#F2C15A]'
                      : 'text-[#3C5063]'
                  }`}
                />
              ))}
            </div>

            {/* Clean unboxed breakdown rows */}
            <div className="mt-6 space-y-2 border-y border-white/10 py-4 text-left text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#C7D4E0]">Reached the Eclipse Gate</span>
                <span className="font-medium text-[#75EBE0]">Earned</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#C7D4E0]">
                  Star Motes ({hud.stageSummary.motesCollected}/{hud.stageSummary.motesTotal})
                </span>
                <span
                  className={`font-medium ${
                    hud.stageSummary.gotAllMotes ? 'text-[#F2C15A]' : 'text-[#758A9E]'
                  }`}
                >
                  {hud.stageSummary.gotAllMotes ? 'Earned' : 'Missed'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#C7D4E0]">
                  Time <span className="font-mono-tabular">{formatTime(hud.stageSummary.time)}</span>{' '}
                  / {hud.stageSummary.parTime}s par
                </span>
                <span
                  className={`font-medium ${
                    hud.stageSummary.gotParTime ? 'text-[#F2C15A]' : 'text-[#758A9E]'
                  }`}
                >
                  {hud.stageSummary.gotParTime ? 'Earned' : 'Over par'}
                </span>
              </div>
              <div className="flex items-center justify-between pt-1 text-[#95A9BC]">
                <span>Total sun rotation</span>
                <span className="font-mono-tabular">{hud.stageSummary.sunRotatedDeg}°</span>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-center gap-3">
              {hud.phase === 'STAGE_CLEAR' ? (
                <button
                  type="button"
                  onClick={() => engineRef.current?.nextStage()}
                  className="h-10 whitespace-nowrap rounded-md bg-[#2B9D94] px-6 text-sm font-semibold text-[#F4FFFD] transition-colors hover:bg-[#35B2A8]"
                >
                  Next Courtyard
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    engineRef.current?.setMode(
                      hud.mode === 'STANDARD' ? 'SOLAR_TIDE' : 'STANDARD',
                    );
                    handleStart(1);
                  }}
                  className="h-10 whitespace-nowrap rounded-md bg-[#D9623B] px-6 text-sm font-semibold text-[#FFF7F0] transition-colors hover:bg-[#E4714A]"
                >
                  {hud.mode === 'STANDARD' ? 'Try Solar Tide' : 'Play Standard'}
                </button>
              )}
              <button
                type="button"
                onClick={() => engineRef.current?.restartStage()}
                className="h-10 whitespace-nowrap rounded-md border border-white/15 px-4 text-sm font-medium text-[#E5DAC5] hover:bg-white/10"
              >
                Replay
              </button>
              <button
                type="button"
                onClick={() => setShowStages(true)}
                className="h-10 whitespace-nowrap rounded-md px-3 text-sm font-medium text-[#9EB2C4] hover:text-[#F2ECE0]"
              >
                Stages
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
  onStart,
  onEnd,
}: {
  label: string;
  onStart: () => void;
  onEnd: () => void;
}) {
  return (
    <button
      type="button"
      onPointerDown={onStart}
      onPointerUp={onEnd}
      onPointerLeave={onEnd}
      onPointerCancel={onEnd}
      className="flex h-11 w-11 items-center justify-center rounded-md border border-white/20 bg-[#141E2A]/82 text-base font-semibold text-[#E5DAC5] active:bg-white/20"
    >
      {label}
    </button>
  );
}
