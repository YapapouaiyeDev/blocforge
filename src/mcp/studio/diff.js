"use strict";
/**
 * Diff unifié minimal (aucune dépendance npm).
 *
 * Sert à l'outil `diff_script` : l'agent voit exactement ce qu'il s'apprête à changer dans un
 * script de Studio avant de l'écrire. Le format imite `git diff` (`@@ -ligne,nb +ligne,nb @@`,
 * lignes préfixées par « - », « + » ou « espace ») : les agents savent le lire.
 */

/** Au-delà, la table LCS coûterait trop de mémoire : on renvoie un résumé au lieu du diff. */
const MAX_LINES = 2000;

function split(text) {
  return String(text == null ? "" : text).replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
}

/**
 * Compare deux textes ligne à ligne.
 * Retourne { identical, added, removed, diff, hunks } ou { tooLarge: true, … }.
 */
function diffLines(before, after, options = {}) {
  const a = split(before);
  const b = split(after);
  const context = Math.max(0, Math.min(Number(options.context) || 3, 20));

  if (a.length === b.length && a.every((line, i) => line === b[i])) {
    return { identical: true, added: 0, removed: 0, hunks: 0, diff: "" };
  }
  if (a.length > MAX_LINES || b.length > MAX_LINES) {
    return {
      identical: false,
      tooLarge: true,
      added: null,
      removed: null,
      hunks: 0,
      diff: "",
      note: `Diff ligne à ligne limité à ${MAX_LINES} lignes (script actuel : ${a.length}, nouveau : ${b.length}). Compare par extraits ou réécris le script.`,
    };
  }

  // Table LCS : (n+1) × (m+1) entiers 32 bits. 2001² ≈ 16 Mo, acceptable.
  const n = a.length;
  const m = b.length;
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }

  // Suite d'opérations, avec la position de chaque ligne des deux côtés.
  const ops = [];
  let i = 0;
  let j = 0;
  let oldLine = 1;
  let newLine = 1;
  const push = (type, text) => {
    ops.push({ type, text, oldLine, newLine });
    if (type !== "+") oldLine += 1;
    if (type !== "-") newLine += 1;
  };
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push(" ", a[i]);
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      push("-", a[i]);
      i += 1;
    } else {
      push("+", b[j]);
      j += 1;
    }
  }
  while (i < n) {
    push("-", a[i]);
    i += 1;
  }
  while (j < m) {
    push("+", b[j]);
    j += 1;
  }

  // Regroupe les changements en blocs, avec `context` lignes autour.
  const ranges = [];
  for (let index = 0; index < ops.length; index++) {
    if (ops[index].type === " ") continue;
    const start = Math.max(0, index - context);
    const end = Math.min(ops.length - 1, index + context);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end + 1) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }

  const out = [];
  let added = 0;
  let removed = 0;
  for (const range of ranges) {
    const slice = ops.slice(range.start, range.end + 1);
    const oldCount = slice.filter((op) => op.type !== "+").length;
    const newCount = slice.filter((op) => op.type !== "-").length;
    out.push(`@@ -${slice[0].oldLine},${oldCount} +${slice[0].newLine},${newCount} @@`);
    for (const op of slice) {
      out.push(op.type + op.text);
      if (op.type === "+") added += 1;
      else if (op.type === "-") removed += 1;
    }
  }

  return { identical: false, added, removed, hunks: ranges.length, diff: out.join("\n") };
}

module.exports = { diffLines, MAX_LINES };
