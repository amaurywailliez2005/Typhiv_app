import { describe, expect, it } from "vitest";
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
