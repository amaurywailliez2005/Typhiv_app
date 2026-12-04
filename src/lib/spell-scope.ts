// Fichiers et dossiers où l'orthographe (et la grammaire) ne sont pas vérifiées, par projet.
// Réglage personnel, rangé dans les préférences : `spellOff` = { dossier du projet: [chemins] }.
// Un chemin qui finit par « / » désigne un dossier (et tout ce qu'il contient).

export type SpellOff = Record<string, string[]>;

export const spellOffList = (prefs: Record<string, unknown>, root: string): string[] => {
  const all = prefs["spellOff"];
  const list = all && typeof all === "object" ? (all as SpellOff)[root] : undefined;
  return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
};

/** La vérification est-elle coupée pour ce fichier (lui-même ou l'un de ses dossiers) ? */
export function isSpellOff(list: string[], path: string): boolean {
  return list.some((e) => (e.endsWith("/") ? path.startsWith(e) : e === path));
}

/** Dossier coupé qui contient ce fichier (pour l'expliquer à l'utilisateur), ou `null`. */
export function offFolderOf(list: string[], path: string): string | null {
  return list.filter((e) => e.endsWith("/") && path.startsWith(e)).sort((a, b) => a.length - b.length)[0] ?? null;
}

/** Ajoute ou retire un fichier (`dir = false`) ou un dossier (`dir = true`) de la liste. */
export function toggleSpellOff(list: string[], path: string, dir: boolean): string[] {
  const key = dir ? path.replace(/\/+$/, "") + "/" : path;
  return list.includes(key) ? list.filter((e) => e !== key) : [...list, key].sort();
}

/** Après un renommage ou un déplacement, la liste suit le fichier ou le dossier. */
export function renameInSpellOff(list: string[], from: string, to: string): string[] {
  return list.map((e) => (e === from ? to : e === from + "/" ? to + "/" : e.startsWith(from + "/") ? to + "/" + e.slice(from.length + 1) : e));
}
