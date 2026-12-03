import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && !/\.test\./.test(f) ? [p] : [];
  });
}

/** React erreur #185 (boucle de rendu) : un sélecteur zustand qui fabrique un tableau/objet neuf à chaque appel. */
describe("sélecteurs du store", () => {
  it("ne renvoient jamais une valeur neuve à chaque appel", () => {
    const bad: string[] = [];
    for (const f of walk("src")) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/useStore\(\s*\(?\w*\)?\s*=>[^\n]*/g)) {
        // ce qui suit la parenthèse fermant useStore(...) n'est pas le sélecteur
        const line = m[0].split(/\)\)\s*(\?\?|\.)/)[0]!;
        if (/\?\?\s*(\[\]|\{\})|\.(filter|map|slice|sort)\(|\[\.\.\.|\{\s*\.\.\./.test(line) && !/useShallow/.test(line)) bad.push(`${f}: ${line.trim()}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
