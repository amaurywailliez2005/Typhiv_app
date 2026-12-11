import { snippetCompletion, type Completion, type CompletionSource } from "@codemirror/autocomplete";
import type { RefReport } from "../api";
import { syntaxTree } from "@codemirror/language";
import { t } from "../i18n";
import type { KnownPerson } from "./directory";

// [nom, modèle (avec ${} pour les champs à remplir), description]
const FUNCS: [string, string, string][] = [
  ["set", "#set ${}", "Règle de style"],
  ["show", "#show ${}: ${}", "Règle d'affichage"],
  ["let", "#let ${name} = ${}", "Variable ou fonction"],
  ["import", '#import "${}": ${*}', "Importer"],
  ["include", '#include "${}"', "Inclure un fichier"],
  ["image", '#image("${}", width: ${80%})', "Image (png, jpg, svg, pdf)"],
  ["figure", "#figure(\n  ${},\n  caption: [${}],\n) <fig:${}>", "Figure avec légende et étiquette"],
  ["table", "#table(\n  columns: ${2},\n  [${}], [${}],\n)", "Tableau"],
  ["grid", "#grid(\n  columns: ${2},\n  gutter: ${1em},\n  [${}], [${}],\n)", "Grille"],
  ["columns", "#columns(${2})[\n  ${}\n]", "Colonnes"],
  ["align", "#align(${center})[${}]", "Alignement"],
  ["text", "#text(${size: 12pt})[${}]", "Style de texte"],
  ["page", "#page(${})[${}]", "Page"],
  ["pagebreak", "#pagebreak()", "Saut de page"],
  ["heading", "#heading(level: ${1})[${}]", "Titre"],
  ["link", '#link("${}")[${}]', "Lien"],
  ["footnote", "#footnote[${}]", "Note de bas de page"],
  ["outline", "#outline()", "Table des matières"],
  ["bibliography", '#bibliography("${refs.bib}")', "Bibliographie"],
  ["cite", "#cite(<${}>)", "Citation"],
  ["box", "#box(${})[${}]", "Boîte en ligne"],
  ["block", "#block(${})[${}]", "Bloc"],
  ["rect", "#rect(${})[${}]", "Rectangle"],
  ["circle", "#circle(${})[${}]", "Cercle"],
  ["line", "#line(length: ${100%})", "Ligne"],
  ["v", "#v(${1em})", "Espace vertical"],
  ["h", "#h(${1em})", "Espace horizontal"],
  ["lorem", "#lorem(${50})", "Texte d'exemple"],
  ["list", "#list(${})", "Liste à puces"],
  ["enum", "#enum(${})", "Liste numérotée"],
  ["strong", "#strong[${}]", "Gras"],
  ["emph", "#emph[${}]", "Italique"],
  ["raw", '#raw("${}", lang: "${}")', "Code"],
  ["quote", "#quote(block: true)[${}]", "Citation"],
  ["numbering", '#set heading(numbering: "${1.1}")', "Numérotation"],
  ["datetime", "#datetime.today().display()", "Date du jour"],
  ["counter", "#counter(${page}).display()", "Compteur"],
  ["place", "#place(${top + right})[${}]", "Placement flottant"],
  ["rotate", "#rotate(${90deg})[${}]", "Rotation"],
  ["scale", "#scale(${50%})[${}]", "Mise à l'échelle"],
  ["pad", "#pad(${1em})[${}]", "Marge intérieure"],
  ["stack", "#stack(dir: ${ltr}, spacing: ${1em}, ${}, ${})", "Empilement"],
  ["underline", "#underline[${}]", "Souligné"],
  ["smallcaps", "#smallcaps[${}]", "Petites capitales"],
  ["upper", "#upper[${}]", "Majuscules"],
  ["context", "#context ${}", "Contexte"],
];

const completions = FUNCS.map(([name, tpl, detail]) =>
  snippetCompletion(tpl, { label: "#" + name, detail, type: "function", boost: name === "set" || name === "image" || name === "table" ? 2 : 0 }),
);

/** Complétion des fonctions Typst (et de celles du projet, en tête) et des chemins de fichiers à l'intérieur des guillemets. */
export function typstCompletions(getFiles: () => string[], getFns?: () => Promise<ProjectFn[]>): CompletionSource {
  return async (ctx) => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);
    const inPath = /(include|import|image|bibliography|read|csv|json|yaml|toml|xml)\s*\(?\s*"([^"]*)$/.exec(before);
    if (inPath) {
      const kind = inPath[1]!;
      const accept = kind === "image" ? /\.(png|jpe?g|gif|svg|webp|pdf)$/i : kind === "bibliography" ? /\.(bib|ya?ml)$/i : kind === "include" || kind === "import" ? /\.typ$/i : /./;
      const files = getFiles().filter((f) => accept.test(f));
      return {
        from: ctx.pos - inPath[2]!.length,
        options: files.map((f) => ({ label: f, type: "file", detail: kind === "image" ? "image" : kind === "bibliography" ? "bibliographie" : /\.typ$/i.test(f) ? "fichier Typst" : "fichier", boost: f.includes("/") ? 0 : 1 })),
        validFor: /^[^"]*$/,
      };
    }
    const word = ctx.matchBefore(/#[\w-]*/);
    if (!word || (word.from === word.to && !ctx.explicit)) return null;
    const mine = getFns ? projectFnCompletions(await getFns().catch(() => [])) : [];
    return { from: word.from, options: [...mine, ...completions], validFor: /^#[\w-]*$/ };
  };
}

/** Dans un commentaire, « @ » propose les personnes connues (et jamais les références, qui n'y auraient aucun sens). */
export function peopleCompletions(get: () => KnownPerson[]): CompletionSource {
  return (ctx) => {
    const m = ctx.matchBefore(/@[\p{L}\p{N}_.-]*/u);
    if (!m || !inComment(ctx)) return null;
    const before = ctx.state.sliceDoc(Math.max(0, m.from - 1), m.from);
    if (/[\p{L}\p{N}_.-]/u.test(before)) return null; // une adresse e-mail
    const options = get().filter((p) => p.handle).map((p): Completion => ({ label: p.handle, type: "text", detail: [p.label !== p.handle ? p.label : "", p.login ? "@" + p.login : "", p.me ? t("(vous)") : ""].filter(Boolean).join(" · ") }));
    return options.length ? { from: m.from + 1, options, validFor: /^[\p{L}\p{N}_.-]*$/u } : null;
  };
}

/** Le curseur est-il dans un commentaire ? (« // » ou « /* », mais pas « https:// » ni un texte entre guillemets) */
const inComment = (ctx: { state: Parameters<typeof syntaxTree>[0]; pos: number }) => syntaxTree(ctx.state).resolveInner(ctx.pos, -1).name === "comment";

/** Complétion des références : `@` puis clés de la bibliographie et étiquettes `<nom>`, avec l'info au survol. */
export function refCompletions(get: () => RefReport | undefined): CompletionSource {
  return (ctx) => {
    const m = ctx.matchBefore(/@[\w:.-]*/) ?? ctx.matchBefore(/cite\(<[\w:.-]*/);
    if (!m || inComment(ctx)) return null;
    const r = get();
    if (!r) return null;
    const isCite = m.text.startsWith("cite");
    const from = isCite ? m.to - (m.text.length - m.text.indexOf("<") - 1) : m.from + 1;
    const opts: Completion[] = [
      ...r.entries.map((e): Completion => ({
        label: e.key, type: "text", detail: [e.authors.split(";")[0], e.year].filter(Boolean).join(" · "), boost: 2,
        info: () => { const d = document.createElement("div"); d.textContent = `${e.title}${e.authors ? "\n" + e.authors : ""}${e.year ? "\n" + e.year : ""}`; d.style.whiteSpace = "pre-wrap"; d.style.maxWidth = "320px"; return d; },
      })),
      ...r.labels.map(([n, f, l]): Completion => ({ label: n, type: "variable", detail: `étiquette · ${f}:${l}` })),
    ];
    if (!opts.length) return null;
    return { from, options: opts, validFor: /^[\w:.-]*$/ };
  };
}

// ───────── fonctions définies dans le projet (#let nom(…) = …) ─────────

/** Découpe « a, b: (1, 2), c: "x, y" » aux virgules de premier niveau (pas dans les parenthèses ni les guillemets). */
export function splitParams(params: string): string[] {
  const out: string[] = [];
  let depth = 0, inStr = false, cur = "";
  for (let i = 0; i < params.length; i++) {
    const c = params[i]!;
    if (inStr) { cur += c; if (c === "\\") cur += params[++i] ?? ""; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  if (cur.trim() && cur.trim() !== "…") out.push(cur.trim().replace(/\s*…$/, ""));
  return out;
}

/** Accolades échappées : dans un modèle CodeMirror, `${…}` / `#{…}` marquent les champs à remplir. */
const escTpl = (s: string) => s.replace(/[{}]/g, (c) => "\\" + c);

/**
 * Modèle à insérer pour une fonction du projet : les paramètres sans valeur par défaut deviennent des champs à
 * remplir (Tab pour passer au suivant). Les paramètres facultatifs (`nom: défaut`) ne sont insérés que s'il n'y a
 * qu'eux ; ils restent visibles dans la description de la suggestion.
 */
export function fnSnippet(name: string, params: string): string {
  const ps = splitParams(params);
  const required = ps.filter((p) => !p.includes(":") && !p.startsWith(".."));
  const named = ps.filter((p) => p.includes(":"));
  const fields = required.length
    ? required.map((p) => "${" + escTpl(p) + "}")
    : named.map((p) => { const i = p.indexOf(":"); return escTpl(p.slice(0, i).trim()) + ": ${" + escTpl(p.slice(i + 1).trim()) + "}"; });
  return `#${escTpl(name)}(${fields.join(", ")})`;
}

export interface ProjectFn { name: string; params: string; file: string; line: number; doc: string }

/** Suggestions pour les fonctions du projet (en tête de liste) : `#todo-box` → `#todo-box(${body})`. */
export function projectFnCompletions(fns: ProjectFn[]): Completion[] {
  return fns.map((f) =>
    snippetCompletion(fnSnippet(f.name, f.params), {
      label: "#" + f.name,
      detail: `(${f.params}) · ${f.file}`,
      info: () => {
        const d = document.createElement("div");
        d.textContent = `#${f.name}(${f.params})${f.doc ? "\n\n" + f.doc : ""}\n\n${f.file}:${f.line}`;
        d.style.whiteSpace = "pre-wrap";
        d.style.maxWidth = "360px";
        return d;
      },
      type: "function",
      boost: 5,
    }),
  );
}
