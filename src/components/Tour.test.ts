import { describe, expect, it } from "vitest";
import { frameOf, placeCard, stepAfter } from "./Tour";

const VW = 1200, VH = 700, W = 340;

describe("visite guidée : placement", () => {
  it("garde le cadre entièrement dans la fenêtre quand la cible touche le haut", () => {
    const f = frameOf({ left: 0, top: 0, right: 60, bottom: 700 }, VW, VH);
    expect(f.top).toBeGreaterThanOrEqual(0);
    expect(f.left).toBeGreaterThanOrEqual(0);
    expect(f.top + f.height).toBeLessThanOrEqual(VH);
  });
  it("laisse une marge visible au bord de la fenêtre", () => {
    const f = frameOf({ left: 0, top: 0, right: VW, bottom: VH }, VW, VH);
    expect(f).toEqual({ left: 2, top: 2, width: VW - 4, height: VH - 4 });
  });
  it("met la bulle à droite de la cible quand il y a la place", () => {
    const p = placeCard({ left: 0, top: 40, right: 60, bottom: 600 }, W, 200, VW, VH);
    expect(p.left).toBe(72);
    expect(p.top).toBe(40);
  });
  it("la bulle ne sort jamais en bas, même pour une cible basse", () => {
    const p = placeCard({ left: 100, top: 650, right: 300, bottom: 690 }, W, 260, VW, VH);
    expect(p.top + 260).toBeLessThanOrEqual(VH - 12);
  });
  it("la bulle ne sort jamais en haut", () => {
    const p = placeCard({ left: 100, top: -50, right: 300, bottom: 40 }, W, 200, VW, VH);
    expect(p.top).toBeGreaterThanOrEqual(12);
  });
  it("passe à gauche de la cible quand elle touche le bord droit", () => {
    const p = placeCard({ left: 900, top: 100, right: 1190, bottom: 300 }, W, 200, VW, VH);
    expect(p.left + W).toBeLessThanOrEqual(900);
    expect(p.left).toBeGreaterThanOrEqual(12);
  });
  it("centre la bulle quand il n'y a pas de cible, et la garde visible dans une toute petite fenêtre", () => {
    expect(placeCard(null, W, 200, VW, VH)).toEqual({ left: 430, top: 250 });
    const small = placeCard({ left: 0, top: 0, right: 100, bottom: 100 }, W, 400, 360, 300);
    expect(small.left).toBeGreaterThanOrEqual(12);
    expect(small.top).toBeGreaterThanOrEqual(12);
  });
});

describe("visite guidée : navigation", () => {
  // Sans projet ouvert, seules l'accueil (0), les notifications (6) et les réglages (7) sont à l'écran.
  const home = (i: number) => [0, 6, 7].includes(i);
  it("saute les étapes absentes en avançant", () => {
    expect(stepAfter(0, 1, home, 8)).toBe(6);
    expect(stepAfter(6, 1, home, 8)).toBe(7);
    expect(stepAfter(7, 1, home, 8)).toBeNull();
  });
  it("« Précédent » recule vraiment, au lieu de revenir sur la même étape", () => {
    expect(stepAfter(6, -1, home, 8)).toBe(0);
    expect(stepAfter(7, -1, home, 8)).toBe(6);
    expect(stepAfter(0, -1, home, 8)).toBeNull();
  });
  it("avec un projet ouvert, toutes les étapes se suivent une par une", () => {
    const all = () => true;
    expect(stepAfter(0, 1, all, 8)).toBe(1);
    expect(stepAfter(5, -1, all, 8)).toBe(4);
  });
});
