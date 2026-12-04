export type Row = { kind: "same" | "add" | "del" | "mod"; left?: string; right?: string; ln?: number; rn?: number };

/** Différence ligne à ligne (LCS), présentée en deux colonnes : les suppressions et ajouts voisins sont mis en face l'un de l'autre. */
export function sideBySide(a: string, b: string): Row[] {
  // Fins de ligne Windows (CRLF) ou non : même contenu, pas de fausse différence sur chaque ligne.
  const x = a === "" ? [] : a.split(/\r?\n/);
  const y = b === "" ? [] : b.split(/\r?\n/);
  // On retire le préfixe et le suffixe communs pour garder la table LCS petite.
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const mx = x.slice(s, x.length - e), my = y.slice(s, y.length - e);
  const rows: Row[] = [];
  for (let i = 0; i < s; i++) rows.push({ kind: "same", left: x[i], right: y[i], ln: i + 1, rn: i + 1 });
  const n = mx.length, m = my.length;
  if (n * m > 4_000_000) {
    // trop gros pour une comparaison fine : on montre tout le bloc comme remplacé
    for (let i = 0; i < Math.max(n, m); i++) rows.push({ kind: i < n && i < m ? "mod" : i < n ? "del" : "add", left: mx[i], right: my[i], ln: i < n ? s + i + 1 : undefined, rn: i < m ? s + i + 1 : undefined });
  } else {
    const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i]![j] = mx[i] === my[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
    let i = 0, j = 0;
    let dels: { t: string; n: number }[] = [], adds: { t: string; n: number }[] = [];
    const flush = () => {
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
        const d = dels[k], a2 = adds[k];
        rows.push({ kind: d && a2 ? "mod" : d ? "del" : "add", left: d?.t, right: a2?.t, ln: d?.n, rn: a2?.n });
      }
      dels = []; adds = [];
    };
    while (i < n || j < m) {
      if (i < n && j < m && mx[i] === my[j]) { flush(); rows.push({ kind: "same", left: mx[i], right: my[j], ln: s + i + 1, rn: s + j + 1 }); i++; j++; }
      else if (j < m && (i === n || t[i]![j + 1]! >= t[i + 1]![j]!)) { adds.push({ t: my[j]!, n: s + j + 1 }); j++; }
      else { dels.push({ t: mx[i]!, n: s + i + 1 }); i++; }
    }
    flush();
  }
  for (let k = 0; k < e; k++) rows.push({ kind: "same", left: x[x.length - e + k], right: y[y.length - e + k], ln: x.length - e + k + 1, rn: y.length - e + k + 1 });
  return rows;
}

export const countChanges = (rows: Row[]) => rows.filter((r) => r.kind !== "same").length;
