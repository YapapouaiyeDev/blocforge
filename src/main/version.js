/**
 * Numéros de version « libres » (jusqu'à 4 parties : 0.1.7.5) au-dessus de semver.
 *
 * Les mises à jour automatiques (electron-updater) n'acceptent que x.y.z. On range donc la 3e et la 4e partie
 * dans le dernier chiffre :   x.y.z.w  ->  x.y.(1000 + z*100 + w)
 *   0.1.7.5 -> 0.1.1705      0.1.8 -> 0.1.1800      0.2.0.3 -> 0.2.1003
 * L'ordre est conservé (tant que w <= 99), et les anciennes versions (0.1.0 … 0.1.7, dernier chiffre < 1000)
 * restent plus petites. Les utilisateurs voient toujours le numéro d'origine (toDisplay).
 */
const OFFSET = 1000;

function parts(display) {
  const m = String(display).trim().match(/^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?$/);
  return m ? m.slice(1).map((n) => (n === undefined ? 0 : Number(n))) : null;
}

/** « 0.1.7.5 » -> « 0.1.1705 ». Retourne null si le numéro est invalide (3 ou 4 parties, 4e <= 99). */
function toSemver(display) {
  const p = parts(display);
  if (!p || p[3] > 99) return null;
  return `${p[0]}.${p[1]}.${OFFSET + p[2] * 100 + p[3]}`;
}

/** « 0.1.1705 » -> « 0.1.7.5 » ; les anciens numéros (0.1.7) et ceux qui ne sont pas encodés sont rendus tels quels. */
function toDisplay(semver) {
  const m = String(semver || "").match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m || Number(m[3]) < OFFSET) return String(semver || "");
  const q = Number(m[3]) - OFFSET;
  const z = Math.floor(q / 100);
  const w = q % 100;
  return w ? `${m[1]}.${m[2]}.${z}.${w}` : `${m[1]}.${m[2]}.${z}`;
}

/** Compare deux numéros x.y.z : > 0 si a est plus récent que b. */
function compare(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

module.exports = { toSemver, toDisplay, compare, parts };
