import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { typstLanguage } from "./typst-lang";

function tokens(doc: string): [string, string][] {
  const state = EditorState.create({ doc, extensions: [typstLanguage] });
  const tree = ensureSyntaxTree(state, doc.length, 5000)!;
  const out: [string, string][] = [];
  tree.iterate({ enter: (n) => { if (n.name && n.name !== "Document") out.push([n.name, doc.slice(n.from, n.to)]); } });
  return out;
}
const has = (list: [string, string][], name: string, text: string) => list.some(([n, t]) => n === name && t === text);

describe("langage Typst", () => {
  it("repère titres, commentaires et fonctions", () => {
    const t = tokens('= Titre\n// note\n#set page(width: 10cm)\n#figure(caption: "ok")');
    expect(has(t, "heading", "= Titre")).toBe(true);
    expect(has(t, "comment", "// note")).toBe(true);
    expect(has(t, "keyword", "#set")).toBe(true);
    expect(has(t, "func", "#figure")).toBe(true);
    expect(has(t, "string", '"ok"')).toBe(true);
  });
  it("gère les formules, y compris sur plusieurs lignes", () => {
    const t = tokens("avant $x^2$ puis\n$ a + b\n  = c $\naprès");
    expect(t.filter(([n]) => n === "math").length).toBeGreaterThanOrEqual(3);
    expect(has(t, "heading", "après")).toBe(false);
  });
  it("gère les commentaires bloc sur plusieurs lignes", () => {
    const t = tokens("a /* un\ndeux */ b #let x = 1");
    expect(t.filter(([n]) => n === "comment").length).toBe(2);
    expect(has(t, "keyword", "#let")).toBe(true);
  });
  it("gère gras, italique, références, étiquettes, nombres", () => {
    const t = tokens("un *gras* et _italique_ voir @fig:a <fig:a> 12pt");
    expect(has(t, "strong", "*gras*")).toBe(true);
    expect(has(t, "emphasis", "_italique_")).toBe(true);
    expect(has(t, "labelName", "@fig:a")).toBe(true);
    expect(has(t, "labelName", "<fig:a>")).toBe(true);
    expect(has(t, "number", "12pt")).toBe(true);
  });
  it("n'italicise pas snake_case_mot", () => {
    expect(tokens("mon_nom_de_variable").some(([n]) => n === "emphasis")).toBe(false);
  });
  it("un titre n'est reconnu qu'en début de ligne", () => {
    expect(tokens("a = b").some(([n]) => n === "heading")).toBe(false);
  });
});

// Blocs ```langage : le code est coloré avec les couleurs de l'aperçu (thème « Typst Light » de Typst).
// Noms des jetons : rawKeyword (rouge), rawConstant (framboise), rawString (vert), rawEscape (bleu-vert),
// rawComment (gris), rawFunc (bleu) ; sans couleur = null (noms de variables, ponctuation).
describe("blocs de code ```langage", () => {
  const C = [
    "Avant le code.",
    "```C",
    "#include <stdio.h>",
    "#define LED_PIN GPIO_PIN_5",
    "/* plusieurs",
    "   lignes */",
    "int main(void) {",
    '  printf("Bonjour %d\\n", 42); // affiche',
    "  uint8_t val = (GPIOD->IDR >> n) & 0x01;",
    "  GPIOA->ODR |= (1 << 0);",
    "  return 0;",
    "}",
    "```",
    "= Titre après",
  ].join("\n");

  it("C (majuscule acceptée) : comme dans l'aperçu, mot par mot", () => {
    const t = tokens(C);
    // rouge : mots-clés, préprocesseur, types de base, opérateurs
    expect(has(t, "rawKeyword", "#include")).toBe(true);
    expect(has(t, "rawKeyword", "#define")).toBe(true);
    expect(has(t, "rawKeyword", "int")).toBe(true);
    expect(has(t, "rawKeyword", "void")).toBe(true);
    expect(has(t, "rawKeyword", "return")).toBe(true);
    expect(has(t, "rawKeyword", ">>")).toBe(true);
    expect(has(t, "rawKeyword", "&")).toBe(true);
    expect(has(t, "rawKeyword", "|=")).toBe(true);
    expect(has(t, "rawKeyword", "<<")).toBe(true);
    expect(has(t, "rawKeyword", "=")).toBe(true);
    // bleu : fonctions, types de bibliothèque, nom d'un #define
    expect(has(t, "rawFunc", "main")).toBe(true);
    expect(has(t, "rawFunc", "printf")).toBe(true);
    expect(has(t, "rawFunc", "uint8_t")).toBe(true);
    expect(has(t, "rawFunc", "LED_PIN")).toBe(true);
    // vert : chaînes (et le fichier d'un #include), avec le \n à part
    expect(has(t, "rawString", "<stdio.h>")).toBe(true);
    expect(has(t, "rawString", '"Bonjour %d')).toBe(true);
    expect(has(t, "rawEscape", "\\n")).toBe(true);
    expect(has(t, "rawString", '"')).toBe(true);
    // framboise : nombres
    expect(has(t, "rawConstant", "42")).toBe(true);
    expect(has(t, "rawConstant", "0x01")).toBe(true);
    // gris : commentaires
    expect(has(t, "rawComment", "// affiche")).toBe(true);
    expect(has(t, "rawComment", "/* plusieurs")).toBe(true);
    expect(has(t, "rawComment", "   lignes */")).toBe(true);
    // sans couleur : variables et flèche ->
    for (const plain of ["val", "GPIOD", "IDR", "GPIOA", "ODR", "n", "->"]) {
      expect(t.some(([, x]) => x === plain), plain).toBe(false);
    }
  });

  it("le bloc se ferme bien : le Typst qui suit redevient du Typst", () => {
    const t = tokens(C);
    expect(has(t, "heading", "= Titre après")).toBe(true);
    // et le #include du code n'est pas pris pour une fonction Typst
    expect(t.some(([n, x]) => n === "func" && x.startsWith("#"))).toBe(false);
  });

  it("un commentaire non fermé ne déborde pas après la fin du bloc", () => {
    const t = tokens("```c\n/* oublié\n```\n= Titre");
    expect(has(t, "heading", "= Titre")).toBe(true);
  });

  it("une chaîne non fermée ne déborde ni sur la ligne suivante ni après le bloc", () => {
    const t = tokens('```c\nchar *s = "oublié\nreturn 1;\n```\n= Titre');
    expect(has(t, "rawKeyword", "return")).toBe(true);
    expect(has(t, "heading", "= Titre")).toBe(true);
  });

  it("bloc sur une seule ligne : ```c int x = 1;``` puis du texte normal", () => {
    const t = tokens("voir ```c int x = 1;``` et *gras*");
    expect(has(t, "rawKeyword", "int")).toBe(true);
    expect(has(t, "rawConstant", "1")).toBe(true);
    expect(has(t, "strong", "*gras*")).toBe(true);
  });

  it("quatre accents graves : un ``` à l'intérieur ne ferme pas le bloc", () => {
    const t = tokens("````py\nx = '```'\nreturn\n````\n= Après");
    expect(has(t, "rawKeyword", "return")).toBe(true);
    expect(has(t, "heading", "= Après")).toBe(true);
  });

  it("Python : def, chaînes, commentaires #, True/None, fonctions intégrées", () => {
    const t = tokens("```python\ndef carre(x):\n    # au carré\n    print('ok')\n    return x * x if x else None\n```");
    expect(has(t, "rawKeyword", "def")).toBe(true);
    expect(has(t, "rawFunc", "carre")).toBe(true);
    expect(has(t, "rawFunc", "print")).toBe(true);
    expect(has(t, "rawString", "'ok'")).toBe(true);
    expect(has(t, "rawComment", "# au carré")).toBe(true);
    expect(has(t, "rawKeyword", "None")).toBe(true);
  });

  it("Rust : 'a n'ouvre pas une chaîne, macros, types", () => {
    const t = tokens("```rust\nfn f<'a>(s: &'a str) -> Option<u8> { println!(\"ok\"); let c = 'x'; }\n```");
    expect(has(t, "rawKeyword", "fn")).toBe(true);
    expect(has(t, "rawKeyword", "str")).toBe(true);
    expect(has(t, "rawFunc", "Option")).toBe(true);
    expect(has(t, "rawFunc", "println")).toBe(true);
    expect(has(t, "rawString", '"ok"')).toBe(true);
    expect(has(t, "rawString", "'x'")).toBe(true);
    expect(has(t, "rawKeyword", "let")).toBe(true);
  });

  it("SQL : mots-clés en majuscules ou minuscules", () => {
    const t = tokens("```sql\nSELECT nom FROM eleves where age > 18; -- majeurs\n```");
    expect(has(t, "rawKeyword", "SELECT")).toBe(true);
    expect(has(t, "rawKeyword", "where")).toBe(true);
    expect(has(t, "rawComment", "-- majeurs")).toBe(true);
  });

  it("langage inconnu ou absent : couleur unie, comme avant", () => {
    for (const doc of ["```\nint x = 1;\n```", "```inconnu\nint x = 1;\n```"]) {
      const t = tokens(doc);
      expect(t.some(([n]) => n.startsWith("raw"))).toBe(false);
      expect(t.some(([n, x]) => n === "monospace" && x.includes("int x"))).toBe(true);
    }
  });

  it("un `code` en ligne reste comme avant", () => {
    expect(has(tokens("le `x = 1` ici"), "monospace", "`x = 1`")).toBe(true);
  });

  it("tous les langages annoncés sont reconnus et colorent au moins un mot-clé", () => {
    const samples: Record<string, string> = {
      cpp: "class A {};", java: "public class A {}", js: "const a = 1;", ts: "interface A {}", go: "func main() {}",
      sh: "if true; then echo hi; fi", kotlin: "fun main() {}", swift: "func f() {}", php: "function f() {}", cs: "public class A {}",
    };
    for (const [lang, code] of Object.entries(samples)) {
      const t = tokens("```" + lang + "\n" + code + "\n```");
      expect(t.some(([n]) => n === "rawKeyword"), lang).toBe(true);
    }
  });

  it("thème clair : exactement les couleurs du thème « Typst Light » de l'aperçu", () => {
    // Recopiées de typst-library 0.15.1, src/text/raw.rs (RAW_THEME) : à revoir si Typst change de thème.
    const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");
    const light = css.slice(css.indexOf(':root[data-theme="light"]'));
    const want = { "--raw-kw": "#d73948", "--raw-const": "#b60157", "--raw-str": "#198810", "--raw-esc": "#1d6c76", "--raw-com": "#74747c", "--raw-fn": "#4b69c6" };
    for (const [v, color] of Object.entries(want)) {
      expect(light.slice(0, light.indexOf("}")), v).toContain(`${v}: ${color};`);
    }
    // et chaque couleur est bien reliée à sa classe
    for (const cls of ["kw", "const", "str", "esc", "com", "fn"]) {
      expect(css).toMatch(new RegExp(`\\.tok-raw-${cls} \\{ color: var\\(--raw-${cls}\\); \\}`));
    }
  });
});
