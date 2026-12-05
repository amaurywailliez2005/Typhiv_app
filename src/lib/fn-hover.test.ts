import { describe, expect, it } from "vitest";
import { fnTip, wordAt } from "./fn-hover";

describe("bulle d'aide des fonctions du projet", () => {
  it("trouve le nom sous la souris, tirets compris", () => {
    const l = '#code-fichier(read("a.py"), [Titre])';
    expect(wordAt(l, 3)).toBe("code-fichier");
    expect(wordAt(l, 1)).toBe("code-fichier");
    expect(wordAt(l, 13)).toBe("code-fichier"); // juste avant la parenthèse
    expect(wordAt("#photo(x)", 2)).toBe("photo");
    expect(wordAt("a + b", 2)).toBeNull();
    expect(wordAt("12pt", 1)).toBeNull();
    expect(wordAt("#légende", 3)).toBe("légende");
  });
  it("bulle en trois parties : comment l'écrire (avec #), son commentaire, où elle est définie", () => {
    expect(fnTip({ name: "photo", params: "img, legende: none", file: "layout/0_lib.typ", line: 12, doc: "Photo centrée" }))
      .toEqual({ usage: "#photo(img, legende: none)", doc: "Photo centrée", file: "layout/0_lib.typ", line: 12 });
    expect(fnTip({ name: "todo", params: "body", file: "lib.typ", line: 1, doc: "" }).doc).toBe("");
  });
});
