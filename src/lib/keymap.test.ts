import { describe, expect, it } from "vitest";
import { ACTIONS, checkCombo, comboOf, defaultCombo, findAction } from "./keymap";

describe("keymap", () => {
  it("les raccourcis par défaut sont uniques", () => {
    const all = ACTIONS.map(defaultCombo);
    expect(new Set(all).size).toBe(all.length);
  });
  it("la personnalisation l'emporte et libère l'ancienne combinaison", () => {
    const save = ACTIONS.find((a) => a.id === "save")!;
    const o = { save: "Ctrl+Alt+S" };
    expect(comboOf(save, o)).toBe("Ctrl+Alt+S");
    expect(findAction("Ctrl+S", o)).toBeUndefined();
    expect(findAction("Ctrl+Alt+S", o)?.id).toBe("save");
  });
  it("détecte les conflits entre actions", () => {
    expect(checkCombo("Ctrl+K", {}, "save")).toMatch(/Palette/);
    expect(checkCombo("Ctrl+K", {}, "palette")).toBeNull();
  });
  it("la virgule des réglages", () => expect(findAction("Ctrl+Comma", {})?.id).toBe("settings"));
});
