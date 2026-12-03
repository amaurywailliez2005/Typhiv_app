import { beforeEach, describe, expect, it } from "vitest";
import { loadSession, restorable, saveSession, type Session } from "./session";

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
    key: () => null,
    length: 0,
  };
});

const s: Session = { tabs: ["main.typ", "a.typ"], active: "a.typ", compileMode: "current", view: "code", collapsed: ["old"], selectedDir: "old" };

describe("session", () => {
  it("is restored per folder", () => {
    saveSession("/p1", s);
    expect(loadSession("/p1")).toEqual(s);
    expect(loadSession("/p2")).toBeNull();
  });
  it("survives corrupted storage", () => {
    mem.set("typhive-sessions", "{pas du json");
    expect(loadSession("/p1")).toBeNull();
    saveSession("/p1", s);
    expect(loadSession("/p1")?.active).toBe("a.typ");
  });
  it("drops files that no longer exist", () => {
    const r = restorable(s, new Set(["main.typ"]));
    expect(r.tabs).toEqual(["main.typ"]);
    expect(r.active).toBe("main.typ");
    expect(r.collapsed).toEqual([]);
    expect(r.selectedDir).toBe("");
  });
  it("keeps only the most recent projects", () => {
    for (let i = 0; i < 40; i++) saveSession(`/p${i}`, s);
    expect(loadSession("/p39")).not.toBeNull();
    expect(loadSession("/p0")).toBeNull();
  });
});
