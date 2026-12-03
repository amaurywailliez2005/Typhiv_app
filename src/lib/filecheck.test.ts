import { describe, expect, it } from "vitest";
import type { FileIssue } from "../api";
import { deletable, extOf, firstLines, groupIssues, mentionedInSelection, parseMention, pruneSelection, previewKind, toggleAll } from "./filecheck";

const I = (kind: FileIssue["kind"], file: string, mentions: string[] = []): FileIssue => ({ kind, file, line: 0, target: "", bytes: 10, mentions });

describe("filecheck", () => {
  const issues = [I("broken", "a.typ"), I("mentioned", "logo.svg", ["lib.typ:3"]), I("unused", "vieux.png"), I("unused", "main.typ")];
  it("groups by kind", () => {
    const g = groupIssues(issues);
    expect([g.broken.length, g.mentioned.length, g.unused.length]).toEqual([1, 1, 2]);
    expect(groupIssues(null)).toEqual({ broken: [], mentioned: [], unused: [] });
  });
  it("never offers the main file or broken refs for deletion", () => {
    expect(deletable(issues, "main.typ").map((i) => i.file)).toEqual(["logo.svg", "vieux.png"]);
  });
  it("prunes selections after a refresh", () => {
    const s = pruneSelection(new Set(["logo.svg", "disparu.png", "main.typ"]), issues, "main.typ");
    expect([...s]).toEqual(["logo.svg"]);
  });
  it("toggle all on/off without mutating", () => {
    const base = new Set(["x"]);
    const on = toggleAll(base, ["a", "b"], true);
    expect([...on].sort()).toEqual(["a", "b", "x"]);
    expect([...base]).toEqual(["x"]);
    expect([...toggleAll(on, ["a"], false)].sort()).toEqual(["b", "x"]);
  });
  it("counts probably-used files in the selection", () => {
    expect(mentionedInSelection(new Set(["logo.svg", "vieux.png"]), issues)).toBe(1);
  });
  it("preview kinds", () => {
    expect(["a.PNG", "b.svg", "c.pdf", "d.typ", "e.bib", "f.bin", "g"].map(previewKind)).toEqual(["image", "image", "pdf", "text", "text", "none", "none"]);
    expect(extOf("dir.v2/fichier")).toBe("");
    expect(extOf("a/b.c/logo.SVG")).toBe("svg");
  });
  it("first lines truncation", () => {
    const t = Array.from({ length: 50 }, (_, i) => `l${i}`).join("\n");
    const r = firstLines(t, 30);
    expect(r.text.split("\n").length).toBe(30);
    expect(r.cut).toBe(true);
    expect(firstLines("a\nb").cut).toBe(false);
    expect(firstLines("x".repeat(5000)).text.length).toBe(2400);
  });
  it("parses mentions", () => {
    expect(parseMention("lib/outils.typ:12")).toEqual({ file: "lib/outils.typ", line: 12 });
    expect(parseMention("sans-ligne")).toEqual({ file: "sans-ligne", line: 0 });
  });
});
