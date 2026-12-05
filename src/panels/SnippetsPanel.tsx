import { useEffect, useMemo, useState } from "react";
import { exportSnippets, importSnippets, insertSnippet, moveSnippetScope, persistProjectSnippets, persistSnippets } from "../actions";
import { api, errMsg, type CatalogItem, type Snippet } from "../api";
import { combo, validateShortcut } from "../lib/shortcuts";
import { setPref } from "../actions";
import { toast, useStore } from "../store";
import { Btn, cx } from "../components/ui";

function Catalog({ installed, onInstall }: { installed: Snippet[]; onInstall: (i: CatalogItem) => void }) {
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const reposPref = useStore((st) => st.settings.prefs["snippetRepos"]);
  const repos = useMemo(() => (Array.isArray(reposPref) ? (reposPref as string[]) : []), [reposPref]);
  const online = useStore((st) => st.online);
  const load = async (refresh: boolean) => {
    setBusy(true);
    try { const r = await api.snippetCatalog(refresh && online); setItems(r.items); setProblems(r.problems); } catch (e) { toast("error", errMsg(e)); } finally { setBusy(false); }
  };
  useEffect(() => { if (open && items === null) void load(true); }, [open]);
  const has = (i: CatalogItem) => installed.some((x) => x.name === i.name && x.body === i.body);
  return (
    <div className="mt-3 rounded border border-line p-2">
      <button className="flex w-full items-center gap-1 text-left text-[12px] font-medium" onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} Catalogue de snippets (GitHub)</button>
      {open && (
        <div className="mt-2 space-y-1.5">
          <div className="flex gap-1"><Btn disabled={busy || !online} onClick={() => void load(true)}>{busy ? "Chargement…" : "Actualiser"}</Btn>{!online && <span className="self-center text-[11px] text-dim">Hors ligne : copie enregistrée affichée.</span>}</div>
          {problems.map((p) => <div key={p} className="text-[11px] text-warn" data-no-i18n>{p}</div>)}
          {items?.length === 0 && <div className="text-[11px] text-dim">Aucun snippet dans le catalogue pour l'instant. Ajoutez un dépôt qui contient un fichier snippets.json ci-dessous.</div>}
          {items?.map((i) => (
            <div key={i.repo + i.name} className="flex items-start gap-1.5 rounded bg-raise p-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium" data-no-i18n>{i.name}</div>
                <div className="truncate text-[11px] text-dim" data-no-i18n>{i.description || i.category} · {i.repo}</div>
                <pre className="mt-1 max-h-10 overflow-hidden font-mono text-[11px] text-dim" data-no-i18n>{i.body}</pre>
              </div>
              {has(i) ? <span className="text-[11px] text-dim">Installé</span> : <Btn kind="primary" onClick={() => onInstall(i)}>Installer</Btn>}
            </div>
          ))}
          <div className="text-[11px] text-dim">Dépôts supplémentaires (un par ligne, ex. mon-ecole/snippets-typst) :</div>
          <textarea rows={2} defaultValue={repos.join("\n")} className="w-full px-2 py-1 font-mono text-[12px]" placeholder="mon-ecole/snippets-typst"
            onBlur={(e) => { void setPref("snippetRepos", e.target.value.split("\n").map((l) => l.trim()).filter(Boolean)).then(() => load(true)); }} />
          <div className="text-[11px] text-dim">Un dépôt de snippets contient un fichier <span className="font-mono">snippets.json</span> à sa racine : une liste de {"{ name, category, prefix, body, description }"}.</div>
        </div>
      )}
    </div>
  );
}

export function SnippetsPanel() {
  const globals = useStore((s) => s.snippets);
  const root = useStore((s) => s.panes[s.focus] ?? s.panes[0] ?? null);
  const projectList = useStore((s) => (root ? s.projectSnippets[root] : undefined));
  const snippets = [...(projectList ?? []), ...globals];
  const [menu, setMenu] = useState(false);
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<Snippet | null>(null);
  const [rec, setRec] = useState<string | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());

  // Enregistrement d'un raccourci : la prochaine combinaison pressée est attribuée au snippet
  useEffect(() => {
    if (!rec) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return setRec(null);
      if (e.key === "Backspace" || e.key === "Delete") {
        persist(snippets.map((s) => (s.id === rec ? { ...s, shortcut: "" } : s)));
        return setRec(null);
      }
      const c = combo(e);
      if (!c) return;
      const err = validateShortcut(c, snippets, rec, useStore.getState().settings.prefs);
      if (err) return toast("error", err);
      persist(snippets.map((s) => (s.id === rec ? { ...s, shortcut: c } : s)));
      setRec(null);
      toast("success", `Raccourci défini : ${c}`);
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [rec, snippets]);

  const filtered = snippets.filter((s) => `${s.name} ${s.category} ${s.prefix} ${s.body}`.toLowerCase().includes(q.toLowerCase()));
  const groups = filtered.reduce<Record<string, Snippet[]>>((a, s) => ((a[s.category || "Sans catégorie"] ??= []).push(s), a), {});
  const categories = [...new Set(snippets.map((s) => s.category))];

  const persist = (list: Snippet[]) => {
    void persistSnippets(list.filter((x) => x.scope !== "project"));
    if (root) void persistProjectSnippets(root, list.filter((x) => x.scope === "project"));
  };

  const save = () => {
    if (!edit || !edit.name.trim() || !edit.body) return toast("error", "Un snippet a besoin d'un nom et d'un contenu.");
    if (edit.prefix && snippets.some((s) => s.prefix === edit.prefix && s.id !== edit.id)) return toast("error", `Le préfixe « ${edit.prefix} » est déjà utilisé.`);
    const wanted: Snippet = edit.scope === "project" && root ? { ...edit, id: edit.id.startsWith("p:") ? edit.id : "p:" + edit.name, category: "Projet" } : { ...edit, scope: "global" };
    const exists = snippets.some((s) => s.id === edit.id);
    persist(exists ? snippets.map((s) => (s.id === edit.id ? wanted : s)) : [...snippets, wanted]);
    setEdit(null);
  };

  return (
    <div className="space-y-2 px-3 pb-4">
      <div className="relative flex gap-1">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un snippet…" className="min-w-0 flex-1 px-2 py-1.5 text-[12px]" />
        <Btn title="Importer / exporter (format VS Code)" onClick={() => setMenu(!menu)}>⇅</Btn>
        {menu && (
          <div className="absolute right-0 top-8 z-20 w-64 rounded border border-line bg-raise p-1 shadow-xl text-[12px]" onMouseLeave={() => setMenu(false)}>
            <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setMenu(false); void importSnippets("global", root); }}>Importer vers l'application…</button>
            {root && <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setMenu(false); void importSnippets("project", root); }}>Importer dans ce projet…</button>}
            <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setMenu(false); void exportSnippets("global", root); }}>Exporter ceux de l'application…</button>
            {root && <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setMenu(false); void exportSnippets("project", root); }}>Exporter ceux du projet…</button>}
          </div>
        )}
      </div>
      <p className="text-[11px] text-dim">Champs à remplir : <span className="font-mono">$1</span>, <span className="font-mono">{"${2:texte}"}</span> — Tab passe au suivant. Même format que VS Code.</p>
      {Object.entries(groups).sort(([a], [b]) => a.localeCompare(b)).map(([cat, list]) => (
        <div key={cat}>
          <button className="mb-1 mt-1 flex w-full items-center gap-1 text-[11px] text-dim hover:text-fg" onClick={() => setClosed((c) => { const n = new Set(c); n.has(cat) ? n.delete(cat) : n.add(cat); return n; })}>
            {closed.has(cat) ? "▸" : "▾"} {cat} ({list.length})
          </button>
          {!closed.has(cat) && list.map((s) => (
            <div key={s.id} className="mb-1.5 rounded bg-raise p-2">
              <div className="flex items-start justify-between gap-1">
                <div className="min-w-0 flex-1">
                  {/* Nom sur sa propre ligne (coupé avec « … » s'il est long), étiquette et préfixe en dessous : rien ne passe sous les boutons. */}
                  <div className="truncate font-medium" title={s.name} data-no-i18n>{s.name}</div>
                  <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1">
                    <span className={"shrink-0 rounded px-1 text-[9px] font-normal " + (s.scope === "project" ? "bg-acc text-[var(--on-acc)]" : "bg-line text-dim")} title={s.scope === "project" ? "Stocké dans .vscode/typst.code-snippets du projet" : "Disponible dans tous tes projets"}>{s.scope === "project" ? "Projet" : "Application"}</span>
                    {s.prefix && <span className="truncate font-mono text-[11px] text-dim" data-no-i18n>{s.prefix} + Tab</span>}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Btn kind="primary" onClick={() => insertSnippet(s)}>Insérer</Btn>
                  {root && <button title={s.scope === "project" ? "Rendre disponible dans tous les projets" : "Garder seulement dans ce projet"} className="text-dim hover:text-fg" onClick={() => void moveSnippetScope(root, s)}>⇄</button>}
                  <button title="Modifier" className="text-dim hover:text-fg" onClick={() => setEdit({ ...s })}>✎</button>
                  <button title="Supprimer" className="text-dim hover:text-bad" onClick={() => persist(snippets.filter((x) => x.id !== s.id))}>✕</button>
                </div>
              </div>
              <pre className="mt-2 max-h-12 overflow-hidden whitespace-pre-wrap break-all font-mono text-[11px] text-dim" data-no-i18n>{s.body}</pre>
              <button onClick={() => setRec(rec === s.id ? null : s.id)}
                className={cx("mt-1.5 rounded border px-2 py-0.5 font-mono text-[11px]", rec === s.id ? "animate-pulse border-acc text-acc" : "border-line text-dim hover:text-fg")}>
                {rec === s.id ? "Appuyez sur la combinaison… (Échap : annuler, ⌫ : effacer)" : s.shortcut || "Définir un raccourci"}
              </button>
            </div>
          ))}
        </div>
      ))}
      {!filtered.length && <div className="text-dim">Aucun snippet ne correspond.</div>}
      {edit ? (
        <div className="space-y-1.5 rounded border border-line p-2">
          <input autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Nom" className="w-full px-2 py-1 text-[12px]" />
          <div className="flex gap-1">
            <input list="snippet-cats" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} placeholder="Catégorie" className="min-w-0 flex-1 px-2 py-1 text-[12px]" />
            <datalist id="snippet-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            <input value={edit.prefix} onChange={(e) => setEdit({ ...edit, prefix: e.target.value.replace(/\s/g, "") })} placeholder="préfixe" className="w-20 px-2 py-1 font-mono text-[12px]" />
          </div>
          {root && (
            <select value={edit.scope === "project" ? "project" : "global"} onChange={(e) => setEdit({ ...edit, scope: e.target.value as "project" | "global" })} className="w-full px-2 py-1 text-[12px]">
              <option value="global">Pour tous mes projets (application)</option>
              <option value="project">Pour ce projet seulement (.vscode/typst.code-snippets)</option>
            </select>
          )}
          <textarea value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} rows={5} placeholder="Code Typst" className="w-full px-2 py-1 font-mono text-[12px]" />
          <div className="flex gap-1"><Btn kind="primary" onClick={save}>Enregistrer</Btn><Btn kind="ghost" onClick={() => setEdit(null)}>Annuler</Btn></div>
        </div>
      ) : (
        <Btn className="w-full border border-dashed border-line !bg-transparent py-1.5 text-dim hover:!text-fg"
          onClick={() => setEdit({ id: crypto.randomUUID(), name: "", category: "Perso", prefix: "", shortcut: "", body: "", scope: "global" })}>+ Nouveau snippet</Btn>
      )}
      <Catalog installed={snippets} onInstall={(i) => {
        const prefix = snippets.some((x) => x.prefix === i.prefix) ? "" : i.prefix;
        persist([...snippets, { id: crypto.randomUUID(), name: i.name, category: i.category || "Catalogue", prefix, shortcut: "", body: i.body, scope: "global", description: i.description }]);
        toast("success", `« ${i.name} » installé`);
      }} />
    </div>
  );
}
