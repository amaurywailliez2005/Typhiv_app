import { describe, expect, it } from "vitest";
import { buildTree, flatten } from "./tree";
import type { Entry } from "../api";

const e = (path: string, is_dir = false): Entry => ({ path, is_dir, kind: is_dir ? "dir" : "typst", size: 0 });

describe("buildTree", () => {
  const tree = buildTree([e("main.typ"), e("chapitres", true), e("chapitres/b.typ"), e("chapitres/a.typ"), e("assets", true), e("assets/x.typ"), e("zeta.typ")]);
  it("met les dossiers avant les fichiers puis trie par nom", () => {
    expect(tree.map((n) => n.name)).toEqual(["assets", "chapitres", "main.typ", "zeta.typ"]);
    expect(tree[1].children.map((n) => n.name)).toEqual(["a.typ", "b.typ"]);
  });
  it("calcule la profondeur", () => {
    expect(tree[1].depth).toBe(0);
    expect(tree[1].children[0].depth).toBe(1);
  });
  it("masque le contenu des dossiers repliés", () => {
    expect(flatten(tree, new Set(["chapitres"])).map((n) => n.entry.path)).toEqual(["assets", "assets/x.typ", "chapitres", "main.typ", "zeta.typ"]);
    expect(flatten(tree, new Set()).length).toBe(7);
  });
  it("trie les nombres naturellement", () => {
    expect(buildTree([e("ch10.typ"), e("ch2.typ")]).map((n) => n.name)).toEqual(["ch2.typ", "ch10.typ"]);
  });
});
