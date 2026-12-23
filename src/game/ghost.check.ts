import assert from 'node:assert/strict';
import { GhostRun } from './ghost';
import { LEVELS } from './levels';
import { IN, LogEntry, Recording, UmbraSim } from './sim';

/** Le fantôme suit la partie enregistrée au pas près, et n'a aucun effet sur la partie en cours. */
let checks = 0;
const ok = (c: boolean, label: string): void => {
  assert.ok(c, label);
  checks++;
};

for (const level of LEVELS) {
  // Une partie quelconque : un trajet en zigzag, soleil tourné, élan.
  const log: LogEntry[] = [[0, IN.SUN, 900], [5, IN.MOVE, 100, 30], [40, IN.DASH], [60, IN.MOVE, -40, 100], [100, IN.ROTATE, 1], [130, IN.ROTATE], [150, IN.MOVE, 80, -60]];
  const sim = new UmbraSim(level, 'STANDARD');
  const places: Array<{ x: number; y: number }> = [{ x: sim.player.x, y: sim.player.y }];
  let i = 0;
  while (sim.tick < 400 && sim.status === 'running') {
    for (; i < log.length && log[i][0] <= sim.tick; i++) sim.input(log[i][1], log[i][2], log[i][3]);
    sim.step();
    places.push({ x: sim.player.x, y: sim.player.y });
  }
  const rec: Recording = { ticks: sim.tick, log };
  const ghost = new GhostRun(level, rec, 'STANDARD');
  for (let t = 0; t < rec.ticks; t++) {
    const p = ghost.at(t);
    ok(p !== null && p.x === places[t].x && p.y === places[t].y, `niveau ${level.id}, pas ${t} : même place que la partie`);
  }
  ok(ghost.at(rec.ticks) === null && ghost.at(rec.ticks + 500) === null, `niveau ${level.id} : disparaît à la fin`);

  // Cadence irrégulière, plusieurs pas par image.
  const saute = new GhostRun(level, rec, 'STANDARD');
  for (const t of [0, 3, 3, 11, 47, 48, 90]) {
    if (t >= rec.ticks) break;
    const p = saute.at(t);
    ok(p !== null && p.x === places[t].x, `niveau ${level.id} : pas ${t} atteint par sauts`);
  }
  const demi = new GhostRun(level, rec, 'STANDARD').at(30, 0.5)!;
  ok(Math.abs(demi.x - (places[29].x + places[30].x) / 2) < 1e-9, `niveau ${level.id} : entre deux pas`);
}
console.log(`Fantôme : ${checks} contrôles réussis.`);
