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
