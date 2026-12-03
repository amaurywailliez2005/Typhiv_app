import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import type { Fault } from "./spell";

/** Remplace la liste des fautes affichées dans l'éditeur. */
export const setFaults = StateEffect.define<Fault[]>();

const mark = Decoration.mark({ class: "cm-spell" });
const gmark = Decoration.mark({ class: "cm-grammar" });

const faultField = StateField.define<{ deco: DecorationSet; faults: Fault[] }>({
  create: () => ({ deco: Decoration.none, faults: [] }),
  update(v, tr) {
    for (const e of tr.effects) {
      if (e.is(setFaults)) {
        const len = tr.state.doc.length;
        const ok = e.value.filter((f) => f.to <= len && f.from < f.to);
        return { faults: ok, deco: Decoration.set(ok.map((f) => (f.grammar ? gmark : mark).range(f.from, f.to)), true) };
      }
    }
    if (tr.docChanged) {
      // entre deux vérifications, les soulignements suivent le texte ; ceux qu'on est en train de retaper disparaissent
      const deco = v.deco.map(tr.changes);
      const touched: number[] = [];
      tr.changes.iterChangedRanges((_a, _b, fromB, toB) => touched.push(fromB, toB));
      let next = deco;
      for (let i = 0; i < touched.length; i += 2) {
        const [a, b] = [touched[i]!, touched[i + 1]!];
        next = next.update({ filter: (from, to) => to < a || from > b });
      }
      return { deco: next, faults: v.faults };
    }
    return v;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

/** Faute sous la position donnée (position dans le document). */
export function faultAt(view: EditorView, pos: number): { from: number; to: number } | null {
  const v = view.state.field(faultField);
  const cursor = v.deco.iter(Math.max(0, pos - 1));
  while (cursor.value) {
    if (cursor.from <= pos && pos <= cursor.to) return { from: cursor.from, to: cursor.to };
    if (cursor.from > pos) break;
    cursor.next();
  }
  return null;
}

export interface SpellHooks {
  /** Appelé quand l'utilisateur clique (ou clic droit) sur un mot souligné. */
  onFault(view: EditorView, from: number, to: number, x: number, y: number): void;
}

export function spellExtension(h: SpellHooks): Extension {
  return [
    faultField,
    EditorView.domEventHandlers({
      mouseup(e, view) {
        if (e.button !== 0 || !view.state.selection.main.empty) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos === null) return false;
        const f = faultAt(view, pos);
        if (f) h.onFault(view, f.from, f.to, e.clientX, e.clientY);
        return false;
      },
      contextmenu(e, view) {
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos === null) return false;
        const f = faultAt(view, pos);
        if (!f) return false;
        e.preventDefault();
        h.onFault(view, f.from, f.to, e.clientX, e.clientY);
        return true;
      },
    }),
  ];
}
