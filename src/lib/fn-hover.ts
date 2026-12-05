// Bulle d'aide au survol pour les fonctions définies dans le projet (`#let photo(img, legende: none) = …`) :
// on montre ce qu'elles attendent, leur commentaire et où elles sont écrites.
import { api, type FnDef } from "../api";

/** Nom Typst (lettres, chiffres, - et _) sous la colonne `col` (à partir de 0) de la ligne. */
export function wordAt(line: string, col: number): string | null {
  const ok = (c: string | undefined) => !!c && /[\p{L}\p{N}_-]/u.test(c);
  let a = col, b = col;
  while (a > 0 && ok(line[a - 1])) a--;
  while (b < line.length && ok(line[b])) b++;
  const w = line.slice(a, b).replace(/^-+|-+$/g, "");
  return w && !/^\d/.test(w) ? w : null;
}

/** Les trois parties de la bulle : comment l'écrire, ce que dit son commentaire, où elle est définie. */
export function fnTip(f: FnDef): { usage: string; doc: string; file: string; line: number } {
  return { usage: `#${f.name}(${f.params})`, doc: f.doc, file: f.file, line: f.line };
}

const cache = new Map<string, { at: number; fns: Promise<FnDef[]> }>();
/** Fonctions du projet, relues au plus toutes les 10 s (le survol est fréquent). */
export function projectFns(root: string, unsaved: () => Record<string, string>, now = Date.now()): Promise<FnDef[]> {
  const c = cache.get(root);
  if (c && now - c.at < 10_000) return c.fns;
  const fns = api.projectFunctions(root, unsaved()).catch(() => [] as FnDef[]);
  cache.set(root, { at: now, fns });
  return fns;
}
