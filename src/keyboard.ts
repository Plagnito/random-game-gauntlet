import { TextValues } from './i18n';

/**
 * Le jeu lit la POSITION des touches (`KeyboardEvent.code`) : la touche « KeyQ » est gravée A sur un clavier
 * français. Ici, on retrouve ce qui est gravé, pour afficher la bonne lettre.
 */
const AZERTY: Record<string, string> = { KeyQ: 'A', KeyW: 'Z', KeyA: 'Q', KeyZ: 'W', KeyM: ',' };
const QWERTZ: Record<string, string> = { KeyY: 'Z', KeyZ: 'Y' };

let engraved: Record<string, string> = guess();
const listeners = new Set<() => void>();

function guess(): Record<string, string> {
  const lang = typeof navigator === 'undefined' ? '' : navigator.language.toLowerCase();
  if (lang === 'fr' || lang === 'fr-fr' || lang === 'fr-be') return AZERTY;
  return /^(de|cs|hu|sk|sl|hr)\b/.test(lang) ? QWERTZ : {};
}

function update(next: Record<string, string>): void {
  if (JSON.stringify(next) === JSON.stringify(engraved)) return;
  engraved = next;
  listeners.forEach((fn) => fn());
}

/** Demande la disposition au navigateur s'il la connaît, sinon l'apprend des touches pressées. */
export function watchKeyboard(onChange: () => void): () => void {
  listeners.add(onChange);
  const kb = (navigator as { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard;
  kb?.getLayoutMap?.().then(
    (map) => {
      if (map.size === 0) return;
      const next: Record<string, string> = {};
      map.forEach((v, k) => {
        if (k.startsWith('Key') && v.toUpperCase() !== k.slice(3)) next[k] = v.toUpperCase();
      });
      update(next);
    },
    () => undefined, // interdit dans un cadre isolé : on garde la supposition
  );
  const learn = (e: KeyboardEvent): void => {
    if (!e.code.startsWith('Key') || e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) return;
    const seen = e.key.toUpperCase();
    if (seen === keyLabel(e.code)) return;
    // Une seule touche suffit à reconnaître une disposition entière.
    if (AZERTY[e.code] === seen) update(AZERTY);
    else if (QWERTZ[e.code] === seen) update(QWERTZ);
    else if (seen === e.code.slice(3) && (AZERTY[e.code] || QWERTZ[e.code])) update({});
    else update({ ...engraved, [e.code]: seen });
  };
  window.addEventListener('keydown', learn, true);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('keydown', learn, true);
  };
}

export function keyLabel(code: string): string {
  return engraved[code] ?? code.replace(/^Key/, '');
}

/** Les touches citées dans les textes : {move}, {left}, {right}, {sun2}, {mirror}. */
export function keyValues(): TextValues {
  return {
    move: ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map(keyLabel).join(''),
    left: keyLabel('KeyQ'),
    right: keyLabel('KeyE'),
    sun2: `${keyLabel('KeyJ')}/${keyLabel('KeyL')}`,
    mirror: keyLabel('KeyF'),
  };
}
