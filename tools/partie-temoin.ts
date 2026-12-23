import { writeFileSync } from 'node:fs';
import { DAILY_DIFFICULTY, generateCourtyard, getDailySeed } from '../src/game/architect';
import { playWitness } from '../src/game/architect/witnessRun';
import { replay } from '../src/game/sim';

/**
 * Joue la cour d'un jour donné en suivant la solution du solveur, et écrit la partie : de quoi essayer le
 * classement d'Atlas avec une vraie partie gagnée.   npx tsx tools/partie-temoin.ts <jour> <fichier>
 */
const [day, file] = process.argv.slice(2);
const court = generateCourtyard({ seed: getDailySeed(day), difficulty: DAILY_DIFFICULTY });
const recording = playWitness(court.level, court.witness.actions);
if (!recording) throw new Error('Partie témoin non terminée');
if (replay(court.level, recording, 'ARCHITECT').status !== 'cleared') throw new Error('la partie rejouée diffère');
writeFileSync(file, JSON.stringify({ day, recording }) + '\n');
console.log(`${day} : ${recording.log.length} entrées, ${(recording.ticks / 120).toFixed(2)} s`);
