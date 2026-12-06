// Les fichiers de actions/ s'appellent les uns les autres. C'est sans danger tant qu'aucun d'eux n'utilise, au moment
// où il est chargé, une valeur d'un autre fichier pas encore chargé (erreur « Cannot access … before initialization »
// qui empêcherait l'application de démarrer). Ce test charge chaque fichier en premier, à tour de rôle, dans un
// environnement neuf : ainsi tous les ordres de départ possibles sont essayés.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const DIR = new URL(".", import.meta.url);
// Charger toute l'application dans un environnement neuf prend plusieurs secondes quand les autres tests tournent en même temps.
const SLOW = 60_000;
const MODULES = readdirSync(DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => f.replace(/\.ts$/, ""));

describe("modules de actions/", () => {
  it("le sommaire src/actions.ts exporte chaque module", () => {
    const barrel = readFileSync(new URL("../actions.ts", import.meta.url), "utf8");
    for (const m of MODULES) expect(barrel, m).toContain(`export * from "./actions/${m}";`);
    expect(MODULES.length).toBeGreaterThanOrEqual(10);
  });

  it.each(MODULES)("se charge sans erreur quand « %s » est chargé en premier", async (first) => {
    vi.resetModules();
    const mod = await import(`./${first}.ts`);
    expect(Object.keys(mod).length).toBeGreaterThan(0);
    const all = await import("../actions");
    // Toutes les fonctions sont disponibles, quel que soit l'ordre de chargement.
    for (const [name, value] of Object.entries(all)) expect(value, name).not.toBeUndefined();
  }, SLOW);

  it("aucun nom n'est exporté par deux modules (sinon « export * » en cacherait un sans prévenir)", async () => {
    const seen = new Map<string, string>();
    const dup: string[] = [];
    for (const m of MODULES) {
      for (const name of Object.keys(await import(`./${m}.ts`))) {
        if (seen.has(name)) dup.push(`${name} : ${seen.get(name)} et ${m}`);
        seen.set(name, m);
      }
    }
    expect(dup).toEqual([]);
  }, SLOW);

  it("garde toutes les fonctions publiques de l'ancien actions.ts", async () => {
    const all = await import("../actions");
    // Échantillon des noms importés par les composants et les tests.
    for (const name of ["init", "openProjectAt", "openFile", "saveAll", "setBuffer", "requestCompile", "ensurePage", "followJump", "gitCommit", "gitPull", "syncNow", "switchAccount", "verifyGithub", "toggleClaim", "insertSnippet", "imageCode", "loadRefs", "setPref", "guard", "sleep", "dirname", "SUPPORT_EMAIL", "DEFAULT_IMAGE_TEMPLATE", "NOT_SIGNED_IN"]) {
      expect(all, name).toHaveProperty(name);
    }
  }, SLOW);
});
