import { describe, expect, it } from "vitest";
import { chunkLines } from "./spell-actions";

describe("chunkLines", () => {
  it("garde les positions et coupe aux fins de ligne", () => {
    const text = "aaaa\nbbbb\ncccc\n";
    const ch = chunkLines(text, 6);
    expect(ch.map((c) => c.text).join("")).toBe(text);
    for (const c of ch) expect(text.slice(c.offset, c.offset + c.text.length)).toBe(c.text);
    expect(ch.every((c) => c.text.length <= 6)).toBe(true);
  });
  it("texte court = un seul bloc", () => expect(chunkLines("abc", 100)).toEqual([{ offset: 0, text: "abc" }]));
});
