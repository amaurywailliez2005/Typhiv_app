import { describe, expect, it } from "vitest";
import { combo, validateShortcut } from "./shortcuts";

const ev = (o: Partial<KeyboardEvent>) => ({ key: "a", code: "KeyA", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });

describe("combo", () => {
  it("ignore les touches modificatrices seules", () => expect(combo(ev({ key: "Control", code: "ControlLeft", ctrlKey: true }))).toBeNull());
  it("construit la combinaison", () => {
    expect(combo(ev({ key: "1", code: "Digit1", ctrlKey: true, altKey: true }))).toBe("Ctrl+Alt+1");
    expect(combo(ev({ ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+A");
  });
});
describe("validateShortcut", () => {
  const taken = [{ id: "1", shortcut: "Ctrl+Alt+1", name: "Tableau" }];
  it("exige un modificateur", () => expect(validateShortcut("A", taken, "2")).toMatch(/Ctrl, Alt/));
  it("refuse les raccourcis réservés ou pris par l'application", () => {
    expect(validateShortcut("Ctrl+Z", taken, "2")).toMatch(/réservé/);
    expect(validateShortcut("Ctrl+S", taken, "2")).toMatch(/Enregistrer/);
  });
  it("refuse la touche Windows hors macOS", () => expect(validateShortcut("Cmd+Alt+1", taken, "2")).toMatch(/Windows/));
  it("refuse les doublons mais pas soi-même", () => {
    expect(validateShortcut("Ctrl+Alt+1", taken, "2")).toMatch(/Tableau/);
    expect(validateShortcut("Ctrl+Alt+1", taken, "1")).toBeNull();
  });
  it("accepte une combinaison libre", () => expect(validateShortcut("Ctrl+Alt+7", taken, "2")).toBeNull());
});
