import { useEffect, useState } from "react";
import { editors } from "../lib/bridge";
import { suggest } from "../lib/spell";
import { addWord, ignoreGrammarRule } from "../spell-actions";
import { useStore } from "../store";

/** Petit menu flottant sur un mot souligné : suggestions, ajout au dictionnaire. */
export function SpellMenu() {
  const m = useStore((s) => s.spellMenu);
  const [list, setList] = useState<string[] | null>(null);
  useEffect(() => {
    setList(null);
    if (!m || m.grammar) return;
    let live = true;
    void suggest(m.lang, m.word).then((l) => live && setList(l)).catch(() => live && setList([]));
    const close = (e: Event) => { if (!(e.target as HTMLElement | null)?.closest?.("[data-spellmenu]")) useStore.setState({ spellMenu: null }); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && useStore.setState({ spellMenu: null });
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => { live = false; window.removeEventListener("mousedown", close); window.removeEventListener("keydown", esc); };
  }, [m?.root, m?.path, m?.from, m?.to, m?.word]);
  if (!m) return null;
  const done = () => useStore.setState({ spellMenu: null });
  const item = "block w-full rounded px-2 py-1 text-left text-[12px] hover:bg-line";
  if (m.grammar) {
    const g = m.grammar;
    return (
      <div data-spellmenu className="fixed z-[70] w-72 rounded border border-line bg-raise p-1 shadow-xl" style={{ left: Math.min(m.x, window.innerWidth - 300), top: Math.min(m.y + 14, window.innerHeight - 260) }}>
        <div className="px-2 py-1 text-[12px]" data-no-i18n>{g.message}</div>
        {g.replacements.map((r) => (
          <button key={r} className={item + " font-medium text-acc"} data-no-i18n onClick={() => { editors[m.root]?.replaceRange(m.from, m.to, r); done(); }}>{r}</button>
        ))}
        <div className="my-1 border-t border-line" />
        <button className={item} onClick={() => { void ignoreGrammarRule(g.rule); done(); }}>Ne plus signaler ce type de remarque</button>
      </div>
    );
  }
  return (
    <div data-spellmenu className="fixed z-[70] w-56 rounded border border-line bg-raise p-1 shadow-xl" style={{ left: Math.min(m.x, window.innerWidth - 240), top: Math.min(m.y + 14, window.innerHeight - 260) }}>
      <div className="px-2 py-1 text-[11px] text-dim">« {m.word} » · langue : {m.lang.toUpperCase()}</div>
      {list === null && <div className="px-2 py-1 text-[12px] text-dim">Recherche…</div>}
      {list?.length === 0 && <div className="px-2 py-1 text-[12px] text-dim">Aucune suggestion</div>}
      {list?.map((s) => (
        <button key={s} className={item + " font-medium text-acc"} onClick={() => { editors[m.root]?.replaceRange(m.from, m.to, s); done(); }}>{s}</button>
      ))}
      <div className="my-1 border-t border-line" />
      <button className={item} onClick={() => { void addWord(m.root, m.lang, m.word, "app"); done(); }}>Ajouter au dictionnaire (tous mes projets)</button>
      <button className={item} onClick={() => { void addWord(m.root, m.lang, m.word, "project"); done(); }}>Ajouter au dictionnaire de ce projet</button>
    </div>
  );
}
