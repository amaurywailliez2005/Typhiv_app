import { describe, expect, it } from "vitest";
import { combo, validateShortcut } from "./shortcuts";

const ev = (o: Partial<KeyboardEvent>) => ({ key: "a", code: "KeyA", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });

describe("combo", () => {
  it("ignore les touches modificatrices seules", () => expect(combo(ev({ key: "Control", code: "ControlLeft", ctrlKey: true }))).toBeNull());
  it("construit la combinaison", () => {
    expect(combo(ev({ key: "1", code: "Digit1", ctrlKey: true, altKey: true }))).toBe("Ctrl+Alt+1");
    expect(combo(ev({ ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+A");
  });

  describe("s'adapte au clavier de l'ordinateur (lettre écrite sur la touche)", () => {
    it("clavier suisse ou allemand (QWERTZ) : Z et Y sont inversés par rapport au clavier américain", () => {
      // La touche marquée Z est à la place du Y américain : le navigateur donne key « z », code « KeyY ».
      expect(combo(ev({ key: "z", code: "KeyY", altKey: true }))).toBe("Alt+Z");
      expect(combo(ev({ key: "y", code: "KeyZ", altKey: true }))).toBe("Alt+Y");
      expect(combo(ev({ key: "Z", code: "KeyY", altKey: true, shiftKey: true }))).toBe("Alt+Shift+Z");
    });

    it("clavier français (AZERTY) : lettres déplacées, chiffres sans Maj", () => {
      expect(combo(ev({ key: "a", code: "KeyQ", ctrlKey: true, altKey: true }))).toBe("Ctrl+Alt+A");
      expect(combo(ev({ key: "q", code: "KeyA", ctrlKey: true }))).toBe("Ctrl+Q");
      expect(combo(ev({ key: "w", code: "KeyZ", altKey: true }))).toBe("Alt+W");
      expect(combo(ev({ key: ",", code: "KeyM", altKey: true }))).toBe("Alt+M"); // pas une lettre : position
      // La touche 2 tape « é » sans Maj : on garde le chiffre écrit dessus.
      expect(combo(ev({ key: "é", code: "Digit2", ctrlKey: true, altKey: true }))).toBe("Ctrl+Alt+2");
      expect(combo(ev({ key: "&", code: "Digit1", altKey: true }))).toBe("Alt+1");
    });

    it("touche qui ne donne pas de lettre latine (cyrillique, AltGr, Option sur Mac) : sa position sert de secours", () => {
      expect(combo(ev({ key: "я", code: "KeyZ", ctrlKey: true }))).toBe("Ctrl+Z");
      expect(combo(ev({ key: "€", code: "KeyE", ctrlKey: true, altKey: true }))).toBe("Ctrl+Alt+E");
      expect(combo(ev({ key: "Ω", code: "KeyZ", altKey: true }))).toBe("Alt+Z");
    });

    it("les autres touches gardent leur nom habituel", () => {
      expect(combo(ev({ key: "F5", code: "F5", ctrlKey: true }))).toBe("Ctrl+F5");
      expect(combo(ev({ key: "Enter", code: "Enter", ctrlKey: true }))).toBe("Ctrl+Enter");
      expect(combo(ev({ key: "1", code: "Numpad1", altKey: true }))).toBe("Alt+Numpad1");
      expect(combo(ev({ key: "AltGraph", code: "AltRight", ctrlKey: true, altKey: true }))).toBeNull();
    });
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
