// Extensions CodeMirror propres à Typhive.
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

export interface Highlight { query: string; caseSensitive: boolean }

/** Définit (ou efface avec `null`) le texte à surligner partout dans le fichier. */
export const setHighlight = StateEffect.define<Highlight | null>();

const hlField = StateField.define<Highlight | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setHighlight)) return e.value;
    return v;
  },
});

const mark = Decoration.mark({ class: "cm-hl" });

function build(view: EditorView, h: Highlight | null): DecorationSet {
  if (!h || !h.query) return Decoration.none;
  const needle = h.caseSensitive ? h.query : h.query.toLowerCase();
  const ranges = [];
  for (const { from, to } of view.visibleRanges) {
    const slice = view.state.doc.sliceString(Math.max(0, from - needle.length), Math.min(view.state.doc.length, to + needle.length));
    const hay = h.caseSensitive ? slice : slice.toLowerCase();
    const base = Math.max(0, from - needle.length);
    let i = hay.indexOf(needle);
    let last = -1;
    while (i !== -1 && ranges.length < 5000) {
      const a = base + i;
      if (a > last) ranges.push(mark.range(a, a + needle.length));
      last = a;
      i = hay.indexOf(needle, i + Math.max(1, needle.length));
    }
  }
  return Decoration.set(ranges, true);
}

const hlPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view, view.state.field(hlField));
    }
    update(u: ViewUpdate) {
      const changed = u.transactions.some((t) => t.effects.some((e) => e.is(setHighlight)));
      if (changed || u.docChanged || u.viewportChanged) this.decorations = build(u.view, u.state.field(hlField));
    }
  },
  { decorations: (p) => p.decorations },
);

export const highlightExtension: Extension = [hlField, hlPlugin];
