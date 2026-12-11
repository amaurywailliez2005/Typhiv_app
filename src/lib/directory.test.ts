// Annuaire des « @ » : seules les personnes connues (carnet d'adresses, équipes, vrais noms Git) peuvent être citées.
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { peopleCompletions, refCompletions } from "./completions";
import { buildDirectory, nameKey, type DirectorySources } from "./directory";
import { isForMe, unknownIn } from "./mentions";
import { typstLanguage } from "./typst-lang";

const build = (x: Partial<DirectorySources> = {}) => buildDirectory({ contacts: [], me: { accounts: [], nicknames: [] }, logins: [], authors: [], ...x });

describe("qui se cache derrière « @nom »", () => {
  const dir = build({
    contacts: [{ login: "lmartin42", nick: "Léa" }, { login: "jp-dubois", nick: "Jean-Paul Dubois" }],
    me: { accounts: [{ login: "mw-42", name: "Maurice Weber" }], nicknames: ["momo"] },
    logins: ["zoe-k", "lmartin42"],
    authors: [{ name: "Nina Keller", email: "nina@labo.ch" }, { name: "xX_lea_Xx", email: "12+lmartin42@users.noreply.github.com" }, { name: "Nina Keller", email: "autre@x.y" }],
  });
  const label = (n: string) => dir.find(n)?.label ?? null;
  it("surnom ou identifiant du carnet d'adresses, sans s'occuper des accents ni des majuscules", () => {
    expect([label("Léa"), label("lea"), label("LMartin42")]).toEqual(["Léa", "Léa", "Léa"]);
    expect([label("Jean-Paul.Dubois"), label("jeanpauldubois"), label("jp-dubois")]).toEqual(Array(3).fill("Jean-Paul Dubois"));
  });
  it("membre d'une équipe, et vrai nom Git d'un auteur du projet (relié au contact par son adresse)", () => {
    expect(label("zoe-k")).toBe("zoe-k");
    expect([label("nina-keller"), label("Nina")]).toEqual(["Nina Keller", "Nina Keller"]);
    expect(label("xX_lea_Xx")).toBe("Léa");
    expect(dir.people.filter((p) => p.label === "Nina Keller")).toHaveLength(1);
  });
  it("tout autre mot n'est personne", () => {
    for (const n of ["truc", "param", "le", "", "...", "leandre", "mart"]) expect(dir.find(n), n).toBeNull();
    expect(unknownIn({ author: "truc", message: "voir avec @lea et @machin" }, dir)).toEqual(["truc", "machin"]);
  });
  it("vous : identifiant, vrai nom, prénom et pseudos", () => {
    for (const n of ["mw-42", "Maurice", "maurice.weber", "momo"]) expect(isForMe({ author: n, message: "" }, dir), n).toBe(true);
    expect(isForMe({ author: "lea", message: "@truc" }, dir)).toBeFalsy();
  });
  it("chaque personne a une façon d'être citée qui la retrouve bien", () => {
    for (const p of dir.people) expect(dir.find(p.handle), p.label).toBe(p);
    expect(dir.people.find((p) => p.login === "jp-dubois")!.handle).toBe("Jean-Paul");
  });
});

describe("homonymes", () => {
  it("deux « Marie » : le prénom seul ne désigne personne, le nom entier oui", () => {
    const dir = build({ contacts: [{ login: "ma", nick: "Marie Aubert" }, { login: "mb", nick: "Marie Blanc" }] });
    expect(dir.find("marie")).toBeNull();
    expect(dir.find("marie-blanc")!.login).toBe("mb");
    expect(dir.people.map((p) => p.handle)).toEqual(["Marie-Aubert", "Marie-Blanc"]);
  });
  it("un contact porte le même nom que vous : un message qui vous vise n'est pas manqué", () => {
    const dir = build({ contacts: [{ login: "autre", nick: "Momo" }], me: { accounts: [{ login: "mw" }], nicknames: ["momo"] } });
    expect(dir.find("momo")!.me).toBe(true);
    expect(dir.people.find((p) => p.login === "autre")!.handle).toBe("autre");
  });
  it("données abîmées : ni erreur ni personne sans nom", () => {
    const dir = build({ contacts: [{ login: " ", nick: "" }, { login: "a", nick: undefined as never }], authors: [{ name: "" }, { name: "!!!" }], logins: [""] });
    expect(dir.people.map((p) => p.label)).toEqual(["a"]);
    expect(nameKey(" É.-T ")).toBe("et");
  });
});

describe("suggestions après « @ » dans l'éditeur", () => {
  const people = build({ contacts: [{ login: "lm", nick: "Léa Martin" }], me: { accounts: [{ login: "moi" }], nicknames: [] } }).people;
  const ask = (doc: string, at = doc.length) => {
    const ctx = new CompletionContext(EditorState.create({ doc, extensions: [typstLanguage] }), at, false);
    const refs = { entries: [{ key: "einstein1905", authors: "Einstein", year: "1905", title: "T" }], labels: [], missing: [], unused: [] } as never;
    const a = peopleCompletions(() => people)(ctx) as { from: number; options: { label: string }[] } | null;
    const b = refCompletions(() => refs)(ctx) as { options: { label: string }[] } | null;
    return { people: a?.options.map((o) => o.label) ?? null, refs: b?.options.map((o) => o.label) ?? null };
  };
  it("dans un commentaire : les personnes ; dans le texte : les références", () => {
    expect(ask("Texte\n// @")).toEqual({ people: ["moi", "Léa"], refs: null });
    expect(ask("Texte // voir avec @Lé")).toEqual({ people: ["moi", "Léa"], refs: null });
    expect(ask("Comme dit @ein")).toEqual({ people: null, refs: ["einstein1905"] });
  });
  it("ni dans une adresse e-mail, ni après la fin d'un commentaire /* */", () => {
    expect(ask("// marie@ex").people).toBeNull();
    expect(ask("/* note */ puis @ein")).toEqual({ people: null, refs: ["einstein1905"] });
    expect(ask("/* note @").people).toEqual(["moi", "Léa"]);
  });
});
