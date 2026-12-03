import { describe, expect, it } from "vitest";
import { translateDiag, translateHint } from "./typst-errors";

describe("erreurs Typst", () => {
  it("traduit les messages connus en français", () => {
    expect(translateDiag("unknown variable: titre", "fr").text).toBe("Variable inconnue : titre");
    expect(translateDiag("file not found (searched at img/a.png)", "fr").text).toContain("img/a.png");
    expect(translateDiag("expected length, found string", "fr").text).toBe("Length attendu, mais string trouvé");
  });
  it("traduit en allemand", () => {
    expect(translateDiag("unclosed delimiter", "de").text).toBe("Nicht geschlossenes Trennzeichen");
  });
  it("garde l'original pour le petit texte, et rien en anglais", () => {
    expect(translateDiag("unclosed delimiter", "fr").original).toBe("unclosed delimiter");
    expect(translateDiag("unclosed delimiter", "en")).toEqual({ text: "unclosed delimiter", original: null });
  });
  it("laisse en anglais ce qui n'est pas reconnu", () => {
    expect(translateDiag("something totally new happened", "fr")).toEqual({ text: "something totally new happened", original: null });
  });
  it("traduit les astuces", () => {
    expect(translateHint("did you mean `table`?", "fr").text).toContain("table");
  });
});
