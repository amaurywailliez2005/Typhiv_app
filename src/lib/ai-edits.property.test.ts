// Modifications proposées par l'IA : règles vérifiées sur des milliers de cas générés au hasard.
// Le générateur est déterministe (graine fixe) : un échec se reproduit toujours à l'identique.
import { describe, expect, it, vi } from "vitest";
import { applyEdit, cleanPath, editLines, locate, parseEdits, type AiEdit } from "./ai-edits";

// Des milliers de cas par test : on laisse le temps nécessaire sur un ordinateur lent ou occupé (compilation en cours).
vi.setConfig({ testTimeout: 60_000 });

function rng(seed: number) {
  let x = seed >>> 0 || 1;
  const next = () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 2 ** 32;
  };
  return {
    next,
    below: (n: number) => Math.floor(next() * n),
    pick: <T,>(a: readonly T[]) => a[Math.floor(next() * a.length)]!,
  };
}

const PATH_PARTS = ["..", ".", "", "a", "chap", "é t", ".git", ".GIT", ".git.", ".git ", "C:", "c:", "x.typ", "~", "...", "*", "`", "\"", "'", " ", "con", "a:b"];
const SEPS = ["/", "\\", "//", "./", ""];

describe("chemins proposés par l'IA (milliers de cas)", () => {
  it("un .git caché dans un sous-dossier et les deux-points sont refusés (trouvé par le test ci-dessous)", () => {
    for (const bad of ["chap/.git/hooks/pre-commit", "modele/.GIT./config", "a/.git /x", "notes.typ:secret", "c:x.typ", "dossier/c:"]) {
      expect(cleanPath(bad), bad).toBeNull();
    }
    for (const ok of ["chap/.gitignore", ".github/workflows/a.yml", "a/git/x.typ", "é t/x.typ"]) expect(cleanPath(ok), ok).toBe(ok);
  });

  it("un chemin accepté reste toujours dans le projet et hors de l'historique Git", () => {
    const r = rng(1);
    let accepted = 0;
    for (let i = 0; i < 20_000; i++) {
      let raw = "";
      for (let k = 0; k < 1 + r.below(5); k++) raw += r.pick(PATH_PARTS) + r.pick(SEPS);
      const p = cleanPath(raw);
      if (p === null) continue;
      accepted++;
      expect(p.startsWith("/"), raw).toBe(false);
      expect(p.includes("\\"), raw).toBe(false);
      expect(/^[a-z]:/i.test(p), raw).toBe(false);
      expect(p.includes(":"), `« ${raw} » → « ${p} » : deux-points (lecteur ou flux caché de Windows)`).toBe(false);
      const parts = p.split("/");
      for (const part of parts) {
        expect(["", ".", ".."].includes(part), `« ${raw} » → « ${p} »`).toBe(false);
        expect(part.replace(/[. ]+$/, "").toLowerCase() === ".git", `« ${raw} » → « ${p} » : dossier .git`).toBe(false);
      }
    }
    expect(accepted, "garde-fou : il faut aussi des chemins acceptés").toBeGreaterThan(300);
  });
});

/** Petits textes avec beaucoup de lignes répétées : c'est là que « introuvable » et « ambigu » se cachent. */
const LINES = ["= Titre", "Bonjour.", "  #let x = 1", "", "#figure(", "  caption: [Légende],", ")", "Fin.\t", "@ref", "Bonjour."];
function text(r: ReturnType<typeof rng>, eol = "\n") {
  const n = r.below(12);
  return Array.from({ length: n }, () => r.pick(LINES)).join(eol);
}
const count = (hay: string, needle: string) => {
  let n = 0;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) n++;
  return n;
};

describe("application d'une modification (milliers de cas)", () => {
  it("passage présent une seule fois : remplacé exactement là, le reste du fichier intact", () => {
    const r = rng(2);
    let checked = 0;
    for (let i = 0; i < 5000; i++) {
      const doc = text(r);
      if (doc.length < 2) continue;
      const a = r.below(doc.length - 1);
      const b = a + 1 + r.below(doc.length - a);
      const search = doc.slice(a, b);
      if (!search.trim() || count(doc, search) !== 1) continue;
      const replace = text(r);
      const e: AiEdit = { file: "a.typ", search, replace };
      const out = applyEdit(doc, e);
      expect(out.ok, JSON.stringify({ doc, search })).toBe(true);
      if (!out.ok) continue;
      expect(out.text).toBe(doc.slice(0, a) + replace + doc.slice(b));
      expect([out.from, out.to]).toEqual([a, b]);
      checked++;
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it("passage présent plusieurs fois : refusé comme ambigu, jamais appliqué au hasard", () => {
    const r = rng(3);
    let checked = 0;
    for (let i = 0; i < 5000; i++) {
      const doc = text(r);
      const line = r.pick(LINES.filter((l) => l.trim()));
      if (count(doc, line) < 2) continue;
      const out = applyEdit(doc, { file: "a.typ", search: line, replace: "REMPLACÉ" });
      expect(out).toEqual({ ok: false, reason: "ambiguous" });
      checked++;
    }
    expect(checked).toBeGreaterThan(500);
  });

  it("espaces en bord de ligne et fins de ligne Windows : retrouvé ligne à ligne, ou refusé", () => {
    const r = rng(4);
    for (let i = 0; i < 3000; i++) {
      const doc = text(r, r.below(2) ? "\r\n" : "\n");
      const at = locate(doc, `  ${r.pick(LINES)}  \n${r.pick(LINES)}`);
      if (typeof at === "string") continue;
      // La zone trouvée commence et finit en début/fin de ligne : on ne coupe jamais une ligne en deux.
      expect(at.from === 0 || doc[at.from - 1] === "\n", JSON.stringify(doc)).toBe(true);
      expect(at.to === doc.length || doc[at.to] === "\n" || doc[at.to] === "\r", JSON.stringify(doc)).toBe(true);
    }
  });

  it("le schéma rouge/vert ne montre que de vraies lignes retirées et ajoutées", () => {
    const r = rng(5);
    for (let i = 0; i < 3000; i++) {
      const e: AiEdit = { file: "a.typ", search: text(r), replace: text(r) };
      const lines = editLines(e);
      const a = e.search ? e.search.split("\n") : [];
      const b = e.replace ? e.replace.split("\n") : [];
      for (const l of lines) {
        if (l.kind === "del") expect(a).toContain(l.text);
        if (l.kind === "add") expect(b).toContain(l.text);
      }
      if (e.search === e.replace) expect(lines.filter((l) => l.kind !== "same")).toEqual([]);
      // Tout ce qui diffère est montré : autant de lignes retirées + gardées que d'un côté, idem de l'autre.
      const del = lines.filter((l) => l.kind === "del").length;
      const add = lines.filter((l) => l.kind === "add").length;
      expect(a.length - del).toBe(b.length - add);
    }
  });
});

describe("lecture d'une réponse de l'IA (milliers de cas)", () => {
  it("chaque bloc bien formé est retrouvé tel quel, et aucun marqueur ne reste dans l'explication", () => {
    const r = rng(6);
    const files = ["a.typ", "chap/b.typ", "annexes/é t.typ", "refs.bib"];
    for (let i = 0; i < 2000; i++) {
      const eol = r.below(3) === 0 ? "\r\n" : "\n";
      const want: AiEdit[] = [];
      let reply = "";
      for (let k = 0; k < r.below(4); k++) {
        reply += `Explication ${k} : ${r.pick(LINES)}${eol}${eol}`;
        const e: AiEdit = { file: r.pick(files), search: text(r, eol), replace: text(r, eol) };
        want.push(e);
        const body = (s: string) => (s ? s + eol : "");
        reply += `<<<<<<< ${e.file}${eol}${body(e.search)}=======${eol}${body(e.replace)}>>>>>>>${eol}`;
      }
      const { text: explanation, edits } = parseEdits(reply);
      expect(edits.map((e) => e.file)).toEqual(want.map((e) => e.file));
      expect(edits.map((e) => e.search.replace(/\r/g, ""))).toEqual(want.map((e) => e.search.replace(/\r/g, "")));
      expect(edits.map((e) => e.replace.replace(/\r/g, ""))).toEqual(want.map((e) => e.replace.replace(/\r/g, "")));
      expect(explanation).not.toMatch(/^<{7}|^={7}$|^>{7}/m);
    }
  });
});
