import type { FileIssue } from "../api";

export type PreviewKind = "image" | "pdf" | "text" | "none";

const IMG = ["png", "jpg", "jpeg", "gif", "webp", "svg"];
const TXT = ["typ", "bib", "yml", "yaml", "csv", "json", "toml", "xml", "txt", "md"];

export const extOf = (p: string) => {
  const base = p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);
  return base.includes(".") ? base.slice(base.lastIndexOf(".") + 1).toLowerCase() : "";
};

export function previewKind(path: string): PreviewKind {
  const e = extOf(path);
  return IMG.includes(e) ? "image" : e === "pdf" ? "pdf" : TXT.includes(e) ? "text" : "none";
}

/** Premières lignes d'un texte, pour l'aperçu d'un fichier .typ ou de données. */
export function firstLines(text: string, n = 30, maxChars = 2400) {
  const lines = text.split(/\r?\n/);
  let out = lines.slice(0, n).join("\n");
  const cut = lines.length > n || out.length > maxChars;
  if (out.length > maxChars) out = out.slice(0, maxChars);
  return { text: out, cut };
}

export interface Groups { broken: FileIssue[]; mentioned: FileIssue[]; unused: FileIssue[] }

export function groupIssues(issues: FileIssue[] | null): Groups {
  const of = (k: FileIssue["kind"]) => (issues ?? []).filter((i) => i.kind === k);
  return { broken: of("broken"), mentioned: of("mentioned"), unused: of("unused") };
}

/** Fichiers qu'on peut proposer à la suppression : jamais le fichier principal, jamais une référence cassée. */
export function deletable(issues: FileIssue[], main: string | null | undefined) {
  return issues.filter((i) => i.kind !== "broken" && i.file !== main);
}

/** Sélection de départ : rien n'est coché d'avance (supprimer reste un geste volontaire). */
export const emptySelection = (): Set<string> => new Set();

/** Retire de la sélection ce qui n'existe plus ou n'est plus supprimable (après une nouvelle analyse). */
export function pruneSelection(sel: Set<string>, issues: FileIssue[], main: string | null | undefined) {
  const ok = new Set(deletable(issues, main).map((i) => i.file));
  return new Set([...sel].filter((f) => ok.has(f)));
}

export function toggleAll(sel: Set<string>, files: string[], on: boolean) {
  const n = new Set(sel);
  for (const f of files) on ? n.add(f) : n.delete(f);
  return n;
}

/** Message de confirmation du second clic : annonce combien de fichiers « probablement utilisés » sont dans la sélection. */
export function mentionedInSelection(sel: Set<string>, issues: FileIssue[]) {
  return issues.filter((i) => i.kind === "mentioned" && sel.has(i.file)).length;
}

/** Sépare « fichier:ligne » (le nom peut contenir des « : » sous Windows : on coupe au dernier). */
export function parseMention(m: string): { file: string; line: number } {
  const k = m.lastIndexOf(":");
  const n = Number(m.slice(k + 1));
  return k > 0 && Number.isInteger(n) ? { file: m.slice(0, k), line: n } : { file: m, line: 0 };
}
