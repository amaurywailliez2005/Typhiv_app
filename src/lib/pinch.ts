// Zoom par geste, quel que soit l'appareil :
//  - pavé tactile (deux doigts) : Chromium / WebView2 l'envoie comme une molette avec Ctrl enfoncé ;
//  - souris : Ctrl + molette ;
//  - écran tactile (deux doigts sur l'écran) : deux « pointeurs » tactiles dont on suit l'écartement.
// Le premier geste de chaque sorte est noté dans le journal (pour savoir ce que l'ordinateur envoie vraiment).
import { pinchFactor, zoomKey } from "./zoom";

export type ZoomFn = (factor: number, clientX: number, clientY: number) => void;

/** Rapport d'écartement entre deux mesures, borné pour qu'un saut de mesure ne fasse pas bondir le zoom. */
export function spreadFactor(prev: number, next: number): number {
  if (!(prev > 0) || !(next > 0)) return 1;
  return Math.min(1.25, Math.max(0.8, next / prev));
}

const seen = new Set<string>();
/** Note une seule fois par session chaque sorte de geste reçue. `log` : écriture dans le journal. */
export function noteGesture(kind: string, detail: string, log: (msg: string) => void) {
  if (seen.has(kind)) return;
  seen.add(kind);
  log(`geste reçu : ${kind} (${detail})`);
}

/**
 * Branche le zoom par geste sur un élément. Renvoie la fonction qui le débranche.
 * `log` : écrit dans le journal (facultatif).
 */
export function attachPinch(el: HTMLElement, onZoom: ZoomFn, log: (msg: string) => void = () => {}): () => void {
  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault(); // sinon toute la fenêtre zoome
    noteGesture("molette avec Ctrl", `deltaY=${Math.round(e.deltaY * 10) / 10}, mode=${e.deltaMode}`, log);
    onZoom(pinchFactor(e.deltaY), e.clientX, e.clientY);
  };
  // Écran tactile : deux doigts posés, on suit leur écartement.
  const touches = new Map<number, { x: number; y: number }>();
  let spread = 0;
  const dist = () => {
    const [a, b] = [...touches.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) { spread = dist(); noteGesture("deux doigts sur l'écran", "écran tactile", log); }
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== "touch" || !touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size !== 2) return;
    const d = dist();
    const f = spreadFactor(spread, d);
    spread = d;
    if (f === 1) return;
    const [a, b] = [...touches.values()];
    onZoom(f, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
  };
  const onUp = (e: PointerEvent) => { touches.delete(e.pointerId); if (touches.size < 2) spread = 0; };
  // Safari / certains pilotes : événements « gesture » (scale cumulée depuis le début du geste).
  let lastScale = 1;
  const onGestureStart = (e: Event) => { e.preventDefault(); lastScale = 1; noteGesture("geste (gesturestart)", "pilote particulier", log); };
  const onGestureChange = (e: Event) => {
    e.preventDefault();
    const g = e as Event & { scale?: number; clientX?: number; clientY?: number };
    if (!g.scale) return;
    const f = spreadFactor(lastScale, g.scale);
    lastScale = g.scale;
    const r = el.getBoundingClientRect();
    onZoom(f, g.clientX ?? r.left + r.width / 2, g.clientY ?? r.top + r.height / 2);
  };
  el.addEventListener("wheel", onWheel, { passive: false, capture: true });
  el.addEventListener("pointerdown", onDown);
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerup", onUp);
  el.addEventListener("pointercancel", onUp);
  el.addEventListener("gesturestart", onGestureStart);
  el.addEventListener("gesturechange", onGestureChange);
  return () => {
    el.removeEventListener("wheel", onWheel, { capture: true });
    el.removeEventListener("pointerdown", onDown);
    el.removeEventListener("pointermove", onMove);
    el.removeEventListener("pointerup", onUp);
    el.removeEventListener("pointercancel", onUp);
    el.removeEventListener("gesturestart", onGestureStart);
    el.removeEventListener("gesturechange", onGestureChange);
  };
}

/**
 * Le pincement du pavé tactile n'arrive à Typhive que si le zoom de WebView2 est activé (`zoomHotkeysEnabled`
 * dans tauri.conf.json : Tauri coupe sinon le pincement en même temps). En échange, on empêche ici le zoom de
 * TOUTE la fenêtre : Ctrl + molette / pincement et Ctrl + « + » / « - » ne font rien ailleurs que sur l'aperçu
 * et le code (qui gèrent ces gestes eux-mêmes avant). Ctrl + 0 reste libre : il remet la fenêtre à 100 % au besoin.
 */
export function blockPageZoom(win: Pick<Window, "addEventListener" | "removeEventListener">): () => void {
  const onWheel = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) e.preventDefault(); };
  const onKey = (e: KeyboardEvent) => {
    const k = zoomKey(e);
    if (k === "in" || k === "out") e.preventDefault();
  };
  win.addEventListener("wheel", onWheel as EventListener, { passive: false });
  win.addEventListener("keydown", onKey as EventListener);
  return () => {
    win.removeEventListener("wheel", onWheel as EventListener);
    win.removeEventListener("keydown", onKey as EventListener);
  };
}
