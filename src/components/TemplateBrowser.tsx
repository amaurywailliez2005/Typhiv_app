import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, errMsg, type TemplateInfo, type UniCatalog, type UniTemplate } from "../api";
import { setPref } from "../actions";
import { currentLang } from "../i18n";
import { prettyName, searchUniverse, uniId } from "../lib/universe";
import { useStore } from "../store";
import { Btn, cx } from "./ui";
import { TemplateMenu } from "./TemplateMenu";

/** Section dépliable de la page de démarrage ; l'état ouvert/fermé est mémorisé dans les réglages. */
export function Section({ prefKey, title, count, right, children }: { prefKey: string; title: string; count?: number; right?: ReactNode; children: ReactNode }) {
  const open = useStore((s) => s.settings.prefs[prefKey] !== false);
  return (
    <section className="rounded-lg border border-line bg-pane/40">
      <div className="flex items-center gap-2 px-3 py-2">
        <button className="flex min-w-0 flex-1 items-center gap-2 text-left text-[13px] font-semibold hover:text-acc" aria-expanded={open} onClick={() => void setPref(prefKey, !open)}>
          <span className="w-3 text-dim">{open ? "▾" : "▸"}</span>
          <span>{title}</span>
          {count !== undefined && <span className="font-normal text-dim">({count})</span>}
        </button>
        {open && right}
      </div>
      {open && <div className="border-t border-line px-3 py-3">{children}</div>}
    </section>
  );
}

// ───────── aperçus du catalogue ─────────
// Petite image (~15 Ko) chargée quand la carte devient visible, 4 à la fois ; grande image seulement quand on agrandit.
// Gardées en mémoire pendant la session (au plus 300), jamais sur le disque.
const THUMB_KEEP = 300;
const thumbCache = new Map<string, Promise<string | null>>();
let running = 0;
const waiting: (() => void)[] = [];
function loadThumb(t: UniTemplate, large = false): Promise<string | null> {
  const key = uniId(t) + (large ? "#grand" : "");
  let p = thumbCache.get(key);
  if (!p) {
    p = new Promise<string | null>((resolve) => {
      const go = () => {
        running++;
        api.universeThumb(t.name, t.version, large).then(resolve, () => { thumbCache.delete(key); resolve(null); }).finally(() => { running--; waiting.shift()?.(); });
      };
      if (running < 4) go(); else waiting.push(go);
    });
    thumbCache.set(key, p);
    if (thumbCache.size > THUMB_KEEP) thumbCache.delete(thumbCache.keys().next().value!);
  }
  return p;
}

export function UniThumb({ t, className }: { t: UniTemplate; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let alive = true;
    const start = () => void loadThumb(t).then((u) => { if (!alive) return; if (u) setSrc(u); else setFailed(true); });
    if (typeof IntersectionObserver === "undefined") { start(); return () => { alive = false; }; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); start(); } }, { rootMargin: "200px" });
    io.observe(el);
    return () => { alive = false; io.disconnect(); };
  }, [t]);
  return (
    <div ref={box} className={cx("grid place-items-center overflow-hidden rounded bg-white", className)}>
      {src ? <img src={src} alt="" className="h-full w-full object-contain object-top" /> : <span className="text-2xl text-dim">{failed ? "📐" : "…"}</span>}
    </div>
  );
}

interface Card { id: string; name: string; description: string; source: string; uni?: UniTemplate; preview?: string | null; builtin: boolean }

const PAGE = 24;

/** « Modèles officiels » : ceux livrés avec Typhive + le catalogue de Typst, avec recherche et aperçu de la première page. */
export function OfficialTemplates({ tpls }: { tpls: TemplateInfo[] }) {
  const online = useStore((s) => s.online);
  const [cat, setCat] = useState<UniCatalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [zoom, setZoom] = useState<Card | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; t: TemplateInfo } | null>(null);

  const refresh = async () => {
    setLoading(true); setErr(null);
    try { await api.universeRefresh(); setCat(await api.universeList()); }
    catch (e) { setErr(errMsg(e)); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    let alive = true;
    void api.universeList().then((c) => {
      if (!alive) return;
      setCat(c);
      if (c.stale && online) void refresh();
    }).catch((e) => alive && setErr(errMsg(e)));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);
  useEffect(() => setShown(PAGE), [q]);

  const builtin: Card[] = useMemo(() => tpls.filter((x) => x.source !== "Mes modèles" && !x.id.startsWith("team:")).map((x) => ({ id: x.id, name: x.name, description: x.description, source: x.source, preview: x.preview, builtin: true })), [tpls]);
  const word = q.trim().toLowerCase();
  const builtinShown = word ? builtin.filter((b) => `${b.name} ${b.description}`.toLowerCase().includes(word)) : builtin;
  const found = useMemo(() => searchUniverse(cat?.items ?? [], q), [cat, q]);
  const uniCards: Card[] = found.map((u) => ({ id: uniId(u), name: prettyName(u.name), description: u.description, source: "Typst Universe", uni: u, builtin: false }));
  const visible = [...builtinShown, ...uniCards.slice(0, Math.max(0, shown - builtinShown.length))];
  const total = builtinShown.length + uniCards.length;
  const create = (id: string) => useStore.setState({ modal: { type: "welcome-new", tpl: id } });
  const never = cat !== null && cat.fetched === null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un modèle (thèse, CV, IEEE, lettre, poster…)" aria-label="Rechercher un modèle" className="min-w-[220px] flex-1 px-2 py-1.5" />
        <Btn title="Télécharge la dernière liste des modèles de Typst" disabled={loading || !online} onClick={() => void refresh()}>{loading ? "Chargement…" : "↻ Actualiser"}</Btn>
      </div>
      <div className="text-[11px] text-dim">
        {cat === null ? "Chargement du catalogue…" :
          never ? (online ? (loading ? "Téléchargement du catalogue des modèles de Typst…" : "Le catalogue des modèles de Typst n'est pas encore chargé.") : "Catalogue des modèles de Typst non téléchargé : connectez-vous à Internet une première fois (ensuite il marche hors ligne).") :
          <>{`Catalogue Typst Universe : ${cat.items.length} modèles · mis à jour le ${new Date((cat.fetched ?? 0) * 1000).toLocaleDateString(currentLang())}`}{!online && <> · <span>hors ligne</span></>}</>}
        {err && <span className="ml-2 text-bad" data-no-i18n>{err}</span>}
      </div>
      {visible.length === 0 ? (
        <div className="py-4 text-center text-dim">{q.trim() ? "Aucun modèle ne correspond à cette recherche." : "Aucun modèle à afficher."}</div>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {visible.map((c) => (
            <div key={c.id} className="group relative flex flex-col rounded border border-line bg-pane text-left hover:border-acc hover:bg-raise">
              <button className="flex flex-1 flex-col p-2 text-left" title={c.description} onClick={() => create(c.id)}
                onContextMenu={(e) => { if (!c.builtin) return; e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, t: tpls.find((x) => x.id === c.id)! }); }}>
                {c.uni ? <UniThumb t={c.uni} className="mb-1 h-28 w-full" />
                  : c.preview ? <img src={c.preview} alt="" className="mb-1 h-28 w-full rounded bg-white object-contain object-top" />
                  : <div className="mb-1 grid h-28 w-full place-items-center rounded bg-raise text-2xl text-dim">📐</div>}
                <span className="truncate text-[13px] font-medium" data-no-i18n={c.id.startsWith("bundled:") ? undefined : ""}>{c.name}</span>
                <span className="line-clamp-2 text-[11px] text-dim" data-no-i18n={c.id.startsWith("bundled:") ? undefined : ""}>{c.description}</span>
                <span className="mt-1 text-[10px] text-dim" data-no-i18n={c.source === "Inclus" ? undefined : ""}>{c.source}{c.uni ? ` · v${c.uni.version}` : ""}</span>
              </button>
              {c.uni && <button type="button" title="Agrandir l'aperçu de la première page" aria-label="Agrandir l'aperçu" className="absolute right-1 top-1 hidden rounded bg-pane/90 px-1.5 py-0.5 text-[12px] text-dim shadow hover:text-fg group-hover:block focus:block" onClick={() => setZoom(c)}>🔍</button>}
            </div>
          ))}
        </div>
      )}
      {visible.length < total && <div className="text-center"><Btn onClick={() => setShown((n) => n + PAGE)}>{`Afficher plus (${total - visible.length} restants)`}</Btn></div>}
      {zoom?.uni && <Zoom card={zoom} onClose={() => setZoom(null)} onCreate={() => { const id = zoom.id; setZoom(null); create(id); }} />}
      {menu && <TemplateMenu menu={menu} onClose={() => setMenu(null)} onUse={(t) => create(t.id)} onChanged={() => {}} />}
    </div>
  );
}

function Zoom({ card, onClose, onCreate }: { card: Card; onClose: () => void; onCreate: () => void }) {
  const u = card.uni!;
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    // La petite image d'abord (souvent déjà là), puis la grande ; si la grande manque, la petite reste.
    void loadThumb(u).then((s) => { if (alive && s) setSrc((cur) => cur ?? s); });
    void loadThumb(u, true).then((b) => { if (!alive) return; if (b) setSrc(b); else void loadThumb(u).then((s) => { if (alive && !s) setFailed(true); }); });
    return () => { alive = false; };
  }, [u]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const tags = [...u.categories, ...u.disciplines, ...u.keywords].filter((x, i, a) => a.indexOf(x) === i).slice(0, 10);
  return (
    <div className="fixed inset-0 z-[85] grid place-items-center bg-black/60 p-6" onMouseDown={onClose} role="dialog" aria-label="Aperçu du modèle">
      <div className="flex max-h-full w-full max-w-3xl flex-col gap-3 overflow-auto rounded-lg border border-line bg-pane p-4 shadow-2xl sm:flex-row" onMouseDown={(e) => e.stopPropagation()}>
        <div className="grid min-h-[200px] flex-1 place-items-center rounded bg-white p-1">
          {src ? <img src={src} alt="" className="max-h-[70vh] w-full object-contain" /> : <span className="text-dim">{failed ? "Pas d'aperçu (hors ligne ?)" : "…"}</span>}
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-64">
          <div className="text-[15px] font-semibold" data-no-i18n>{card.name}</div>
          <div className="text-[12px] text-dim" data-no-i18n>{u.name} · v{u.version}</div>
          <div className="text-[12px]" data-no-i18n>{u.description}</div>
          {u.authors.length > 0 && <div className="text-[11px] text-dim" data-no-i18n>{u.authors.join(", ")}</div>}
          {tags.length > 0 && <div className="flex flex-wrap gap-1">{tags.map((x) => <span key={x} className="rounded bg-raise px-1.5 py-0.5 text-[10px] text-dim" data-no-i18n>{x}</span>)}</div>}
          <div className="mt-auto flex justify-end gap-2 pt-2"><Btn kind="ghost" onClick={onClose}>Fermer</Btn><Btn kind="primary" onClick={onCreate}>Créer un projet</Btn></div>
        </div>
      </div>
    </div>
  );
}

/** « Mes modèles » : les modèles personnels, avec leur aperçu. */
export function MineTemplates({ tpls, onChanged }: { tpls: TemplateInfo[]; onChanged: () => void }) {
  const mine = tpls.filter((x) => x.source === "Mes modèles");
  const [menu, setMenu] = useState<{ x: number; y: number; t: TemplateInfo } | null>(null);
  const use = (id: string) => useStore.setState({ modal: { type: "welcome-new", tpl: id } });
  // Aperçu (première page) des modèles personnels qui n'en ont pas encore : calculé un par un, puis gardé sur le disque.
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const todo = mine.filter((x) => !x.preview).map((x) => x.id).join("|");
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const id of todo.split("|").filter(Boolean)) {
        if (!alive) return;
        try { const u = await api.templatePreview(id); if (alive) setPreviews((p) => ({ ...p, [id]: u })); } catch { /* pas d'aperçu : l'icône reste */ }
      }
    })();
    return () => { alive = false; };
  }, [todo]);
  if (mine.length === 0) return <div className="text-dim">Vous n'avez pas encore de modèle personnel. Dans un projet, ouvrez le menu « Dossier » puis choisissez « Ce projet est un modèle… », ou utilisez « Enregistrer le projet comme modèle… » (Ctrl+K).</div>;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {mine.map((t) => (
          <button key={t.id} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, t }); }} onClick={() => use(t.id)} className="flex flex-col rounded border border-line bg-pane p-2 text-left hover:border-acc hover:bg-raise" title={t.description}>
            {(t.preview ?? previews[t.id]) ? <img src={(t.preview ?? previews[t.id])!} alt="" className="mb-1 h-28 w-full rounded bg-white object-contain object-top" /> : <div className="mb-1 grid h-28 w-full place-items-center rounded bg-raise text-2xl text-dim">📐</div>}
            <span className="truncate text-[13px] font-medium" data-no-i18n>{t.name}</span>
            <span className="line-clamp-2 text-[11px] text-dim" data-no-i18n>{t.description}</span>
          </button>
        ))}
      </div>
      {menu && <TemplateMenu menu={menu} onClose={() => setMenu(null)} onUse={(t) => use(t.id)} onChanged={onChanged} />}
    </>
  );
}
