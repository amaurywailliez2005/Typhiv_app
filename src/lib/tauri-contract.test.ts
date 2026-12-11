// Test de contrat entre l'interface (src/api.ts) et la coque Rust (src-tauri/src/lib.rs).
//
// Une faute de frappe dans un nom de commande ou d'argument ne se voit pas au typage : Tauri la signale seulement quand
// l'utilisateur clique sur le bouton concerné (« command not found » ou « missing required key »), et un argument en trop
// est ignoré sans rien dire. Ce test relit les deux fichiers et vérifie, pour chaque commande :
//   - qu'elle existe côté Rust et qu'elle est enregistrée dans `generate_handler!` ;
//   - que chaque argument envoyé existe côté Rust (camelCase ici ⇄ snake_case là-bas) ;
//   - qu'aucun argument obligatoire (non `Option`) n'est oublié ;
//   - que les structures échangées ont les mêmes noms de champs des deux côtés.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const API_TS = read("../api.ts");
/** Toute la coque Tauri : lib.rs (liste des commandes) et les fichiers de commandes rangés par thème (cmd_*.rs…). */
const SHELL_DIR = new URL("../../src-tauri/src/", import.meta.url);
const SHELL_FILES = readdirSync(SHELL_DIR).filter((f) => f.endsWith(".rs")).sort();
const SHELL_RS = SHELL_FILES.map((f) => readFileSync(new URL(f, SHELL_DIR), "utf8")).join("\n");

const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** Découpe sur les virgules de premier niveau (pas celles à l'intérieur de <…>, (…), […], {…}). */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if ("<([{".includes(ch)) depth++;
    else if (">)]}".includes(ch)) depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Commandes appelées par l'interface : nom → clés des arguments envoyés. */
function jsCommands(): Map<string, string[]> {
  const calls = new Map<string, string[]>();
  // c<Type>("nom") ou c<Type>("nom", { a, b: x, c: y ?? null })
  const re = /\bc<[\s\S]*?>\("([a-z0-9_]+)"(?:,\s*\{([^}]*)\})?\)/g;
  for (const m of API_TS.matchAll(re)) {
    const keys = m[2] ? splitTop(m[2]).map((part) => part.split(":")[0]!.trim()) : [];
    calls.set(m[1]!, keys);
  }
  return calls;
}

interface RustCommand { params: { name: string; optional: boolean }[] }

/** Paramètres injectés par Tauri lui-même : jamais envoyés par l'interface. */
const INJECTED = /^(S<'_>|State<.*>|AppHandle|tauri::AppHandle|tauri::Window|Window)$/;

function rustCommands(): Map<string, RustCommand> {
  const cmds = new Map<string, RustCommand>();
  const re = /#\[tauri::command\]\s*(?:pub\s+)?(?:async\s+)?fn\s+([a-z0-9_]+)\s*\(([^)]*(?:\([^)]*\)[^)]*)*)\)/g;
  for (const m of SHELL_RS.matchAll(re)) {
    const params = splitTop(m[2]!)
      .map((p) => {
        const i = p.indexOf(":");
        return { name: p.slice(0, i).trim(), type: p.slice(i + 1).trim() };
      })
      .filter((p) => !INJECTED.test(p.type))
      .map((p) => ({ name: p.name, optional: /^Option</.test(p.type) }));
    cmds.set(m[1]!, { params });
  }
  return cmds;
}

function registered(): Set<string> {
  const block = /generate_handler!\[([\s\S]*?)\]/.exec(SHELL_RS);
  if (!block) throw new Error("generate_handler! introuvable dans src-tauri/src/lib.rs");
  return new Set(registeredList(block[1]!));
}

/** Noms de la liste `generate_handler![…]`, sans les commentaires de rangement ni le fichier (« cmd_git::git_status » → « git_status »). */
function registeredList(body: string): string[] {
  return registeredPaths(body).map((s) => s.replace(/^[a-z0-9_]+::/, ""));
}

/** Entrées de la liste telles qu'écrites (« cmd_git::git_status »). */
function registeredPaths(body: string): string[] {
  return splitTop(body.replace(/\/\/[^\n]*/g, "")).map((s) => s.trim());
}

/** Fichier de la coque où chaque commande est écrite : nom de commande → module (« cmd_git »…). */
function commandModules(): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of SHELL_FILES) {
    const text = readFileSync(new URL(f, SHELL_DIR), "utf8");
    for (const m of text.matchAll(/#\[tauri::command\]\s*(?:pub\s+)?(?:async\s+)?fn\s+([a-z0-9_]+)/g)) out.set(m[1]!, f.replace(/\.rs$/, ""));
  }
  return out;
}

describe("contrat interface ⇄ Rust", () => {
  const js = jsCommands();
  const rust = rustCommands();
  const reg = registered();

  it("trouve bien les commandes des deux côtés (garde-fou du test lui-même)", () => {
    // Si ces nombres s'effondrent, c'est l'analyse du test qui ne marche plus, pas l'application.
    expect(js.size).toBeGreaterThan(120);
    expect(rust.size).toBeGreaterThan(120);
    expect(js.get("rename_entry")).toEqual(["rootPath", "old", "new"]);
    expect(rust.get("universe_thumb")?.params).toEqual([
      { name: "name", optional: false },
      { name: "version", optional: false },
      { name: "large", optional: true },
    ]);
  });

  it("chaque commande appelée par l'interface existe côté Rust et est enregistrée", () => {
    const missing = [...js.keys()].filter((c) => !rust.has(c));
    const unregistered = [...js.keys()].filter((c) => !reg.has(c));
    expect(missing, "commandes absentes de src-tauri/src/lib.rs").toEqual([]);
    expect(unregistered, "commandes absentes de generate_handler!").toEqual([]);
  });

  it("chaque commande est enregistrée avec le bon fichier devant son nom", () => {
    const where = commandModules();
    expect(SHELL_FILES.length, SHELL_FILES.join(" ")).toBeGreaterThan(5);
    const wrong: string[] = [];
    for (const path of registeredPaths(/generate_handler!\[([\s\S]*?)\]/.exec(SHELL_RS)![1]!)) {
      const [mod, name] = path.includes("::") ? path.split("::") : ["lib", path];
      if (where.get(name!) !== mod) wrong.push(`${path} (écrite dans ${where.get(name!) ?? "?"}.rs)`);
    }
    expect(wrong).toEqual([]);
  });

  it("aucune commande n'est enregistrée deux fois", () => {
    const list = registeredList(/generate_handler!\[([\s\S]*?)\]/.exec(SHELL_RS)![1]!);
    expect(list.filter((c, i) => list.indexOf(c) !== i)).toEqual([]);
    expect(list.every((c) => /^[a-z0-9_]+$/.test(c)), list.join(" ")).toBe(true);
  });

  it("chaque commande Rust est enregistrée et utilisée par l'interface (pas de code mort)", () => {
    expect([...rust.keys()].filter((c) => !reg.has(c)), "#[tauri::command] non enregistrée").toEqual([]);
    expect([...reg].filter((c) => !rust.has(c)), "nom enregistré sans fonction").toEqual([]);
    expect([...rust.keys()].filter((c) => !js.has(c)), "commande jamais appelée par src/api.ts").toEqual([]);
  });

  it("les arguments envoyés correspondent exactement aux paramètres Rust", () => {
    const problems: string[] = [];
    for (const [name, keys] of js) {
      const r = rust.get(name);
      if (!r) continue;
      const expected = new Map(r.params.map((p) => [camel(p.name), p]));
      for (const k of keys) if (!expected.has(k)) problems.push(`${name} : argument « ${k} » inconnu côté Rust (attendus : ${[...expected.keys()].join(", ") || "aucun"})`);
      for (const [k, p] of expected) if (!p.optional && !keys.includes(k)) problems.push(`${name} : argument obligatoire « ${k} » jamais envoyé`);
    }
    expect(problems).toEqual([]);
  });

  it("chaque évènement envoyé par Rust (connexion GitHub, avancement de la mise à jour) est écouté sous le même nom", () => {
    const emitted = [...SHELL_RS.matchAll(/\.emit\("([^"]+)"/g)].map((m) => m[1]).sort();
    const listened = ["../components/Modals.tsx", "../actions/app.ts"].flatMap((f) => [...read(f).matchAll(/listen<[^>]*>\("([^"]+)"/g)].map((m) => m[1]));
    expect(emitted).toEqual(["github-login", "update-progress"]);
    for (const e of emitted) expect(listened).toContain(e);
  });

  it("l'avancement de la mise à jour : même champ des deux côtés (percent)", () => {
    expect(rustFields(SHELL_RS, "UpdateProgress")).toEqual(["percent"]);
    expect(read("../actions/app.ts")).toContain("listen<{ percent: number | null }>(\"update-progress\"");
  });
});

// ───────────── structures échangées ─────────────

/** Champs d'une structure Rust (`pub struct Nom { … }`), en tenant compte de `#[serde(rename_all = "camelCase")]`. */
function rustFields(src: string, name: string): string[] {
  const m = new RegExp(`((?:#\\[[^\\]]*\\]\\s*)*)(?:pub(?:\\([a-z]+\\))?\\s+)?struct\\s+${name}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(src);
  if (!m) throw new Error(`struct ${name} introuvable`);
  const renameCamel = /rename_all\s*=\s*"camelCase"/.test(m[1]!);
  const fields: string[] = [];
  for (const line of m[2]!.split("\n")) {
    const f = /^\s*(?:pub\s+)?([a-z_][a-z0-9_]*)\s*:/.exec(line);
    if (f && !line.trim().startsWith("//")) fields.push(renameCamel ? camel(f[1]!) : f[1]!);
  }
  return fields.sort();
}

/** Champs de premier niveau d'une interface TypeScript de src/api.ts (pas ceux des objets imbriqués). */
function tsFields(name: string): string[] {
  const start = API_TS.indexOf(`export interface ${name} {`);
  if (start < 0) throw new Error(`interface ${name} introuvable dans src/api.ts`);
  let i = API_TS.indexOf("{", start) + 1;
  let depth = 1;
  let top = "";
  for (; i < API_TS.length && depth > 0; i++) {
    const ch = API_TS[i]!;
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (depth === 1) top += ch;
  }
  const body = top.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  return [...body.matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)\??\s*:/g)].map((x) => x[1]!).filter((f, i, all) => all.indexOf(f) === i).sort();
}

/**
 * Champs envoyés par Rust mais volontairement absents de l'interface (jamais lus). Un champ TS absent de Rust, lui, serait
 * un vrai bug (valeur toujours `undefined`) : il n'y a aucune exception possible dans ce sens.
 */
const UNUSED_BY_UI: Record<string, string[]> = {
  Repo: ["archived", "default_branch", "owner", "permissions", "pushed_at"],
};

function expectSameFields(ts: string, rustList: string[]) {
  const tsList = tsFields(ts);
  const missingInRust = tsList.filter((f) => !rustList.includes(f));
  expect(missingInRust, `${ts} : champs lus par l'interface mais jamais envoyés par Rust`).toEqual([]);
  const extra = rustList.filter((f) => !tsList.includes(f));
  expect(extra, `${ts} : champs envoyés par Rust et non déclarés dans src/api.ts`).toEqual(UNUSED_BY_UI[ts] ?? []);
}

const core = (f: string) => read(`../../crates/typhive-core/src/${f}`);

/** [interface TS, fichier Rust, struct Rust] */
const PAIRS: [string, string, string][] = [
  ["GitStatus", "git.rs", "Status"],
  ["FileStatus", "git.rs", "FileStatus"],
  ["Commit", "git.rs", "Commit"],
  ["PullOutcome", "git.rs", "PullOutcome"],
  ["Entry", "project.rs", "Entry"],
  ["Settings", "store.rs", "Settings"],
  ["Diag", "engine.rs", "Diag"],
  ["CompileOutput", "engine.rs", "CompileOutput"],
  ["CompileRequest", "engine.rs", "CompileRequest"],
  ["JumpTarget", "engine.rs", "JumpTarget"],
  ["PreviewHit", "engine.rs", "PreviewHit"],
  ["RenderedPage", "engine.rs", "RenderedPage"],
  ["Backup", "backup.rs", "Backup"],
  ["FileIssue", "tools.rs", "FileIssue"],
  ["ReduceReport", "tools.rs", "ReduceReport"],
  ["CommentItem", "tools.rs", "CommentItem"],
  ["BibEntry", "bib.rs", "BibEntry"],
  ["RefReport", "bib.rs", "RefReport"],
  ["GrammarMatch", "grammar.rs", "GrammarMatch"],
  ["PackageFetch", "world.rs", "PackageFetch"],
  ["Repo", "github.rs", "Repo"],
  ["People", "team.rs", "People"],
  ["OrgDone", "org_admin.rs", "OrgDone"],
  ["PendingMember", "org_admin.rs", "PendingMember"],
  ["Collaborator", "github.rs", "Collaborator"],
  ["DeviceCode", "github.rs", "DeviceCode"],
  ["ReceivedInvitation", "github.rs", "ReceivedInvitation"],
  ["TypstUpdate", "github.rs", "TypstUpdate"],
  ["SearchOptions", "project.rs", "SearchOptions"],
  ["SearchHit", "project.rs", "Hit"],
  ["DocHeading", "project.rs", "DocHeading"],
  ["TemplateInfo", "templates.rs", "TemplateInfo"],
  ["UniTemplate", "universe.rs", "UniTemplate"],
  ["UniCatalog", "universe.rs", "Catalog"],
  ["FnDef", "ai.rs", "FnDef"],
  ["SpellZones", "spell.rs", "SpellZones"],
  ["Team", "team.rs", "Team"],
  ["TeamRepo", "team.rs", "TeamRepo"],
  ["Reminder", "team.rs", "Reminder"],
  ["SubTeam", "team.rs", "SubTeam"],
  ["Topic", "github.rs", "Topic"],
  ["Message", "github.rs", "Message"],
];

describe("structures échangées : mêmes champs des deux côtés", () => {
  it.each(PAIRS)("%s (TS) ⇄ %s::%s (Rust)", (ts, file, rs) => {
    expectSameFields(ts, rustFields(core(file), rs));
  });

  it.each([
    ["AppInfo", "AppInfo"],
    ["AiRequest", "AiRequest"],
    ["GhUser", "UserOut"],
    ["AccountsOut", "AccountsOut"],
    ["Published", "Published"],
    ["RepoInfo", "RepoInfo"],
    ["Relocated", "RelocateOut"],
    ["LoginEvent", "LoginEvent"],
    ["TeamsOut", "TeamsOut"],
    ["ReplyOut", "ReplyOut"],
  ])("%s (TS) ⇄ coque Tauri::%s", (ts, rs) => {
    expectSameFields(ts, rustFields(SHELL_RS, rs));
  });

  it("changements de rappels d'équipe : mêmes variantes et mêmes champs des deux côtés (ReminderOp)", () => {
    const tsUnion = /export type ReminderOp =([\s\S]*?);\r?\n/.exec(API_TS)![1]!;
    const ts = [...tsUnion.matchAll(/\{\s*kind:\s*"([a-z_]+)";([^}]*)\}/g)]
      .map((m) => `${m[1]}(${[...m[2]!.matchAll(/([a-z_]+)\s*:/g)].map((f) => f[1]).sort().join(",")})`).sort();
    const src = core("team.rs");
    const enumSrc = /pub enum ReminderOp \{([\s\S]*?)\r?\n\}/.exec(src)![1]!;
    expect(/tag\s*=\s*"kind"\s*,\s*rename_all\s*=\s*"snake_case"/.test(src.split("pub enum ReminderOp")[0]!.slice(-200))).toBe(true);
    const snake = (x: string) => x.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
    const rust = [...enumSrc.matchAll(/([A-Z][A-Za-z]*)\s*\{([^}]*)\}/g)]
      .map((m) => `${snake(m[1]!)}(${[...m[2]!.matchAll(/([a-z_]+)\s*:/g)].map((f) => f[1]).sort().join(",")})`).sort();
    expect(ts.length).toBe(3);
    expect(ts).toEqual(rust);
  });
});
