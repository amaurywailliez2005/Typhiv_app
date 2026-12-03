import { useEffect, useMemo, useState } from "react";
import { api, type DocHeading } from "../api";
import { followJump, insertSnippet } from "../actions";
import { prettyHeading } from "../lib/heading-title";
import { refsCache } from "../lib/bridge";
import { useStore } from "../store";
import { cx } from "./ui";

interface Item { kind: string; label: string; sub?: string; run: () => void }

/** Ctrl+P : saute vers un fichier, un titre, une étiquette ou insère un snippet. */
export function QuickOpen() {
  const open = useStore((s) => s.quickOpen);
  const root = useStore((s) => s.panes[s.focus] ?? s.panes[0]);
  const tree = useStore((s) => (root ? s.projects[root]?.tree : undefined));
  const main = useStore((s) => (root ? s.projects[root]?.main : undefined));
  const snippets = useStore((s) => s.snippets);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [heads, setHeads] = useState<DocHeading[]>([]);
  useEffect(() => {
    if (!open) return;
    setQ(""); setSel(0);
    if (root && main) api.outlineDocument(root, main).then(setHeads).catch(() => setHeads([]));
    else setHeads([]);
  }, [open, root, main]);
  const items = useMemo<Item[]>(() => {
    if (!open || !root) return [];
    const jump = (file: string, line: number) => void followJump(root, { kind: "file", file, line, column: 1, url: null, page: 0, x: 0, y: 0 });
    const out: Item[] = [];
    for (const e of tree ?? []) if (!e.is_dir) out.push({ kind: "Fichier", label: e.path, run: () => jump(e.path, 1) });
    for (const h of heads) out.push({ kind: "Titre", label: prettyHeading(h.title), sub: h.file, run: () => jump(h.file, h.line) });
    for (const [name, file, line] of refsCache[root]?.labels ?? []) out.push({ kind: "Étiquette", label: `<${name}>`, sub: file, run: () => jump(file, line) });
    for (const s of snippets) out.push({ kind: "Snippet", label: s.name, sub: s.prefix, run: () => insertSnippet(s) });
    return out;
  }, [open, root, tree, heads, snippets]);
  if (!open) return null;
  const needle = q.trim().toLowerCase();
  const rank = (i: Item) => {
    const l = i.label.toLowerCase();
    if (!needle) return i.kind === "Fichier" ? 1 : 2;
    if (l === needle) return 0;
    if (l.startsWith(needle) || l.split("/").pop()!.startsWith(needle)) return 1;
    if (l.includes(needle)) return 2;
    if ((i.sub ?? "").toLowerCase().includes(needle)) return 3;
    return 9;
  };
  const shown = items.map((i) => [rank(i), i] as const).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0]).slice(0, 60).map(([, i]) => i);
  const close = () => useStore.setState({ quickOpen: false });
  const run = (i?: Item) => { close(); i?.run(); };
  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-black/40 pt-24" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="h-fit w-[560px] overflow-hidden rounded-lg border border-line bg-pane shadow-2xl">
        <input autoFocus value={q} placeholder="Fichier, titre, étiquette ou snippet…" onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
            else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, shown.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
            else if (e.key === "Enter") run(shown[sel]);
          }} className="w-full border-b border-line px-4 py-3 text-[14px]" />
        <div className="max-h-96 overflow-auto py-1">
          {shown.map((i, k) => (
            <button key={i.kind + i.label + (i.sub ?? "") + k} onMouseEnter={() => setSel(k)} onClick={() => run(i)} className={cx("flex w-full items-center gap-2 px-4 py-1.5 text-left", k === sel && "bg-raise")}>
              <span className="w-16 shrink-0 text-[10px] uppercase text-dim">{i.kind}</span>
              <span className="min-w-0 flex-1 truncate" data-no-i18n>{i.label}</span>
              {i.sub && <span className="max-w-[40%] truncate text-[11px] text-dim" data-no-i18n>{i.sub}</span>}
            </button>
          ))}
          {!shown.length && <div className="px-4 py-2 text-dim">Aucun résultat.</div>}
        </div>
      </div>
    </div>
  );
}
