// Petite fenêtre de correction (orthographe et grammaire) : elle se ferme toujours — ✕, Échap ou clic à côté.
// Avant : la remarque de grammaire ne se fermait jamais (ni Échap, ni clic à côté).
import { beforeEach, describe, expect, it } from "vitest";
import { closeSpellMenu, shouldCloseSpellMenu, watchSpellMenuClose } from "../components/SpellMenu";
import { useStore } from "../store";

const grammarMenu = { root: "R", path: "main.typ", from: 0, to: 4, word: "mots", lang: "fr" as const, x: 10, y: 10, grammar: { message: "Une espace est nécessaire.", replacements: ["a b"], rule: "R1" } };
const spellMenu = { ...grammarMenu, grammar: undefined };

function key(k: string) { const e = new Event("keydown") as Event & { key: string }; e.key = k; return e; }
function click(insideMenu: boolean) {
  const e = new Event("mousedown");
  Object.defineProperty(e, "target", { value: { closest: (s: string) => (insideMenu && s === "[data-spellmenu]" ? {} : null) } });
  return e;
}

beforeEach(() => useStore.setState({ spellMenu: null }));

describe("fermer la fenêtre de correction", () => {
  for (const [name, menu] of [["grammaire", grammarMenu], ["orthographe", spellMenu]] as const) {
    it(`${name} : Échap et clic à côté ferment, clic dans la fenêtre et autres touches non`, () => {
      const win = new EventTarget();
      const stop = watchSpellMenuClose(win);
      useStore.setState({ spellMenu: menu });
      win.dispatchEvent(key("a"));
      win.dispatchEvent(click(true));
      expect(useStore.getState().spellMenu).not.toBe(null);
      win.dispatchEvent(key("Escape"));
      expect(useStore.getState().spellMenu).toBe(null);
      useStore.setState({ spellMenu: menu });
      win.dispatchEvent(click(false));
      expect(useStore.getState().spellMenu).toBe(null);
      // après fermeture du composant, plus d'écoute
      stop();
      useStore.setState({ spellMenu: menu });
      win.dispatchEvent(key("Escape"));
      expect(useStore.getState().spellMenu).not.toBe(null);
    });
  }

  it("le bouton ✕ ferme", () => {
    useStore.setState({ spellMenu: grammarMenu });
    closeSpellMenu();
    expect(useStore.getState().spellMenu).toBe(null);
  });

  it("règle de fermeture : clic sans cible (bord de fenêtre) = fermer", () => {
    expect(shouldCloseSpellMenu({ type: "mousedown", target: null })).toBe(true);
    expect(shouldCloseSpellMenu({ type: "keydown", key: "Enter" })).toBe(false);
  });

  it("le composant ferme la fenêtre de la même façon pour la grammaire et l'orthographe (pas de cas à part)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../components/SpellMenu.tsx", import.meta.url), "utf8");
    expect(src).toContain("useEffect(() => (m ? watchSpellMenuClose(window) : undefined), [m]);");
    expect(src.match(/<CloseButton \/>/g)?.length).toBe(2);
  });
});
