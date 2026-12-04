import { describe, expect, it } from "vitest";
import { isSpellOff, offFolderOf, renameInSpellOff, spellOffList, toggleSpellOff } from "./spell-scope";

describe("orthographe coupée par fichier ou dossier", () => {
  it("un fichier coupé, les autres vérifiés", () => {
    const l = toggleSpellOff([], "main/annexe.typ", false);
    expect(isSpellOff(l, "main/annexe.typ")).toBe(true);
    expect(isSpellOff(l, "main/annexe.typ.bak")).toBe(false);
    expect(isSpellOff(l, "main/intro.typ")).toBe(false);
  });
  it("un dossier coupé couvre tout son contenu, pas les dossiers au nom voisin", () => {
    const l = toggleSpellOff([], "code", true);
    expect(l).toEqual(["code/"]);
    expect(isSpellOff(l, "code/a.typ")).toBe(true);
    expect(isSpellOff(l, "code/sous/b.typ")).toBe(true);
    expect(isSpellOff(l, "code-source/a.typ")).toBe(false);
    expect(offFolderOf(l, "code/sous/b.typ")).toBe("code/");
  });
  it("recliquer réactive", () => {
    expect(toggleSpellOff(toggleSpellOff([], "a.typ", false), "a.typ", false)).toEqual([]);
    expect(toggleSpellOff(["code/"], "code/", true)).toEqual([]);
  });
  it("la liste suit un renommage de fichier ou de dossier", () => {
    expect(renameInSpellOff(["a.typ", "code/", "code/x.typ", "autre.typ"], "code", "src")).toEqual(["a.typ", "src/", "src/x.typ", "autre.typ"]);
    expect(renameInSpellOff(["a.typ"], "a.typ", "b.typ")).toEqual(["b.typ"]);
  });
  it("lit les préférences sans planter sur une valeur abîmée", () => {
    expect(spellOffList({ spellOff: { "/p": ["a.typ"] } }, "/p")).toEqual(["a.typ"]);
    expect(spellOffList({ spellOff: "n'importe quoi" }, "/p")).toEqual([]);
    expect(spellOffList({}, "/p")).toEqual([]);
  });
});
