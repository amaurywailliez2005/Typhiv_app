// Palette de symboles : [nom Typst, caractère affiché, mots-clés pour la recherche].
export interface Sym { name: string; ch: string; kw?: string }
export interface SymGroup { title: string; items: Sym[] }

const s = (name: string, ch: string, kw = ""): Sym => ({ name, ch, kw });

export const SYMBOL_GROUPS: SymGroup[] = [
  { title: "Lettres grecques", items: [
    s("alpha", "α"), s("beta", "β"), s("gamma", "γ"), s("delta", "δ"), s("epsilon", "ε"), s("zeta", "ζ"), s("eta", "η"), s("theta", "θ"),
    s("iota", "ι"), s("kappa", "κ"), s("lambda", "λ"), s("mu", "μ"), s("nu", "ν"), s("xi", "ξ"), s("pi", "π"), s("rho", "ρ"),
    s("sigma", "σ"), s("tau", "τ"), s("upsilon", "υ"), s("phi", "φ"), s("chi", "χ"), s("psi", "ψ"), s("omega", "ω"),
    s("Gamma", "Γ"), s("Delta", "Δ"), s("Theta", "Θ"), s("Lambda", "Λ"), s("Xi", "Ξ"), s("Pi", "Π"), s("Sigma", "Σ"), s("Phi", "Φ"), s("Psi", "Ψ"), s("Omega", "Ω"),
  ] },
  { title: "Opérateurs", items: [
    s("plus.minus", "±"), s("minus.plus", "∓"), s("times", "×", "multiplier"), s("div", "÷", "diviser"), s("dot.op", "⋅", "point"), s("star.op", "⋆"),
    s("sum", "∑", "somme"), s("product", "∏", "produit"), s("integral", "∫", "intégrale"), s("integral.double", "∬"), s("integral.cont", "∮"),
    s("partial", "∂", "dérivée"), s("nabla", "∇", "gradient"), s("sqrt", "√", "racine"), s("infinity", "∞", "infini"), s("compose", "∘"),
  ] },
  { title: "Relations", items: [
    s("eq.not", "≠", "différent"), s("approx", "≈", "environ"), s("equiv", "≡"), s("prop", "∝", "proportionnel"), s("lt.eq", "≤", "inférieur"), s("gt.eq", "≥", "supérieur"),
    s("lt.double", "≪"), s("gt.double", "≫"), s("tilde.op", "∼"), s("tilde.eq", "≃"), s("eq.def", "≝"), s("colon.eq", "≔"),
  ] },
  { title: "Ensembles et logique", items: [
    s("in", "∈", "appartient"), s("in.not", "∉"), s("subset", "⊂"), s("subset.eq", "⊆"), s("supset", "⊃"), s("union", "∪"), s("sect", "∩", "intersection"),
    s("emptyset", "∅", "vide"), s("forall", "∀", "pour tout"), s("exists", "∃", "il existe"), s("nexists", "∄"), s("and", "∧"), s("or", "∨"), s("not", "¬"),
    s("NN", "ℕ", "entiers naturels"), s("ZZ", "ℤ", "entiers relatifs"), s("QQ", "ℚ", "rationnels"), s("RR", "ℝ", "réels"), s("CC", "ℂ", "complexes"),
  ] },
  { title: "Flèches", items: [
    s("arrow.r", "→"), s("arrow.l", "←"), s("arrow.t", "↑"), s("arrow.b", "↓"), s("arrow.l.r", "↔"), s("arrow.r.double", "⇒", "implique"),
    s("arrow.l.r.double", "⇔", "équivaut"), s("arrow.r.long", "⟶"), s("arrow.r.bar", "↦", "associe"), s("arrow.r.hook", "↪"), s("harpoons.rtlb", "⇌", "équilibre"),
  ] },
  { title: "Physique et unités", items: [
    s("degree", "°", "degré"), s("planck", "ℎ"), s("planck.reduce", "ℏ"), s("angstrom", "Å"), s("ohm", "Ω"), s("dagger", "†"), s("prime", "′"), s("prime.double", "″"),
    s("hbar", "ℏ"), s("ell", "ℓ"), s("Re", "ℜ"), s("Im", "ℑ"), s("aleph", "ℵ"),
  ] },
  { title: "Texte et ponctuation", items: [
    s("quote.l.double", "«"), s("quote.r.double", "»"), s("dots.h", "…", "points de suspension"), s("dash.en", "–"), s("dash.em", "—"), s("bullet", "•"),
    s("section", "§"), s("pilcrow", "¶"), s("copyright", "©"), s("trademark", "™"), s("euro", "€"), s("check", "✓"), s("crossmark", "✗"), s("star", "★"),
  ] },
];

/** Vrai si la position est à l'intérieur d'une formule `$ … $` (comptage simple des `$` non échappés avant le curseur). */
export function insideMath(textBefore: string): boolean {
  let n = 0;
  for (let i = 0; i < textBefore.length; i++) {
    if (textBefore[i] === "\\") i++;
    else if (textBefore[i] === "$") n++;
  }
  return n % 2 === 1;
}

/** Code à insérer : le nom seul dans une formule, `$nom$` dans le texte. */
export function symbolCode(name: string, inMath: boolean): string {
  return inMath ? name : `$${name}$`;
}

export const FORMULAS: Sym[] = [
  s("frac", "a/b", "fraction"), s("sqrt", "√x", "racine"), s("sum", "Σ", "somme"), s("integral", "∫", "intégrale"),
  s("lim", "lim", "limite"), s("mat", "[ ]", "matrice"), s("cases", "{", "cas"), s("vec", "→v", "vecteur"),
];
export const FORMULA_CODES: Record<string, string> = {
  frac: "frac(a, b)", sqrt: "sqrt(x)", sum: "sum_(i=1)^n i", integral: "integral_a^b f(x) dif x", lim: "lim_(x -> infinity) f(x)",
  mat: "mat(1, 2; 3, 4)", cases: "cases(x \"si\" x > 0, 0 \"sinon\")", vec: "vec(x, y, z)",
};
