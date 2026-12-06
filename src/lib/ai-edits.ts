// Modifications proposées par l'IA : blocs
//   <<<<<<< chemin/du/fichier.typ
//   passage actuel
//   =======
//   nouveau passage
//   >>>>>>>
// Rien n'est appliqué sans l'accord de l'utilisateur (Accepter / Refuser, ou tout d'un coup).

export interface AiEdit { file: string; search: string; replace: string }
/** todo : en attente ; ok : acceptée ; no : refusée ; missing / ambiguous : passage introuvable ou présent plusieurs fois. */
export type EditState = "todo" | "ok" | "no" | "missing" | "ambiguous";

const BLOCK = /^<{7}[ \t]*([^\n]*?)[ \t]*\r?\n([\s\S]*?)^={7}[ \t]*\r?\n([\s\S]*?)^>{7}[^\n]*$/gm;

/** Le nom désigne-t-il un dossier d'historique Git ? Windows ignore la casse et les points ou espaces finaux. */
const isGitDir = (part: string) => part.replace(/[. ]+$/, "").toLowerCase() === ".git";

/**
 * Chemin proposé par l'IA → chemin du projet, ou null s'il sort du projet ou vise un historique Git. Un `.git` est refusé
 * à n'importe quel niveau (un sous-dossier peut être lui-même un dépôt, par exemple un modèle cloné). Les deux-points
 * sont refusés : sous Windows ils désignent un lecteur (« c: ») ou un flux caché d'un fichier (« a.typ:x »).
 */
export function cleanPath(raw: string): string | null {
  const p = raw.trim().replace(/^[`"'*]+|[`"'*]+$/g, "").replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  if (!p || p.startsWith("/") || p.includes(":")) return null;
  const parts = p.split("/");
  if (parts.some((x) => x === ".." || x === "" || x === "." || isGitDir(x))) return null;
  return p;
}

const dropLastNewline = (s: string) => s.replace(/\r?\n$/, "");

/** Sépare une réponse en texte d'explication et en modifications proposées. */
export function parseEdits(src: string): { text: string; edits: AiEdit[] } {
  const edits: AiEdit[] = [];
  const text = src.replace(BLOCK, (all, file: string, search: string, replace: string) => {
    const f = cleanPath(file);
    if (!f) return all; // chemin refusé : le bloc reste affiché tel quel
    edits.push({ file: f, search: dropLastNewline(search), replace: dropLastNewline(replace) });
    return "";
  });
  // Blocs ``` restés vides (l'IA a entouré ses modifications de ```), lignes vides en trop.
  const clean = text.replace(/^[ \t]*```[\w-]*[ \t]*\r?\n(?:[ \t]*\r?\n)*[ \t]*```[ \t]*$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return { text: clean, edits };
}

/** Où se trouve le passage `search` dans `text` : exact d'abord, puis ligne à ligne sans tenir compte des espaces en bord de ligne. */
export function locate(text: string, search: string): { from: number; to: number } | "missing" | "ambiguous" {
  if (!search.trim()) return "missing";
  const first = text.indexOf(search);
  if (first >= 0) return text.indexOf(search, first + 1) >= 0 ? "ambiguous" : { from: first, to: first + search.length };
  const want = search.replace(/\r/g, "").split("\n").map((l) => l.trim());
  while (want.length && !want[want.length - 1]) want.pop();
  while (want.length && !want[0]) want.shift();
  if (!want.length) return "missing";
  const lines: { start: number; end: number; t: string }[] = [];
  let pos = 0;
  for (const raw of text.split("\n")) {
    lines.push({ start: pos, end: pos + raw.replace(/\r$/, "").length, t: raw.trim() });
    pos += raw.length + 1;
  }
  const hits: number[] = [];
  for (let i = 0; i + want.length <= lines.length; i++) {
    if (want.every((w, k) => lines[i + k]!.t === w)) hits.push(i);
  }
  if (hits.length === 0) return "missing";
  if (hits.length > 1) return "ambiguous";
  const i = hits[0]!;
  return { from: lines[i]!.start, to: lines[i + want.length - 1]!.end };
}

/**
 * Chemin du projet le plus proche de celui donné par l'IA, quand celui-ci n'existe pas (l'IA devine parfois le dossier) :
 * même nom à la casse près, puis même nom de fichier dans un autre dossier s'il n'y en a qu'un. Sinon, inchangé.
 */
export function matchPath(file: string, files: string[]): string {
  if (files.includes(file)) return file;
  const low = file.toLowerCase();
  const same = files.filter((f) => f.toLowerCase() === low);
  if (same.length === 1) return same[0]!;
  const base = low.split("/").pop()!;
  const byName = files.filter((f) => f.toLowerCase().split("/").pop() === base);
  return byName.length === 1 ? byName[0]! : file;
}

const appendAt = (text: string, add: string) => ({ from: text.length, to: text.length, insert: (text === "" || text.endsWith("\n") ? "" : "\n") + add });

/**
 * Où placer une modification dans un texte. Cas rattrapé : certains modèles (versions « lite ») inversent les deux parties
 * et mettent le NOUVEAU texte au-dessus de ======= en laissant le bas vide. Si ce texte est introuvable, c'est un ajout :
 * il est proposé à la fin du fichier (en vert), plutôt qu'une suppression impossible.
 */
export function placeEdit(text: string, e: AiEdit): { from: number; to: number; insert: string } | "missing" | "ambiguous" {
  if (!e.search.trim()) return appendAt(text, e.replace);
  const r = locate(text, e.search);
  if (r === "missing" && !e.replace.trim()) return appendAt(text, e.search);
  if (typeof r === "string") return r;
  return { from: r.from, to: r.to, insert: e.replace };
}

/** Texte utile d'une modification (à copier ou insérer à la main) : le nouveau passage, ou le seul passage donné. */
export const usefulText = (e: AiEdit) => (e.replace.trim() ? e.replace : e.search);

/** Applique une modification à un texte (null : le fichier n'existe pas encore). */
export function applyEdit(text: string | null, e: AiEdit): { ok: true; text: string; from: number; to: number } | { ok: false; reason: "missing" | "ambiguous" } {
  if (text === null) return e.search.trim() ? { ok: false, reason: "missing" } : { ok: true, text: e.replace, from: 0, to: 0 };
  // Première partie vide sur un fichier existant : ajout à la fin (voir aussi placeEdit pour les blocs inversés).
  const r = placeEdit(text, e);
  if (typeof r === "string") return { ok: false, reason: r };
  return { ok: true, text: text.slice(0, r.from) + r.insert + text.slice(r.to), from: r.from, to: r.to };
}

/** Lignes à afficher pour une modification : retirées (−) puis ajoutées (+), sans les lignes identiques autour. */
export function editLines(e: AiEdit): { kind: "del" | "add" | "same"; text: string }[] {
  const a = e.search ? e.search.split("\n") : [];
  const b = e.replace ? e.replace.split("\n") : [];
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const out: { kind: "del" | "add" | "same"; text: string }[] = [];
  if (s > 0) out.push({ kind: "same", text: a[s - 1]! });
  for (const l of a.slice(s, ea)) out.push({ kind: "del", text: l });
  for (const l of b.slice(s, eb)) out.push({ kind: "add", text: l });
  if (ea < a.length) out.push({ kind: "same", text: a[ea]! });
  return out;
}

/** Une modification qui n'a pas pu être placée (passage absent ou présent plusieurs fois). */
export interface FailedEdit { file: string; search: string; state: "missing" | "ambiguous" }

type Tr = (s: string, vars?: Record<string, string>) => string;
const fill: Tr = (s, vars = {}) => s.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

/**
 * Question renvoyée à l'IA pour qu'elle refasse ses modifications ratées (comme un agent qui se corrige).
 * L'IA reçoit de nouveau le contenu ACTUEL des fichiers avec la question : elle peut recopier le bon passage.
 */
export function fixQuestion(failed: FailedEdit[], tr: Tr = fill): string {
  const lines = failed.map((f) => {
    const first = f.search.split("\n").map((l) => l.trim()).find((l) => l) ?? "";
    const quote = first.length > 80 ? first.slice(0, 79) + "…" : first;
    return "- " + tr(f.state === "missing"
      ? "{file} : le passage « {quote} » n'existe pas dans ce fichier."
      : "{file} : le passage « {quote} » se trouve plusieurs fois dans ce fichier.", { file: f.file, quote });
  });
  return [
    tr("Ces modifications n'ont pas pu être appliquées :"),
    ...lines,
    tr("Relis le contenu actuel de ces fichiers et refais seulement ces modifications, en recopiant exactement un passage qui existe une seule fois. N'invente pas de texte."),
  ].join("\n");
}

/**
 * Où montrer une modification dans le texte actuel du fichier : le nouveau passage si elle a été acceptée,
 * sinon l'ancien. Si ce passage n'est plus là (ou s'y trouve plusieurs fois), son autre version ; sinon null.
 */
export function showAt(text: string, e: AiEdit, accepted: boolean): number | null {
  const tries = accepted ? [e.replace, e.search] : [e.search, e.replace];
  for (const s of tries) {
    if (!s.trim()) continue;
    const r = locate(text, s);
    if (typeof r !== "string") return r.from;
  }
  return null;
}
