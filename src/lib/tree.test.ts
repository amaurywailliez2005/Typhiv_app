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

import { keepExtension } from "./tree";
describe("renommer sans retaper l'extension", () => {
  it("garde l'extension oubliée d'un fichier", () => {
    expect(keepExtension("code.typ", "code", false)).toBe("code.typ");
    expect(keepExtension("chap/code.typ", "parties/annexe", false)).toBe("parties/annexe.typ");
    expect(keepExtension("img/photo.PNG", "img/vue", false)).toBe("img/vue.PNG");
  });
  it("laisse une extension tapée, même différente, et les noms sans extension d'origine", () => {
    expect(keepExtension("code.typ", "code.md", false)).toBe("code.md");
    expect(keepExtension("code", "code.typ", false)).toBe("code.typ");
    expect(keepExtension("README", "LISEZMOI", false)).toBe("LISEZMOI");
    expect(keepExtension(".gitignore", "ignore", false)).toBe("ignore");
  });
  it("un point dans un dossier ne compte pas ; un dossier ne reçoit jamais d'extension", () => {
    expect(keepExtension("v1.2/code.typ", "v1.2/code", false)).toBe("v1.2/code.typ");
    expect(keepExtension("chapitres", "parties", true)).toBe("parties");
    expect(keepExtension("version.1", "version", true)).toBe("version");
  });
});
