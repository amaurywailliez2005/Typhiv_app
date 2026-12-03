/** Nom d'étiquette de figure à partir d'un nom de fichier : « Schéma labo.png » → « fig:schema-labo ». */
export function figSlug(fileName: string): string {
  const stem = (fileName.split(/[\\/]/).pop() ?? fileName).replace(/\.[^.]+$/, "");
  const s = stem.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return "fig:" + (s || "image");
}

/** Même nom, rendu unique parmi les étiquettes déjà utilisées : fig:essai, fig:essai-2, fig:essai-3… */
export function uniqueLabel(base: string, used: Iterable<string>): string {
  const taken = new Set(used);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** Remplit un modèle de code d'image. Sans `{label}` ni étiquette finale, ` <{label}>` est ajouté pour que `@fig:nom` fonctionne toujours. */
export function renderImageTemplate(tpl: string, vars: { name: string; path: string | null; label: string }): string {
  let t = tpl;
  if (!t.includes("{label}") && !/<[\w:.-]+>\s*$/.test(t)) t = t.replace(/\s+$/, "") + " <{label}>";
  t = t.split("{name}").join(vars.name).split("{label}").join(vars.label);
  return vars.path === null ? t : t.split("{path}").join(vars.path);
}
