// Un projet a changé de dossier (renommé ou déplacé) : tout ce que Typhive retient à son sujet doit suivre. Les réglages
// contiennent des chemins à plusieurs endroits (récents, épinglés, compte du projet, orthographe…) : on remplace le
// chemin partout où il apparaît, pour qu'un futur réglage suive aussi sans y penser. Sans effet de bord, testé seul.
import { pathKey } from "./pinned";
import { rootKey } from "./readonly";

/** Le chemin `p` après le déplacement de `from` vers `to` : le dossier lui-même, ou ce qu'il contient. Sinon inchangé. */
export function movedPath(p: string, from: string, to: string): string {
  const [k, f] = [pathKey(p), pathKey(from)];
  if (k === f) return to;
  if (!k.startsWith(f + "/")) return p;
  const rest = p.trim().replace(/[\\/]+$/, "").slice(f.length);
  return to.replace(/[\\/]+$/, "") + (to.includes("\\") ? rest.replace(/\//g, "\\") : rest);
}

/** Remplace le chemin dans un réglage, quelle que soit sa forme (texte, liste, table dont les clés sont des dossiers). */
export function movedValue<T>(v: T, from: string, to: string): T {
  if (typeof v === "string") return movedPath(v, from, to) as T;
  if (Array.isArray(v)) return v.map((x) => movedValue(x, from, to)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [movedPath(k, from, to), movedValue(x, from, to)])) as T;
  return v;
}

/** Ce que l'ordinateur retient hors des réglages : onglets ouverts, lecture seule, commentaires déjà annoncés. */
export function moveStorage(storage: Pick<Storage, "getItem" | "setItem">, from: string, to: string) {
  const edit = (key: string, f: (v: unknown) => unknown) => {
    try {
      const raw = storage.getItem(key);
      if (raw) storage.setItem(key, JSON.stringify(f(JSON.parse(raw))));
    } catch { /* illisible ou indisponible : on perd seulement ce souvenir */ }
  };
  const keys = (v: unknown, f: (k: string) => string) => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [f(k), x])) : v);
  edit("typhive-sessions", (v) => keys(v, (k) => movedPath(k, from, to)));
  edit("typhive-readonly", (v) => keys(v, (k) => (k === rootKey(from) ? rootKey(to) : k)));
  const [a, b] = [pathKey(from) + "|", pathKey(to) + "|"];
  edit("typhive-seen-mentions", (v) => (Array.isArray(v) ? v.map((x) => (typeof x === "string" && x.startsWith(a) ? b + x.slice(a.length) : x)) : v));
}
