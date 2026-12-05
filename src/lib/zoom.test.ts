import { describe, expect, it } from "vitest";
import { clampPan, clampZoom, zoomAt } from "./zoom";

describe("zoom de la présentation", () => {
  it("borne le zoom entre page entière et 6×", () => {
    expect(clampZoom(0.2)).toBe(1);
    expect(clampZoom(50)).toBe(6);
    expect(clampZoom(NaN)).toBe(1);
  });
  it("centre la page quand elle est entière", () => {
    expect(clampPan({ x: 300, y: -200 }, 1, 1000, 800)).toEqual({ x: 0, y: 0 });
  });
  it("empêche de sortir la page de la fenêtre quand on a zoomé", () => {
    expect(clampPan({ x: 9999, y: -9999 }, 2, 1000, 800)).toEqual({ x: 500, y: -400 });
  });
  it("garde le point visé sous le curseur", () => {
    const r = zoomAt(1, { x: 0, y: 0 }, 2, 750, 400, 1000, 800);
    // le point (750, 400) est à +250 px du centre ; après ×2 il faut décaler de -250 pour qu'il reste en place
    expect(r.zoom).toBe(2);
    expect(r.pan).toEqual({ x: -250, y: 0 });
  });
  it("revient à la page entière quand on dézoome à 1", () => {
    const z = zoomAt(3, { x: 400, y: 300 }, 1, 100, 100, 1000, 800);
    expect(z.zoom).toBe(1);
    expect(z.pan).toEqual({ x: 0, y: 0 });
  });
});

import { codeSizeOf, keepUnder, nextCodeSize, nextPreviewZoom, pinchFactor } from "./zoom";

describe("zoom à deux doigts et Ctrl + molette", () => {
  it("écarter les doigts agrandit, les rapprocher réduit ; un cran de molette ne saute pas trop", () => {
    expect(pinchFactor(-10)).toBeGreaterThan(1);
    expect(pinchFactor(10)).toBeLessThan(1);
    expect(pinchFactor(0)).toBe(1);
    expect(pinchFactor(NaN)).toBe(1);
    // Un cran de molette (deltaY ±100) est borné : au plus ~22 % par cran.
    expect(pinchFactor(-100)).toBeCloseTo(pinchFactor(-40));
    expect(pinchFactor(-100)).toBeLessThan(1.25);
    // Aller-retour : on revient à la même taille.
    expect(pinchFactor(-7) * pinchFactor(7)).toBeCloseTo(1);
  });
  it("le zoom de l'aperçu reste entre 40 et 250 %", () => {
    expect(nextPreviewZoom(100, -10)).toBeGreaterThan(100);
    let z = 100;
    for (let i = 0; i < 200; i++) z = nextPreviewZoom(z, -40);
    expect(z).toBe(250);
    for (let i = 0; i < 400; i++) z = nextPreviewZoom(z, 40);
    expect(z).toBe(40);
  });
  it("garde sous les doigts le même point de la page", () => {
    // Point à 100 px dans la fenêtre, défilement 300 : point du document à 400. Zoom ×2 → 800, toujours à 100 px.
    expect(keepUnder(300, 100, 2)).toBe(700);
    expect(keepUnder(0, 50, 0.5)).toBe(0); // jamais de défilement négatif
  });
  it("taille du code entre 9 et 32 px ; une valeur enregistrée invalide redonne la taille normale", () => {
    let s = 13;
    for (let i = 0; i < 200; i++) s = nextCodeSize(s, -40);
    expect(s).toBe(32);
    for (let i = 0; i < 400; i++) s = nextCodeSize(s, 40);
    expect(s).toBe(9);
    expect(codeSizeOf("grand")).toBe(13);
    expect(codeSizeOf(100)).toBe(32);
    expect(codeSizeOf(15)).toBe(15);
  });
});

import { zoomKey } from "./zoom";
describe("raccourcis clavier du zoom", () => {
  const k = (key: string, code = "", extra: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) =>
    zoomKey({ key, code, ctrlKey: true, metaKey: false, altKey: false, ...extra });
  it("Ctrl + / - / 0, pavé numérique et AZERTY compris", () => {
    expect(k("+", "Equal")).toBe("in");
    expect(k("=", "Equal")).toBe("in");
    expect(k("+", "NumpadAdd")).toBe("in");
    expect(k("-", "Digit6")).toBe("out"); // AZERTY : le - est sur la touche 6
    expect(k("-", "NumpadSubtract")).toBe("out");
    expect(k("à", "Digit0")).toBe("reset"); // AZERTY : Ctrl + 0 donne « à »
    expect(k("0", "Numpad0")).toBe("reset");
    expect(k("+", "Equal", { ctrlKey: false, metaKey: true })).toBe("in"); // Mac
  });
  it("sans Ctrl, avec Alt ou autre touche : rien", () => {
    expect(k("+", "Equal", { ctrlKey: false })).toBeNull();
    expect(k("+", "Equal", { altKey: true })).toBeNull();
    expect(k("s", "KeyS")).toBeNull();
  });
});
