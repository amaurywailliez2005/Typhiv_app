import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api";
import { ensurePage, followJump, setNear } from "../actions";
import { previews } from "../lib/bridge";
import { useStore, type Project } from "../store";
import { cx } from "./ui";
import { keepUnder, scalePreviewZoom, zoomKey } from "../lib/zoom";
import { attachPinch } from "../lib/pinch";

/** Demande le dessin de la page quand elle approche de l'écran, et signale quand elle s'en éloigne (pour libérer la mémoire). */
function useVisible(root: string, hash: string, needs: boolean, px: number, scroller: React.RefObject<HTMLDivElement | null>) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          setNear(root, hash, e.isIntersecting);
          if (e.isIntersecting && needs) void ensurePage(root, hash, px);
        }
      },
      { root: scroller.current, rootMargin: "1200px 0px" },
    );
    io.observe(el);
    return () => { io.disconnect(); setNear(root, hash, false); };
  }, [root, hash, needs, px, scroller]);
  return ref;
}

function PageView({ root, pg, w, h, ok, px, scroller, children, onClick }: {
  root: string; pg: Project["compile"]["pages"][number]; w: number; h: number; ok: boolean; px: number;
  scroller: React.RefObject<HTMLDivElement | null>; children: React.ReactNode;
  onClick: (e: React.MouseEvent<HTMLImageElement>) => void;
}) {
  const needs = !pg.url || (pg.kind === "png" && pg.px !== px);
  const ref = useVisible(root, pg.hash, needs, px, scroller);
  // Anti-clignotement : l'ancienne image reste affichée tant que la nouvelle n'est pas entièrement chargée.
  const [shown, setShown] = useState(pg.url);
  useEffect(() => {
    if (!pg.url || pg.url === shown) return;
    let alive = true;
    const im = new Image();
    im.onload = im.onerror = () => { if (alive) setShown(pg.url); };
    im.src = pg.url;
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pg.url]);
  return (
    <div ref={ref} data-page={pg.index} className="preview-page relative shrink-0" style={{ width: w, height: h, opacity: ok ? 1 : 0.6 }}>
      {shown ? (
        <img src={shown} alt={`Page ${pg.index + 1}`} width={w} height={h} draggable={false} className="cursor-pointer select-none" onClick={onClick} />
      ) : (
        <div className="grid h-full w-full place-items-center bg-white text-[11px] text-neutral-400">Page {pg.index + 1}</div>
      )}
      {children}
    </div>
  );
}

export function Preview({ root, project }: { root: string; project: Project }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [zoom, setZoom] = useState(100);
  // Zoom à deux doigts / Ctrl + molette : le point sous les doigts reste en place (défilement corrigé après le rendu).
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const anchor = useRef<{ x: number; y: number; k: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const zoomAround = (f: number, cx0: number, cy0: number) => {
      const z = zoomRef.current, next = scalePreviewZoom(z, f);
      if (next === z) return;
      const r = el.getBoundingClientRect();
      const prev = anchor.current;
      anchor.current = { x: cx0 - r.left, y: cy0 - r.top, k: (prev?.k ?? 1) * (next / z) };
      zoomRef.current = next;
      setZoom(next);
    };
    const detach = attachPinch(el, zoomAround, (m) => void api.logEvent("INFO", `aperçu — ${m}`));
    // Clavier : Ctrl + « + » / « - » / 0 agit sur l'aperçu quand la souris est dessus (avant l'éditeur, même s'il a le curseur).
    let mouse: { x: number; y: number } | null = null;
    const onMove = (e: PointerEvent) => { mouse = { x: e.clientX, y: e.clientY }; };
    const onLeave = () => { mouse = null; };
    const onKey = (e: KeyboardEvent) => {
      const k = mouse && zoomKey(e);
      if (!k || !mouse || useStore.getState().modal) return;
      e.preventDefault();
      e.stopPropagation();
      if (k === "reset") { zoomRef.current = 100; setZoom(100); return; }
      zoomAround(k === "in" ? 1.1 : 1 / 1.1, mouse.x, mouse.y);
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    window.addEventListener("keydown", onKey, true);
    return () => {
      detach();
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  useLayoutEffect(() => {
    const el = box.current, a = anchor.current;
    anchor.current = null;
    if (!el || !a) return;
    el.scrollLeft = keepUnder(el.scrollLeft, a.x, a.k);
    el.scrollTop = keepUnder(el.scrollTop, a.y, a.k);
  }, [zoom]);
  const [flash, setFlash] = useState<{ page: number; x: number; y: number; key: number } | null>(null);
  const hits = useStore((s) => s.previewHits);
  const { pages, diagnostics, ok, done, busy } = project.compile;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // Largeur arrondie, et changements de moins de 2 px ignorés : évite toute boucle de mise en page.
    const measure = () => setWidth((w) => (Math.abs(w - el.clientWidth) < 2 ? w : el.clientWidth));
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  const maxW = Math.max(1, ...pages.map((p) => p.width));
  const scale = ((width - 40) / maxW) * (zoom / 100);

  useEffect(() => {
    previews[root] = {
      scrollTo(page, _x, y) {
        const el = box.current?.querySelector<HTMLElement>(`[data-page="${page - 1}"]`);
        if (el && box.current) box.current.scrollTo({ top: el.offsetTop + y * scale - box.current.clientHeight / 3, behavior: "smooth" });
      },
      reveal(page, _x, y) {
        const el = box.current?.querySelector<HTMLElement>(`[data-page="${page - 1}"]`);
        const b = box.current;
        if (!el || !b) return;
        const top = el.offsetTop + y * scale;
        if (top > b.scrollTop + 40 && top < b.scrollTop + b.clientHeight - 60) return; // déjà sous les yeux
        b.scrollTo({ top: top - b.clientHeight / 3, behavior: "smooth" });
      },
      flash(page, x, y) {
        setFlash({ page, x, y, key: Date.now() });
        setTimeout(() => setFlash(null), 1700);
      },
    };
    return () => { delete previews[root]; };
  }, [root, scale]);

  // Quand la sélection de résultats change dans la recherche, on y défile
  useEffect(() => {
    if (hits.root !== root || !hits.hits.length) return;
    const h = hits.hits[hits.index];
    if (h) previews[root]?.scrollTo(h.page, h.x, h.y);
  }, [hits, root]);

  const errors = diagnostics.filter((d) => d.severity === "error");

  const onClick = async (e: React.MouseEvent<HTMLImageElement>, index: number, pw: number, ph: number) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = await api.previewClick(root, index + 1, ((e.clientX - r.left) / r.width) * pw, ((e.clientY - r.top) / r.height) * ph).catch(() => null);
    if (t) await followJump(root, t);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--preview-bg)]">
      <div className="flex items-center justify-between border-b border-line bg-pane px-3 py-1.5 text-[12px]">
        <span className="text-dim">Aperçu · {pages.length} page{pages.length > 1 ? "s" : ""} · clic = aller au code</span>
        <span className="flex items-center gap-2">
          <button className="text-dim hover:text-fg" onClick={() => setZoom(Math.max(40, Math.round(zoom) - 10))} aria-label="Dézoomer">−</button>
          <button className="w-10 text-center text-[11px] text-dim hover:text-fg" onClick={() => setZoom(100)} title="Ajuster à la largeur. Pour zoomer : souris sur l'aperçu puis Ctrl + « + » / Ctrl + « - » (Ctrl + 0 : taille normale), ou Ctrl + molette">{Math.round(zoom)}%</button>
          <button className="text-dim hover:text-fg" onClick={() => setZoom(Math.min(250, Math.round(zoom) + 10))} aria-label="Zoomer">+</button>
          <span className={cx(errors.length ? "text-bad" : busy ? "text-warn" : "text-ok")}>
            {errors.length ? `✕ ${errors.length} erreur${errors.length > 1 ? "s" : ""}` : busy ? "Compilation…" : done ? `✓ ${project.compile.ms} ms` : ""}
          </span>
        </span>
      </div>
      {!ok && pages.length > 0 && (
        <div className="bg-bad/15 px-3 py-1.5 text-[11px] text-bad">Compilation échouée : dernier rendu valide affiché. Voir les erreurs soulignées dans le code.</div>
      )}
      <div ref={box} className="min-h-0 flex-1 overflow-auto p-5" style={{ scrollbarGutter: "stable", touchAction: "pan-x pan-y" }}>
        {pages.length === 0 && (
          <div className="mx-auto mt-16 max-w-sm text-center text-dim">
            {errors.length ? (
              <>
                <div className="text-bad">{errors[0].message}</div>
                <div className="mt-1 text-[11px]">{errors[0].file ?? ""}{errors[0].file ? `:${errors[0].line}` : ""}</div>
              </>
            ) : done ? "Le document est vide." : "Choisissez un fichier principal (★ dans la liste des fichiers) ou ouvrez un fichier .typ."}
          </div>
        )}
        <div className="flex w-max min-w-full flex-col items-center gap-4">
          {pages.map((pg) => {
            const w = pg.width * scale, h = pg.height * scale;
            return (
              <PageView key={pg.index} root={root} pg={pg} w={w} h={h} ok={ok} px={Math.min(1800, Math.ceil((w * (window.devicePixelRatio || 1)) / 100) * 100)} scroller={box} onClick={(e) => void onClick(e, pg.index, pg.width, pg.height)}>
                {hits.root === root && hits.hits.map((hit, i) => hit.page === pg.index + 1 && (
                  <div key={i} className={cx("pointer-events-none absolute rounded-sm", i === hits.index ? "bg-warn/60 outline outline-2 outline-warn" : "bg-warn/35")}
                    style={{ left: hit.x * scale, top: hit.y * scale, width: hit.w * scale, height: hit.h * scale }} />
                ))}
                {flash && flash.page === pg.index + 1 && (
                  <div key={flash.key} className="locate-box pointer-events-none absolute rounded border-2 border-acc bg-acc/25" style={{ left: flash.x * scale - 6, top: flash.y * scale - 12, width: 120 * scale, height: 18 * scale }} />
                )}
              </PageView>
            );
          })}
        </div>
      </div>
    </div>
  );
}
