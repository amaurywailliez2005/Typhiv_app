// Projets : ouvrir, fermer (avec les questions d'envoi), dupliquer, archives zip, modèles.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, errMsg } from "../api";
import { editors, previews } from "../lib/bridge";
import { basename, dirname } from "../lib/tree";
import { loadSession, restorable } from "../lib/session";
import { accountToSwitchTo } from "../lib/accounts";
import { currentLang, t } from "../i18n";
import { leaveQuestion } from "../lib/leave";
import { loadProjectWords } from "../spell-actions";
import { askChoice, askConfirm, askText, emptyProject, getProject, toast, updateProject, useStore } from "../store";
import { guard, isLocalMode } from "./base";
import { saveAll, saveBeforeClosing, openFile, setActive } from "./files";
import { requestCompile, releaseUrl, near } from "./compile";
import { refreshGit } from "./git";
import { syncNow } from "./auto";
import { chooseAccount, switchAccount } from "./github";
import { loadClaims } from "./claims";
import { checkMentions } from "./mentions";
import { checkAccess, restoreAccess } from "./access";
import { isReadOnly } from "../lib/readonly";
import { loadProjectSnippets } from "./snippets";

// ───────────────────────── projets ─────────────────────────

export async function openProjectAt(root: string, pane?: number, opts?: { remember?: boolean }) {
  const main = await guard(() => api.openProject(root, opts?.remember !== false));
  if (main === undefined) return;
  useStore.setState((s) => ({ home: false, contactsOpen: false, teamsPage: { ...s.teamsPage, open: false } }));
  void loadProjectSnippets(root);
  void loadProjectWords(root);
  {
    // Ce projet a son compte GitHub : on bascule dessus automatiquement.
    const st = useStore.getState();
    const target = accountToSwitchTo(st.settings.prefs, root, st.user?.login ?? null, st.accounts.map((a) => a.login));
    if (target) await switchAccount(target, true);
  }
  const s = useStore.getState();
  const existing = s.panes.indexOf(root);
  if (existing >= 0) {
    useStore.setState({ focus: existing });
    return;
  }
  const target = pane ?? (s.panes.length === 0 ? 0 : s.focus);
  const panes = [...s.panes];
  const replaced = panes[target];
  if (replaced && replaced !== root && !(await saveAll(replaced))) {
    const go = await askConfirm({ title: "Fichiers non enregistrés", message: "Certaines modifications de ce dossier n'ont pas pu être enregistrées. Fermer quand même ?", confirm: "Fermer quand même", danger: true });
    if (!go) return;
  }
  restoreAccess(root); // avant d'ouvrir les fichiers : un projet en lecture seule l'est dès la première seconde
  panes[target] = root;
  useStore.setState((st) => ({
    panes,
    focus: target,
    projects: { ...st.projects, [root]: { ...emptyProject(root), main: main || null } },
  }));
  if (replaced && replaced !== root && !panes.includes(replaced)) disposeProject(replaced);
  await refreshTree(root);
  const p = getProject(root);
  if (p) {
    // On retrouve ce qui était ouvert la dernière fois dans ce dossier.
    const saved = loadSession(root);
    const mem = saved ? restorable(saved, new Set(p.tree.map((e) => e.path))) : null;
    if (mem) updateProject(root, { compileMode: mem.compileMode, view: mem.view, collapsed: mem.collapsed, selectedDir: mem.selectedDir });
    const toOpen = mem && mem.tabs.length ? mem.tabs : p.main ? [p.main] : [];
    for (const f of toOpen) await openFile(root, f);
    if (mem?.active) setActive(root, mem.active);
    requestCompile(root, true);
  }
  void refreshGit(root);
  void loadClaims(root);
  void checkMentions(root); // commentaires « // @vous : … » arrivés depuis la dernière fois
  void loadTemplateFlag(root);
  void chooseAccount(root).then(() => checkAccess(root)); // d'abord le bon compte, ensuite ses droits
  api.getSettings().then((settings) => useStore.setState({ settings })).catch(() => {});
}

function disposeProject(root: string) {
  const p = getProject(root);
  p?.compile.pages.forEach((pg) => releaseUrl(pg.url));
  near.delete(root);
  delete editors[root];
  delete previews[root];
  useStore.setState((s) => {
    const projects = { ...s.projects };
    delete projects[root];
    return { projects };
  });
}

export async function pickAndOpenProject(pane?: number) {
  const dir = await openDialog({ directory: true, multiple: false, title: t("Ouvrir un dossier de projet") });
  if (typeof dir === "string") await openProjectAt(dir, pane);
}

export async function createProjectNamed(parent: string, name: string) {
  const root = await guard(() => api.createProject(parent, name));
  if (root) await openProjectAt(root);
  return root;
}

export async function createFromTemplate(id: string, parent: string, name: string) {
  const root = await guard(() => api.templateCreate(id, parent, name));
  if (root) await openProjectAt(root);
  return root;
}

export async function saveAsTemplate(root: string, name: string, description: string) {
  if (!(await saveAll(root))) return toast("error", "Certains fichiers n'ont pas pu être enregistrés.");
  try {
    await api.templateSave(root, name, description);
    toast("success", `Modèle « ${name} » enregistré : il apparaît dans « Nouveau projet »`);
  } catch (e) { toast("error", errMsg(e)); }
}

/** Ouvre un modèle personnel dans l'éditeur, sur place : ce qui est enregistré modifie le modèle. */
export async function editTemplate(id: string, name: string) {
  const path = await guard(() => api.templatePath(id));
  if (!path) return;
  useStore.setState((s) => ({ templateEdit: { ...s.templateEdit, [path]: { id, name } }, modal: null }));
  await openProjectAt(path, undefined, { remember: false });
}

/** « Enregistrer » dans le bandeau d'édition d'un modèle : enregistre les fichiers puis referme le modèle. */
export async function finishTemplateEdit(root: string) {
  const e = useStore.getState().templateEdit[root];
  if (!e) return;
  if (!(await saveAll(root))) return toast("error", "Certaines modifications n'ont pas pu être enregistrées : le modèle reste ouvert.");
  const i = useStore.getState().panes.indexOf(root);
  if (i >= 0) closePane(i); // closePane met à jour l'aperçu du modèle
  toast("success", `Modèle « ${e.name} » enregistré`);
}

export function closePane(index: number) {
  const s = useStore.getState();
  const root = s.panes[index];
  const editing = root ? s.templateEdit[root] : undefined;
  if (root && editing && !s.panes.some((p, i) => i !== index && p === root)) {
    // Le modèle a été modifié sur place : son aperçu enregistré n'est plus à jour.
    useStore.setState((st) => { const t = { ...st.templateEdit }; delete t[root]; return { templateEdit: t }; });
    void api.templateTouch(editing.id).catch(() => {});
  }
  const panes = s.panes.filter((_, i) => i !== index);
  useStore.setState({ panes, focus: Math.max(0, Math.min(s.focus, panes.length - 1)) });
  if (root && !panes.includes(root)) {
    void saveBeforeClosing(root); // le texte est pris avant que le projet ne quitte la mémoire
    disposeProject(root);
  }
}

/**
 * « Fermer ce dossier » (menu du volet) : enregistre d'abord ; si le disque refuse, on demande avant de fermer.
 * Renvoie `false` si l'utilisateur garde le dossier ouvert.
 */
export async function closeFolder(index: number): Promise<boolean> {
  const root = useStore.getState().panes[index];
  if (!root) return true;
  if (!(await saveAll(root))) {
    const go = await askConfirm({ title: "Fichiers non enregistrés", message: "Certaines modifications de ce dossier n'ont pas pu être enregistrées. Fermer quand même ?", confirm: "Fermer quand même", danger: true });
    if (!go) return false;
  }
  const i = useStore.getState().panes.indexOf(root);
  if (i >= 0) closePane(i);
  return true;
}

/** Date lisible pour un titre de version (« 4 décembre 2026, 10:41 »). */
const versionDate = () => new Date().toLocaleString(currentLang(), { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });


/**
 * Avant de fermer un projet : tout est enregistré sur le disque, puis on propose d'enregistrer une version et de
 * l'envoyer sur GitHub (ou de la garder pour plus tard hors ligne). Renvoie `false` si l'utilisateur veut rester.
 */
export async function leaveProject(root: string): Promise<boolean> {
  return (await leaveProjectDetailed(root, true)) !== "stay";
}

/**
 * stay : l'utilisateur reste ; answered : il a répondu à une question (envoi, version, fichiers non enregistrés) ;
 * clean : rien en attente (et `askWhenClean` faux : aucune question posée).
 */
export async function leaveProjectDetailed(root: string, askWhenClean: boolean): Promise<"stay" | "answered" | "clean"> {
  const r = await leaveSteps(root, askWhenClean);
  return r === false ? "stay" : r;
}

async function leaveSteps(root: string, askWhenClean: boolean): Promise<false | "answered" | "clean"> {
  const name = getProject(root)?.name ?? root;
  let forced = false;
  if (!(await saveAll(root))) {
    const go = await askConfirm({ title: "Fichiers non enregistrés", message: "Certaines modifications n'ont pas pu être enregistrées sur le disque. Fermer quand même ?", confirm: "Fermer quand même", danger: true });
    if (!go) return false;
    forced = true;
  }
  // Rien à envoyer : on demande quand même (bouton Accueil), pour qu'un clic par erreur ne ferme pas le dossier.
  const justAsk = async (): Promise<false | "answered" | "clean"> => {
    if (forced) return "answered";
    if (!askWhenClean) return "clean";
    return (await askChoice({
    title: "Fermer le projet",
    message: t("Voulez-vous vraiment quitter le dossier « {name} » ?", { name }),
    options: [
      { id: "stay", label: "Rester" },
      { id: "close", label: "Quitter", kind: "primary" },
    ],
  })) === "close" ? "answered" : false;
  };
  const g = await api.gitStatus(root).catch(() => null);
  if (!g || isLocalMode() || isReadOnly(root)) return justAsk(); // lecture seule : il n'y a rien à envoyer
  const changed = g.files.filter((f) => !f.conflicted).length;
  const q = leaveQuestion({ isRepo: g.is_repo, hasRemote: g.has_remote, inMerge: g.in_merge, changed, ahead: g.ahead, online: useStore.getState().online });
  if (q === "none") return justAsk();
  const message =
    q === "send" ? t("Les dernières modifications de « {name} » ne sont pas encore sur GitHub. Voulez-vous les envoyer avant de fermer ?", { name })
    : q === "send-later" ? t("Vous êtes hors ligne. Voulez-vous enregistrer une version de « {name} » ? Elle sera envoyée sur GitHub au retour d'internet.", { name })
    : t("« {name} » a des modifications qui ne sont dans aucune version. Voulez-vous enregistrer une version avant de fermer ?", { name });
  const answer = await askChoice({
    title: "Fermer le projet",
    message,
    options: [
      { id: "stay", label: "Rester" },
      { id: "close", label: "Fermer sans rien faire", kind: "plain" },
      { id: "go", label: q === "send" ? "Envoyer et fermer" : "Enregistrer et fermer", kind: "primary" },
    ],
  });
  if (answer === null || answer === "stay") return false;
  if (answer === "close") return "answered";
  const ok = await syncNow(root, { push: q === "send", subject: changed ? `${t("Modifications du")} ${versionDate()}` : undefined });
  if (ok) return "answered";
  return (await askConfirm({ title: "Fermer le projet", message: "L'envoi n'a pas abouti (voir le message). Votre travail reste enregistré sur l'ordinateur. Fermer quand même ?", confirm: "Fermer quand même" })) ? "answered" : false;
}

/** Bouton « Accueil » : ferme les projets ouverts (après les questions de `leaveProject`) et revient à la page de démarrage. */
export async function goHome() {
  useStore.setState((s) => ({ contactsOpen: false, teamsPage: { ...s.teamsPage, open: false } }));
  const { panes } = useStore.getState();
  for (const root of [...new Set(panes)]) {
    if (!(await leaveProject(root))) return;
  }
  for (let i = useStore.getState().panes.length - 1; i >= 0; i--) closePane(i);
  useStore.setState({ home: false });
}

export async function refreshTree(root: string) {
  const [tree, main] = await Promise.all([api.listTree(root), api.getMainFile(root)]).catch((e) => {
    toast("error", errMsg(e));
    return [undefined, undefined] as const;
  });
  if (tree) updateProject(root, { tree, main: main ?? null });
}

// ───────────────────────── outils du projet : zip, polices, vérifications ─────────────────────────

export async function zipExport(root: string, withGit: boolean) {
  const name = basename(root) + (withGit ? "" : "-sans-git") + ".zip";
  const dest = await saveDialog({ title: t("Enregistrer l'archive du projet"), defaultPath: `${dirname(root)}/${name}`, filters: [{ name: "Zip", extensions: ["zip"] }] });
  if (!dest) return;
  await saveAll(root);
  const n = await guard(() => api.zipExport(root, dest, withGit));
  if (n !== undefined) toast("success", `Archive créée (${n} fichiers${withGit ? ", historique Git inclus" : ""})`, { label: "Afficher", run: () => void revealItemInDir(dest) });
}

export async function zipImport() {
  const zip = await openDialog({ multiple: false, title: t("Choisir une archive zip"), filters: [{ name: "Zip", extensions: ["zip"] }] });
  if (typeof zip !== "string") return;
  const parent = await openDialog({ directory: true, multiple: false, title: t("Dans quel dossier créer le projet ?") });
  if (typeof parent !== "string") return;
  const name = await askText({ title: "Importer une archive", label: "Nom du nouveau dossier", initial: basename(zip).replace(/\.zip$/i, ""), confirm: "Importer" });
  if (!name) return;
  const dest = `${parent}/${name}`;
  const n = await guard(() => api.zipImport(zip, dest));
  if (n !== undefined) {
    toast("success", `${n} fichiers importés`);
    await openProjectAt(dest);
  }
}

// ───────────────────────── dupliquer / modèle ─────────────────────────

export async function loadTemplateFlag(root: string) {
  const name = await api.projectTemplateGet(root).catch(() => null);
  useStore.setState((s) => ({ templateOf: { ...s.templateOf, [root]: name } }));
}

/** Copie le projet dans un nouveau dossier et l'ouvre. */
export async function duplicateProject(root: string) {
  const p = getProject(root);
  if (!p) return;
  const name = await askText({ title: "Dupliquer ce projet", label: "Nom de la copie", initial: p.name + " (copie)", confirm: "Choisir le dossier…" });
  if (!name?.trim()) return;
  const parent = await openDialog({ directory: true, title: "Où créer la copie ?" });
  if (typeof parent !== "string") return;
  const withGit = p.git?.is_repo
    ? await askConfirm({ title: "Copier aussi l'historique ?", message: "Oui : la copie garde toutes les versions (et le lien GitHub). Non : la copie repart de zéro avec les fichiers actuels, idéal pour un nouveau projet.", confirm: "Copier l'historique", cancel: "Repartir de zéro" })
    : false;
  if (!(await saveAll(root))) return toast("error", "Certains fichiers n'ont pas pu être enregistrés : la copie est annulée.");
  const dest = await guard(() => api.projectDuplicate(root, parent, name.trim(), withGit));
  if (dest) { toast("success", "Copie créée"); await openProjectAt(dest, undefined); }
}

/** Marque (ou démarque) le projet comme modèle. */
export async function toggleTemplateFlag(root: string) {
  const cur = useStore.getState().templateOf[root];
  if (cur) {
    await guard(() => api.projectTemplateSet(root, null));
    toast("success", "Ce dossier n'est plus marqué comme modèle");
  } else {
    const name = await askText({ title: "Ce projet est un modèle", label: "Nom du modèle", initial: getProject(root)?.name ?? "", confirm: "Marquer comme modèle" });
    if (!name?.trim()) return;
    await guard(() => api.projectTemplateSet(root, name.trim()));
    await saveAsTemplate(root, name.trim(), "");
  }
  await loadTemplateFlag(root);
}

/** Remplace le modèle enregistré par l'état actuel du projet. */
export async function updateTemplate(root: string) {
  const name = useStore.getState().templateOf[root];
  if (name) await saveAsTemplate(root, name, "");
}
