import { Check, Copy, Play, Plus, Trash2, Undo2, X } from 'lucide-react';
import { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { computeShadowPolygon, evaluatePlatesAndBarriers } from '../game/geometry';
import { LEVELS } from '../game/levels';
import { WORLD } from '../game/types';
import { Lang, seconds, TextKey, TextValues } from '../i18n';
import { blank, cleanTitle, decodeDraft, Draft, emptyDraft, encodeDraft, fit, fitGate, fitStart, fromLevel, isBlock, isPlate, Item, ITEM_TYPES, ItemType, MAX, MAX_TITLE, MAX_TURNABLE, MAX_TURNS, Rail, SIZE, toLevel } from './format';
import { requestVerdict } from './requestVerdict';
import type { Verdict } from './verify';

type T = (key: TextKey, values?: TextValues) => string;
type Pick = number | 'start' | 'gate' | null;
/** Ce qu'on tient sous le doigt : un élément, ou une de ses poignées. */
type Grip = { on: 'move' | 'size' | 'end' | 'min' | 'max' | 'aim' | 'sun'; pick: Pick; dx: number; dy: number };

const GRID = 5;
const EDGE = 52; // marge autour de la cour, où tourne le soleil
const SUN_RX = WORLD.HALF_W + 30;
const SUN_RY = WORLD.HALF_H + 30;
const snap = (v: number): number => Math.round(v / GRID) * GRID;
const COLOR: Record<ItemType, string> = { pillar: '#D9CDB8', wall: '#B9AD99', plinth: '#C89A47', barrier: '#8A5A2B', sun: '#F2C15A', shade: '#5B7FA6', mirror: '#EAF6FF', sentinel: '#E0764A', chime: '#5FD9CD', star: '#F7DC8B' };

/** Une place libre pour un nouvel élément, au plus près du centre. */
function freeSpot(d: Draft): { x: number; y: number } {
  const taken = [d.start, d.gate, ...d.items];
  for (let r = 0; r < 9; r++) {
    for (let a = 0; a < Math.max(1, r * 6); a++) {
      const t = (a / Math.max(1, r * 6)) * Math.PI * 2;
      const p = { x: snap(Math.cos(t) * r * 45), y: snap(Math.sin(t) * r * 28) };
      if (taken.every((o) => Math.hypot(o.x - p.x, o.y - p.y) > 48)) return p;
    }
  }
  return { x: 0, y: 0 };
}

export function EditorView({ lang, t, draft, onDraft, onClose, onPlay }: { lang: Lang; t: T; draft: Draft; onDraft: (d: Draft) => void; onClose: () => void; onPlay: (d: Draft) => void }) {
  const [pick, setPick] = useState<Pick>(null);
  const [past, setPast] = useState<Draft[]>([]);
  const lastTag = useRef({ tag: '', at: 0 });
  const [verdict, setVerdict] = useState<Verdict | 'busy' | 'silent' | null>(null);
  const cancel = useRef<() => void>(() => undefined);
  const [copied, setCopied] = useState(false);
  const [paste, setPaste] = useState('');
  const [badPaste, setBadPaste] = useState(false);
  const svg = useRef<SVGSVGElement | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const link = useRef<HTMLInputElement | null>(null);
  const grip = useRef<Grip | null>(null);

  useEffect(() => {
    root.current?.focus();
    return () => cancel.current();
  }, []);

  /** Un changement, annulable. Les petits changements de suite d'un même réglage n'en font qu'un. */
  const change = (next: Draft, tag = ''): void => {
    const now = performance.now();
    const same = tag !== '' && lastTag.current.tag === tag && now - lastTag.current.at < 900;
    lastTag.current = { tag, at: now };
    if (!same) setPast((p) => [...p.slice(-59), draft]);
    cancel.current();
    setVerdict(null);
    setCopied(false);
    onDraft(next);
  };
  const undo = (): void => {
    if (past.length === 0) return;
    cancel.current();
    setVerdict(null);
    lastTag.current = { tag: '', at: 0 };
    onDraft(past[past.length - 1]);
    setPast(past.slice(0, -1));
    setPick(null);
  };

  const selected = typeof pick === 'number' ? draft.items.find((i) => i.id === pick) : undefined;
  const edit = (id: number, part: Partial<Item>, tag: string): void => change({ ...draft, items: draft.items.map((i) => (i.id === id ? fit({ ...i, ...part }) : i)) }, `${tag} ${id}`);
  const count = (type: ItemType): number => draft.items.filter((i) => i.type === type).length;
  const barriers = draft.items.filter((i) => i.type === 'barrier');
  const nameOf = (it: Item): string => `${t(`item.${it.type}`)} ${draft.items.filter((o) => o.type === it.type).findIndex((o) => o.id === it.id) + 1}`;

  const add = (type: ItemType, like?: Item): void => {
    const id = Math.max(0, ...draft.items.map((i) => i.id)) + 1;
    const at = freeSpot(draft);
    const base = blank(id, type, at.x, at.y);
    // Une copie garde sa forme, mais pas la place de sa ronde ni de son rail.
    const shape: Partial<Item> = like ? { w: like.w, h: like.h, rail: like.rail, open: like.open, angle: like.angle, target: like.target } : { target: barriers[0]?.id ?? 0 };
    const it = fit({ ...base, ...shape, ...(type === 'plinth' ? { min: at.x - 80, max: at.x + 80 } : {}), ...(type === 'sentinel' ? { x2: at.x + 120 } : {}) });
    if (it.type === 'plinth' && it.rail === 'y') Object.assign(it, fit({ ...it, min: at.y - 80, max: at.y + 80 }));
    change({ ...draft, items: [...draft.items, it] });
    setPick(id);
  };
  const remove = (id: number): void => {
    change({ ...draft, items: draft.items.filter((i) => i.id !== id && !(isPlate(i.type) && i.target === id)) });
    setPick(null);
  };

  /** Déplace en gardant la ronde ou le rail avec l'élément. */
  const moveItem = (it: Item, x: number, y: number): Item => {
    const m = fit({ ...it, x, y });
    const dx = m.x - it.x;
    const dy = m.y - it.y;
    const along = it.rail === 'y' ? dy : dx;
    return fit({ ...m, x2: it.x2 + dx, y2: it.y2 + dy, min: it.min + along, max: it.max + along });
  };

  // ---- Souris et doigt ----
  const toCourt = (e: ReactPointerEvent): { x: number; y: number } => {
    const m = svg.current?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  const grab = (e: ReactPointerEvent, on: Grip['on'], which: Pick, at: { x: number; y: number }): void => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p = toCourt(e);
    grip.current = { on, pick: which, dx: at.x - p.x, dy: at.y - p.y };
    lastTag.current = { tag: '', at: 0 };
    svg.current?.setPointerCapture(e.pointerId);
    setPick(which);
  };
  const drag = (e: ReactPointerEvent): void => {
    const g = grip.current;
    if (!g) return;
    const p = toCourt(e);
    const x = snap(p.x + g.dx);
    const y = snap(p.y + g.dy);
    // Tout un geste fait une seule étape d'annulation, même lent.
    lastTag.current.at = performance.now();
    const tag = `${g.on} ${String(g.pick)}`;
    if (g.on === 'sun') {
      const sun = (Math.round((Math.atan2(p.y, p.x) * 180) / Math.PI) + 360) % 360;
      if (sun !== draft.sun) change({ ...draft, sun }, tag);
      return;
    }
    if (g.pick === 'start' || g.pick === 'gate') {
      const q = g.pick === 'start' ? fitStart({ x, y }) : fitGate({ x, y });
      if (q.x !== draft[g.pick].x || q.y !== draft[g.pick].y) change({ ...draft, [g.pick]: q }, tag);
      return;
    }
    const it = draft.items.find((i) => i.id === g.pick);
    if (!it) return;
    let next = it;
    if (g.on === 'move') next = moveItem(it, x, y);
    else if (g.on === 'size') next = fit({ ...it, w: Math.min(Math.abs(x - it.x) * 2, 2 * (WORLD.HALF_W - Math.abs(it.x))), h: Math.min(Math.abs(y - it.y) * 2, 2 * (WORLD.HALF_H - Math.abs(it.y))) });
    else if (g.on === 'end') next = fit({ ...it, x2: x, y2: y });
    else if (g.on === 'aim') next = fit({ ...it, angle: Math.round((Math.atan2(p.y - it.y, p.x - it.x) * 180) / Math.PI / 5) * 5 });
    else next = fit({ ...it, [g.on]: it.rail === 'y' ? y : x });
    if (JSON.stringify(next) !== JSON.stringify(it)) change({ ...draft, items: draft.items.map((i) => (i.id === it.id ? next : i)) }, tag);
  };
  const drop = (): void => {
    grip.current = null;
    lastTag.current = { tag: '', at: 0 };
  };

  const onKey = (e: ReactKeyboardEvent): void => {
    // Le jeu écoute aussi le clavier : rien de ce qui se tape ici ne doit l'atteindre.
    e.stopPropagation();
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement;
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
      e.preventDefault();
      undo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') setPick(null);
    const step: Record<string, [number, number]> = { ArrowLeft: [-GRID, 0], ArrowRight: [GRID, 0], ArrowUp: [0, -GRID], ArrowDown: [0, GRID] };
    const d = step[e.key];
    if (d && pick !== null) {
      e.preventDefault();
      if (selected) change({ ...draft, items: draft.items.map((i) => (i.id === selected.id ? moveItem(i, i.x + d[0], i.y + d[1]) : i)) }, `key ${pick}`);
      else if (pick === 'start') change({ ...draft, start: fitStart({ x: draft.start.x + d[0], y: draft.start.y + d[1] }) }, 'key start');
      else if (pick === 'gate') change({ ...draft, gate: fitGate({ x: draft.gate.x + d[0], y: draft.gate.y + d[1] }) }, 'key gate');
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
      e.preventDefault();
      remove(selected.id);
    }
  };

  // ---- Lumière, calculée par les règles du jeu ----
  const light = useMemo(() => {
    const level = toLevel(draft);
    const o = evaluatePlatesAndBarriers(level.plates, level.obstacles, level.startSunAngle, level.mirrors);
    return {
      shadows: o.activeObstacles.map((b) => computeShadowPolygon(b, level.startSunAngle).map((p) => `${p.x},${p.y}`).join(' ')),
      beams: o.mirrors.filter((m) => m.active).map((m) => ({ id: m.id, x: m.x, y: m.y, end: m.beamEnd, w: m.width ?? 36 })),
      open: o.openBarrierIds,
      plates: new Set(o.plateStates.filter((p) => p.active).map((p) => p.id)),
    };
  }, [draft]);

  const noChime = count('chime') === 0;
  const code = noChime ? '' : encodeDraft(draft);
  const url = code && `${window.location.href.split('#')[0]}${code}`;
  const verify = (): void => {
    cancel.current();
    setVerdict('busy');
    cancel.current = requestVerdict(toLevel(draft), (v) => setVerdict(v ?? 'silent'));
  };
  const copy = (): void => {
    link.current?.select();
    const done = (): void => setCopied(true);
    navigator.clipboard?.writeText(url).then(done, () => {
      if (document.execCommand('copy')) done();
    });
  };
  const load = (d: Draft): void => {
    change(d);
    setPick(null);
  };
  const open = (): void => {
    const d = decodeDraft(paste);
    setBadPaste(!d);
    if (d) {
      load(d);
      setPaste('');
    }
  };

  const verdictLines = (v: Verdict): string[] => [
    v.finish === 'played'
      ? t('verify.played', { time: seconds(lang, v.seconds ?? 0) })
      : t(`verify.${v.finish}`),
    ...(v.finish === 'impossible' ? [] : [v.still === 'no' ? t('verify.mustTurn', { n: v.degrees ?? 0 }) : t(v.still === 'yes' ? 'verify.still' : 'verify.stillUnknown')]),
  ];

  // Un doigt a besoin de poignées plus larges qu'une souris sur un petit écran.
  const hit = Math.max(13, (14 * (2 * (WORLD.HALF_W + EDGE))) / Math.max(320, Math.min(window.innerWidth, 1400)));
  const handle = (on: Grip['on'], it: Item, x: number, y: number): ReactNode => (
    <g onPointerDown={(e) => grab(e, on, it.id, { x, y })} className="cursor-grab">
      <circle cx={x} cy={y} r={hit} fill="transparent" />
      <circle cx={x} cy={y} r={6} fill="#F4FFFD" stroke="#2B9D94" strokeWidth={2.5} />
    </g>
  );
  const sunRad = (draft.sun * Math.PI) / 180;
  // Sur un cadre autour de la cour, jamais par-dessus un élément.
  const far = Math.min(SUN_RX / Math.max(1e-6, Math.abs(Math.cos(sunRad))), SUN_RY / Math.max(1e-6, Math.abs(Math.sin(sunRad))));
  const sunAt = { x: Math.cos(sunRad) * far, y: Math.sin(sunRad) * far };

  const shape = (it: Item): ReactNode => {
    const on = it.id === pick;
    const ring = on ? '#75EBE0' : '#17222F';
    const c = COLOR[it.type];
    if (isBlock(it.type)) {
      const open = light.open.has(`b${it.id}`);
      return (
        <>
          {it.type === 'plinth' && it.rail !== 'free' && (
            <line
              x1={it.rail === 'x' ? it.min : it.x}
              x2={it.rail === 'x' ? it.max : it.x}
              y1={it.rail === 'y' ? it.min : it.y}
              y2={it.rail === 'y' ? it.max : it.y}
              stroke="#7A4E1D"
              strokeWidth={6}
              strokeLinecap="round"
            />
          )}
          <rect x={it.x - it.w / 2} y={it.y - it.h / 2} width={it.w} height={it.h} rx={3} fill={c} fillOpacity={open ? 0.25 : 1} strokeDasharray={open ? '6 5' : undefined} stroke={open && !on ? c : ring} strokeWidth={on ? 4 : 2} />
          {it.type === 'barrier' && (
            <text x={it.x} y={it.y + 5} textAnchor="middle" fontSize={15} fontWeight={700} fill="#F2ECE0" pointerEvents="none">
              {barriers.findIndex((b) => b.id === it.id) + 1}
            </text>
          )}
        </>
      );
    }
    if (isPlate(it.type)) {
      const to = barriers.find((b) => b.id === it.target);
      return (
        <>
          {to && <line x1={it.x} y1={it.y} x2={to.x} y2={to.y} stroke={c} strokeWidth={2} strokeDasharray="3 6" pointerEvents="none" />}
          <circle cx={it.x} cy={it.y} r={24} fill={c} fillOpacity={light.plates.has(`p${it.id}`) ? 1 : 0.4} stroke={ring} strokeWidth={on ? 4 : 2} />
          <text x={it.x} y={it.y + 6} textAnchor="middle" fontSize={17} pointerEvents="none" fill="#17222F">
            {it.type === 'sun' ? '☀' : '☾'}
          </text>
        </>
      );
    }
    if (it.type === 'mirror') {
      return (
        <g transform={`translate(${it.x} ${it.y}) rotate(${it.angle})`}>
          {it.turnable && <circle r={25} fill="none" stroke="#C89A47" strokeWidth={2} strokeDasharray="8 6" />}
          <circle r={19} fill="#33465A" stroke={ring} strokeWidth={on ? 4 : 2} />
          <path d="M 3 -14 L 3 14 M 8 0 L 17 0" stroke={c} strokeWidth={5} strokeLinecap="round" />
        </g>
      );
    }
    if (it.type === 'sentinel') {
      return (
        <>
          <line x1={it.x} y1={it.y} x2={it.x2} y2={it.y2} stroke={c} strokeWidth={3} strokeDasharray="10 7" />
          <circle cx={it.x} cy={it.y} r={17} fill={c} stroke={ring} strokeWidth={on ? 4 : 2} />
          <circle cx={it.x} cy={it.y} r={6} fill="#17222F" />
        </>
      );
    }
    const r = it.type === 'chime' ? 14 : 10;
    return (
      <>
        <circle cx={it.x} cy={it.y} r={hit} fill="transparent" />
        <path d={`M ${it.x} ${it.y - r} L ${it.x + r} ${it.y} L ${it.x} ${it.y + r} L ${it.x - r} ${it.y} Z`} fill={c} stroke={ring} strokeWidth={on ? 4 : 2} />
      </>
    );
  };

  const range = (label: string, value: number, min: number, max: number, set: (n: number) => void, shown = String(value), step = 1): ReactNode => (
    <label className="block">
      <span className="flex justify-between gap-2">
        <span>{label}</span>
        <span className="font-mono-tabular text-[#E7B962]">{shown}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))} className="mt-1 w-full accent-[#2B9D94]" />
    </label>
  );
  const check = (label: string, value: boolean, set: (v: boolean) => void, disabled = false): ReactNode => (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={value} disabled={disabled} onChange={(e) => set(e.target.checked)} className="h-4 w-4 accent-[#2B9D94]" />
      <span>{label}</span>
    </label>
  );
  const field = 'h-9 w-full rounded border border-white/15 bg-[#101822] px-2 text-xs text-[#F2ECE0]';
  const quiet = 'flex h-9 items-center justify-center gap-1.5 rounded border border-white/15 px-3 text-xs font-medium text-[#E5DAC5] hover:bg-white/10 disabled:opacity-40';
  const title2 = 'mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#E7B962]';

  return (
    <div ref={root} tabIndex={-1} onKeyDown={onKey} onKeyUp={(e) => e.stopPropagation()} className="fixed inset-0 z-40 flex flex-col bg-[#0F1721] text-xs text-[#C7D4E0] outline-none">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-[#C89A47]/25 bg-[#121C27] px-3 sm:px-5">
        <h2 className="font-display mr-auto truncate text-base font-semibold tracking-[0.1em] text-[#F2ECE0]">{t('edit.title')}</h2>
        <button type="button" onClick={undo} disabled={past.length === 0} aria-label={t('edit.undo')} title={t('edit.undo')} className={quiet}>
          <Undo2 className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => onPlay(draft)} disabled={noChime} className="flex h-9 items-center gap-1.5 rounded bg-[#2B9D94] px-4 text-sm font-semibold text-[#F4FFFD] hover:bg-[#35B2A8] disabled:opacity-40">
          <Play className="h-4 w-4 fill-current" />
          {t('edit.try')}
        </button>
        <button type="button" onClick={onClose} aria-label={t('stages.close')} className={quiet}>
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
        <nav aria-label={t('edit.add')} className="flex shrink-0 gap-1.5 overflow-x-auto p-2 md:w-40 md:flex-col md:overflow-y-auto md:border-r md:border-white/10 md:p-3">
          {ITEM_TYPES.map((type) => {
            const orphan = isPlate(type) && barriers.length === 0;
            return (
              <button
                key={type}
                type="button"
                disabled={orphan || count(type) >= MAX[type]}
                title={orphan ? t('edit.needBarrier') : undefined}
                onClick={() => add(type)}
                className="flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded border border-white/10 px-2.5 text-left hover:bg-white/10 disabled:opacity-35"
              >
                <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: COLOR[type] }} aria-hidden="true" />
                <span className="flex-1">{t(`item.${type}`)}</span>
                <Plus className="h-3 w-3 opacity-60" />
              </button>
            );
          })}
        </nav>

        <div className="flex min-w-0 flex-1 items-center justify-center p-1 md:p-3">
          <svg
            ref={svg}
            viewBox={`${-WORLD.HALF_W - EDGE} ${-WORLD.HALF_H - EDGE} ${2 * (WORLD.HALF_W + EDGE)} ${2 * (WORLD.HALF_H + EDGE)}`}
            className="max-h-full w-full select-none"
            style={{ touchAction: 'none' }}
            role="application"
            aria-label={t('edit.court')}
            onPointerDown={() => {
              setPick(null);
              root.current?.focus();
            }}
            onPointerMove={drag}
            onPointerUp={drop}
            onPointerCancel={drop}
          >
            <defs>
              <clipPath id="umbra-edit-court">
                <rect x={-WORLD.HALF_W} y={-WORLD.HALF_H} width={WORLD.WIDTH} height={WORLD.HEIGHT} />
              </clipPath>
            </defs>
            <rect x={-WORLD.HALF_W} y={-WORLD.HALF_H} width={WORLD.WIDTH} height={WORLD.HEIGHT} fill="#EFE5D2" stroke="#8A5A2B" strokeWidth={8} />
            <g clipPath="url(#umbra-edit-court)" pointerEvents="none">
              <g opacity={0.55} fill="#2A2536">
                {light.shadows.map((points, i) => (
                  <polygon key={i} points={points} />
                ))}
              </g>
              {light.beams.map((b) => (
                <line key={b.id} x1={b.x} y1={b.y} x2={b.end.x} y2={b.end.y} stroke="#FF9D4A" strokeOpacity={0.55} strokeWidth={b.w} />
              ))}
            </g>
            <rect x={-SUN_RX} y={-SUN_RY} width={2 * SUN_RX} height={2 * SUN_RY} fill="none" stroke="#C89A47" strokeOpacity={0.35} strokeWidth={2} pointerEvents="none" />

            <g onPointerDown={(e) => grab(e, 'move', 'gate', draft.gate)} className="cursor-grab">
              <circle cx={draft.gate.x} cy={draft.gate.y} r={28} fill="#1F7F78" stroke={pick === 'gate' ? '#75EBE0' : '#8A5A2B'} strokeWidth={5} />
              <text x={draft.gate.x} y={draft.gate.y + 5} textAnchor="middle" fontSize={14} fontWeight={700} fill="#F4FFFD" pointerEvents="none">
                {t('edit.gate')}
              </text>
            </g>
            {draft.items.map((it) => (
              <g key={it.id} onPointerDown={(e) => grab(e, 'move', it.id, it)} className="cursor-grab">
                {shape(it)}
              </g>
            ))}
            <g onPointerDown={(e) => grab(e, 'move', 'start', draft.start)} className="cursor-grab">
              <circle cx={draft.start.x} cy={draft.start.y} r={hit} fill="transparent" />
              <circle cx={draft.start.x} cy={draft.start.y} r={14} fill="#1E354D" stroke={pick === 'start' ? '#75EBE0' : '#F4FFFD'} strokeWidth={4} />
              <text x={draft.start.x} y={draft.start.y - 20} textAnchor="middle" fontSize={14} fontWeight={700} fill="#1E354D" stroke="#EFE5D2" strokeWidth={3} paintOrder="stroke" pointerEvents="none">
                {t('edit.start')}
              </text>
            </g>
            {selected && isBlock(selected.type) && handle('size', selected, selected.x + selected.w / 2, selected.y + selected.h / 2)}
            {selected?.type === 'sentinel' && handle('end', selected, selected.x2, selected.y2)}
            {selected?.type === 'mirror' && handle('aim', selected, selected.x + Math.cos((selected.angle * Math.PI) / 180) * 46, selected.y + Math.sin((selected.angle * Math.PI) / 180) * 46)}
            {selected?.type === 'plinth' && selected.rail === 'x' && handle('min', selected, selected.min, selected.y)}
            {selected?.type === 'plinth' && selected.rail === 'x' && handle('max', selected, selected.max, selected.y)}
            {selected?.type === 'plinth' && selected.rail === 'y' && handle('min', selected, selected.x, selected.min)}
            {selected?.type === 'plinth' && selected.rail === 'y' && handle('max', selected, selected.x, selected.max)}
            <g onPointerDown={(e) => grab(e, 'sun', null, sunAt)} className="cursor-grab">
              <circle cx={sunAt.x} cy={sunAt.y} r={hit + 6} fill="transparent" />
              <circle cx={sunAt.x} cy={sunAt.y} r={15} fill="#FFE9A8" stroke="#C89A47" strokeWidth={5} />
            </g>
          </svg>
        </div>

        <aside className="shrink-0 space-y-5 p-4 md:w-72 md:overflow-y-auto md:border-l md:border-white/10">
          <section>
            <h3 className={title2}>{t('edit.item')}</h3>
            <select
              aria-label={t('edit.item')}
              value={pick === null ? '' : String(pick)}
              onChange={(e) => setPick(e.target.value === '' ? null : e.target.value === 'start' || e.target.value === 'gate' ? e.target.value : Number(e.target.value))}
              className={field}
            >
              <option value="">{t('edit.none')}</option>
              <option value="start">{t('edit.start')}</option>
              <option value="gate">{t('edit.gate')}</option>
              {draft.items.map((it) => (
                <option key={it.id} value={it.id}>
                  {nameOf(it)}
                </option>
              ))}
            </select>
            {!selected && <p className="mt-2 leading-relaxed text-[#9EB2C4]">{t('edit.help')}</p>}
            {selected && (
              <div className="mt-3 space-y-3">
                {isBlock(selected.type) && range(t('edit.width'), selected.w, SIZE.min, SIZE.max, (w) => edit(selected.id, { w }, 'w'))}
                {isBlock(selected.type) && range(t('edit.depth'), selected.h, SIZE.min, SIZE.max, (h) => edit(selected.id, { h }, 'h'))}
                {selected.type === 'plinth' && (
                  <label className="block">
                    <span>{t('edit.rail')}</span>
                    <select
                      value={selected.rail}
                      onChange={(e) => {
                        const rail = e.target.value as Rail;
                        const at = rail === 'y' ? selected.y : selected.x;
                        edit(selected.id, { rail, min: at - 80, max: at + 80 }, 'rail');
                      }}
                      className={`${field} mt-1`}
                    >
                      <option value="x">{t('rail.x')}</option>
                      <option value="y">{t('rail.y')}</option>
                      <option value="free">{t('rail.free')}</option>
                    </select>
                  </label>
                )}
                {selected.type === 'barrier' &&
                  (draft.items.some((i) => isPlate(i.type) && i.target === selected.id) ? (
                    <p className="leading-relaxed text-[#9EB2C4]">{t('edit.byPlates')}</p>
                  ) : (
                    check(t('edit.startsOpen'), selected.open, (open) => edit(selected.id, { open }, 'open'))
                  ))}
                {isPlate(selected.type) && (
                  <label className="block">
                    <span>{t('edit.opens')}</span>
                    <select value={selected.target} onChange={(e) => edit(selected.id, { target: Number(e.target.value) }, 'target')} className={`${field} mt-1`}>
                      {barriers.map((b) => (
                        <option key={b.id} value={b.id}>
                          {nameOf(b)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {selected.type === 'mirror' && range(t('edit.aim'), selected.angle, 0, 359, (angle) => edit(selected.id, { angle }, 'angle'), `${selected.angle}°`)}
                {selected.type === 'mirror' &&
                  check(t('edit.turnable'), selected.turnable, (turnable) => edit(selected.id, { turnable }, 'turnable'), !selected.turnable && draft.items.filter((i) => i.turnable).length >= MAX_TURNABLE)}
                {selected.type === 'sentinel' && (
                  <button type="button" onClick={() => edit(selected.id, selected.x === selected.x2 && selected.y === selected.y2 ? { x2: selected.x + (selected.x > 0 ? -120 : 120) } : { x2: selected.x, y2: selected.y }, 'walk')} className={`${quiet} w-full`}>
                    {t(selected.x === selected.x2 && selected.y === selected.y2 ? 'edit.walk' : 'edit.stay')}
                  </button>
                )}
                <div className="flex gap-2">
                  <button type="button" onClick={() => add(selected.type, selected)} disabled={count(selected.type) >= MAX[selected.type]} className={`${quiet} flex-1`}>
                    <Copy className="h-3.5 w-3.5" />
                    {t('edit.duplicate')}
                  </button>
                  <button type="button" onClick={() => remove(selected.id)} className={`${quiet} flex-1`}>
                    <Trash2 className="h-3.5 w-3.5" />
                    {t('edit.delete')}
                  </button>
                </div>
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h3 className={title2}>{t('edit.courtSettings')}</h3>
            <input aria-label={t('edit.name')} placeholder={t('edit.name')} maxLength={MAX_TITLE} value={draft.title} onChange={(e) => change({ ...draft, title: cleanTitle(e.target.value) }, 'title')} className={field} />
            {range(t('edit.sun'), draft.sun, 0, 359, (sun) => change({ ...draft, sun }, 'sun'), `${draft.sun}°`)}
            {range(t('edit.turns'), draft.turns, 0, MAX_TURNS, (turns) => change({ ...draft, turns }, 'turns'), draft.turns === 0 ? t('edit.noLimit') : String(draft.turns))}
            <select
              aria-label={t('edit.from')}
              value=""
              onChange={(e) => {
                const l = LEVELS.find((x) => String(x.id) === e.target.value);
                load(l ? fromLevel(l, t(l.title as TextKey)) : emptyDraft());
              }}
              className={field}
            >
              <option value="" disabled>
                {t('edit.from')}
              </option>
              <option value="0">{t('edit.empty')}</option>
              {LEVELS.map((l) => (
                <option key={l.id} value={l.id}>{`${l.roman}. ${t(l.title as TextKey)}`}</option>
              ))}
            </select>
          </section>

          <section>
            <h3 className={title2}>{t('edit.verify')}</h3>
            <button type="button" onClick={verify} disabled={noChime || verdict === 'busy'} className={`${quiet} w-full`}>
              {t(verdict === 'busy' ? 'verify.busy' : 'verify.go')}
            </button>
            <div role="status" className="mt-2 space-y-1 leading-relaxed">
              {verdict === 'silent' && <p>{t('verify.silent')}</p>}
              {verdict !== null && typeof verdict === 'object' && verdictLines(verdict).map((line) => <p key={line}>{line}</p>)}
            </div>
          </section>

          <section>
            <h3 className={title2}>{t('edit.share')}</h3>
            {noChime ? (
              <p className="text-[#F2C15A]">{t('edit.noChime')}</p>
            ) : (
              <div className="flex gap-2">
                <input ref={link} readOnly aria-label={t('edit.link')} value={url} onFocus={(e) => e.target.select()} className={field} />
                <button type="button" onClick={copy} aria-label={t('edit.copy')} title={t('edit.copy')} className={quiet}>
                  {copied ? <Check className="h-4 w-4 text-[#75EBE0]" /> : <Copy className="h-4 w-4" />}
                </button>
              </div>
            )}
            <p className="mt-2 leading-relaxed text-[#9EB2C4]">{t('edit.shareNote')}</p>
            <div className="mt-3 flex gap-2">
              <input
                aria-label={t('edit.paste')}
                placeholder={t('edit.paste')}
                value={paste}
                onChange={(e) => {
                  setPaste(e.target.value);
                  setBadPaste(false);
                }}
                className={field}
              />
              <button type="button" onClick={open} disabled={paste.trim() === ''} className={quiet}>
                {t('edit.open')}
              </button>
            </div>
            {badPaste && (
              <p role="alert" className="mt-2 text-[#FF8A65]">
                {t('shared.broken')}
              </p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
