import { describe, expect, it, vi } from "vitest";
import { attachPinch, noteGesture, spreadFactor } from "./pinch";
import { scaleCodeSize, scalePreviewZoom } from "./zoom";

// Faux élément (les tests tournent sans navigateur) : un EventTarget de Node suffit.
const fakeEl = () => Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) }) as unknown as HTMLElement;
const ev = (type: string, props: Record<string, unknown>) => Object.assign(new Event(type, { cancelable: true }), props);

describe("zoom par geste", () => {
  it("écartement des doigts : rapport borné, mesures absurdes ignorées", () => {
    expect(spreadFactor(100, 110)).toBeCloseTo(1.1);
    expect(spreadFactor(100, 500)).toBe(1.25);
    expect(spreadFactor(100, 10)).toBe(0.8);
    expect(spreadFactor(0, 100)).toBe(1);
    expect(spreadFactor(100, Number.NaN)).toBe(1);
  });
  it("chaque sorte de geste n'est notée qu'une fois dans le journal", () => {
    const log = vi.fn();
    noteGesture("test-unique", "a", log);
    noteGesture("test-unique", "b", log);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toContain("test-unique");
  });
  it("tailles bornées, facteur invalide sans effet", () => {
    expect(scalePreviewZoom(100, 10)).toBe(250);
    expect(scalePreviewZoom(100, 0.01)).toBe(40);
    expect(scalePreviewZoom(100, Number.NaN)).toBe(100);
    expect(scaleCodeSize(13, 1.1)).toBeCloseTo(14.3);
    expect(scaleCodeSize(13, 100)).toBe(32);
    expect(scaleCodeSize(13, -1)).toBe(13);
  });
  it("pavé tactile (molette + Ctrl) : zoome et empêche le zoom de toute la fenêtre ; molette seule : rien", () => {
    const el = fakeEl();
    const zoom = vi.fn();
    const off = attachPinch(el, zoom);
    const pinch = ev("wheel", { deltaY: -20, deltaMode: 0, ctrlKey: true, clientX: 5, clientY: 6 });
    el.dispatchEvent(pinch);
    expect(pinch.defaultPrevented).toBe(true);
    expect(zoom).toHaveBeenCalledTimes(1);
    expect(zoom.mock.calls[0]![0]).toBeGreaterThan(1); // doigts écartés = plus grand
    expect(zoom.mock.calls[0]!.slice(1)).toEqual([5, 6]);
    const scroll = ev("wheel", { deltaY: 30, ctrlKey: false });
    el.dispatchEvent(scroll);
    expect(scroll.defaultPrevented).toBe(false);
    expect(zoom).toHaveBeenCalledTimes(1);
    off();
    el.dispatchEvent(ev("wheel", { deltaY: -20, ctrlKey: true }));
    expect(zoom).toHaveBeenCalledTimes(1); // débranché
  });
  it("écran tactile : deux doigts qui s'écartent agrandissent, centre entre les doigts", () => {
    const el = fakeEl();
    const zoom = vi.fn();
    attachPinch(el, zoom);
    const p = (type: string, id: number, x: number) => {
      el.dispatchEvent(ev(type, { clientX: x, clientY: 50, pointerId: id, pointerType: "touch" }));
    };
    p("pointerdown", 1, 100);
    p("pointerdown", 2, 200);
    p("pointermove", 2, 210); // écart 100 → 110
    expect(zoom).toHaveBeenCalledTimes(1);
    expect(zoom.mock.calls[0]![0]).toBeCloseTo(1.1);
    expect(zoom.mock.calls[0]![1]).toBe(155);
    p("pointerup", 2, 210);
    p("pointermove", 1, 50); // un seul doigt : simple défilement, pas de zoom
    expect(zoom).toHaveBeenCalledTimes(1);
  });
});

import { blockPageZoom } from "./pinch";
describe("la fenêtre entière ne zoome jamais", () => {
  it("bloque Ctrl + molette / pincement et Ctrl + « + » / « - », laisse passer le reste et Ctrl + 0", () => {
    const win = new EventTarget() as unknown as Window;
    const off = blockPageZoom(win);
    const fire = (type: string, props: Record<string, unknown>) => { const e = ev(type, props); win.dispatchEvent(e); return e.defaultPrevented; };
    const key = { ctrlKey: true, metaKey: false, altKey: false };
    expect(fire("wheel", { ctrlKey: true, deltaY: -5 })).toBe(true);
    expect(fire("wheel", { ctrlKey: false, deltaY: 30 })).toBe(false); // défilement normal
    expect(fire("keydown", { ...key, key: "+", code: "Equal" })).toBe(true);
    expect(fire("keydown", { ...key, key: "-", code: "Digit6" })).toBe(true);
    expect(fire("keydown", { ...key, key: "à", code: "Digit0" })).toBe(false); // Ctrl + 0 : remise à 100 % permise
    expect(fire("keydown", { ...key, key: "s", code: "KeyS" })).toBe(false);
    off();
    expect(fire("wheel", { ctrlKey: true, deltaY: -5 })).toBe(false);
  });
});
