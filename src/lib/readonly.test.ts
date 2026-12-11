// Projets « lecture seule » : la règle (quand verrouiller) et la porte de sortie vers le moteur, avec la vraie `api`.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => "fait"));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { api } from "../api";
import { isReadOnly, mustLock, panelAllowed, READ_COMMANDS, READ_ONLY, refuses, rootKey, sameRoot, setLocked, WRITE_COMMANDS } from "./readonly";

const ROOT = "C:\\Projets\\guide";
beforeEach(() => invoke.mockClear());
afterEach(() => setLocked(ROOT, false));

describe("quand un projet est-il verrouillé ?", () => {
  it("GitHub refuse l'écriture : verrouillé s'il est privé ou d'une de mes équipes, pas si c'est l'exemple public d'un inconnu", () => {
    expect(mustLock({ private: true, can_write: false }, false)).toBe(true);
    expect(mustLock({ private: false, can_write: false }, true)).toBe(true);
    expect(mustLock({ private: false, can_write: false }, false)).toBe(false);
  });
  it("droit d'écrire, réponse absente ou projet sans GitHub : jamais verrouillé par erreur", () => {
    expect(mustLock({ private: true, can_write: true }, true)).toBe(false);
    expect(mustLock({ private: true }, true)).toBe(false);
    expect(mustLock(null, true)).toBe(false);
  });
  it("reconnaît le même dossier malgré les barres et les majuscules de Windows, mais distingue deux dossiers Linux", () => {
    expect(sameRoot("C:\\Projets\\Guide", "c:/projets/guide/")).toBe(true);
    expect(sameRoot("/home/a/Guide", "/home/a/guide")).toBe(false);
    expect(rootKey("/home/a/")).toBe("/home/a");
    setLocked(ROOT, true);
    expect(isReadOnly("c:/projets/guide")).toBe(true);
    expect(isReadOnly("C:/Projets/guide-2")).toBe(false);
    expect(isReadOnly(null)).toBe(false);
  });
  it("panneaux : seulement ceux qui servent à lire", () => {
    expect(["files", "search", "git", "outline", "snippets", "share", "ai", "spell"].filter((p) => panelAllowed(p, true))).toEqual(["files", "search", "git", "outline"]);
    expect(panelAllowed("snippets", false)).toBe(true);
  });
});

describe("chaque commande du moteur liée à un projet est classée", () => {
  const src = readFileSync("src/api.ts", "utf8");
  const commands = [...src.matchAll(/c<.*>\("([a-z_]+)",\s*\{([^}]*)\}/g)].filter((m) => /\brootPath\b/.test(m[2]!)).map((m) => m[1]!);
  it("lecture ou écriture, jamais oubliée, jamais les deux", () => {
    expect(commands.length).toBeGreaterThan(70);
    expect(commands.filter((c) => !WRITE_COMMANDS.has(c) && !READ_COMMANDS.has(c)), "à ranger dans src/lib/readonly.ts").toEqual([]);
    expect([...WRITE_COMMANDS].filter((c) => READ_COMMANDS.has(c))).toEqual([]);
    expect([...WRITE_COMMANDS, ...READ_COMMANDS].filter((c) => !commands.includes(c)), "commandes disparues de src/api.ts").toEqual([]);
  });
});

describe("la porte vers le moteur (vraie api)", () => {
  const writes: [string, () => Promise<unknown>][] = [
    ["écrire", () => api.writeText(ROOT, "main.typ", "x")],
    ["créer", () => api.createFile(ROOT, "b.typ", "")],
    ["renommer", () => api.renameEntry(ROOT, "a", "b")],
    ["supprimer", () => api.deleteEntry(ROOT, "a")],
    ["envoyer", () => api.gitPush(ROOT)],
    ["alléger les images", () => api.reduceImages(ROOT, 500, 1600, 78)],
  ];
  it.each(writes)("verrouillé : « %s » est refusé sans même joindre le moteur", async (_n, run) => {
    setLocked(ROOT, true);
    await expect(run()).rejects.toThrow(READ_ONLY);
    expect(invoke).not.toHaveBeenCalled();
    setLocked(ROOT, false);
    await run();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it("verrouillé : lire, compiler, exporter, copier ailleurs et récupérer passent", async () => {
    setLocked(ROOT, true);
    await api.readText(ROOT, "main.typ");
    await api.listTree(ROOT);
    await api.compile({ root: ROOT, main: "main.typ", overlay: {} } as never);
    await api.exportPages({ root: ROOT, main: "main.typ", overlay: {} } as never, "D:/x.pdf", "pdf", 150);
    await api.projectDuplicate(ROOT, "D:/", "copie", false);
    await api.gitPull(ROOT);
    expect(invoke).toHaveBeenCalledTimes(6);
  });
  it("un autre projet ouvert à côté reste modifiable", async () => {
    setLocked(ROOT, true);
    await api.writeText("C:/Projets/autre", "main.typ", "x");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(refuses("write_text", {})).toBe(false);
  });
});
