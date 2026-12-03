import { describe, expect, it } from "vitest";
import { countChanges, sideBySide } from "./linediff";

describe("sideBySide", () => {
  it("identique", () => expect(countChanges(sideBySide("a\nb", "a\nb"))).toBe(0));
  it("ajout au milieu", () => {
    const r = sideBySide("a\nc", "a\nb\nc");
    expect(r.map((x) => x.kind)).toEqual(["same", "add", "same"]);
    expect(r[1]!.right).toBe("b");
  });
  it("modification = ligne en face", () => {
    const r = sideBySide("a\nvieux\nc", "a\nnouveau\nc");
    expect(r[1]).toMatchObject({ kind: "mod", left: "vieux", right: "nouveau" });
  });
  it("suppression et vide", () => {
    expect(sideBySide("a\nb", "a").map((x) => x.kind)).toEqual(["same", "del"]);
    expect(sideBySide("", "x").map((x) => x.kind)).toEqual(["add"]);
  });
});
