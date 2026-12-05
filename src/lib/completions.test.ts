import { describe, expect, it } from "vitest";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { fnSnippet, splitParams, typstCompletions } from "./completions";

describe("suggestions pour les fonctions du projet", () => {
  it("découpe les paramètres aux virgules de premier niveau seulement", () => {
    expect(splitParams("body")).toEqual(["body"]);
    expect(splitParams("img, legende: none, taille: (1em, 2em), sep: \", \"")).toEqual(["img", "legende: none", "taille: (1em, 2em)", 'sep: ", "']);
    expect(splitParams("")).toEqual([]);
    expect(splitParams("a, b …")).toEqual(["a", "b"]); // paramètres trop longs coupés par Typhive
  });
  it("paramètres obligatoires = champs à remplir ; facultatifs seulement s'il n'y a qu'eux", () => {
    expect(fnSnippet("todo-box", "body")).toBe("#todo-box(${body})");
    expect(fnSnippet("photo", "img, legende: none")).toBe("#photo(${img})");
    expect(fnSnippet("note", "couleur: red, titre: \"Note\"")).toBe('#note(couleur: ${red}, titre: ${"Note"})');
    expect(fnSnippet("vide", "")).toBe("#vide()");
    expect(fnSnippet("liste", "..elements")).toBe("#liste()");
    // Accolades échappées : elles ne doivent pas être prises pour des champs.
    expect(fnSnippet("bloc", "style: {}")).toBe("#bloc(style: ${\\{\\}})");
  });
  it("« #to » propose #todo-box du projet, en premier, avec ses paramètres", async () => {
    const state = EditorState.create({ doc: "Texte #to" });
    const src = typstCompletions(() => [], async () => [{ name: "todo-box", params: "body, couleur: red", file: "lib.typ", line: 3, doc: "Encadré à faire" }]);
    const res = await src(new CompletionContext(state, state.doc.length, false));
    expect(res).not.toBeNull();
    const first = res!.options[0]!;
    expect(first.label).toBe("#todo-box");
    expect(first.detail).toBe("(body, couleur: red) · lib.typ");
    expect(res!.options.some((o) => o.label === "#table")).toBe(true); // les fonctions Typst restent proposées
  });
  it("sans fonctions du projet (ou en cas d'échec de lecture) : les fonctions Typst seules", async () => {
    const state = EditorState.create({ doc: "#ta" });
    const src = typstCompletions(() => [], () => Promise.reject(new Error("illisible")));
    const res = await src(new CompletionContext(state, 3, false));
    expect(res!.options[0]!.label).toBe("#set");
  });
});
