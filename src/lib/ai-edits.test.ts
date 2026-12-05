import { describe, expect, it } from "vitest";
import { applyEdit, cleanPath, editLines, locate, parseEdits } from "./ai-edits";

const REPLY = `J'ajoute un paragraphe dans la partie Analysis.

<<<<<<< chap/analyse.typ
= Analysis
=======
= Analysis
Les résultats montrent une hausse nette.
>>>>>>>

Et je crée un fichier d'annexe :

\`\`\`
<<<<<<< annexe.typ
=======
= Annexe
>>>>>>>
\`\`\`
Voilà.`;

describe("lecture des modifications proposées", () => {
  it("trouve chaque bloc, garde les explications", () => {
    const { text, edits } = parseEdits(REPLY);
    expect(edits).toEqual([
      { file: "chap/analyse.typ", search: "= Analysis", replace: "= Analysis\nLes résultats montrent une hausse nette." },
      { file: "annexe.typ", search: "", replace: "= Annexe" },
    ]);
    expect(text).toBe("J'ajoute un paragraphe dans la partie Analysis.\n\nEt je crée un fichier d'annexe :\n\nVoilà.");
  });
  it("fins de ligne Windows, chemin entre guillemets, suppression pure", () => {
    const { edits } = parseEdits("<<<<<<< `./a\\b.typ`\r\nvieux\r\n=======\r\n>>>>>>> fin\r\n");
    expect(edits).toEqual([{ file: "a/b.typ", search: "vieux", replace: "" }]);
  });
  it("chemins dangereux refusés : le bloc reste en texte et n'est pas proposé", () => {
    for (const bad of ["../x.typ", "/etc/passwd", "C:/Windows/a", ".git/config", ".GIT./hooks/x", "a//b", ""]) {
      expect(cleanPath(bad), bad).toBeNull();
      const r = parseEdits(`<<<<<<< ${bad}\na\n=======\nb\n>>>>>>>`);
      expect(r.edits, bad).toEqual([]);
    }
    expect(cleanPath("dossier/.gitignore")).toBe("dossier/.gitignore");
  });
  it("une réponse sans bloc reste intacte ; un bloc incomplet n'est pas une modification", () => {
    expect(parseEdits("Utilisez #table.")).toEqual({ text: "Utilisez #table.", edits: [] });
    expect(parseEdits("<<<<<<< a.typ\nx\n=======\ny").edits).toEqual([]);
  });
});

describe("application", () => {
  const doc = "= Intro\nBonjour\n\n= Analysis\nAncien texte\n";
  it("remplacement exact", () => {
    const r = applyEdit(doc, { file: "a", search: "Ancien texte", replace: "Nouveau texte" });
    expect(r).toMatchObject({ ok: true, text: "= Intro\nBonjour\n\n= Analysis\nNouveau texte\n" });
  });
  it("tolère les espaces en bord de ligne et les fins de ligne Windows", () => {
    const crlf = doc.replace(/\n/g, "\r\n");
    const r = applyEdit(crlf, { file: "a", search: "  = Analysis  \nAncien texte", replace: "= Analyse\nTexte" });
    expect(r.ok && r.text).toBe("= Intro\r\nBonjour\r\n\r\n= Analyse\nTexte\r\n");
  });
  it("introuvable ou présent deux fois : refusé, rien n'est touché", () => {
    expect(applyEdit(doc, { file: "a", search: "Rien de tel", replace: "x" })).toEqual({ ok: false, reason: "missing" });
    expect(applyEdit("a\nb\na\n", { file: "a", search: "a", replace: "x" })).toEqual({ ok: false, reason: "ambiguous" });
    expect(locate("x\n  y \nx\n y\n", "y")).toBe("ambiguous");
    expect(locate(doc, "  \n ")).toBe("missing");
  });
  it("création d'un fichier, ajout à la fin, fichier absent", () => {
    expect(applyEdit(null, { file: "n.typ", search: "", replace: "= N" })).toMatchObject({ ok: true, text: "= N" });
    expect(applyEdit(null, { file: "n.typ", search: "x", replace: "y" })).toEqual({ ok: false, reason: "missing" });
    expect(applyEdit("a", { file: "a", search: "", replace: "b" })).toMatchObject({ ok: true, text: "a\nb" });
    expect(applyEdit("a\n", { file: "a", search: "", replace: "b" })).toMatchObject({ ok: true, text: "a\nb" });
  });
  it("plusieurs modifications à la suite sur le même fichier", () => {
    let t = doc;
    for (const e of [{ search: "Bonjour", replace: "Salut" }, { search: "Ancien texte", replace: "Fin" }]) {
      const r = applyEdit(t, { file: "a", ...e });
      expect(r.ok).toBe(true);
      if (r.ok) t = r.text;
    }
    expect(t).toBe("= Intro\nSalut\n\n= Analysis\nFin\n");
  });
});

describe("affichage", () => {
  it("montre ce qui change, avec une ligne autour", () => {
    expect(editLines({ file: "a", search: "= Analysis", replace: "= Analysis\nNouveau" })).toEqual([
      { kind: "same", text: "= Analysis" }, { kind: "add", text: "Nouveau" },
    ]);
    expect(editLines({ file: "a", search: "a\nb\nc", replace: "a\nB\nc" })).toEqual([
      { kind: "same", text: "a" }, { kind: "del", text: "b" }, { kind: "add", text: "B" }, { kind: "same", text: "c" },
    ]);
    expect(editLines({ file: "a", search: "", replace: "x" })).toEqual([{ kind: "add", text: "x" }]);
  });
});

import { matchPath, placeEdit, usefulText } from "./ai-edits";

describe("réponses imparfaites de l'IA", () => {
  const files = ["main.typ", "chapitres/03-design.typ", "chapitres/04-tests.typ", "a/x.typ", "b/x.typ"];
  it("chemin mal deviné : le fichier du projet qui porte ce nom (s'il n'y en a qu'un)", () => {
    expect(matchPath("main/03-design.typ", files)).toBe("chapitres/03-design.typ");
    expect(matchPath("Chapitres/03-Design.typ", files)).toBe("chapitres/03-design.typ");
    expect(matchPath("main.typ", files)).toBe("main.typ");
    // Deux fichiers « x.typ » : on ne devine pas.
    expect(matchPath("c/x.typ", files)).toBe("c/x.typ");
    expect(matchPath("nouveau.typ", files)).toBe("nouveau.typ");
  });
  it("bloc inversé (nouveau texte en haut, bas vide) : devient un ajout à la fin, pas une suppression", () => {
    const doc = "= Intro\nTexte\n";
    const inv = { file: "a.typ", search: "== Architecture\n#figure(image(\"x.png\"))", replace: "" };
    expect(placeEdit(doc, inv)).toEqual({ from: doc.length, to: doc.length, insert: inv.search });
    expect(placeEdit("sans fin", inv)).toEqual({ from: 8, to: 8, insert: "\n" + inv.search });
    // Une vraie suppression d'un passage présent reste une suppression.
    expect(placeEdit(doc, { file: "a.typ", search: "Texte", replace: "" })).toEqual({ from: 8, to: 13, insert: "" });
    // Passage introuvable AVEC un nouveau texte : toujours signalé.
    expect(placeEdit(doc, { file: "a.typ", search: "Rien", replace: "x" })).toBe("missing");
  });
  it("le texte à copier n'est jamais vide quand l'IA a donné du texte", () => {
    expect(usefulText({ file: "a", search: "ancien", replace: "nouveau" })).toBe("nouveau");
    expect(usefulText({ file: "a", search: "seul texte", replace: "" })).toBe("seul texte");
  });
});

import { fixQuestion } from "./ai-edits";
describe("demander à l'IA de corriger ses modifications ratées", () => {
  it("liste chaque fichier et le début du passage en cause, puis la consigne", () => {
    const q = fixQuestion([
      { file: "main/03-design.typ", search: "\n  == Performance Model\nsuite", state: "missing" },
      { file: "main/01-intro.typ", search: "#lorem(20)", state: "ambiguous" },
    ]);
    const l = q.split("\n");
    expect(l[0]).toBe("Ces modifications n'ont pas pu être appliquées :");
    expect(l[1]).toBe("- main/03-design.typ : le passage « == Performance Model » n'existe pas dans ce fichier.");
    expect(l[2]).toBe("- main/01-intro.typ : le passage « #lorem(20) » se trouve plusieurs fois dans ce fichier.");
    expect(l[3]).toContain("N'invente pas de texte");
  });
  it("coupe les passages trop longs et passe chaque phrase au traducteur", () => {
    const q = fixQuestion([{ file: "a.typ", search: "x".repeat(200), state: "missing" }], (s, v) => `[${s}]${v ? JSON.stringify(v) : ""}`);
    expect(q).toContain("…");
    expect(q).toContain('"file":"a.typ"');
    expect(q.split("\n")[0]).toBe("[Ces modifications n'ont pas pu être appliquées :]");
  });
});

import { showAt } from "./ai-edits";
describe("ouvrir le fichier à l'endroit d'une modification", () => {
  const text = "= Titre\n\nAncien paragraphe.\n\n== Fin\n";
  it("en attente : l'ancien passage ; acceptée : le nouveau", () => {
    expect(showAt(text, { file: "a.typ", search: "Ancien paragraphe.", replace: "Nouveau." }, false)).toBe(9);
    const after = text.replace("Ancien paragraphe.", "Nouveau.");
    expect(showAt(after, { file: "a.typ", search: "Ancien paragraphe.", replace: "Nouveau." }, true)).toBe(9);
  });
  it("se rabat sur l'autre version, puis sur rien", () => {
    expect(showAt(text, { file: "a.typ", search: "Ancien paragraphe.", replace: "Nouveau." }, true)).toBe(9);
    expect(showAt(text, { file: "a.typ", search: "== Performance Model", replace: "== Modèle" }, false)).toBeNull();
    expect(showAt(text, { file: "a.typ", search: "", replace: "" }, false)).toBeNull();
  });
});
