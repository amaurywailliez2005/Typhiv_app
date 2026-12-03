import { useState } from "react";
import { editors } from "../lib/bridge";
import { FORMULAS, FORMULA_CODES, SYMBOL_GROUPS } from "../lib/symbols";
import { toast, type Project } from "../store";

export function SymbolsPanel({ project }: { project: Project }) {
  const [q, setQ] = useState("");
  const root = project.root;
  const put = (code: string, math: boolean) => {
    const h = editors[root];
    if (!h) return toast("info", "Ouvre d'abord un fichier .typ pour y insérer le symbole.");
    h.insert(math ? h.inMath() ? code : `$${code}$` : code);
  };
  const needle = q.trim().toLowerCase();
  return (
    <div className="space-y-3 px-3 pb-4">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher : alpha, flèche, somme…" className="w-full px-2 py-1.5 text-[12px]" />
      <p className="text-[11px] text-dim">Clique pour insérer au curseur. Dans le texte, le symbole est entouré de $…$ automatiquement.</p>
      {!needle && (
        <div>
          <div className="mb-1 text-[11px] font-semibold uppercase text-dim">Formules</div>
          <div className="grid grid-cols-4 gap-1">
            {FORMULAS.map((f) => (
              <button key={f.name} title={FORMULA_CODES[f.name]} onClick={() => put(FORMULA_CODES[f.name]!, true)} className="rounded bg-raise px-1 py-1.5 text-center text-[13px] hover:bg-line">{f.ch}</button>
            ))}
          </div>
        </div>
      )}
      {SYMBOL_GROUPS.map((g) => {
        const items = needle ? g.items.filter((s) => s.name.toLowerCase().includes(needle) || (s.kw ?? "").includes(needle) || s.ch === needle) : g.items;
        if (!items.length) return null;
        return (
          <div key={g.title}>
            <div className="mb-1 text-[11px] font-semibold uppercase text-dim">{g.title}</div>
            <div className="grid grid-cols-6 gap-1">
              {items.map((s) => (
                <button key={s.name} title={s.name + (s.kw ? ` · ${s.kw}` : "")} onClick={() => put(s.name, true)} className="rounded bg-raise py-1.5 text-center text-[15px] hover:bg-line">{s.ch}</button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

