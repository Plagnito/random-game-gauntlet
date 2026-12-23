import assert from 'node:assert/strict';
import { LEVELS } from '../game/levels';
import { blank, Draft, emptyDraft, fromLevel, toLevel } from './format';
import { verifyLevel } from './verify';

/** Le verdict de l'éditeur sur des cours dont on connaît la réponse. */
const of = (d: Draft) => verifyLevel(toLevel(d));
const base = emptyDraft();
assert.equal(of(base).still, 'yes', 'cour ouverte : finie sans tourner');
const wall = { ...blank(3, 'wall', 200, 20), w: 30, h: 500 };
assert.equal(of({ ...base, items: [...base.items, wall, { ...wall, id: 4, y: -20 }] }).finish, 'impossible', 'porte derrière un mur plein');

const first = of(fromLevel(LEVELS[0], 'I'));
assert.ok(first.finish === 'played' && first.still === 'no' && first.degrees === 28 && first.turns === 1, `niveau I : ${JSON.stringify(first)}`);
// La même cour, soleil limité : une rotation suffit, le verdict tient compte de la limite.
assert.equal(of({ ...fromLevel(LEVELS[0], 'I'), turns: 1 }).finish, 'played', 'une rotation permise');
for (const l of LEVELS) {
  const v = of(fromLevel(l, l.roman));
  assert.ok(v.finish === 'played' || v.finish === 'path', `niveau ${l.roman} : ${JSON.stringify(v)}`);
}
console.log('Vérification : 13 cours, verdicts attendus.');
