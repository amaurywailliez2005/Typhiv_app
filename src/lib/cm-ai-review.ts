// Relecture des modifications de l'IA dans l'éditeur : le passage remplacé est barré en rouge, le nouveau texte
// apparaît en vert juste en dessous, avec « ✓ Accepter » et « ✗ Refuser ». Les positions suivent les frappes.
import { Facet, StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { t } from "../i18n";

export interface Proposal { key: string; from: number; to: number; insert: string }

/** Remplace toutes les propositions affichées. */
export const setProposals = StateEffect.define<Proposal[]>();
/** Retire une proposition (acceptée ou refusée). */
export const dropProposal = StateEffect.define<string>();

/** Que faire quand l'utilisateur clique sur ✓ ou ✗ (fourni par l'éditeur). */
export const proposalHandler = Facet.define<(key: string, accepted: boolean) => void, ((key: string, accepted: boolean) => void) | null>({
  combine: (v) => v[0] ?? null,
});

export const proposalField = StateField.define<Proposal[]>({
  create: () => [],
  update(list, tr) {
    let out = list;
    if (tr.docChanged) {
      out = out.map((p) => {
        const from = tr.changes.mapPos(p.from, 1);
        const to = Math.max(from, tr.changes.mapPos(p.to, -1));
        return { ...p, from, to };
      });
    }
    for (const e of tr.effects) {
      if (e.is(setProposals)) out = e.value;
      else if (e.is(dropProposal)) out = out.filter((p) => p.key !== e.value);
    }
    return out;
  },
  provide: (f) => EditorView.decorations.from(f, (list) => build(list)),
});

class AddWidget extends WidgetType {
  constructor(readonly p: Proposal) { super(); }
  eq(o: AddWidget) { return o.p.key === this.p.key && o.p.insert === this.p.insert && o.p.from === this.p.from && o.p.to === this.p.to; }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "cm-ai-add";
    box.setAttribute("data-no-i18n", "");
    if (this.p.insert) {
      const pre = document.createElement("pre");
      pre.textContent = this.p.insert;
      box.appendChild(pre);
    } else {
      const s = document.createElement("div");
      s.className = "cm-ai-note";
      s.textContent = t("(suppression du passage barré)");
      box.appendChild(s);
    }
    const bar = document.createElement("div");
    bar.className = "cm-ai-bar";
    const btn = (label: string, cls: string, accepted: boolean) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.textContent = label;
      b.onmousedown = (e) => e.preventDefault();
      b.onclick = () => view.state.facet(proposalHandler)?.(this.p.key, accepted);
      bar.appendChild(b);
    };
    btn(t("✓ Accepter"), "cm-ai-yes", true);
    btn(t("✗ Refuser"), "cm-ai-no", false);
    box.appendChild(bar);
    return box;
  }
  ignoreEvent() { return true; }
}

const del = Decoration.mark({ class: "cm-ai-del" });

function build(list: Proposal[]): DecorationSet {
  const ranges = [];
  for (const p of [...list].sort((a, b) => a.from - b.from || a.to - b.to)) {
    if (p.to > p.from) ranges.push(del.range(p.from, p.to));
    ranges.push(Decoration.widget({ widget: new AddWidget(p), side: 1, block: true }).range(p.to));
  }
  return Decoration.set(ranges, true);
}

/** Applique (ou abandonne) une proposition : le changement passe par l'historique, Ctrl+Z l'annule. */
export function resolveProposal(view: EditorView, key: string, accepted: boolean): boolean {
  const p = view.state.field(proposalField, false)?.find((x) => x.key === key);
  if (!p) return false;
  view.dispatch(accepted
    ? { changes: { from: p.from, to: p.to, insert: p.insert }, effects: dropProposal.of(key) }
    : { effects: dropProposal.of(key) });
  return true;
}

export const proposalsOf = (state: EditorState) => state.field(proposalField, false) ?? [];

export function aiReviewExtension(onDecide: (key: string, accepted: boolean) => void): Extension {
  return [proposalField, proposalHandler.of(onDecide)];
}
