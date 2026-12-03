import { useEffect, useState } from "react";
import { api, errMsg, type SearchHit } from "../api";
import { followJump, reloadAll, saveAll } from "../actions";
import { askConfirm, toast, useStore, type Project } from "../store";
import { editors } from "../lib/bridge";
import { Btn, Seg } from "../components/ui";

export function SearchPanel({ project }: { project: Project }) {
  const root = project.root;
  const [q, setQ] = useState("");
  const [repl, setRepl] = useState("");
  const [cs, setCs] = useState(false);
  const [scope, setScope] = useState<"proj" | "cur">("proj");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const pv = useStore((s) => s.previewHits);

  useEffect(() => {
    editors[root]?.highlight(q || null, cs);
    if (!q) { setHits([]); useStore.setState({ previewHits: { root, hits: [], index: 0 } }); return; }
    const t = setTimeout(async () => {
      try {
        await saveAll(root);
        const only = scope === "cur" && project.active ? [project.active] : [];
        setHits(await api.searchProject(root, { query: q, case_sensitive: cs, only }));
        const ph = await api.previewSearch(root, q, cs);
        useStore.setState({ previewHits: { root, hits: ph, index: 0 } });
      } catch (e) { toast("error", errMsg(e)); }
    }, 250);
    return () => clearTimeout(t);
  }, [q, cs, scope, root, project.active, project.compile.pages]);

  useEffect(() => () => editors[root]?.highlight(null), [root]);

  const replaceAll = async () => {
    const ok = await askConfirm({ title: "Tout remplacer", message: `Remplacer « ${q} » par « ${repl} » dans ${new Set(hits.map((h) => h.path)).size} fichier(s) (${hits.length} occurrence(s)) ?`, confirm: "Remplacer", danger: true });
    if (!ok) return;
    try {
      const only = scope === "cur" && project.active ? [project.active] : [];
      const done = await api.replaceProject(root, { query: q, case_sensitive: cs, only }, repl);
      await reloadAll(root);
      toast("success", `${done.reduce((a, d) => a + d[1], 0)} remplacement(s) dans ${done.length} fichier(s)`);
    } catch (e) { toast("error", errMsg(e)); }
  };

  const byFile = hits.reduce<Record<string, SearchHit[]>>((a, h) => ((a[h.path] ??= []).push(h), a), {});
  const mine = pv.root === root ? pv : { root, hits: [], index: 0 };
  const go = (d: number) => {
    if (!mine.hits.length) return;
    useStore.setState({ previewHits: { ...mine, index: (mine.index + d + mine.hits.length) % mine.hits.length } });
  };

  return (
    <div className="space-y-2 px-3 pb-4">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher dans le code et l'aperçu" className="w-full px-2 py-1.5 text-[12px]" />
      <div className="flex gap-1">
        <input value={repl} onChange={(e) => setRepl(e.target.value)} placeholder="Remplacer par" className="min-w-0 flex-1 px-2 py-1.5 text-[12px]" />
        <Btn disabled={!q || !hits.length} onClick={() => void replaceAll()}>Tout</Btn>
      </div>
      <div className="flex items-center gap-2">
        <Seg value={scope} onChange={setScope} options={[["proj", "Projet"], ["cur", "Fichier ouvert"]]} />
        <label className="flex gap-1 text-[11px] text-dim"><input type="checkbox" checked={cs} onChange={(e) => setCs(e.target.checked)} />Aa</label>
      </div>
      {q && (
        <div className="flex items-center gap-2 text-[11px] text-dim">
          <span>{hits.length} dans le code</span>·<span>{mine.hits.length} dans l'aperçu</span>
          {mine.hits.length > 0 && <span className="ml-auto flex items-center gap-1"><button className="px-1 hover:text-fg" onClick={() => go(-1)} aria-label="Précédent">↑</button>{mine.index + 1}/{mine.hits.length}<button className="px-1 hover:text-fg" onClick={() => go(1)} aria-label="Suivant">↓</button></span>}
        </div>
      )}
      {Object.entries(byFile).map(([file, list]) => (
        <div key={file}>
          <div className="mt-1 truncate font-mono text-[11px] text-dim">{file} ({list.length})</div>
          {list.map((h, i) => (
            <button key={i} className="block w-full rounded px-1 py-0.5 text-left hover:bg-raise" onClick={() => void followJump(root, { kind: "file", file: h.path, line: h.line, column: h.column, url: null, page: 0, x: 0, y: 0 })}>
              <span className="mr-2 text-dim">{h.line}</span><span className="font-mono text-[12px]">{h.text}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
