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
 * Normalizes user-entered seeds (trim, uppercase, collapse whitespace)
 * so manual replay is forgiving yet strictly deterministic.
 */
export function normalizeSeed(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 24) : 'ARCH-7K4M-9P2Q';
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
  return `ARCH-${pick()}${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}${pick()}`;
}

/**
 * Computes a deterministic Daily Courtyard seed purely from the local calendar date.
 * Same day yields the same courtyard everywhere — zero backend or storage required.
 */
export function getDailySeed(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const tag = `${y}${m}${d}`;
  let state = hashSeed(`UMBRA-DAILY::${tag}`);
  const pick = () => {
    state = (Math.imul(state ^ (state >>> 15), 0x85ebca6b) + 0x9e3779b9) >>> 0;
    return ALPHABET[state % ALPHABET.length];
  };
  return `DAY-${tag.slice(2)}-${pick()}${pick()}${pick()}${pick()}`;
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
