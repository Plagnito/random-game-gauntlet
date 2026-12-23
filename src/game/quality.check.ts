import { QualityGovernor } from './renderFx';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`QUALITY CHECK FAILED: ${msg}`);
}
/** Fait défiler `seconds` secondes d'images ; `cost(tier)` donne la durée d'une image à ce niveau. */
function run(g: QualityGovernor, seconds: number, cost: (tier: number) => number): void {
  for (let t = 0; t < seconds * 1000; ) {
    const ms = cost(g.tier);
    g.frame(ms);
    t += ms;
  }
}

const fast = new QualityGovernor('auto', 2);
run(fast, 20, () => 1000 / 60);
assert(fast.tier === 2, 'à 60 images par seconde, rien ne baisse');

const medium = new QualityGovernor('auto', 2);
run(medium, 20, (tier) => (tier === 2 ? 40 : 15));
assert(medium.tier === 1, 'un cran suffit : on ne descend pas plus bas');

const slow = new QualityGovernor('auto', 2);
run(slow, 30, (tier) => [18, 45, 70][tier]);
assert(slow.tier === 0, 'machine lente : le niveau le plus léger');

const capped = new QualityGovernor('auto', 2);
run(capped, 30, () => 1000 / 30);
assert(capped.tier === 2, 'cadence limitée ailleurs (économie d’énergie) : la belle image revient, et reste');

const hidden = new QualityGovernor('auto', 2);
for (let i = 0; i < 20; i++) hidden.frame(1000);
assert(hidden.tier === 2, 'un onglet masqué ne compte pas');

const blip = new QualityGovernor('auto', 2);
for (let i = 0; i < 10; i++) {
  run(blip, 1.6, () => 60);
  run(blip, 3, () => 16);
}
assert(blip.tier === 2, 'un à-coup passager ne compte pas');

const forced = new QualityGovernor('high', 2);
run(forced, 20, () => 80);
assert(forced.tier === 2, 'le choix du joueur est respecté');
assert(forced.setChoice('low') === 0 && forced.setChoice('auto') === 2, 'changer de choix prend effet aussitôt');

console.log('Qualité automatique : tous les contrôles passent.');
