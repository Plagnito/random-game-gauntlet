import { Recording, UmbraSim } from './sim';
import { GameMode, LevelDef, Vec2 } from './types';

/** Une partie passée à rejouer à côté de la partie en cours. */
export interface GhostTrack {
  /** pseudo de la personne qui court, ou null pour son propre meilleur essai */
  name: string | null;
  seconds: number;
  recording: Recording;
}

/**
 * Le fantôme a sa propre simulation : il ne touche ni les objets, ni les ombres, ni la partie en cours. Il
 * avance au même pas qu'elle, donc une pause l'arrête aussi. Il a tourné SON soleil : on peut le voir
 * marcher là où il fait soleil chez soi.
 */
export class GhostRun {
  private sim: UmbraSim;
  private next = 0;
  private was: Vec2;
  private readonly rec: Recording;

  constructor(level: LevelDef, rec: Recording, mode: GameMode) {
    this.sim = new UmbraSim(level, mode);
    this.rec = rec;
    this.was = { x: this.sim.player.x, y: this.sim.player.y };
  }

  /** Sa place au pas `tick`, `blend` (0…1) entre le pas d'avant et celui-là. Null une fois arrivé. */
  public at(tick: number, blend = 1): Vec2 | null {
    const { sim, rec } = this;
    while (sim.tick < tick && sim.status === 'running' && sim.tick < rec.ticks) {
      for (; this.next < rec.log.length && rec.log[this.next][0] <= sim.tick; this.next++) {
        const e = rec.log[this.next];
        sim.input(e[1], e[2], e[3]);
      }
      this.was = { x: sim.player.x, y: sim.player.y };
      sim.step();
      sim.events.length = 0;
    }
    if (sim.status !== 'running' || sim.tick >= rec.ticks) return null;
    const { x, y } = sim.player;
    return { x: this.was.x + (x - this.was.x) * blend, y: this.was.y + (y - this.was.y) * blend };
  }
}
