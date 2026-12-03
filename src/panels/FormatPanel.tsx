import { formatCurrent } from "../actions";
import { editors } from "../lib/bridge";
import { toast, type Project } from "../store";

type Item = { label: string; sample: string; hint: string; style?: string; run: (h: NonNullable<(typeof editors)[string]>) => void };

const wrap = (b: string, a: string, p: string) => (h: NonNullable<(typeof editors)[string]>) => h.wrap(b, a, p);

const GROUPS: { title: string; items: Item[] }[] = [
  {
    title: "Texte",
    items: [
      { label: "Gras", sample: "B", style: "font-weight:700", hint: "Met le texte sélectionné en gras", run: wrap("*", "*", "texte en gras") },
      { label: "Italique", sample: "I", style: "font-style:italic", hint: "Penche le texte", run: wrap("_", "_", "texte en italique") },
      { label: "Souligné", sample: "S", style: "text-decoration:underline", hint: "Souligne le texte", run: wrap("#underline[", "]", "texte souligné") },
      { label: "Barré", sample: "B", style: "text-decoration:line-through", hint: "Barre le texte", run: wrap("#strike[", "]", "texte barré") },
      { label: "Surligné", sample: "A", style: "background:#ffe066;color:#222;padding:0 3px", hint: "Surligne en jaune", run: wrap("#highlight[", "]", "texte surligné") },
      { label: "Exposant", sample: "x²", hint: "Petit texte en haut (m², 1er)", run: wrap("#super[", "]", "2") },
      { label: "Indice", sample: "x₂", hint: "Petit texte en bas (H₂O)", run: wrap("#sub[", "]", "2") },
      { label: "Couleur", sample: "A", style: "color:#e5484d;font-weight:700", hint: "Change la couleur du texte (red, blue, green…)", run: wrap("#text(fill: red)[", "]", "texte en couleur") },
      { label: "Code", sample: "</>", hint: "Texte à chasse fixe, pour du code", run: wrap("`", "`", "code") },
    ],
  },
  {
    title: "Titres",
    items: [1, 2, 3, 4].map((n) => ({
      label: `Titre ${n}`, sample: `H${n}`, style: "font-weight:700",
      hint: n === 1 ? "Grand titre de chapitre (= Titre)" : `Sous-titre de niveau ${n} (${"=".repeat(n)} Titre)`,
      run: (h) => h.linePrefix("=".repeat(n) + " "),
    })),
  },
  {
    title: "Listes et blocs",
    items: [
      { label: "Liste à puces", sample: "•", hint: "Chaque ligne sélectionnée devient une puce", run: (h) => h.linePrefix("- ") },
      { label: "Liste numérotée", sample: "1.", hint: "Chaque ligne sélectionnée est numérotée", run: (h) => h.linePrefix("+ ") },
      { label: "Citation", sample: "❝", hint: "Bloc de citation", run: wrap("#quote(block: true)[", "]", "texte cité") },
      { label: "Centrer", sample: "≡", hint: "Centre le texte", run: wrap("#align(center)[", "]", "texte centré") },
      { label: "Note de bas de page", sample: "¹", hint: "Petite note en bas de la page", run: wrap("#footnote[", "]", "texte de la note") },
      { label: "Ligne de séparation", sample: "―", hint: "Trait horizontal", run: (h) => h.insert("\n#line(length: 100%)\n") },
      { label: "Saut de page", sample: "⏎", hint: "Passe à la page suivante", run: (h) => h.insert("\n#pagebreak()\n") },
    ],
  },
  {
    title: "Insérer",
    items: [
      { label: "Lien", sample: "🔗", hint: "Lien cliquable vers un site", run: (h) => h.wrap('#link("https://")[', "]", "texte du lien") },
      { label: "Image", sample: "▣", hint: "Image avec légende (changez le nom du fichier)", run: (h) => h.insertSnippet('#figure(\n  image("${1:images/photo.png}", width: 80%),\n  caption: [${2:Légende}],\n) <fig:${3:nom}>') },
      { label: "Tableau", sample: "▦", hint: "Tableau de 3 colonnes à remplir", run: (h) => h.insertSnippet('#table(\n  columns: 3,\n  [*${1:A}*], [*${2:B}*], [*${3:C}*],\n  [${4:1}], [${5:2}], [${6:3}],\n)') },
      { label: "Formule", sample: "∑", hint: "Formule mathématique dans le texte", run: (h) => h.wrap("$", "$", "x^2 + y^2") },
    ],
  },
];

/** Panneau pour débutants : mettre en forme sans connaître la syntaxe Typst. */
export function FormatPanel({ project }: { project: Project }) {
  const root = project.root;
  const go = (it: Item) => {
    const h = editors[root];
    if (!h) return toast("info", "Ouvrez d'abord un fichier .typ pour mettre en forme.");
    it.run(h);
  };
  return (
    <div className="space-y-4 px-3 pb-4">
      <p className="text-[11px] text-dim">Sélectionnez du texte dans l'éditeur, puis cliquez. Sans sélection, un exemple est inséré : remplacez-le simplement.</p>
      {GROUPS.map((g) => (
        <div key={g.title}>
          <div className="mb-1 text-[11px] font-semibold uppercase text-dim">{g.title}</div>
          <div className="grid grid-cols-2 gap-1">
            {g.items.map((it) => (
              <button key={it.label} title={it.hint} onMouseDown={(e) => e.preventDefault()} onClick={() => go(it)} className="flex items-center gap-2 rounded bg-raise px-2 py-1.5 text-left hover:bg-line">
                <span className="grid h-6 w-7 shrink-0 place-items-center rounded bg-pane text-[13px]" style={it.style ? Object.fromEntries(it.style.split(";").map((d) => d.split(":") as [string, string])) : undefined} data-no-i18n>{it.sample}</span>
                <span className="min-w-0 truncate text-[12px]">{it.label}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      <div>
        <div className="mb-1 text-[11px] font-semibold uppercase text-dim">Code</div>
        <button className="w-full rounded bg-raise px-2 py-1.5 text-left text-[12px] hover:bg-line" onClick={() => void formatCurrent()} title="Remet l'indentation et les espaces au propre (Ctrl+Alt+L)">Mettre le code au propre <span className="text-dim">Ctrl+Alt+L</span></button>
      </div>
    </div>
  );
}
