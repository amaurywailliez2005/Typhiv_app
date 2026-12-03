import { snippetCompletion, type Completion, type CompletionSource } from "@codemirror/autocomplete";
import type { RefReport } from "../api";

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

/** Complétion des fonctions Typst et des chemins de fichiers du projet à l'intérieur des guillemets. */
export function typstCompletions(getFiles: () => string[]): CompletionSource {
  return (ctx) => {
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
    return { from: word.from, options: completions, validFor: /^#[\w-]*$/ };
  };
}

/** Complétion des références : `@` puis clés de la bibliographie et étiquettes `<nom>`, avec l'info au survol. */
export function refCompletions(get: () => RefReport | undefined): CompletionSource {
  return (ctx) => {
    const m = ctx.matchBefore(/@[\w:.-]*/) ?? ctx.matchBefore(/cite\(<[\w:.-]*/);
    if (!m) return null;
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
