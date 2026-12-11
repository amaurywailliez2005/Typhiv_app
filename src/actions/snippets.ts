// Snippets : ceux de l'application et ceux du projet (.vscode/typst.code-snippets), import et export.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, errMsg, type Snippet } from "../api";
import { editors } from "../lib/bridge";
import { basename, dirname } from "../lib/tree";
import { t } from "../i18n";
import { parseCodeSnippets, stringifyCodeSnippets } from "../lib/snippet-syntax";
import { focusedRoot, toast, useStore } from "../store";
import { refuseIfReadOnly } from "./access";
import { guard, saveSettingsPatch } from "./base";
import { refreshTree } from "./projects";

// ───────────────────────── snippets ─────────────────────────

const SNIPPET_FILE = ".vscode/typst.code-snippets";

/** Tous les snippets utilisables dans ce projet : ceux du projet passent avant ceux de l'application (même préfixe). */
export function allSnippets(root?: string | null): Snippet[] {
  const st = useStore.getState();
  const proj = root ? st.projectSnippets[root] ?? [] : [];
  const taken = new Set(proj.map((s) => s.prefix).filter(Boolean));
  return [...proj, ...st.snippets.filter((s) => !s.prefix || !taken.has(s.prefix))];
}

export function findByPrefix(root: string, word: string): Snippet | undefined {
  return allSnippets(root).find((s) => s.prefix && s.prefix === word);
}

/** Renvoie `false` si l'enregistrement a échoué (l'erreur est affichée). */
export async function persistSnippets(list: Snippet[]): Promise<boolean> {
  useStore.setState({ snippets: list });
  return !!(await guard(async () => { await api.saveSnippets(list); return true; }));
}

function shortcutKey(root: string, name: string) {
  return `${root}::${name}`;
}

export async function loadProjectSnippets(root: string) {
  let list: Snippet[] = [];
  try {
    const shortcuts = (useStore.getState().settings.prefs["snippetShortcuts"] ?? {}) as Record<string, string>;
    list = parseCodeSnippets(await api.readText(root, SNIPPET_FILE)).map((v) => ({
      id: "p:" + v.name, name: v.name, category: "Projet", prefix: v.prefix, body: v.body, description: v.description,
      shortcut: shortcuts[shortcutKey(root, v.name)] ?? "", scope: "project" as const,
    }));
  } catch { /* pas de fichier : aucun snippet de projet */ }
  useStore.setState((s) => ({ projectSnippets: { ...s.projectSnippets, [root]: list } }));
}

/** Renvoie `false` si le fichier du projet n'a pas pu être écrit (l'erreur est affichée). */
export async function persistProjectSnippets(root: string, list: Snippet[]): Promise<boolean> {
  useStore.setState((s) => ({ projectSnippets: { ...s.projectSnippets, [root]: list } }));
  const prefs = { ...useStore.getState().settings.prefs };
  const shortcuts = { ...((prefs["snippetShortcuts"] ?? {}) as Record<string, string>) };
  for (const k of Object.keys(shortcuts)) if (k.startsWith(root + "::")) delete shortcuts[k];
  for (const s of list) if (s.shortcut) shortcuts[shortcutKey(root, s.name)] = s.shortcut;
  prefs["snippetShortcuts"] = shortcuts;
  await saveSettingsPatch({ prefs });
  if (!list.length) {
    // plus rien à stocker : on laisse un fichier vide plutôt que de le supprimer (il peut être partagé via Git)
    const exists = await api.readText(root, SNIPPET_FILE).then(() => true, () => false);
    if (!exists) return true;
  }
  const text = stringifyCodeSnippets(list.map((s) => ({ name: s.name, prefix: s.prefix, body: s.body, description: s.description ?? "" })));
  const ok = !!(await guard(async () => { await api.writeText(root, SNIPPET_FILE, text); return true; }));
  await refreshTree(root);
  return ok;
}

export async function moveSnippetScope(root: string, s: Snippet) {
  const toProject = s.scope !== "project";
  if (toProject) {
    const list = useStore.getState().projectSnippets[root] ?? [];
    if (list.some((x) => x.name === s.name)) return toast("error", `Le projet a déjà un snippet « ${s.name} ».`);
    // L'original n'est retiré que si la copie est bien écrite : sinon le snippet disparaîtrait au prochain démarrage.
    if (!(await persistProjectSnippets(root, [...list, { ...s, id: "p:" + s.name, scope: "project", category: "Projet" }]))) {
      useStore.setState((st) => ({ projectSnippets: { ...st.projectSnippets, [root]: list } }));
      return;
    }
    await persistSnippets(useStore.getState().snippets.filter((x) => x.id !== s.id));
    toast("success", "Snippet déplacé dans le projet (.vscode/typst.code-snippets) : il suivra le projet sur GitHub.");
  } else {
    const g = useStore.getState().snippets;
    if (!(await persistSnippets([...g, { ...s, id: crypto.randomUUID(), scope: "global", category: "Perso" }]))) {
      useStore.setState({ snippets: g });
      return;
    }
    await persistProjectSnippets(root, (useStore.getState().projectSnippets[root] ?? []).filter((x) => x.id !== s.id));
    toast("success", "Snippet disponible dans tous tes projets.");
  }
}

export async function exportSnippets(scope: "global" | "project", root: string | null) {
  const list = scope === "project" && root ? useStore.getState().projectSnippets[root] ?? [] : useStore.getState().snippets;
  const dest = await saveDialog({ title: t("Exporter les snippets (format VS Code)"), defaultPath: "typst.code-snippets", filters: [{ name: "Snippets VS Code", extensions: ["code-snippets", "json"] }] });
  if (!dest) return;
  const text = stringifyCodeSnippets(list.map((s) => ({ name: s.name, prefix: s.prefix, body: s.body, description: s.description ?? "" })));
  const dir = dirname(dest), name = basename(dest);
  await guard(() => api.writeExternalText(dir, name, text));
  toast("success", `${list.length} snippet(s) exporté(s)`, { label: "Afficher", run: () => void revealItemInDir(dest) });
}

export async function importSnippets(scope: "global" | "project", root: string | null) {
  const f = await openDialog({ multiple: false, title: t("Importer des snippets (format VS Code)"), filters: [{ name: "Snippets", extensions: ["code-snippets", "json"] }] });
  if (typeof f !== "string") return;
  const text = await guard(() => api.readExternalText(f));
  if (text === undefined) return;
  let incoming;
  try { incoming = parseCodeSnippets(text); } catch (e) { return toast("error", `Fichier de snippets illisible : ${errMsg(e)}`); }
  if (!incoming.length) return toast("info", "Aucun snippet dans ce fichier.");
  if (scope === "project" && root) {
    const cur = useStore.getState().projectSnippets[root] ?? [];
    const names = new Set(cur.map((s) => s.name));
    const add = incoming.filter((v) => !names.has(v.name)).map((v) => ({ id: "p:" + v.name, name: v.name, category: "Projet", prefix: v.prefix, body: v.body, description: v.description, shortcut: "", scope: "project" as const }));
    await persistProjectSnippets(root, [...cur, ...add]);
    toast("success", `${add.length} snippet(s) importé(s) dans le projet${incoming.length > add.length ? ` (${incoming.length - add.length} déjà présent(s))` : ""}`);
  } else {
    const cur = useStore.getState().snippets;
    const names = new Set(cur.map((s) => s.name));
    const add = incoming.filter((v) => !names.has(v.name)).map((v) => ({ id: crypto.randomUUID(), name: v.name, category: "Importés", prefix: v.prefix, body: v.body, description: v.description, shortcut: "", scope: "global" as const }));
    await persistSnippets([...cur, ...add]);
    toast("success", `${add.length} snippet(s) importé(s)`);
  }
}

export function insertSnippet(s: Snippet) {
  const root = focusedRoot();
  if (refuseIfReadOnly(root)) return;
  const h = root ? editors[root] : undefined;
  if (!h) return toast("info", "Ouvrez un fichier .typ dans l'éditeur pour insérer un snippet.");
  h.insertSnippet(s.body);
}
