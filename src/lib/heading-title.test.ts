import { describe, expect, it } from "vitest";
import { prettyHeading } from "./heading-title";

describe("prettyHeading", () => {
  it("rend les formules lisibles", () => {
    expect(prettyHeading("L'angle de déviation $Delta Phi$ selon la charge")).toBe("L'angle de déviation Δ Φ selon la charge");
    expect(prettyHeading("Loi de $x^2$ et $H_2$")).toBe("Loi de x² et H₂");
  });
  it("enlève le balisage", () => {
    expect(prettyHeading("Une *méthode* #emph[claire] <meth>")).toBe("Une méthode claire");
    expect(prettyHeading("Titre #h(1em) fin")).toBe("Titre fin");
  });
  it("ne plante jamais et garde le texte brut en dernier recours", () => {
    expect(prettyHeading("$")).toBe("$");
    expect(prettyHeading("Prix : 5\\$ et plus")).toBe("Prix : 5$ et plus");
  });
});
