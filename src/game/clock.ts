import { LogEntry, Recording, TICK_HZ, UmbraSim } from './sim';

const TICK_MS = 1000 / TICK_HZ;
/** Une image plus longue que ça (onglet masqué, gros à-coup) ralentit la partie au lieu de la faire sauter. */
const MAX_CATCH_UP_MS = 100;

/**
 * Fait avancer une partie au rythme de l'écran, à pas fixes. Chaque entrée porte l'heure où elle a eu
 * lieu et s'applique au pas de cette heure-là, pas à l'image suivante : 30, 60 ou 165 images par seconde
 * donnent la même partie. Le retard entre l'affichage et le dernier pas se comble par interpolation (`alpha`).
 */
export class SimClock {
  public readonly sim: UmbraSim;
  private next: number;
  private pending: Array<{ at: number; kind: number; a: number; b: number }> = [];
  private log: LogEntry[] = [];

  constructor(sim: UmbraSim, now: number) {
    this.sim = sim;
    this.next = now;
  }

  /** Une entrée survenue à l'instant `at` (même horloge que `advance`). */
  public push(at: number, kind: number, a = 0, b = 0): void {
    this.pending.push({ at, kind, a: Math.round(a) || 0, b: Math.round(b) || 0 });
  }

  /** Joue tous les pas dus à l'instant `now`. Rend la part (0…1) du pas en cours, pour l'affichage. */
  public advance(now: number, beforeStep?: () => void): number {
    if (now - this.next > MAX_CATCH_UP_MS) this.next = now - MAX_CATCH_UP_MS;
    while (this.next <= now && this.sim.status === 'running') {
      while (this.pending.length > 0 && this.pending[0].at <= this.next) {
        const { kind, a, b } = this.pending.shift()!;
        this.log.push(b ? [this.sim.tick, kind, a, b] : a ? [this.sim.tick, kind, a] : [this.sim.tick, kind]);
        this.sim.input(kind, a, b);
      }
      beforeStep?.();
      this.sim.step();
      this.next += TICK_MS;
    }
    return Math.max(0, Math.min(1, 1 - (this.next - now) / TICK_MS));
  }

  /** Total des entrées de ce type demandées mais pas encore jouées. */
  public pendingSum(kind: number): number {
    return this.pending.reduce((sum, e) => (e.kind === kind ? sum + e.a : sum), 0);
  }

  /** Reprise après une pause : le temps passé ne compte pas. */
  public resume(now: number): void {
    this.next = now;
  }

  public recording(): Recording {
    return { ticks: this.sim.tick, log: this.log.slice() };
  }
}
