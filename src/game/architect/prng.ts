const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // readable Crockford-style (no 0/O/1/I ambiguity)

/**
 * FNV-1a 32-bit hash with Murmur3-style avalanche finalizer.
 * Converts any arbitrary seed string into a uniformly distributed uint32.
 */
export function hashSeed(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // Avalanche mix
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Version du générateur, écrite en tête de chaque graine : changer le générateur change les cours, et une
 * ancienne graine ne doit pas en donner une autre sans prévenir. À augmenter à chaque changement de tracé.
 */
export const GENERATOR_VERSION = 2;
const PREFIX = `U${GENERATOR_VERSION}-`;

/** Graine d'une autre version du générateur : sa cour ne peut plus être retrouvée. */
export class SeedVersionError extends Error {
  constructor(public readonly seed: string) {
    super(`Seed ${seed} belongs to another generator version`);
  }
}

/**
 * Normalizes user-entered seeds (trim, uppercase, collapse whitespace)
 * so manual replay is forgiving yet strictly deterministic.
 */
export function normalizeSeed(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 27);
  if (cleaned.length === 0) return `${PREFIX}ARCH-7K4M-9P2Q`;
  if (cleaned.startsWith(PREFIX)) return cleaned;
  // La première version n'écrivait pas de numéro : on la reconnaît à la forme de ses graines.
  if (/^U\d+-/.test(cleaned) || /^(ARCH-[A-Z0-9]{4}-[A-Z0-9]{4}|DAY-\d{6}-[A-Z0-9]{4})$/.test(cleaned)) {
    throw new SeedVersionError(cleaned);
  }
  return PREFIX + cleaned.slice(0, 24);
}

/**
 * Generates a fresh readable canonical seed using an incrementing local counter
 * mixed with high-resolution clock entropy (never uses global Math.random()).
 */
let seedCounter = 1;
export function createFreshSeed(salt = ''): string {
  const t = typeof performance !== 'undefined' ? Math.floor(performance.now() * 1000) : 0;
  const now = Date.now();
  const raw = `${now}:${t}:${seedCounter++}:${salt}`;
  let state = hashSeed(raw);
  const pick = () => {
    state = (Math.imul(state ^ (state >>> 15), 0x85ebca6b) + 0x9e3779b9) >>> 0;
    return ALPHABET[state % ALPHABET.length];
  };
  return `${PREFIX}ARCH-${pick()}${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}${pick()}`;
}

/** Le jour du calendrier à Paris, « 2026-12-23 » : le même pour tout le monde, où qu'on soit. */
export function parisDay(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const of = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${of('year')}-${of('month')}-${of('day')}`;
}

/** La graine du niveau du jour, la même partout ce jour-là. Prend un jour « AAAA-MM-JJ ». */
export function getDailySeed(day = parisDay()): string {
  const tag = day.replace(/-/g, '');
  let state = hashSeed(`UMBRA-DAILY::${tag}`);
  const pick = () => {
    state = (Math.imul(state ^ (state >>> 15), 0x85ebca6b) + 0x9e3779b9) >>> 0;
    return ALPHABET[state % ALPHABET.length];
  };
  return `${PREFIX}DAY-${tag.slice(2)}-${pick()}${pick()}${pick()}${pick()}`;
}

/**
 * Deterministic Mulberry32 PRNG with explicit derived sub-streams.
 */
export class SeededRng {
  private state: number;
  public readonly seedKey: string;

  constructor(seedKey: string) {
    this.seedKey = seedKey;
    this.state = hashSeed(seedKey) || 0x9e3779b9;
  }

  public next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  public int(minInclusive: number, maxInclusive: number): number {
    return minInclusive + Math.floor(this.next() * (maxInclusive - minInclusive + 1));
  }

  public range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  public chance(probability: number): boolean {
    return this.next() < probability;
  }

  public pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }

  public shuffle<T>(items: T[]): T[] {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  public derive(label: string): SeededRng {
    return new SeededRng(`${this.seedKey}::${label}`);
  }
}
