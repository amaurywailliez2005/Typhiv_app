import { useEffect, useState } from "react";
import { editors } from "../lib/bridge";
import { suggest } from "../lib/spell";
import { addWord, ignoreGrammarRule } from "../spell-actions";
import { useStore } from "../store";

/** Ferme le petit menu (bouton ✕, Échap, clic à côté). */
export const closeSpellMenu = () => useStore.setState({ spellMenu: null });

/** Le clic (ou la touche) doit-il fermer le menu ? Clic en dehors du menu ou touche Échap. */
export function shouldCloseSpellMenu(e: { type: string; key?: string; target?: unknown }): boolean {
  if (e.type === "keydown") return e.key === "Escape";
  const t = e.target as { closest?: (s: string) => unknown } | null | undefined;
  return !t?.closest?.("[data-spellmenu]");
}

/**
 * Ferme le menu sur Échap ou clic à côté, quel qu'il soit (orthographe ou grammaire : avant, la remarque de grammaire
 * ne se fermait jamais). Renvoie la fonction qui retire l'écoute.
 */
export function watchSpellMenuClose(target: Pick<EventTarget, "addEventListener" | "removeEventListener">): () => void {
  const onEvent = (e: Event) => { if (shouldCloseSpellMenu(e as KeyboardEvent)) closeSpellMenu(); };
  target.addEventListener("mousedown", onEvent);
  target.addEventListener("keydown", onEvent);
  return () => { target.removeEventListener("mousedown", onEvent); target.removeEventListener("keydown", onEvent); };
}

/** Bouton ✕ en haut à droite du menu. */
function CloseButton() {
  return (
    <button title="Fermer (Échap)" aria-label="Fermer" className="ml-auto shrink-0 rounded px-1.5 leading-5 text-dim hover:bg-line hover:text-fg" onClick={closeSpellMenu}>✕</button>
  );
}

/** Petit menu flottant sur un mot souligné : suggestions, ajout au dictionnaire, remarque de grammaire. */
export function SpellMenu() {
  const m = useStore((s) => s.spellMenu);
  const [list, setList] = useState<string[] | null>(null);
  // Fermeture par Échap ou clic à côté : pour l'orthographe ET pour la grammaire.
  useEffect(() => (m ? watchSpellMenuClose(window) : undefined), [m]);
  // Suggestions d'orthographe
  useEffect(() => {
    setList(null);
    if (!m || m.grammar) return;
    let live = true;
    void suggest(m.lang, m.word).then((l) => live && setList(l)).catch(() => live && setList([]));
    return () => { live = false; };
  }, [m?.root, m?.path, m?.from, m?.to, m?.word]);
  if (!m) return null;
  const done = closeSpellMenu;
  const item = "block w-full rounded px-2 py-1 text-left text-[12px] hover:bg-line";
  if (m.grammar) {
    const g = m.grammar;
    return (
      <div data-spellmenu className="fixed z-[70] w-72 rounded border border-line bg-raise p-1 shadow-xl" style={{ left: Math.min(m.x, window.innerWidth - 300), top: Math.min(m.y + 14, window.innerHeight - 260) }}>
        <div className="flex items-start gap-1">
          <div className="px-2 py-1 text-[12px]" data-no-i18n>{g.message}</div>
          <CloseButton />
        </div>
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
      <div className="flex items-start gap-1">
        <div className="px-2 py-1 text-[11px] text-dim">« {m.word} » · langue : {m.lang.toUpperCase()}</div>
        <CloseButton />
      </div>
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
