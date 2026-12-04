import { describe, expect, it } from "vitest";
import { figSlug, renderImageTemplate, uniqueLabel } from "./fig-label";

describe("fig-label", () => {
  it("fabrique un nom sans accents ni espaces", () => {
    expect(figSlug("Schéma labo.png")).toBe("fig:schema-labo");
    expect(figSlug("assets/picture/essai.PNG")).toBe("fig:essai");
    expect(figSlug("???.png")).toBe("fig:image");
  });
  it("évite les doublons", () => {
    expect(uniqueLabel("fig:essai", ["fig:autre"])).toBe("fig:essai");
    expect(uniqueLabel("fig:essai", ["fig:essai", "fig:essai-2"])).toBe("fig:essai-3");
  });
  it("ajoute l'étiquette à un modèle personnalisé qui n'en a pas", () => {
    const base = '#figure(image("{path}"), caption: [Légende])';
    expect(renderImageTemplate(base, { name: "a", path: "a.png", label: "fig:a" })).toBe('#figure(image("a.png"), caption: [Légende]) <fig:a>');
    expect(renderImageTemplate(base + " <mon-id>", { name: "a", path: "a.png", label: "fig:a" })).toBe('#figure(image("a.png"), caption: [Légende]) <mon-id>');
    expect(renderImageTemplate("#image(\"{path}\") <{label}>", { name: "a", path: null, label: "fig:a" })).toBe('#image("{path}") <fig:a>');
  });
  it("ne double pas une étiquette écrite avec {name} (bug de la double étiquette <fig:x> <fig:x>)", () => {
    const tpl = '#figure(\n  image("{path}", width: 80%),\n  caption: [{name}],\n)<fig:{name}>';
    const out = renderImageTemplate(tpl, { name: "image-1", path: "../assets/image-1.png", label: "fig:image-1" });
    expect(out.endsWith(")<fig:image-1>")).toBe(true);
    expect(out.match(/<fig:/g)?.length).toBe(1);
  });
});
