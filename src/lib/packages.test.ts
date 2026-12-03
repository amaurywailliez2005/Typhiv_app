import { describe, expect, it } from "vitest";
import type { PackageFetch } from "../api";
import { summarizePackages } from "./packages";

const P = (spec: string, ok: boolean, cached: boolean): PackageFetch => ({ spec, ok, cached, error: ok ? null : "réseau" });

describe("summarizePackages", () => {
  it("no package", () => expect(summarizePackages([])).toEqual({ kind: "none" }));
  it("all already cached", () => expect(summarizePackages([P("a", true, true), P("b", true, true)])).toEqual({ kind: "already", total: 2 }));
  it("some freshly downloaded", () => {
    const r = summarizePackages([P("a", true, true), P("b", true, false)]);
    expect(r).toMatchObject({ kind: "done", total: 2, fresh: 1 });
  });
  it("failures are never reported as already downloaded", () => {
    const r = summarizePackages([P("a", true, true), P("b", false, false)]);
    expect(r.kind).toBe("done");
    if (r.kind === "done") expect(r.failed.map((f) => f.spec)).toEqual(["b"]);
  });
});
