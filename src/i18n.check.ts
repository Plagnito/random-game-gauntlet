import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEVELS } from './game/levels';
import { preferredLang, seconds, text, TEXTS } from './i18n';

let count = 0;
function assert(cond: boolean, msg: string): void {
  count++;
  if (!cond) throw new Error(`TEXT CHECK FAILED: ${msg}`);
}

const table = TEXTS as Record<string, readonly [string, string]>;
const holes = (s: string): string => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join();

// --- Chaque texte existe dans les deux langues, avec les mêmes valeurs à remplir
for (const [key, [en, fr]] of Object.entries(table)) {
  assert(en.trim() !== '' && fr.trim() !== '', `${key} : une langue est vide`);
  assert(holes(en) === holes(fr), `${key} : ${holes(en)} en anglais, ${holes(fr)} en français`);
  assert(en.split('|').length === fr.split('|').length, `${key} : singulier et pluriel dans les deux langues`);
  assert(!/'/.test(fr), `${key} : apostrophe droite en français`);
}

// --- Toute clé citée par le code existe, et aucune n'est oubliée dans la table
const files: string[] = [];
const walk = (dir: string): void => {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    if (f.isDirectory()) walk(join(dir, f.name));
    else if (/\.tsx?$/.test(f.name) && !/\.check\.ts$|^i18n\.ts$/.test(f.name)) files.push(join(dir, f.name));
  }
};
walk(import.meta.dirname);
const code = files.map((f) => readFileSync(f, 'utf8')).join('\n');
// Clés écrites en entier, et débuts de clés composées (`diff.${id}`).
const whole = new Set([...code.matchAll(/'([a-z][\w-]*(?:\.[\w-]+)*)'/g)].map((m) => m[1]).filter((k) => k in table));
const starts = [...code.matchAll(/`([a-z]+\.)\$\{/g)].map((m) => m[1]);
for (const m of code.matchAll(/\bt\('([^']+)'/g)) assert(m[1] in table, `clé absente de la table : ${m[1]}`);
for (const key of Object.keys(table)) {
  assert(whole.has(key) || starts.some((s) => key.startsWith(s)), `clé jamais utilisée : ${key}`);
}

// --- Les textes dont la clé vient des données
for (const l of LEVELS) {
  assert(l.title in table && l.subtitle in table, `niveau ${l.roman} : titre ou sous-titre absent`);
  for (const h of l.hints) assert(`hint.${h.id}.text` in table && `hint.${h.id}.sub` in table, `conseil ${h.id} absent`);
}
for (const a of ['broken_colonnade', 'four_obelisks', 'sunken_atrium', 'mirrored_gallery', 'turning_observatory', 'false_eclipse', 'equinox_vault']) {
  for (const k of [`archetype.${a}`, `court.${a}.0`, `court.${a}.1`, `court.${a}.2`]) assert(k in table, `${k} absent`);
}

// --- Aucun texte écrit en dur dans l'interface
for (const f of files.filter((x) => x.endsWith('.tsx'))) {
  const ui = readFileSync(f, 'utf8');
  const hard = [...ui.matchAll(/>\s*([^<>{}=]*[A-Za-zÀ-ÿ]{3,}[^<>{}=]*)\s*<\//g)].map((m) => m[1].trim()).filter((s) => s !== 'UMBRA' && !/[;()]/.test(s));
  assert(hard.length === 0, `texte en dur dans ${f} : ${hard.join(' | ')}`);
  const attrs = [...ui.matchAll(/\b(?:title|aria-label|label|placeholder)="([^"]*[A-Za-z]{2,}[^"]*)"/g)].map((m) => m[1]).filter((s) => !s.startsWith('U2-'));
  assert(attrs.length === 0, `texte en dur dans un attribut de ${f} : ${attrs.join(' | ')}`);
}

// --- Accords, valeurs et langue de départ
assert(text('fr', 'reason.plinths', { n: 1 }) === '1 socle à pousser' && text('fr', 'reason.plinths', { n: 2 }) === '2 poussées de socle', 'accord en français');
assert(text('en', 'reason.mirrors', { n: 0 }).startsWith('0 mirrors') && text('fr', 'reason.mirrors', { n: 0 }).startsWith('0 miroir '), 'zéro : pluriel en anglais, singulier en français');
assert(text('fr', 'Ma cour <b>') === 'Ma cour <b>', 'un titre de joueur est rendu tel quel');
assert(seconds('fr', 12.34) === '12,3 s' && seconds('en', 12.34) === '12.3s', 'virgule en français');
assert(preferredLang(['fr-CA', 'en']) === 'fr' && preferredLang(['de', 'en-GB', 'fr']) === 'en' && preferredLang(['es']) === 'en', 'langue du navigateur');

console.log(`Textes : ${count} contrôles réussis, ${Object.keys(table).length} textes en deux langues.`);
