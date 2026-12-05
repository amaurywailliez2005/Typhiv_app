export const ZOOM_MIN = 1;
export const ZOOM_MAX = 6;

export const clampZoom = (z: number) => (Number.isFinite(z) ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) : ZOOM_MIN);

export interface Pan { x: number; y: number }

/** Garde la page dans la fenêtre : à zoom 1 (page entière) elle est centrée, sinon on ne peut pas la faire sortir. */
export function clampPan(p: Pan, zoom: number, w: number, h: number): Pan {
  const mx = Math.max(0, ((zoom - 1) * w) / 2);
  const my = Math.max(0, ((zoom - 1) * h) / 2);
  const fix = (v: number) => (v === 0 ? 0 : v); // évite -0
  return { x: fix(Math.min(mx, Math.max(-mx, p.x))), y: fix(Math.min(my, Math.max(-my, p.y))) };
}

/** Nouveau zoom autour d'un point (cx, cy) de la fenêtre, pour que ce point reste sous le curseur. */
export function zoomAt(zoom: number, pan: Pan, next: number, cx: number, cy: number, w: number, h: number): { zoom: number; pan: Pan } {
  const z = clampZoom(next);
  const k = z / zoom;
  const dx = cx - w / 2, dy = cy - h / 2;
  return { zoom: z, pan: clampPan({ x: dx - (dx - pan.x) * k, y: dy - (dy - pan.y) * k }, z, w, h) };
}

// ───────── zoom à deux doigts (pavé tactile) et Ctrl + molette ─────────
// Sous Windows (WebView2), écarter ou rapprocher deux doigts arrive comme une molette avec Ctrl enfoncé :
// petits deltaY pour le pavé tactile, ±100 environ par cran de molette. On borne l'écart pour qu'un cran ne saute pas trop.

/** Facteur multiplicatif pour un événement de molette avec Ctrl (deltaY < 0 : agrandir). */
export function pinchFactor(deltaY: number): number {
  if (!Number.isFinite(deltaY)) return 1;
  const d = Math.max(-40, Math.min(40, deltaY));
  return Math.exp(-d * 0.005);
}

export const PREVIEW_ZOOM_MIN = 40;
export const PREVIEW_ZOOM_MAX = 250;
/** Nouveau zoom de l'aperçu (en %), gardé entre 40 et 250 %. */
export const nextPreviewZoom = (zoom: number, deltaY: number) =>
  Math.min(PREVIEW_ZOOM_MAX, Math.max(PREVIEW_ZOOM_MIN, zoom * pinchFactor(deltaY)));

/** Défilement à appliquer après un zoom de rapport k pour garder sous les doigts le même point (position c dans la fenêtre). */
export const keepUnder = (scroll: number, c: number, k: number) => Math.max(0, (scroll + c) * k - c);

export const CODE_SIZE = 13;
export const CODE_SIZE_MIN = 9;
export const CODE_SIZE_MAX = 32;
/** Taille de lecture du code (pixels) après un geste, gardée entre 9 et 32. */
export const nextCodeSize = (size: number, deltaY: number) =>
  Math.min(CODE_SIZE_MAX, Math.max(CODE_SIZE_MIN, size * pinchFactor(deltaY)));
/** Taille enregistrée dans les réglages (valeur invalide : taille normale). */
export const codeSizeOf = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(CODE_SIZE_MAX, Math.max(CODE_SIZE_MIN, v)) : CODE_SIZE;

/** Zoom de l'aperçu multiplié par `f` (geste), gardé entre 40 et 250 %. */
export const scalePreviewZoom = (zoom: number, f: number) =>
  Math.min(PREVIEW_ZOOM_MAX, Math.max(PREVIEW_ZOOM_MIN, zoom * (Number.isFinite(f) && f > 0 ? f : 1)));
/** Taille du code multipliée par `f` (geste), gardée entre 9 et 32 px. */
export const scaleCodeSize = (size: number, f: number) =>
  Math.min(CODE_SIZE_MAX, Math.max(CODE_SIZE_MIN, size * (Number.isFinite(f) && f > 0 ? f : 1)));

/**
 * Raccourci clavier de zoom : Ctrl + « + » (ou « = »), Ctrl + « - », Ctrl + 0 (aussi pavé numérique et clavier AZERTY,
 * où le 0 de la rangée du haut donne « à »). Renvoie null pour toute autre touche.
 */
export function zoomKey(e: { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): "in" | "out" | "reset" | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  if (e.key === "+" || e.key === "=" || e.code === "NumpadAdd") return "in";
  if (e.key === "-" || e.code === "NumpadSubtract") return "out";
  if (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0") return "reset";
  return null;
}
