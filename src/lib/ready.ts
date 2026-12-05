// « Prêt à rendre ? » : ce qu'on oublie souvent avant d'envoyer un rapport (boîtes à faire, surlignages, figures
// sans légende, version d'une langue laissée vide, références cassées, erreurs de compilation).

export type ReadyKind = "error" | "todo" | "highlight" | "ref" | "caption" | "lang";
export interface ReadyIssue { kind: ReadyKind; file: string; line: number; text: string }

/** Ordre d'affichage et titre de chaque groupe. */
export const READY_GROUPS: [ReadyKind, string][] = [
  ["error", "Erreurs de compilation"],
  ["ref", "Références introuvables"],
  ["todo", "Choses encore à faire"],
  ["highlight", "Passages surlignés"],
  ["caption", "Figures sans légende"],
  ["lang", "Versions de langue vides"],
];

const TODO = /#todo\b|\/\/.*\b(TODO|FIXME|À FAIRE|A FAIRE)\b/;
const HIGHLIGHT = /#(stabilo|highlight)\b/;
const EMPTY_LANG = [/==\s*"(fr|en|de|it|es)"\s*\{?\s*\[\s*\]/, /(?:^|[(,\s])(fr|en|de|it|es)\s*:\s*\[\s*\]/];

const isComment = (line: string) => line.trimStart().startsWith("//");
const short = (s: string) => { const t = s.trim(); return t.length > 120 ? t.slice(0, 120) + " …" : t; };

/** Arguments de premier niveau d'un appel qui commence à `open` (la parenthèse) : texte entre les parenthèses, ou null. */
function callArgs(text: string, open: number): string | null {
  let depth = 0;
  let str = false;
  for (let i = open; i < text.length && i < open + 20_000; i++) {
    const c = text[i];
    if (str) {
      if (c === "\\") i++;
      else if (c === '"') str = false;
      continue;
    }
    if (c === '"') str = true;
    else if (c === "/" && text[i + 1] === "/") { const nl = text.indexOf("\n", i); if (nl < 0) return null; i = nl; }
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  return null;
}

/** `caption:` au premier niveau des arguments (pas dans une image, un tableau ou un texte imbriqué). */
function hasTopLevelCaption(args: string): boolean {
  let depth = 0;
  let str = false;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (str) { if (c === "\\") i++; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (depth === 0 && args.startsWith("caption", i) && !/[\w-]/.test(args[i - 1] ?? " ") && /^caption\s*:/.test(args.slice(i, i + 20))) return true;
  }
  return false;
}

/** Ce qui reste à faire dans un fichier .typ. */
export function scanText(file: string, text: string): ReadyIssue[] {
  const out: ReadyIssue[] = [];
  const lines = text.split("\n");
  lines.forEach((raw, i) => {
    const line = raw.replace(/\r$/, "");
    // Définition d'une fonction (#let todo(body) = …) : pas un oubli.
    const def = /^\s*#let\s+[\w-]+\(/.test(line);
    if (!def && TODO.test(line)) out.push({ kind: "todo", file, line: i + 1, text: short(line) });
    if (!def && !isComment(line) && HIGHLIGHT.test(line)) out.push({ kind: "highlight", file, line: i + 1, text: short(line) });
    if (!isComment(line) && EMPTY_LANG.some((r) => r.test(line))) out.push({ kind: "lang", file, line: i + 1, text: short(line) });
  });
  // Figures sans légende : #figure( … ) sans « caption: » au premier niveau.
  const re = /(^|[^\w.-])figure\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const open = m.index + m[0].length - 1;
    const lineNo = text.slice(0, open).split("\n").length;
    const line = lines[lineNo - 1] ?? "";
    if (isComment(line) || /^\s*#?let\s/.test(line) || /show\s+figure/.test(line)) continue;
    const args = callArgs(text, open);
    if (args !== null && !hasTopLevelCaption(args)) out.push({ kind: "caption", file, line: lineNo, text: short(line) });
  }
  return out;
}

/** Trie par groupe, puis par fichier et ligne. */
export function sortIssues(list: ReadyIssue[]): ReadyIssue[] {
  const order = READY_GROUPS.map((g) => g[0]);
  return [...list].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.file.localeCompare(b.file) || a.line - b.line);
}
