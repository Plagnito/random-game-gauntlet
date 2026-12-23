import assert from 'node:assert/strict';
import { generateCourtyard } from '../game/architect';
import { LEVELS } from '../game/levels';
import { IN, UmbraSim } from '../game/sim';
import { text } from '../i18n';
import { blank, cleanTitle, decodeDraft, Draft, emptyDraft, encodeDraft, fit, fitGate, fitStart, fromLevel, ITEM_TYPES, ItemType, MAX, MAX_TURNABLE, Rail, toLevel } from './format';

/** Le lien rend exactement la cour écrite, et un lien trafiqué ne construit rien. */
let checks = 0;
const ok = (c: boolean, label: string): void => {
  assert.ok(c, label);
  checks++;
};
/** Ce que le lien garde : numéros refaits dans l'ordre, colonnes inutiles à leur valeur de base. */
const kept = (d: Draft): string => encodeDraft(d);

// --- Aller-retour : cour vide, neuf niveaux, cours de l'architecte
const drafts = [emptyDraft(), ...LEVELS.map((l) => fromLevel(l, text('fr', l.title))), ...(['DUSK', 'ECLIPSE', 'OBSIDIAN'] as const).map((difficulty) => fromLevel(generateCourtyard({ seed: 'U2-ESSAI', difficulty }).level, 'Architecte'))];
for (const d of drafts) {
  const link = encodeDraft(d);
  const back = decodeDraft('https://exemple.test/umbra' + link);
  ok(back !== null, `${d.title} : le lien se relit`);
  ok(kept(back!) === link && back!.title === d.title && back!.items.length === d.items.length, `${d.title} : la même cour`);
  ok(link.length < 2000, `${d.title} : lien court (${link.length})`);
  const sim = new UmbraSim(toLevel(back!));
  for (let i = 0; i < 240; i++) sim.step();
  ok(Number.isFinite(sim.player.x + sim.player.y), `${d.title} : la cour se joue`);
}
LEVELS.forEach((l, i) => {
  const lvl = toLevel(drafts[i + 1]);
  ok(lvl.obstacles.length === l.obstacles.length && lvl.collectibles.length === l.collectibles.length && lvl.mirrors.length === l.mirrors.length && (lvl.plates ?? []).length === (l.plates ?? []).length && lvl.sentinels.length === l.sentinels.length, `niveau ${l.id} : aucun élément perdu`);
  ok(lvl.sunTurnBudget === l.sunTurnBudget && Math.abs(Math.cos(lvl.startSunAngle) - Math.cos(l.startSunAngle)) < 0.01, `niveau ${l.id} : même soleil`);
});

// --- Cours au hasard, bougées n'importe comment dans l'éditeur : toujours un lien valable
let seed = 7;
const rnd = (min: number, max: number): number => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return min + (seed / 2147483648) * (max - min);
};
for (let k = 0; k < 400; k++) {
  const d: Draft = { title: cleanTitle('Cour n° ' + k), sun: Math.floor(rnd(0, 360)), turns: Math.floor(rnd(0, 20)), start: fitStart({ x: rnd(-900, 900), y: rnd(-900, 900) }), gate: fitGate({ x: rnd(-900, 900), y: rnd(-900, 900) }), items: [] };
  let id = 0;
  for (const type of ITEM_TYPES) {
    const n = Math.floor(rnd(type === 'chime' ? 1 : 0, MAX[type] + 1));
    for (let i = 0; i < n; i++) {
      const barriers = d.items.filter((x) => x.type === 'barrier');
      if ((type === 'sun' || type === 'shade') && barriers.length === 0) continue;
      d.items.push(fit({ ...blank(++id, type, rnd(-900, 900), rnd(-900, 900)), w: rnd(0, 900), h: rnd(0, 900), rail: (['free', 'x', 'y'] as Rail[])[Math.floor(rnd(0, 3))], min: rnd(-900, 0), max: rnd(0, 900), open: rnd(0, 1) > 0.5, target: barriers.length ? barriers[Math.floor(rnd(0, barriers.length))].id : 0, angle: rnd(-720, 720), turnable: type === 'mirror' && i < MAX_TURNABLE && rnd(0, 1) > 0.5, x2: rnd(-900, 900), y2: rnd(-900, 900) }));
    }
  }
  const back = decodeDraft(encodeDraft(d));
  ok(back !== null && kept(back) === kept(d), `cour au hasard ${k}`);
  if (k % 8 === 0) {
    const sim = new UmbraSim(toLevel(back!));
    for (let i = 0; i < 360; i++) {
      if (i % 30 === 0) sim.input(IN.MOVE, Math.round(rnd(-100, 100)), Math.round(rnd(-100, 100)));
      if (i % 45 === 0) sim.input(IN.SUN, Math.round(rnd(-9000, 9000)));
      sim.step();
    }
    ok(Number.isFinite(sim.player.x + sim.player.y + sim.player.heat + sim.sunAngle), `cour au hasard ${k} : se joue`);
  }
}

// --- Liens hostiles : tout est refusé
const raw = (v: unknown): string => '#cour=' + Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const T = (t: ItemType): number => ITEM_TYPES.indexOf(t);
const base = (rows: unknown[], head: unknown[] = [1, 'x', 0, 0, -300, 0, 300, 0]): unknown[] => [...head, rows];
const chime = [T('chime'), 0, 0];
ok(decodeDraft(raw(base([chime]))) !== null, 'témoin : la forme minimale est acceptée');
const refused: Array<[string, unknown]> = [
  ['rien', ''], ['pas du JSON', '{oups'], ['objet', {}], ['null', null], ['autre version', base([chime], [2, 'x', 0, 0, -300, 0, 300, 0])], ['colonne en trop', [...base([chime]), 1]],
  ['titre nombre', base([chime], [1, 5, 0, 0, -300, 0, 300, 0])], ['titre objet', base([chime], [1, { toString: 'x' }, 0, 0, -300, 0, 300, 0])], ['titre immense', base([chime], [1, 'a'.repeat(200), 0, 0, -300, 0, 300, 0])],
  ['soleil 360', base([chime], [1, 'x', 360, 0, -300, 0, 300, 0])], ['soleil texte', base([chime], [1, 'x', '0', 0, -300, 0, 300, 0])], ['rotations négatives', base([chime], [1, 'x', 0, -1, -300, 0, 300, 0])],
  ['départ dehors', base([chime], [1, 'x', 0, 0, -3000, 0, 300, 0])], ['départ à virgule', base([chime], [1, 'x', 0, 0, -30.5, 0, 300, 0])], ['porte dans le mur', base([chime], [1, 'x', 0, 0, -300, 0, 439, 0])],
  ['sans carillon', base([])], ['éléments en objet', base({} as unknown[])], ['type inconnu', base([chime, [99, 0, 0]])], ['type texte', base([chime, ['chime', 0, 0]])], ['ligne courte', base([chime, [T('pillar'), 0, 0]])], ['ligne longue', base([[...chime, 0]])],
  ['valeur nulle', base([chime, [T('pillar'), 0, null, 50, 50]])], ['bloc trop petit', base([chime, [T('pillar'), 0, 0, 1, 50]])], ['bloc qui dépasse', base([chime, [T('pillar'), 430, 0, 50, 50]])],
  ['six carillons', base(Array(6).fill(chime))], ['mille piliers', base([chime, ...Array(1000).fill([T('pillar'), 0, 0, 50, 50])])],
  ['dalle sans barrière', base([chime, [T('sun'), 0, 0, 0]])], ['dalle vers le vide', base([chime, [T('sun'), 0, 0, 40]])], ['dalle négative', base([chime, [T('sun'), 0, 0, -1]])],
  ['rail inconnu', base([chime, [T('plinth'), 0, 0, 50, 50, 3, 0, 0]])], ['rail à l’envers', base([chime, [T('plinth'), 0, 0, 50, 50, 1, 50, -50]])], ['rail dehors', base([chime, [T('plinth'), 0, 0, 50, 50, 1, -430, 0]])],
  ['cinq miroirs qui tournent', base([chime, ...Array(5).fill([T('mirror'), 0, 0, 0, 1])])], ['ronde dehors', base([chime, [T('sentinel'), 0, 0, 440, 0]])], ['barrière à demi ouverte', base([chime, [T('barrier'), 0, 0, 24, 96, 2]])],
];
for (const [name, v] of refused) ok(decodeDraft(raw(v)) === null, `refusé : ${name}`);
ok(decodeDraft('#cour=' + 'A'.repeat(5000)) === null && decodeDraft('#cour=***') === null && decodeDraft('#autre=1') === null && decodeDraft('') === null, 'refusé : trop long, mauvais alphabet, autre ancre');
ok(decodeDraft('#cour=' + Buffer.from([0x5b, 0xff, 0xfe]).toString('base64url')) === null, 'refusé : UTF-8 cassé');
// Un lien valable dont on change un caractère, partout : jamais d'exception, jamais une cour hors des bornes.
const good = encodeDraft(drafts[8]);
for (let i = 6; i < good.length; i++) {
  for (const c of ['A', '9', '_']) {
    const d = decodeDraft(good.slice(0, i) + c + good.slice(i + 1));
    ok(d === null || kept(d).length > 0, `caractère ${i}`);
  }
}

// --- Titres : du texte, rien d'autre
ok(cleanTitle('a\u202Eb\u0000c\u200Bd\n e') === 'abcd e', 'caractères invisibles et sens de lecture retirés');
ok([...cleanTitle('é'.repeat(90))].length === 40, 'titre coupé');
for (const t of ['constructor', '__proto__', 'toString', '<img src=x onerror=alert(1)>']) {
  const d = decodeDraft(encodeDraft({ ...emptyDraft(), title: t }))!;
  ok(d.title === t && text('fr', d.title) === t && text('en', d.title) === t, `titre « ${t} » rendu tel quel`);
}
console.log(`Éditeur : ${checks} contrôles réussis.`);
