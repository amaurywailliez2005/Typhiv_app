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
