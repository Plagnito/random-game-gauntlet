import { LEVELS } from './levels';
import { defaultSaveData, readSave, totalPoints } from './storage';

let count = 0;
function assert(cond: boolean, msg: string): void {
  count++;
  if (!cond) throw new Error(`STORAGE CHECK FAILED: ${msg}`);
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

for (const raw of [null, undefined, 'x', 4, [], { records: [] }, { records: { 1: 'x' }, lastStage: 5, volume: 'fort' }]) {
  assert(same(readSave(raw), defaultSaveData()), `illisible : ${JSON.stringify(raw)}`);
}
const save = defaultSaveData();
save.records = { 1: { cleared: true, bestTime: 12.5, bestStars: 2, collectedAllMotes: false, bestRotations: 40 } };
save.unlockedStage = 2;
save.lastStage = 2;
save.muted = true;
save.volume = 0.2;
save.ghost = false;
assert(same(readSave(JSON.parse(JSON.stringify(save))), save), 'aller-retour');
assert(readSave({ records: { 99: { cleared: true } } }).unlockedStage === 1, 'cour inconnue ignorée');
assert(readSave({ records: { 1: { cleared: true, bestStars: 50, bestTime: -3 } } }).records[1].bestStars === 3, 'couronnes bornées');

assert(totalPoints(defaultSaveData()) === 0, 'aucun point au départ');
const full = defaultSaveData();
for (const { id } of LEVELS) full.records[id] = { cleared: true, bestTime: 0, bestStars: 3, collectedAllMotes: true, bestRotations: 0 };
assert(totalPoints(full) === LEVELS.length * 400, 'maximum : 400 par cour');
const slow = structuredClone(full);
slow.records[1].bestTime = 9999;
assert(totalPoints(slow) === totalPoints(full) - 100, 'une cour lente ne retire que son bonus');
console.log(`storage: ${count} vérifications`);
