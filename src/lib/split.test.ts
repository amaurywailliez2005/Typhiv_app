import { describe, expect, it } from "vitest";
import { clampPreviewPct, pctFromPointer, PREVIEW_DEFAULT } from "./split";

describe("séparateur code / aperçu", () => {
  it("garde la valeur dans les bornes", () => {
    expect(clampPreviewPct(5)).toBe(15);
    expect(clampPreviewPct(99)).toBe(80);
    expect(clampPreviewPct(50)).toBe(50);
  });
  it("retombe sur la valeur par défaut si la valeur enregistrée est invalide", () => {
    expect(clampPreviewPct(undefined)).toBe(PREVIEW_DEFAULT);
    expect(clampPreviewPct("x")).toBe(PREVIEW_DEFAULT);
    expect(clampPreviewPct(NaN)).toBe(PREVIEW_DEFAULT);
  });
  it("calcule la part de l'aperçu depuis la position de la souris", () => {
    expect(pctFromPointer(600, 0, 1000)).toBe(40);
    expect(pctFromPointer(0, 0, 1000)).toBe(80);
    expect(pctFromPointer(1000, 0, 1000)).toBe(15);
    expect(pctFromPointer(10, 0, 0)).toBe(PREVIEW_DEFAULT);
  });
});
