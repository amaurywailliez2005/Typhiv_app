// Dossiers épinglés : une courte liste de dossiers à rouvrir en un clic (menu « 📌 Épinglés »), gardée dans les réglages.
// Règles sans effet de bord, testées seules.

/** Nom du réglage (dans settings.prefs). */
export const PINNED_PREF = "pinnedFolders";
/** Au-delà, le menu deviendrait illisible : on refuse poliment d'en épingler plus. */
export const MAX_PINNED = 30;

/** Chemin Windows (« C:\… » ou « \\serveur\… ») : la casse n'y compte pas. */
const isWindowsPath = (p: string) => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("\\\\") || p.startsWith("//");

/** Forme comparable d'un chemin : « / » partout, sans « / » final, sans casse sous Windows. */
export function pathKey(p: string): string {
  let s = p.trim().replace(/\\/g, "/");
  while (s.length > 1 && s.endsWith("/") && !/^[A-Za-z]:\/$/.test(s)) s = s.slice(0, -1);
  return isWindowsPath(p.trim()) ? s.toLowerCase() : s;
}

export const samePath = (a: string, b: string) => pathKey(a) === pathKey(b);

/** Liste lue dans les réglages : seulement des chemins non vides, sans doublon (réglage abîmé = liste vide). */
export function pinnedFolders(prefs: Record<string, unknown>): string[] {
  const raw = prefs[PINNED_PREF];
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== "string" || !x.trim()) continue;
    if (!out.some((y) => samePath(x, y))) out.push(x);
  }
  return out.slice(0, MAX_PINNED);
}

export const isPinned = (list: string[], path: string) => list.some((x) => samePath(x, path));

/** Épingle (à la fin) ou désépingle un dossier. Renvoie `null` si la liste est pleine. */
export function togglePinned(list: string[], path: string): string[] | null {
  if (isPinned(list, path)) return list.filter((x) => !samePath(x, path));
  if (list.length >= MAX_PINNED) return null;
  return [...list, path];
}

/** Déplace un dossier d'une place vers le haut (-1) ou vers le bas (+1). */
export function movePinned(list: string[], path: string, delta: -1 | 1): string[] {
  const i = list.findIndex((x) => samePath(x, path));
  const j = i + delta;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

const parts = (p: string) => p.replace(/\\/g, "/").split("/").filter(Boolean);

/**
 * Nom affiché de chaque dossier : son nom seul, ou « parent/nom » quand deux dossiers épinglés portent le même nom
 * (deux « memoire » dans deux dossiers différents).
 */
export function pinnedLabels(list: string[]): string[] {
  const name = (p: string) => parts(p).pop() ?? p;
  return list.map((p) => {
    const n = name(p);
    const twins = list.filter((q) => q !== p && name(q).toLowerCase() === n.toLowerCase());
    if (!twins.length) return n;
    const ps = parts(p);
    return ps.length > 1 ? `${ps[ps.length - 2]}/${n}` : n;
  });
}

// ───────────── fichiers épinglés (dans un projet) ─────────────

/** Nom du réglage des fichiers épinglés. */
export const PINNED_FILES_PREF = "pinnedFiles";
export const MAX_PINNED_FILES = 50;

/** Un fichier épinglé : le dossier du projet et le chemin du fichier dans ce projet (« chapitres/intro.typ »). */
export interface PinnedFile { root: string; path: string }

const sameFile = (a: PinnedFile, root: string, path: string) => samePath(a.root, root) && a.path === path;

/** Liste lue dans les réglages : seulement des entrées complètes, sans doublon (réglage abîmé = liste vide). */
export function pinnedFiles(prefs: Record<string, unknown>): PinnedFile[] {
  const raw = prefs[PINNED_FILES_PREF];
  if (!Array.isArray(raw)) return [];
  const out: PinnedFile[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const { root, path } = x as Record<string, unknown>;
    if (typeof root !== "string" || typeof path !== "string" || !root.trim() || !path.trim()) continue;
    if (!out.some((y) => sameFile(y, root, path))) out.push({ root, path });
  }
  return out.slice(0, MAX_PINNED_FILES);
}

export const isFilePinned = (list: PinnedFile[], root: string, path: string) => list.some((x) => sameFile(x, root, path));

/** Épingle (à la fin) ou désépingle un fichier. Renvoie `null` si la liste est pleine. */
export function toggleFilePinned(list: PinnedFile[], root: string, path: string): PinnedFile[] | null {
  if (isFilePinned(list, root, path)) return list.filter((x) => !sameFile(x, root, path));
  if (list.length >= MAX_PINNED_FILES) return null;
  return [...list, { root, path }];
}

/** Fichier (ou dossier) renommé ou déplacé dans un projet : les fichiers épinglés suivent. Même liste si rien ne change. */
export function renamePinnedFiles(list: PinnedFile[], root: string, from: string, to: string): PinnedFile[] {
  let changed = false;
  const out = list.map((x) => {
    if (!samePath(x.root, root)) return x;
    if (x.path === from) { changed = true; return { ...x, path: to }; }
    if (x.path.startsWith(from + "/")) { changed = true; return { ...x, path: to + x.path.slice(from.length) }; }
    return x;
  });
  return changed ? out : list;
}

/** Fichier (ou dossier) supprimé : ses fichiers épinglés disparaissent de la liste. Même liste si rien ne change. */
export function forgetPinnedFiles(list: PinnedFile[], root: string, path: string): PinnedFile[] {
  const out = list.filter((x) => !(samePath(x.root, root) && (x.path === path || x.path.startsWith(path + "/"))));
  return out.length === list.length ? list : out;
}

/** Nom affiché d'un fichier épinglé : son nom, et le projet d'où il vient. */
export function pinnedFileLabel(f: PinnedFile): { name: string; project: string } {
  return { name: f.path.split("/").pop() || f.path, project: parts(f.root).pop() ?? f.root };
}
