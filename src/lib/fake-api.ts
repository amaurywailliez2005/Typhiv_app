// Faux moteur pour les tests des parcours de l'interface : un disque en mémoire derrière les mêmes fonctions `api`
// que l'application. Seules les commandes utiles aux parcours testés ont une vraie imitation ; les autres
// répondent « rien » sans erreur. Utilisé uniquement par les tests (*.test.ts).
import { vi } from "vitest";
import { api, type Entry, type EntryKind, type Segment } from "../api";
import { useStore } from "../store";

export interface FakeDisk {
  files: Map<string, string>;
  dirs: Set<string>;
  main: string | null;
  /** Fichiers dont l'écriture échoue (disque plein, fichier verrouillé par un autre programme…). */
  failWrite: Set<string>;
  /** Journal des commandes appelées, dans l'ordre. */
  calls: string[];
  /** Écritures réussies, dans l'ordre : [chemin, texte]. */
  writes: [string, string][];
}

const kindOf = (p: string): EntryKind => {
  const ext = p.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "typ") return "typst";
  if (["png", "jpg", "jpeg", "gif", "svg", "webp"].includes(ext)) return "image";
  if (ext === "pdf") return "pdf";
  if (["bib", "yml", "yaml"].includes(ext)) return "bib";
  if (["txt", "md", "json", "csv", "toml", "xml"].includes(ext)) return "text";
  return "other";
};

const inside = (x: string, p: string) => x === p || x.startsWith(p + "/");

/** Stockage local du navigateur, en mémoire (absent de l'environnement des tests). */
export function installMemoryStorage() {
  const mem = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
    key: (i: number) => [...mem.keys()][i] ?? null,
    get length() {
      return mem.size;
    },
  };
}

export function installFakeApi(initial: Record<string, string>): FakeDisk {
  installMemoryStorage();
  const disk: FakeDisk = { files: new Map(Object.entries(initial)), dirs: new Set(), main: null, failWrite: new Set(), calls: [], writes: [] };
  const allDirs = () => {
    const out = new Set(disk.dirs);
    for (const f of disk.files.keys()) {
      const parts = f.split("/");
      for (let i = 1; i < parts.length; i++) out.add(parts.slice(0, i).join("/"));
    }
    return out;
  };
  const mainOf = () => (disk.main && disk.files.has(disk.main) ? disk.main : disk.files.has("main.typ") ? "main.typ" : null);
  const exists = (p: string) => disk.files.has(p) || allDirs().has(p);
  const impl: Record<string, (...a: never[]) => unknown> = {
    openProject: async () => mainOf(),
    getMainFile: async () => mainOf(),
    setMainFile: async (_r: string, p: string) => {
      if (!disk.files.has(p)) throw new Error(`« ${p} » n'existe pas`);
      disk.main = p;
    },
    listTree: async (): Promise<Entry[]> => {
      const dirs = [...allDirs()].map((p) => ({ path: p, is_dir: true, kind: "dir" as const, size: 0 }));
      const files = [...disk.files].map(([p, t]) => ({ path: p, is_dir: false, kind: kindOf(p), size: t.length }));
      return [...dirs, ...files].sort((a, b) => a.path.localeCompare(b.path));
    },
    readText: async (_r: string, p: string) => {
      const t = disk.files.get(p);
      if (t === undefined) throw new Error(`${p} : fichier introuvable`);
      return t;
    },
    writeText: async (_r: string, p: string, text: string) => {
      await Promise.resolve();
      if (disk.failWrite.has(p)) throw new Error(`${p} : accès refusé (fichier ouvert dans un autre programme)`);
      disk.files.set(p, text);
      disk.writes.push([p, text]);
    },
    createFile: async (_r: string, p: string, text: string) => {
      if (exists(p)) throw new Error(`« ${p} » existe déjà`);
      disk.files.set(p, text);
    },
    createDir: async (_r: string, p: string) => {
      if (exists(p)) throw new Error(`« ${p} » existe déjà`);
      disk.dirs.add(p);
    },
    deleteEntry: async (_r: string, p: string) => {
      if (!exists(p)) throw new Error(`« ${p} » n'existe pas`);
      for (const f of [...disk.files.keys()]) if (inside(f, p)) disk.files.delete(f);
      for (const d of [...disk.dirs]) if (inside(d, p)) disk.dirs.delete(d);
    },
    renameEntry: async (_r: string, a: string, b: string) => {
      if (!exists(a)) throw new Error(`« ${a} » n'existe pas`);
      if (exists(b)) throw new Error(`« ${b} » existe déjà`);
      const map = (x: string) => (x === a ? b : b + x.slice(a.length));
      const mainBefore = mainOf(); // comme le moteur : le fichier principal (même « main.typ » par défaut) suit son renommage
      for (const [f, t] of [...disk.files]) if (inside(f, a)) { disk.files.delete(f); disk.files.set(map(f), t); }
      for (const d of [...disk.dirs]) if (inside(d, a)) { disk.dirs.delete(d); disk.dirs.add(map(d)); }
      if (mainBefore && inside(mainBefore, a)) disk.main = map(mainBefore);
      return [];
    },
    compile: async () => ({ ok: true, superseded: false, pages: [], diagnostics: [], ms: 1, words: 0 }),
    gitStatus: async () => ({ is_repo: false, branch: "", upstream: null, ahead: 0, behind: 0, files: [], has_remote: false, in_merge: false, identity_missing: false }),
    gitLog: async () => [],
    claimsLoad: async () => ({}),
    getSettings: async () => useStore.getState().settings,
    projectTemplateGet: async () => null,
    spellZones: async () => [],
    bibAnalyze: async () => ({ entries: [], labels: [], missing: [], unused: [] }),
  };
  for (const key of Object.keys(api) as (keyof typeof api)[]) {
    const fn = impl[key as string];
    vi.spyOn(api, key).mockImplementation(((...args: never[]) => {
      disk.calls.push(key as string);
      return fn ? fn(...args) : Promise.resolve(undefined);
    }) as never);
  }
  return disk;
}

/** Attend qu'une fenêtre de question soit ouverte, puis y répond. */
export async function answerModal(value: boolean | string | null, timeoutMs = 2000) {
  const t0 = Date.now();
  while (!useStore.getState().modal) {
    if (Date.now() - t0 > timeoutMs) throw new Error("aucune fenêtre de question ne s'est ouverte");
    await new Promise((r) => setTimeout(r, 5));
  }
  const m = useStore.getState().modal as { type: string; title?: string; resolve?: (v: unknown) => void };
  useStore.setState({ modal: null });
  m.resolve?.(value);
  return m;
}

/** Attend qu'une condition devienne vraie (temps réel : les enregistrements automatiques ont leurs vrais délais). */
export async function until(cond: () => boolean, what: string, timeoutMs = 3000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error(`délai dépassé : ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface FakeGit {
  ahead: number;
  inMerge: boolean;
  conflicted: Map<string, { segments: Segment[] | null }>;
  identity: boolean;
  online: boolean;
  shareFails: boolean;
  /** Prochaine récupération : fichiers en conflit (texte : segments ; image : null) et nouveau contenu du disque. */
  nextPull: { conflicts: Record<string, Segment[] | null>; disk?: Record<string, string> } | null;
  /** Erreur de la prochaine récupération (coupure de réseau…). */
  pullError: string | null;
  /** Contenu de la dernière version enregistrée : les fichiers qui en diffèrent sont « modifiés ». */
  committed: Map<string, string>;
  log: string[];
}

/** Petite machine à états qui imite Git (statut, récupération avec conflits, résolution, envoi, versions, étiquettes). */
export function installFakeGit(disk: FakeDisk): FakeGit {
  const git: FakeGit = { ahead: 0, inMerge: false, conflicted: new Map(), identity: true, online: true, shareFails: false, nextPull: null, pullError: null, committed: new Map(disk.files), log: [] };
  const changed = () => [...new Set([...disk.files.keys(), ...git.committed.keys()])].filter((f) => !git.conflicted.has(f) && disk.files.get(f) !== git.committed.get(f));
  const on = <K extends keyof typeof api>(k: K, f: (...a: never[]) => unknown) => vi.spyOn(api, k).mockImplementation(((...a: never[]) => {
    git.log.push(k);
    return f(...a);
  }) as never);
  on("gitStatus", async () => ({
    is_repo: true, branch: "main", upstream: "origin/main", ahead: git.ahead, behind: 0, has_remote: true, in_merge: git.inMerge, identity_missing: !git.identity,
    files: [
      ...[...git.conflicted.keys()].map((path) => ({ path, index: "U", worktree: "U", conflicted: true })),
      ...changed().map((path) => ({ path, index: " ", worktree: disk.files.has(path) ? (git.committed.has(path) ? "M" : "?") : "D", conflicted: false })),
    ],
  }));
  on("gitPull", async () => {
    if (git.pullError) throw new Error(git.pullError);
    const next = git.nextPull;
    git.nextPull = null;
    if (!next) return { up_to_date: true, conflicts: [], message: "Déjà à jour" };
    for (const [f, t] of Object.entries(next.disk ?? {})) {
      disk.files.set(f, t);
      git.committed.set(f, t);
    }
    const conflicts = Object.keys(next.conflicts);
    if (!conflicts.length) return { up_to_date: false, conflicts: [], message: "Changements récupérés" };
    git.inMerge = true;
    for (const [f, segs] of Object.entries(next.conflicts)) git.conflicted.set(f, { segments: segs });
    return { up_to_date: false, conflicts, message: `${conflicts.length} fichier(s) en conflit à résoudre` };
  });
  on("gitConflictSegments", async (_r: string, path: string) => {
    const c = git.conflicted.get(path);
    if (!c?.segments) throw new Error(`${path} n'est pas un fichier texte UTF-8`);
    return c.segments;
  });
  on("gitResolveConflicts", async (_r: string, path: string, choices: unknown[]) => {
    const n = git.conflicted.get(path)?.segments?.filter((s) => s.type === "conflict").length;
    if (n !== choices.length) throw new Error(`${n} conflit(s) dans le fichier, ${choices.length} choix reçus`);
    git.conflicted.delete(path);
  });
  on("gitResolveSide", async (_r: string, path: string) => void git.conflicted.delete(path));
  on("gitFinishMerge", async () => {
    if (git.conflicted.size) throw new Error("Il reste des fichiers en conflit");
    git.inMerge = false;
    git.committed = new Map(disk.files);
    git.ahead += 1;
  });
  on("gitAbortMerge", async () => {
    git.inMerge = false;
    git.conflicted.clear();
  });
  on("gitPush", async () => {
    if (!git.online) throw new Error("Pas de connexion à GitHub");
    git.ahead = 0;
    return "ok";
  });
  on("gitStageAll", async () => undefined);
  on("gitCommit", async () => {
    if (!git.identity) throw new Error("Identité Git manquante");
    git.committed = new Map(disk.files);
    git.ahead += 1;
    return "abc1234";
  });
  on("gitSetIdentity", async () => void (git.identity = true));
  on("gitRestoreVersion", async () => undefined);
  on("gitCreateTag", async () => undefined);
  on("gitDeleteTag", async () => undefined);
  on("gitShareTag", async () => {
    if (git.shareFails) throw new Error("Pas de connexion à GitHub");
  });
  return git;
}

export const seg = (ours: string, theirs: string): Segment => ({ type: "conflict", ours, theirs, base: null, ours_label: "HEAD", theirs_label: "origin/main" } as Segment);
export const text = (t: string): Segment => ({ type: "text", text: t } as Segment);
