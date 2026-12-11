// Fichiers et onglets : ouvrir, modifier, enregistrer (dans l'ordre), renommer, supprimer, importer.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, errMsg } from "../api";
import { editors } from "../lib/bridge";
import { basename, isTypst, keepExtension } from "../lib/tree";
import { pathFrom } from "../lib/relpath";
import { makeSerial } from "../lib/serial";
import { t } from "../i18n";
import { deletesInstructions, renameLosesInstructions } from "../lib/instructions";
import { followSpellOffRename, loadProjectWords } from "../spell-actions";
import { askConfirm, askText, dirtyPaths, focusedRoot, getProject, toast, updateProject, useStore, type Project } from "../store";
import { refuseIfReadOnly } from "./access";
import { guard } from "./base";
import { refreshTree } from "./projects";
import { requestCompile } from "./compile";
import { refreshGit } from "./git";
import { loadClaims } from "./claims";
import { followPinnedRename, forgetPinnedEntry } from "./pinned";
import { checkMentions } from "./mentions";
import { loadProjectSnippets } from "./snippets";

// ───────────────────────── fichiers et onglets ─────────────────────────

const kindOf = (p: Project, path: string) => p.tree.find((e) => e.path === path)?.kind;
export const isTextKind = (k: string | undefined) => k === "typst" || k === "text" || k === "bib" || k === "other";

export async function openFile(root: string, path: string) {
  const p = getProject(root);
  if (!p) return;
  const kind = kindOf(p, path);
  if (isTextKind(kind) && p.buffers[path] === undefined) {
    const text = await guard(() => api.readText(root, path));
    if (text === undefined) return;
    updateProject(root, (q) => ({ buffers: { ...q.buffers, [path]: text }, saved: { ...q.saved, [path]: text } }));
  }
  updateProject(root, (q) => ({ tabs: q.tabs.includes(path) ? q.tabs : [...q.tabs, path], active: path }));
  const q = getProject(root)!;
  if (q.compileMode === "current" && isTypst(path)) requestCompile(root);
  else if (!q.compile.done) requestCompile(root, true);
}

export async function closeTab(root: string, path: string) {
  const p = getProject(root);
  if (!p) return;
  if (p.buffers[path] !== undefined && p.buffers[path] !== p.saved[path] && !(await saveFile(root, path))) {
    const go = await askConfirm({ title: "Fichier non enregistré", message: `« ${path} » n'a pas pu être enregistré. Fermer l'onglet fait perdre ses dernières modifications.`, confirm: "Fermer quand même", danger: true });
    if (!go) return;
  }
  updateProject(root, (q) => {
    const tabs = q.tabs.filter((t) => t !== path);
    const buffers = { ...q.buffers };
    const saved = { ...q.saved };
    delete buffers[path];
    delete saved[path];
    const idx = q.tabs.indexOf(path);
    return { tabs, buffers, saved, active: q.active === path ? tabs[Math.min(idx, tabs.length - 1)] ?? null : q.active };
  });
}

export function setActive(root: string, path: string) {
  updateProject(root, { active: path });
  const p = getProject(root);
  if (p?.compileMode === "current" && isTypst(path)) requestCompile(root);
}

const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const gitTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function setBuffer(root: string, path: string, text: string) {
  if (refuseIfReadOnly(root)) return;
  updateProject(root, (p) => ({ buffers: { ...p.buffers, [path]: text } }));
  if (useStore.getState().settings.autosave) {
    const key = root + "\0" + path;
    clearTimeout(saveTimers.get(key));
    saveTimers.set(key, setTimeout(() => void saveFile(root, path), 800));
  }
  if (isTypst(path)) requestCompile(root);
}

/** Les écritures d'un même fichier passent l'une après l'autre (jamais une ancienne version écrite en dernier). */
const writeQueue = makeSerial();

/** Écrit le fichier sur le disque. Renvoie `false` si l'écriture a échoué (l'erreur est affichée). */
export function saveFile(root: string, path: string): Promise<boolean> {
  return writeQueue(root + "\0" + path, async () => {
    // Le texte est lu au moment d'écrire : c'est toujours la version la plus récente qui part sur le disque.
    const p = getProject(root);
    const text = p?.buffers[path];
    if (text === undefined || text === p?.saved[path]) return true;
    const ok = await guard(async () => { await api.writeText(root, path, text); return true; });
    if (ok) {
      updateProject(root, (q) => ({ saved: { ...q.saved, [path]: text } }));
      scheduleGitRefresh(root);
    }
    return !!ok;
  });
}

/** Enregistre tous les fichiers modifiés. Renvoie `true` si tout est bien sur le disque. */
export async function saveAll(root: string): Promise<boolean> {
  const p = getProject(root);
  if (!p) return true;
  const results = await Promise.all(dirtyPaths(p).map((f) => saveFile(root, f)));
  return results.every(Boolean);
}

/**
 * Projet qu'on ferme : le texte de chaque fichier modifié est pris tout de suite (le projet quitte la mémoire juste
 * après) puis écrit, dans la file d'écriture du fichier, après une éventuelle écriture en cours. Sans cela, fermer le
 * dossier moins d'une seconde après la frappe la perdait.
 */
export function saveBeforeClosing(root: string): Promise<boolean> {
  const p = getProject(root);
  if (!p) return Promise.resolve(true);
  const jobs = dirtyPaths(p).map((path) => {
    const key = root + "\0" + path;
    clearTimeout(saveTimers.get(key));
    saveTimers.delete(key);
    const text = p.buffers[path]!;
    return writeQueue(key, async () => !!(await guard(async () => { await api.writeText(root, path, text); return true; })));
  });
  return Promise.all(jobs).then((r) => r.every(Boolean));
}

function scheduleGitRefresh(root: string) {
  clearTimeout(gitTimers.get(root));
  gitTimers.set(root, setTimeout(() => void refreshGit(root), 600));
}

/** Relit le disque : arbre, onglets ouverts, état Git, puis recompile. */
export async function reloadAll(root: string) {
  await refreshTree(root);
  void loadClaims(root);
  void checkMentions(root); // un collègue a pu vous viser dans un commentaire
  // Dictionnaire et snippets du projet : partagés par Git, un collègue a pu en ajouter.
  void loadProjectWords(root);
  void loadProjectSnippets(root);
  const p = getProject(root);
  if (!p) return;
  const exists = new Set(p.tree.map((e) => e.path));
  const open = p.tabs.filter((t) => exists.has(t));
  const loaded = await Promise.all(
    open.filter((t) => isTextKind(kindOf(p, t))).map(async (t) => [t, await api.readText(root, t).catch(() => null)] as const),
  );
  /** Fichiers changés sur le disque (récupération, retour en arrière…) alors qu'une frappe n'y était pas encore enregistrée. */
  const overwritten: [string, string][] = [];
  updateProject(root, (q) => {
    const buffers = { ...q.buffers };
    const saved = { ...q.saved };
    const rev = { ...q.rev };
    for (const [t, text] of loaded) {
      if (text === null) continue;
      // Fichier inchangé sur le disque depuis sa dernière lecture ou écriture : le texte tapé mais pas encore
      // enregistré (enregistrement automatique 0,8 s après la frappe) reste. Sans cela, supprimer ou renommer un
      // autre fichier juste après avoir tapé effaçait les derniers mots.
      if (q.saved[t] === text) continue;
      const typed = buffers[t];
      if (typed !== undefined && typed !== q.saved[t] && typed !== text) overwritten.push([t, typed]);
      if (typed !== text) rev[t] = (rev[t] ?? 0) + 1;
      buffers[t] = text;
      saved[t] = text;
    }
    for (const t of Object.keys(buffers)) if (!exists.has(t)) { delete buffers[t]; delete saved[t]; }
    return { buffers, saved, rev, tabs: open, active: q.active && exists.has(q.active) ? q.active : open[0] ?? null };
  });
  // La version du disque l'emporte (sinon l'enregistrement automatique effacerait celle d'un collègue), mais la frappe
  // n'est pas perdue sans prévenir : un bouton la remet.
  for (const [f, typed] of overwritten) {
    toast("info", t("« {f} » a changé sur le disque pendant que vous tapiez : la nouvelle version est affichée.", { f }), {
      label: "Remettre ma frappe",
      run: () => { if (getProject(root)?.buffers[f] !== undefined) setBuffer(root, f, typed); },
    });
  }
  await refreshGit(root);
  requestCompile(root, true);
}

export async function newFile(root: string, dir: string) {
  if (refuseIfReadOnly(root)) return;
  const name = await askText({ title: "Nouveau fichier", label: `Nom du fichier${dir ? ` dans ${dir}/` : ""}`, initial: "", confirm: "Créer" });
  if (!name?.trim()) return;
  let rel = (dir ? dir + "/" : "") + name.trim().replace(/^\/+/, "");
  if (!/\.[A-Za-z0-9]+$/.test(rel)) rel += ".typ";
  const ok = await guard(async () => { await api.createFile(root, rel, isTypst(rel) ? "= Nouveau fichier\n" : ""); return true; });
  if (!ok) return;
  await refreshTree(root);
  await openFile(root, rel);
  scheduleGitRefresh(root);
}

export async function newFolder(root: string, dir: string) {
  if (refuseIfReadOnly(root)) return;
  const name = await askText({ title: "Nouveau dossier", label: `Nom du dossier${dir ? ` dans ${dir}/` : ""}`, confirm: "Créer" });
  if (!name?.trim()) return;
  const rel = (dir ? dir + "/" : "") + name.trim().replace(/^\/+|\/+$/g, "");
  if (await guard(async () => { await api.createDir(root, rel); return true; })) {
    await refreshTree(root);
    updateProject(root, { selectedDir: rel });
  }
}

export async function renameEntry(root: string, path: string) {
  if (refuseIfReadOnly(root)) return;
  const to = await askText({
    title: "Renommer ou déplacer",
    label: "Nouveau chemin (les références dans le code sont mises à jour)",
    initial: path,
    confirm: "Renommer",
  });
  const typed = to?.trim().replace(/^\/+|\/+$/g, "");
  if (!typed) return;
  const isDir = getProject(root)?.tree.some((e) => e.path === path && e.is_dir) ?? false;
  const target = keepExtension(path, typed, isDir);
  if (target === path && typed === path) return;
  if (target !== typed) toast("info", t("L'extension a été gardée : « {f} ». Sans elle, Typhive ne reconnaîtrait plus le fichier.", { f: basename(target) }));
  if (target === path) return;
  if (renameLosesInstructions(path, target)) return toast("error", "Gardez le nom « consignes-ia.md » : sous un autre nom, l'IA ne retrouverait plus vos consignes. Vous pouvez en revanche le déplacer dans n'importe quel dossier.");
  await doRename(root, path, target);
}

/** Déplace un fichier ou dossier (glisser-déposer) : `dir` = dossier de destination, "" = racine. */
export async function moveEntry(root: string, path: string, dir: string) {
  const name = path.split("/").pop()!;
  const target = dir ? `${dir}/${name}` : name;
  if (target === path || dir === path || dir.startsWith(path + "/")) return;
  await doRename(root, path, target);
}

async function doRename(root: string, path: string, target: string, undo = true) {
  if (refuseIfReadOnly(root)) return;
  // Les références sont réécrites sur le disque puis relues : une frappe pas encore enregistrée serait écrasée.
  if (!(await saveAll(root))) return toast("error", "Certains fichiers n'ont pas pu être enregistrés : rien n'a été déplacé.");
  const changed = await guard(() => api.renameEntry(root, path, target));
  if (!changed) return;
  const map = (x: string) => (x === path ? target : x.startsWith(path + "/") ? target + x.slice(path.length) : x);
  updateProject(root, (p) => {
    const remap = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [map(k), v]));
    return { tabs: p.tabs.map(map), active: p.active ? map(p.active) : null, buffers: remap(p.buffers), saved: remap(p.saved), rev: remap(p.rev), selectedDir: map(p.selectedDir), main: p.main ? map(p.main) : p.main };
  });
  await followSpellOffRename(root, path, target);
  await followPinnedRename(root, path, target);
  await reloadAll(root);
  const msg = changed.length ? `Déplacé · références mises à jour dans ${changed.length} fichier(s)` : "Déplacé";
  if (undo) toast("success", msg, { label: "Annuler", run: () => void doRename(root, target, path, false) });
  else toast("success", "Remis comme avant");
}

/** Retire des onglets et des tampons tout ce qui se trouve sous `path` (après suppression sur le disque). */
function forgetEntry(root: string, path: string) {
  updateProject(root, (q) => {
    const inside = (x: string) => x === path || x.startsWith(path + "/");
    const tabs = q.tabs.filter((t) => !inside(t));
    const buffers = { ...q.buffers };
    const saved = { ...q.saved };
    Object.keys(buffers).filter(inside).forEach((k) => { delete buffers[k]; delete saved[k]; });
    return { tabs, buffers, saved, active: q.active && inside(q.active) ? tabs[0] ?? null : q.active, selectedDir: inside(q.selectedDir) ? "" : q.selectedDir };
  });
}

export async function deleteEntry(root: string, path: string) {
  if (refuseIfReadOnly(root)) return;
  const p = getProject(root);
  if (p?.main === path) return toast("error", "C'est le fichier principal : désignez-en un autre (★) avant de le supprimer.");
  if (deletesInstructions(path, (p?.tree ?? []).filter((e) => !e.is_dir).map((e) => e.path))) return toast("error", "Le fichier des consignes de l'IA ne peut pas être supprimé (vous pouvez le déplacer ou le renommer : l'IA le retrouve partout). Pour ne plus l'utiliser, videz-le.");
  const ok = await askConfirm({
    title: "Supprimer",
    message: `Supprimer « ${path} » ? Les fichiers déjà validés avec Git peuvent être retrouvés dans l'historique.`,
    confirm: "Supprimer",
    danger: true,
  });
  if (!ok) return;
  if (!(await guard(async () => { await api.deleteEntry(root, path); return true; }))) return;
  forgetEntry(root, path);
  await forgetPinnedEntry(root, path);
  await reloadAll(root);
}

/** Supprime plusieurs fichiers sans nouvelle boîte de confirmation (la confirmation a eu lieu dans la fenêtre appelante). Renvoie ceux qui ont été supprimés. */
export async function removeEntries(root: string, paths: string[]): Promise<string[]> {
  const main = getProject(root)?.main;
  const files = (getProject(root)?.tree ?? []).filter((e) => !e.is_dir).map((e) => e.path);
  const done: string[] = [];
  for (const path of paths) {
    if (deletesInstructions(path, files)) { toast("error", "Le fichier des consignes de l'IA ne peut pas être supprimé (vous pouvez le déplacer ou le renommer : l'IA le retrouve partout). Pour ne plus l'utiliser, videz-le."); continue; }
    if (path === main) { toast("error", "C'est le fichier principal : désignez-en un autre (★) avant de le supprimer."); continue; }
    try { await api.deleteEntry(root, path); done.push(path); forgetEntry(root, path); await forgetPinnedEntry(root, path); }
    catch (e) { toast("error", `${path} : ${errMsg(e)}`); }
  }
  if (done.length) await reloadAll(root);
  return done;
}

export async function setMainFile(root: string, path: string) {
  if (refuseIfReadOnly(root)) return;
  if (await guard(async () => { await api.setMainFile(root, path); return true; })) {
    await refreshTree(root);
    updateProject(root, { compileMode: "main" });
    requestCompile(root, true);
    toast("success", `« ${path} » est maintenant le fichier principal`);
    scheduleGitRefresh(root);
  }
}

export async function importWithDialog(root: string) {
  if (refuseIfReadOnly(root)) return;
  const picked = await openDialog({ multiple: true, directory: false, title: t("Importer des fichiers (images, PDF, .typ…)") });
  if (!picked) return;
  await importInto(root, Array.isArray(picked) ? picked : [picked]);
}

export async function importDropped(paths: string[]) {
  const root = focusedRoot();
  if (root && paths.length) await importInto(root, paths);
}

async function importInto(root: string, paths: string[]) {
  if (refuseIfReadOnly(root)) return;
  const p = getProject(root);
  if (!p) return;
  const allTypst = paths.every((x) => x.toLowerCase().endsWith(".typ"));
  const dest = p.selectedDir || (allTypst ? "" : "assets");
  const created = await guard(() => api.importPaths(root, dest, paths));
  if (!created) return;
  await refreshTree(root);
  scheduleGitRefresh(root);
  const first = created[0];
  const kind = first ? kindOf(getProject(root)!, first) : undefined;
  const insertable = created.length === 1 && (kind === "image" || kind === "pdf");
  toast(
    "success",
    `${created.length} fichier(s) importé(s)${dest ? ` dans ${dest}/` : ""}`,
    // Typst lit le chemin depuis le dossier du fichier ouvert (au moment du clic).
    insertable ? { label: "Insérer dans le code", run: () => {
      const active = getProject(root)?.active;
      editors[root]?.insert(`#image("${pathFrom(active && isTypst(active) ? active : null, first)}", width: 80%)\n`);
    } } : undefined,
  );
}
