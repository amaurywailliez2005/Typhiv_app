import { beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { addReviews, clearReviews, decide, hasReview, onReviews, parseKey, planProposals, reviewKey, reviewsFor, setDecider, type Review } from "./ai-review";
import { dropProposal, proposalField, proposalsOf, setProposals } from "./cm-ai-review";
import { AI_GROUPS, AI_PRESETS, newChat, renameChat } from "./ai";

const rv = (key: string, search: string, replace: string, file = "a.typ"): Review => ({ key, file, search, replace, count: 3 });

describe("modifications en attente de relecture", () => {
  beforeEach(() => clearReviews());

  it("clé lisible même si l'identifiant de discussion contient une barre", () => {
    expect(parseKey(reviewKey("ab|c", 4, 2))).toEqual({ chatId: "ab|c", msg: 4, edit: 2 });
    expect(parseKey("n'importe quoi")).toBeNull();
  });

  it("ajout sans doublon, par fichier ; une décision retire la modification et est rangée", () => {
    const seen: string[] = [];
    const off = onReviews((r) => seen.push(r));
    const got: [string, string, string][] = [];
    setDecider((root, key, state) => got.push([root, key, state]));
    addReviews("R", [rv("c|1|0", "x", "y"), rv("c|1|1", "z", "w", "b.typ")]);
    addReviews("R", [rv("c|1|0", "x", "y")]);
    expect(reviewsFor("R", "a.typ").length).toBe(1);
    expect(reviewsFor("R", "b.typ").length).toBe(1);
    expect(reviewsFor("Autre", "a.typ")).toEqual([]);
    decide("R", "c|1|0", "ok");
    expect(hasReview("R", "c|1|0")).toBe(false);
    expect(got).toEqual([["R", "c|1|0", "ok"]]);
    expect(seen).toEqual(["R", "R"]);
    off();
  });

  it("place chaque modification dans le texte ; signale celles qui sont introuvables", () => {
    const doc = "= Intro\nA\n= Analysis\nB\n";
    const plan = planProposals(doc, [rv("k0", "B", "B2"), rv("k1", "Rien", "x"), rv("k2", "", "= Fin"), rv("k3", "= Intro\nA", "= Intro\nA0")], []);
    expect(plan.failed).toEqual([{ key: "k1", state: "missing" }]);
    const byKey = Object.fromEntries(plan.proposals.map((p) => [p.key, p]));
    expect(doc.slice(byKey.k0!.from, byKey.k0!.to)).toBe("B");
    expect(byKey.k2).toEqual({ key: "k2", from: doc.length, to: doc.length, insert: "= Fin" });
    expect(doc.slice(byKey.k3!.from, byKey.k3!.to)).toBe("= Intro\nA");
  });

  it("garde la place des modifications déjà affichées ; une qui chevauche attend son tour", () => {
    const doc = "un deux trois";
    const shown = [{ key: "k0", from: 3, to: 7, insert: "2" }];
    const plan = planProposals(doc, [rv("k0", "deux", "2"), rv("k1", "deux trois", "x")], shown);
    expect(plan.proposals).toEqual(shown);
    expect(plan.failed).toEqual([]);
    // Une modification qui n'est plus à relire disparaît de l'affichage.
    expect(planProposals(doc, [], shown).proposals).toEqual([]);
    // Présente deux fois : signalée.
    expect(planProposals("a a", [rv("k", "a", "b")], []).failed).toEqual([{ key: "k", state: "ambiguous" }]);
  });
});

describe("affichage dans l'éditeur (positions)", () => {
  const make = () => {
    let st = EditorState.create({ doc: "= Intro\nA\n= Analysis\nB\n", extensions: [proposalField] });
    st = st.update({ effects: setProposals.of([{ key: "k", from: 21, to: 22, insert: "B modifié" }]) }).state;
    return st;
  };
  it("les positions suivent les frappes faites avant le passage", () => {
    let st = make();
    expect(st.doc.sliceString(21, 22)).toBe("B");
    st = st.update({ changes: { from: 0, insert: "XYZ\n" } }).state;
    const [p] = proposalsOf(st);
    expect(st.doc.sliceString(p!.from, p!.to)).toBe("B");
  });
  it("si le passage est effacé, la proposition reste à cet endroit (vide) ; retirer la fait disparaître", () => {
    let st = make();
    st = st.update({ changes: { from: 21, to: 22 } }).state;
    const [p] = proposalsOf(st);
    expect(p!.from).toBe(p!.to);
    st = st.update({ effects: dropProposal.of("k") }).state;
    expect(proposalsOf(st)).toEqual([]);
  });
});

describe("discussions et liste des services", () => {
  it("renommer une discussion (nom vide ignoré, espaces nettoyés, longueur limitée)", () => {
    let d = newChat({ chats: [], current: null }, 1);
    const id = d.current!;
    d = renameChat(d, id, "  Mon   chapitre  ");
    expect(d.chats[0]!.title).toBe("Mon chapitre");
    expect(renameChat(d, id, "   ")).toBe(d);
    expect(renameChat(d, id, "x".repeat(200)).chats[0]!.title.length).toBe(80);
  });
  it("chaque service est dans un groupe connu ; les services hors ligne sont « sur l'ordinateur »", () => {
    const groups = AI_GROUPS.map((g) => g[0]);
    for (const p of AI_PRESETS) expect(groups).toContain(p.group);
    for (const p of AI_PRESETS) expect(p.group === "local").toBe(!!p.offline);
    expect(AI_PRESETS[0]!.id).toBe("gemini");
    expect(AI_PRESETS.find((p) => p.id === "openrouter")!.model).toBe("openrouter/free");
  });
});
