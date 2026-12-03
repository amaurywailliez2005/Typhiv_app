export const PREVIEW_DEFAULT = 42;
export const PREVIEW_MIN = 15;
export const PREVIEW_MAX = 80;

/** Largeur de l'aperçu (en % de la zone) : garde-fous pour que ni le code ni l'aperçu ne disparaissent. */
export function clampPreviewPct(v: unknown): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : PREVIEW_DEFAULT;
  return Math.min(PREVIEW_MAX, Math.max(PREVIEW_MIN, Math.round(n * 10) / 10));
}

/** Part de l'aperçu (en %) quand la poignée est à `x`, dans une zone qui va de `left` à `left + width`. */
export function pctFromPointer(x: number, left: number, width: number): number {
  if (width <= 0) return PREVIEW_DEFAULT;
  return clampPreviewPct(((left + width - x) / width) * 100);
}
