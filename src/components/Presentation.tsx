import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { clampPan, zoomAt, type Pan } from "../lib/zoom";
import { useStore } from "../store";

/** Mode présentation : l'aperçu en plein écran, une page à la fois (flèches, espace, Échap pour quitter). */
export function Presentation() {
  const on = useStore((s) => s.presenting);
  const root = useStore((s) => s.panes[s.focus] ?? s.panes[0]);
  const pages = useStore((s) => (root ? s.projects[root]?.compile.pages : undefined));
  const [i, setI] = useState(0);
  const [src, setSrc] = useState<Record<number, string>>({});
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Pan>({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const size = () => { const r = box.current?.getBoundingClientRect(); return { w: r?.width ?? innerWidth, h: r?.height ?? innerHeight }; };
  const reset = () => { setZoom(1); setPan({ x: 0, y: 0 }); };
  const setZ = (next: number, cx?: number, cy?: number) => {
    const { w, h } = size();
    const r = zoomAt(zoom, pan, next, cx ?? w / 2, cy ?? h / 2, w, h);
    setZoom(r.zoom); setPan(r.pan);
  };
  const n = pages?.length ?? 0;
  // Les raccourcis sont posés une fois ; ils passent par cette référence pour toujours voir le zoom courant.
  const zoomRef = useRef<(f: number) => void>(() => {});
  const zoomKey = (f: number) => zoomRef.current(f);
  const quit = () => { useStore.setState({ presenting: false }); if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); };

  useEffect(() => {
    if (!on) return;
    setI(0); setSrc({}); setZoom(1); setPan({ x: 0, y: 0 });
    void box.current?.requestFullscreen?.().catch(() => {});
    const key = (e: KeyboardEvent) => {
      const next = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"], prev = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"];
      if (e.key === "Escape") quit();
      else if (e.key === "+" || e.key === "=") zoomKey(1.25);
      else if (e.key === "-" || e.key === "_") zoomKey(0.8);
      else if (e.key === "0") zoomKey(0);
      else if (next.includes(e.key)) { setI((x) => Math.min(x + 1, Math.max(n - 1, 0))); zoomKey(0); }
      else if (prev.includes(e.key)) { setI((x) => Math.max(x - 1, 0)); zoomKey(0); }
      else if (e.key === "Home") setI(0);
      else if (e.key === "End") setI(Math.max(n - 1, 0));
      else return;
      e.preventDefault(); e.stopPropagation();
    };
    const fs = () => { if (!document.fullscreenElement) useStore.setState({ presenting: false }); };
    window.addEventListener("keydown", key, true);
    document.addEventListener("fullscreenchange", fs);
    return () => { window.removeEventListener("keydown", key, true); document.removeEventListener("fullscreenchange", fs); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);

  useEffect(() => {
    if (!on || !root || !pages) return;
    let alive = true;
    for (const k of [i, i + 1, i - 1]) {
      const pg = pages[k];
      if (!pg || src[k]) continue;
      api.renderPage(root, pg.index, pg.hash, Math.min(4096, Math.round(window.screen.width * (window.devicePixelRatio || 1) * 2))).then((r) => {
        if (!alive || !r) return;
        const url = r.kind === "svg" ? URL.createObjectURL(new Blob([r.data], { type: "image/svg+xml" })) : r.data;
        setSrc((s) => ({ ...s, [k]: url }));
      }).catch(() => {});
    }
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, i, root, pages]);

  zoomRef.current = (f: number) => { if (f === 0) reset(); else setZ(zoom * f); };

  // Molette / pincement : écouteur natif non passif, sinon la fenêtre elle-même zoomerait avec Ctrl+molette.
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelRef.current = (e: WheelEvent) => {
    e.preventDefault();
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    if (e.ctrlKey || e.metaKey) { // pincement du pad ou Ctrl+molette
      setZ(zoom * Math.exp(-e.deltaY / 200), e.clientX - r.left, e.clientY - r.top);
    } else if (zoom > 1) { // deux doigts sur le pad : on se déplace dans la page zoomée
      setPan((p) => clampPan({ x: p.x - e.deltaX, y: p.y - e.deltaY }, zoom, r.width, r.height));
    } else if (Math.abs(e.deltaY) > 30) { // page entière : la molette tourne les pages
      setI((x) => (e.deltaY > 0 ? Math.min(x + 1, Math.max(n - 1, 0)) : Math.max(x - 1, 0)));
    }
  };
  useEffect(() => {
    const el = box.current;
    if (!on || !el) return;
    const h = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener("wheel", h, { passive: false });
    return () => el.removeEventListener("wheel", h);
  }, [on]);

  if (!on) return null;
  return (
    <div ref={box} className={"fixed inset-0 z-[100] select-none overflow-hidden bg-black " + (zoom > 1 ? "cursor-grab active:cursor-grabbing" : "")}
      onDoubleClick={() => (zoom > 1 ? reset() : setZ(2.5))}
      onPointerDown={(e) => { if (zoom > 1) { drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y, moved: false }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } }}
      onPointerMove={(e) => { const d = drag.current; if (!d) return; const { w, h } = size(); if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4) d.moved = true; setPan(clampPan({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y }, zoom, w, h)); }}
      onPointerUp={() => { drag.current = null; }}
      onClick={(e) => { if (zoom > 1) return; const r = e.currentTarget.getBoundingClientRect(); setI((x) => e.clientX - r.left < r.width / 3 ? Math.max(x - 1, 0) : Math.min(x + 1, Math.max(n - 1, 0))); }}>
      {n === 0 ? <p className="grid h-full place-items-center text-neutral-400">Rien à présenter : le document n'est pas encore compilé.</p>
        : src[i] ? <img src={src[i]} alt={`Page ${i + 1}`} className="absolute inset-0 h-full w-full object-contain" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: "center" }} draggable={false} />
        : <p className="grid h-full place-items-center text-neutral-500">Chargement…</p>}
      <div className="pointer-events-none absolute bottom-3 right-4 text-[12px] text-neutral-500" data-no-i18n>{n ? `${i + 1} / ${n}${zoom > 1 ? ` · ${Math.round(zoom * 100)} %` : ""}` : ""}</div>
      <div className="pointer-events-none absolute bottom-3 left-4 text-[12px] text-neutral-600">Ctrl+molette ou +/− : zoom · double-clic : zoom / page entière</div>
      <button className="absolute right-4 top-3 rounded bg-neutral-800/70 px-2 py-1 text-[12px] text-neutral-300 hover:bg-neutral-700" onClick={(e) => { e.stopPropagation(); quit(); }}>Quitter (Échap)</button>
    </div>
  );
}
