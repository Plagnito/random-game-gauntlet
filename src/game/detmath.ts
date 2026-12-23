/**
 * Sinus, cosinus et arc tangente calculés seulement avec + - * / et la racine carrée, que la norme
 * IEEE 754 définit au bit près. `Math.sin`, `Math.atan2` et `Math.hypot` peuvent différer au dernier bit
 * d'un navigateur à l'autre : une partie rejouée ailleurs finirait par diverger, et une même graine
 * pourrait donner deux cours différentes. Tout ce qui touche à la partie passe par ici ; le rendu, non.
 * Polynômes de fdlibm (Sun Microsystems, domaine libre).
 */
const PIO2_HI = 1.5707963267341256;
const PIO2_LO = 6.0771005065061922e-11;

function sinPoly(x: number): number {
  const z = x * x;
  const r = 8.33333333332248946124e-3 + z * (-1.98412698298579493134e-4 + z * (2.75573137070700676789e-6 + z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10)));
  return x + z * x * (-1.66666666666666324348e-1 + z * r);
}

function cosPoly(x: number): number {
  const z = x * x;
  const r = z * (4.16666666666666019037e-2 + z * (-1.38888888888741095749e-3 + z * (2.48015872894767294178e-5 + z * (-2.75573143513906633035e-7 + z * (2.08757232129817482790e-9 + z * -1.13596475577881948265e-11)))));
  return 1 - (0.5 * z - z * r);
}

function quarter(x: number, shift: number): number {
  const n = Math.round(x / 1.5707963267948966);
  const r = x - n * PIO2_HI - n * PIO2_LO;
  switch ((((n + shift) % 4) + 4) % 4) {
    case 0:
      return sinPoly(r);
    case 1:
      return cosPoly(r);
    case 2:
      return -sinPoly(r);
    default:
      return -cosPoly(r);
  }
}

export const sin = (x: number): number => quarter(x, 0);
export const cos = (x: number): number => quarter(x, 1);
export const hypot = (x: number, y: number): number => Math.sqrt(x * x + y * y);

const AT = [
  3.33333333333329318027e-1, -1.99999999998764832476e-1, 1.42857142725034663711e-1, -1.11111104054623557880e-1,
  9.09088713343650656196e-2, -7.69187620504482999495e-2, 6.66107313738753120669e-2, -5.83357013379057348645e-2,
  4.97687799461593236017e-2, -3.65315727442169155270e-2, 1.62858201153657823623e-2,
];

/** arc tangente d'un nombre positif */
function atanPos(x: number): number {
  let base = 0;
  let t = x;
  if (x >= 2.4375) {
    base = 1.5707963267948966;
    t = -1 / x;
  } else if (x >= 1.1875) {
    base = 0.98279372324732905;
    t = (x - 1.5) / (1 + 1.5 * x);
  } else if (x >= 0.6875) {
    base = 0.78539816339744828;
    t = (x - 1) / (x + 1);
  } else if (x >= 0.4375) {
    base = 0.46364760900080609;
    t = (2 * x - 1) / (2 + x);
  }
  const z = t * t;
  let s = 0;
  for (let i = AT.length - 1; i >= 0; i--) s = AT[i] + z * s;
  return base + (t - t * z * s);
}

export function atan2(y: number, x: number): number {
  if (x === 0 && y === 0) return 0;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  let a = ax === 0 ? 1.5707963267948966 : atanPos(ay / ax);
  if (x < 0) a = Math.PI - a;
  return y < 0 ? -a : a;
}
