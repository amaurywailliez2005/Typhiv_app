import { describe, expect, it } from "vitest";
import { hasFields, parseCodeSnippets, stringifyCodeSnippets, toCmTemplate } from "./snippet-syntax";

describe("snippets VS Code", () => {
  it("convertit les champs", () => {
    expect(toCmTemplate("= $1\n${2:texte}\n$0")).toBe("= ${1}\n${2:texte}\n${0}");
    expect(toCmTemplate("${1|a,b|}")).toBe("${1:a}");
  });
  it("échappe les accolades du code Typst", () => {
    expect(toCmTemplate("#{ let x = 1 }")).toBe("#\\{ let x = 1 \\}");
    expect(toCmTemplate("\\$5 et $1")).toBe("$5 et ${1}");
  });
  it("détecte les champs", () => {
    expect(hasFields("a $1 b")).toBe(true);
    expect(hasFields("a \\$1 b")).toBe(false);
    expect(hasFields("#set page()")).toBe(false);
  });
  it("lit et écrit le format .code-snippets (JSON avec commentaires)", () => {
    const l = parseCodeSnippets('{\n // un commentaire\n "Tableau": { "prefix": ["tbl", "table"], "body": ["#table(", "  $1", ")"], "description": "Un tableau", },\n}');
    expect(l).toEqual([{ name: "Tableau", prefix: "tbl", body: "#table(\n  $1\n)", description: "Un tableau" }]);
    expect(parseCodeSnippets(stringifyCodeSnippets(l))).toEqual(l);
    expect(parseCodeSnippets("")).toEqual([]);
  });
});

describe("fichier de snippets mal formé (écrit à la main)", () => {
  it("ignore ce qui n'a pas la bonne forme au lieu de planter", () => {
    expect(parseCodeSnippets("[1, 2]")).toEqual([]);
    expect(parseCodeSnippets('"texte"')).toEqual([]);
    const got = parseCodeSnippets('{ "a": 3, "b": { "prefix": 12, "body": ["x", 4, null] }, "c": { "body": null }, "d": { "prefix": ["p"], "body": "y", "description": 5 } }');
    expect(got).toEqual([
      { name: "b", prefix: "12", body: "x\n4\n", description: "" },
      { name: "d", prefix: "p", body: "y", description: "5" },
    ]);
  });
});
