import { normalizeAngle } from '../game/geometry';
import { LevelDef, RectObstacle, WORLD } from '../game/types';

/**
 * Une cour en construction, et son écriture dans un lien (`#cour=…`). Un lien reçu est une donnée hostile :
 * rien n'est construit tant que la version, la taille, le nombre d'éléments, les types et les bornes ne sont
 * pas vérifiés, et une seule valeur de travers refuse tout. Le titre n'est jamais qu'un texte affiché.
 */
export const ITEM_TYPES = ['pillar', 'wall', 'plinth', 'barrier', 'sun', 'shade', 'mirror', 'sentinel', 'chime', 'star'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
export type Rail = 'free' | 'x' | 'y';
const RAILS: readonly Rail[] = ['free', 'x', 'y'];

export interface Item {
  id: number;
  type: ItemType;
  x: number;
  y: number;
  /** blocs */
  w: number;
  h: number;
  /** socle : son rail et ses bornes */
  rail: Rail;
  min: number;
  max: number;
  /** barrière sans dalle : ouverte au départ */
  open: boolean;
  /** dalle : la barrière qu'elle commande (son `id`) */
  target: number;
  /** miroir : direction du rayon en degrés, et s'il se tourne */
  angle: number;
  turnable: boolean;
  /** sentinelle : l'autre bout de sa ronde (sur place si c'est le même point) */
  x2: number;
  y2: number;
}

export interface Draft {
  title: string;
  /** d'où vient le soleil, en degrés : 0 à droite, 90 en bas */
  sun: number;
  /** nombre de rotations de 30° permises ; 0 : sans limite */
  turns: number;
  start: { x: number; y: number };
  gate: { x: number; y: number };
  items: Item[];
}

export const MAX: Record<ItemType, number> = { pillar: 16, wall: 16, plinth: 3, barrier: 6, sun: 5, shade: 5, mirror: 6, sentinel: 6, chime: 5, star: 5 };
/** Chaque miroir qui se tourne multiplie les cas à vérifier. */
export const MAX_TURNABLE = 4;
export const MAX_TURNS = 48;
export const MAX_TITLE = 40;
export const SIZE = { min: 16, max: 500 } as const;
const MAX_CODE = 4000;
const PREFIX = '#cour=';
const VERSION = 1;

const MARGIN: Partial<Record<ItemType, number>> = { mirror: 20, sentinel: 20, sun: 24, shade: 24, chime: 14, star: 14 };
const START_MARGIN = 13;
const GATE_MARGIN = 28;

export const isBlock = (t: ItemType): boolean => t === 'pillar' || t === 'wall' || t === 'plinth' || t === 'barrier';
export const isPlate = (t: ItemType): boolean => t === 'sun' || t === 'shade';

export const blank = (id: number, type: ItemType, x: number, y: number): Item => ({
  id,
  type,
  x,
  y,
  w: type === 'wall' ? 120 : type === 'barrier' ? 24 : 54,
  h: type === 'wall' ? 32 : type === 'barrier' ? 96 : 54,
  rail: 'x',
  min: x,
  max: x,
  open: false,
  target: 0,
  angle: 0,
  turnable: false,
  x2: x,
  y2: y,
});

export const emptyDraft = (): Draft => ({
  title: '',
  sun: 180,
  turns: 0,
  start: { x: -300, y: 0 },
  gate: { x: 340, y: 0 },
  items: [blank(1, 'pillar', -370, 0), blank(2, 'chime', 0, 0)],
});

const clampTo = (v: number, lim: number): number => Math.max(-lim, Math.min(lim, Math.round(v)));

/** Ramène un élément dans la cour, valeurs entières : tout ce que l'éditeur produit s'écrit dans un lien. */
export function fit(it: Item): Item {
  const w = Math.max(SIZE.min, Math.min(SIZE.max, Math.round(it.w)));
  const h = Math.max(SIZE.min, Math.min(SIZE.max, Math.round(it.h)));
  const mx = isBlock(it.type) ? Math.ceil(w / 2) : (MARGIN[it.type] ?? 0);
  const my = isBlock(it.type) ? Math.ceil(h / 2) : (MARGIN[it.type] ?? 0);
  const limX = WORLD.HALF_W - mx;
  const limY = WORLD.HALF_H - my;
  const x = clampTo(it.x, limX);
  const y = clampTo(it.y, limY);
  const out = { ...it, w, h, x, y, x2: clampTo(it.x2, limX), y2: clampTo(it.y2, limY), angle: ((Math.round(it.angle) % 360) + 360) % 360 };
  if (it.type === 'plinth') {
    const lim = it.rail === 'y' ? limY : limX;
    const at = it.rail === 'y' ? y : x;
    out.min = Math.min(at, clampTo(it.min, lim));
    out.max = Math.max(at, clampTo(it.max, lim));
  }
  return out;
}

export const fitStart = (p: { x: number; y: number }): { x: number; y: number } => ({ x: clampTo(p.x, WORLD.HALF_W - START_MARGIN), y: clampTo(p.y, WORLD.HALF_H - START_MARGIN) });
export const fitGate = (p: { x: number; y: number }): { x: number; y: number } => ({ x: clampTo(p.x, WORLD.HALF_W - GATE_MARGIN), y: clampTo(p.y, WORLD.HALF_H - GATE_MARGIN) });

/** Retire ce qui ne s'affiche pas ou inverse le sens de lecture, et coupe. */
export function cleanTitle(s: string): string {
  return [...s.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ')].slice(0, MAX_TITLE).join('');
}

// ---- Vers une cour jouable ----

const HEIGHT = { pillar: 44, wall: 40, plinth: 36, barrier: 48 } as const;
const STOP = 50;

/** Les arrêts d'un socle pour le solveur : tous les 50 depuis sa place, plus les deux bouts. */
function stopsOf(at: number, min: number, max: number): number[] {
  const out = new Set([min, at, max]);
  for (let v = at - STOP; v > min; v -= STOP) out.add(v);
  for (let v = at + STOP; v < max; v += STOP) out.add(v);
  return [...out].sort((a, b) => a - b);
}

export function toLevel(d: Draft): LevelDef {
  const rad = (deg: number): number => normalizeAngle((deg * Math.PI) / 180);
  const of = (...types: ItemType[]): Item[] => d.items.filter((i) => types.includes(i.type));
  const obstacles = of('pillar', 'wall', 'plinth', 'barrier').map((i): RectObstacle => {
    const kind = i.type as RectObstacle['kind'];
    const at = i.rail === 'y' ? i.y : i.x;
    return {
      id: `b${i.id}`,
      x: i.x,
      y: i.y,
      w: i.w,
      h: i.h,
      height: HEIGHT[kind],
      kind,
      ...(kind === 'plinth' ? { movable: true, ...(i.rail === 'free' ? {} : { track: { axis: i.rail, min: i.min, max: i.max, stops: stopsOf(at, i.min, i.max) } }) } : {}),
      ...(kind === 'barrier' ? { startsOpen: i.open } : {}),
    };
  });
  // Temps visé : la distance de carillon en carillon jusqu'à la porte, avec de quoi réfléchir.
  let at = d.start;
  let way = 0;
  const left = of('chime').slice();
  while (left.length > 0) {
    left.sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y));
    const c = left.shift()!;
    way += Math.hypot(c.x - at.x, c.y - at.y);
    at = c;
  }
  way += Math.hypot(d.gate.x - at.x, d.gate.y - at.y);
  return {
    id: 0,
    roman: '',
    title: d.title,
    subtitle: '',
    startSunAngle: rad(d.sun),
    allowSunRotate: true,
    parTime: Math.round(8 + way / 90),
    parTurns: 6,
    playerStart: { ...d.start },
    gate: { ...d.gate },
    obstacles,
    mirrors: of('mirror').map((i) => ({ id: `m${i.id}`, x: i.x, y: i.y, beamAngle: rad(i.angle), width: 36, rotatable: i.turnable, rotationStep: Math.PI / 2 })),
    sentinels: of('sentinel').map((i) => {
      const still = i.x === i.x2 && i.y === i.y2;
      return { id: `s${i.id}`, x: i.x, y: i.y, speed: 88, sightRange: 280, stationary: still, ...(still ? {} : { patrol: [{ x: i.x, y: i.y }, { x: i.x2, y: i.y2 }] }) };
    }),
    collectibles: of('chime', 'star').map((i) => ({ id: `c${i.id}`, x: i.x, y: i.y, kind: i.type as 'chime' | 'star' })),
    plates: of('sun', 'shade').map((i) => ({ id: `p${i.id}`, x: i.x, y: i.y, radius: 24, kind: i.type === 'sun' ? 'sun_plate' : 'shade_plate', targetBarrierId: `b${i.target}` })),
    ...(d.turns > 0 ? { sunTurnBudget: d.turns } : {}),
    hints: [],
  };
}

/** Une cour existante (niveau du jeu, cour de l'architecte) comme point de départ. */
export function fromLevel(l: LevelDef, title: string): Draft {
  const deg = (r: number): number => ((Math.round((r * 180) / Math.PI) % 360) + 360) % 360;
  let id = 0;
  const items: Item[] = [];
  const barrierIds = new Map<string, number>();
  const add = (type: ItemType, x: number, y: number, rest: Partial<Item> = {}): number => {
    const it = fit({ ...blank(++id, type, x, y), ...rest });
    items.push(it);
    return it.id;
  };
  for (const o of l.obstacles) {
    const type: ItemType = o.kind === 'plinth' && !o.movable ? 'pillar' : o.kind;
    const n = add(type, o.x, o.y, { w: o.w, h: o.h, open: Boolean(o.startsOpen), rail: o.track?.axis ?? 'free', min: o.track?.min ?? o.x, max: o.track?.max ?? o.x });
    if (type === 'barrier') barrierIds.set(o.id, n);
  }
  for (const p of l.plates ?? []) {
    const target = barrierIds.get(p.targetBarrierId);
    if (target) add(p.kind === 'sun_plate' ? 'sun' : 'shade', p.x, p.y, { target });
  }
  for (const m of l.mirrors) add('mirror', m.x, m.y, { angle: deg(m.beamAngle), turnable: Boolean(m.rotatable) });
  for (const s of l.sentinels) {
    const [a, b] = s.patrol && s.patrol.length > 1 ? s.patrol : [s, s];
    add('sentinel', a.x, a.y, { x2: b.x, y2: b.y });
  }
  for (const c of l.collectibles) add(c.kind, c.x, c.y);
  return { title: cleanTitle(title), sun: deg(l.startSunAngle), turns: l.sunTurnBudget ?? 0, start: fitStart(l.playerStart), gate: fitGate(l.gate), items };
}

// ---- Lien ----

/** Les colonnes propres à chaque type, après le type et la place. */
function columns(it: Item, index: Map<number, number>): number[] {
  switch (it.type) {
    case 'pillar':
    case 'wall':
      return [it.w, it.h];
    case 'plinth':
      return it.rail === 'free' ? [it.w, it.h, 0, 0, 0] : [it.w, it.h, RAILS.indexOf(it.rail), it.min, it.max];
    case 'barrier':
      return [it.w, it.h, it.open ? 1 : 0];
    case 'sun':
    case 'shade':
      return [index.get(it.target) ?? -1];
    case 'mirror':
      return [it.angle, it.turnable ? 1 : 0];
    case 'sentinel':
      return [it.x2, it.y2];
    default:
      return [];
  }
}

export function encodeDraft(d: Draft): string {
  const index = new Map(d.items.map((it, i) => [it.id, i]));
  const rows = d.items.map((it) => [ITEM_TYPES.indexOf(it.type), it.x, it.y, ...columns(it, index)]);
  const json = JSON.stringify([VERSION, cleanTitle(d.title).trim(), d.sun, d.turns, d.start.x, d.start.y, d.gate.x, d.gate.y, rows]);
  let bin = '';
  for (const b of new TextEncoder().encode(json)) bin += String.fromCharCode(b);
  return PREFIX + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const isCourtLink = (s: string): boolean => s.includes(PREFIX);

/** Lit un lien ou son ancre. Null dès que quoi que ce soit n'est pas exactement comme prévu. */
export function decodeDraft(link: string): Draft | null {
  const at = link.indexOf(PREFIX);
  if (at < 0) return null;
  const code = link.slice(at + PREFIX.length).trim();
  if (code.length === 0 || code.length > MAX_CODE || !/^[\w-]+$/.test(code)) return null;
  let data: unknown;
  try {
    const bin = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
  const int = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
  if (!Array.isArray(data) || data.length !== 9 || data[0] !== VERSION) return null;
  const [, title, sun, turns, sx, sy, gx, gy, rows] = data as unknown[];
  if (typeof title !== 'string' || title.length > MAX_TITLE * 2 || !int(sun, 0, 359) || !int(turns, 0, MAX_TURNS)) return null;
  const within = (x: unknown, y: unknown, mx: number, my = mx): boolean => int(x, mx - WORLD.HALF_W, WORLD.HALF_W - mx) && int(y, my - WORLD.HALF_H, WORLD.HALF_H - my);
  if (!within(sx, sy, START_MARGIN) || !within(gx, gy, GATE_MARGIN)) return null;
  if (!Array.isArray(rows) || rows.length > Object.values(MAX).reduce((a, b) => a + b, 0)) return null;

  const items: Item[] = [];
  const count = new Map<ItemType, number>();
  const length: Record<ItemType, number> = { pillar: 5, wall: 5, plinth: 8, barrier: 6, sun: 4, shade: 4, mirror: 5, sentinel: 5, chime: 3, star: 3 };
  for (const [i, row] of rows.entries()) {
    if (!Array.isArray(row) || !int(row[0], 0, ITEM_TYPES.length - 1)) return null;
    const type = ITEM_TYPES[row[0]];
    if (row.length !== length[type] || !row.every((v) => int(v, -500, 500))) return null;
    const n = (count.get(type) ?? 0) + 1;
    if (n > MAX[type]) return null;
    count.set(type, n);
    const [, x, y, a, b, c, e, f] = row as number[];
    const it = blank(i + 1, type, x, y);
    if (isBlock(type)) {
      if (!int(a, SIZE.min, SIZE.max) || !int(b, SIZE.min, SIZE.max) || !within(x, y, Math.ceil(a / 2), Math.ceil(b / 2))) return null;
      it.w = a;
      it.h = b;
      if (type === 'plinth') {
        if (!int(c, 0, 2)) return null;
        it.rail = RAILS[c];
        if (it.rail === 'free') {
          if (e !== 0 || f !== 0) return null;
        } else {
          const lim = it.rail === 'x' ? WORLD.HALF_W - Math.ceil(a / 2) : WORLD.HALF_H - Math.ceil(b / 2);
          const here = it.rail === 'x' ? x : y;
          if (!int(e, -lim, here) || !int(f, here, lim)) return null;
          it.min = e;
          it.max = f;
        }
      } else if (type === 'barrier') {
        if (!int(c, 0, 1)) return null;
        it.open = c === 1;
      }
    } else {
      const m = MARGIN[type] ?? 0;
      if (!within(x, y, m)) return null;
      if (isPlate(type)) {
        const to: unknown = rows[a];
        if (!Array.isArray(to) || to[0] !== ITEM_TYPES.indexOf('barrier')) return null;
        it.target = a + 1;
      } else if (type === 'mirror') {
        if (!int(a, 0, 359) || !int(b, 0, 1)) return null;
        it.angle = a;
        it.turnable = b === 1;
      } else if (type === 'sentinel') {
        if (!within(a, b, m)) return null;
        it.x2 = a;
        it.y2 = b;
      }
    }
    items.push(it);
  }
  if (!count.get('chime') || items.filter((i) => i.turnable).length > MAX_TURNABLE) return null;
  return { title: cleanTitle(title).trim(), sun, turns, start: { x: sx as number, y: sy as number }, gate: { x: gx as number, y: gy as number }, items };
}
