import { SYMBOL_GROUPS } from "./symbols";

const SYM: Record<string, string> = Object.fromEntries(SYMBOL_GROUPS.flatMap((g) => g.items.map((i) => [i.name, i.ch])));
const SUP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", n: "ⁿ" };
const SUB: Record<string, string> = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋" };

function mapAll(s: string, table: Record<string, string>): string | null {
  const out = [...s].map((c) => table[c]);
  return out.every(Boolean) ? out.join("") : null;
}

/** Formule $…$ → texte lisible : lettres grecques, exposants et indices simples. */
function prettyMath(m: string): string {
  let t = m.replace(/\b([A-Za-z]+)\b/g, (w) => SYM[w] ?? w);
  t = t.replace(/\^\(?([0-9+\-n]+)\)?/g, (all, e: string) => mapAll(e, SUP) ?? all);
  t = t.replace(/_\(?([0-9+\-]+)\)?/g, (all, e: string) => mapAll(e, SUB) ?? all);
  t = t.replace(/"([^"]*)"/g, "$1").replace(/\\\s?/g, "");
  return t.trim();
}

/** Titre entièrement produit par du code (ex. `= #i18n("appendix-title")`) : on montre son premier texte entre guillemets. */
function fromCode(raw: string): string | null {
  const s = /"([^"]+)"/.exec(raw)?.[1]?.trim();
  if (!s) return null;
  // « appendix-title » ou « appendix_title » → « Appendix title »
  const words = /^[\w.-]+$/.test(s) ? s.replace(/[-_.]+/g, " ").trim() : s;
  return words ? words[0]!.toUpperCase() + words.slice(1) : null;
}

/** Titre de plan lisible : enlève le balisage Typst (formules, *gras*, #fonctions, <étiquette>) sans jamais échouer.
 *  Un nom de fonction peut contenir chiffres, tirets et points (#i18n, #mon-titre, #utils.titre). */
export function prettyHeading(raw: string): string {
  try {
    let t = raw.replace(/\s*<[\w:.-]+>\s*$/, "");
    t = t.replace(/\$([^$]*)\$/g, (_m, inner: string) => prettyMath(inner));
    for (let i = 0; i < 3; i++) t = t.replace(/#[A-Za-z_][\w.-]*(?:\([^()]*\))?\[([^\[\]]*)\]/g, "$1");
    const code = t;
    t = t.replace(/#[A-Za-z_][\w.-]*\([^()]*\)/g, "").replace(/#[A-Za-z_][\w.-]*/g, "");
    t = t.replace(/(^|[\s(])[*_]([^*_]+)[*_](?=[\s).,;:!?]|$)/g, "$1$2").replace(/\\(.)/g, "$1").replace(/~/g, " ");
    t = t.replace(/\s+/g, " ").trim();
    return t || fromCode(code) || raw;
  } catch {
    return raw;
  }
}
