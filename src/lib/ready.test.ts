import { describe, expect, it } from "vitest";
import { READY_GROUPS, scanText, sortIssues } from "./ready";

const kinds = (file: string, text: string) => scanText(file, text).map((i) => `${i.kind}:${i.line}`);

describe("Prêt à rendre ?", () => {
  it("trouve les boîtes à faire, les surlignages et les TODO en commentaire", () => {
    const t = [
      "= Intro",
      "#todo[Ajouter la mesure du 12 mars]",
      "Texte #stabilo[à vérifier] ici.",
      "// TODO : relire",
      "// #stabilo[commenté : ne s'affiche pas]",
      "#let todo(body) = box(body)",
      "Le mot todo seul n'est pas un oubli.",
    ].join("\n");
    expect(kinds("a.typ", t)).toEqual(["todo:2", "highlight:3", "todo:4"]);
  });

  it("figures sans légende, même sur plusieurs lignes ; une légende dans une image imbriquée ne compte pas", () => {
    const t = [
      '#figure(image("a.png"), caption: [Avec légende])',
      '#figure(image("b.png"))',
      "#figure(",
      '  table(columns: 2, [a (sans fin], [b]),',
      "  caption: [Tableau],",
      ")",
      '#figure(grid(columns: 2, figure(image("c.png"), caption: [Dedans])))',
      "#show figure: set text(size: 9pt)",
      '#figure(image("d.png"), caption: "une chaîne avec ) dedans")',
      '// #figure(image("e.png"))',
    ].join("\n");
    expect(kinds("a.typ", t)).toEqual(["caption:2", "caption:7"]);
  });

  it("version d'une langue laissée vide", () => {
    const t = [
      '#if config.langue == "fr" [Bonjour] else if config.langue == "en" [] else if config.langue == "de" [Hallo]',
      "#let titre = (fr: [Résumé], de: [ ], en: [Abstract])",
      "#let ok = (fr: [Oui], en: [Yes])",
    ].join("\n");
    expect(kinds("a.typ", t)).toEqual(["lang:1", "lang:2"]);
  });

  it("rien à signaler dans un fichier propre", () => {
    expect(scanText("a.typ", '= Titre\n#figure(image("x.png"), caption: [X]) <fig:x>\nVoir @fig:x.\n')).toEqual([]);
  });

  it("tri : erreurs d'abord, puis par fichier et ligne ; chaque groupe a un titre", () => {
    const s = sortIssues([
      { kind: "caption", file: "b.typ", line: 1, text: "" },
      { kind: "todo", file: "b.typ", line: 9, text: "" },
      { kind: "todo", file: "a.typ", line: 3, text: "" },
      { kind: "error", file: "z.typ", line: 1, text: "" },
    ]);
    expect(s.map((i) => `${i.kind}:${i.file}:${i.line}`)).toEqual(["error:z.typ:1", "todo:a.typ:3", "todo:b.typ:9", "caption:b.typ:1"]);
    expect(new Set(READY_GROUPS.map((g) => g[0])).size).toBe(6);
  });
});
