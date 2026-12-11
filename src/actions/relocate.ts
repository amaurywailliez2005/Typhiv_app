// Renommer un projet partout d'un coup (dossier de l'ordinateur et dépôt GitHub), ou déplacer son dossier.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».) Le travail sur le disque et sur
// GitHub est fait par le moteur (project_relocate), qui revient en arrière si l'une des deux parties échoue.
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, errMsg, type TeamRepo } from "../api";
import { t } from "../i18n";
import { samePath } from "../lib/pinned";
import { moveStorage, movedValue } from "../lib/relocate";
import { repoNameFrom } from "../lib/team";
import { basename, dirname } from "../lib/tree";
import { askChoice, askText, dirtyPaths, getProject, toast, useStore } from "../store";
import { guard, requireOnline, saveSettingsPatch } from "./base";
import { saveAll } from "./files";
import { closePane, openProjectAt } from "./projects";
import { loadTeams } from "./team";

const nameOf = (root: string) => basename(root.replace(/\\/g, "/").replace(/\/+$/, ""));
const parentOf = (root: string) => dirname(root.replace(/\\/g, "/").replace(/\/+$/, ""));

/** Ferme le projet (tout est enregistré), applique le changement, puis le rouvre au même endroit de l'écran. */
async function relocate(root: string, change: { parent?: string; name?: string; repoName?: string }) {
  const open = useStore.getState().panes.findIndex((p) => samePath(p, root));
  const shown = open >= 0 ? useStore.getState().panes[open]! : root;
  if (open >= 0) {
    const saved = await saveAll(shown);
    const p = getProject(shown);
    if (!saved || (p && dirtyPaths(p).length)) {
      toast("error", "Certains fichiers n'ont pas pu être enregistrés : rien n'a été renommé ni déplacé.");
      return null;
    }
    // Attendre que l'état des onglets soit retenu (enregistré avec un petit délai), pour les retrouver après.
    await new Promise((r) => setTimeout(r, 450));
    closePane(useStore.getState().panes.indexOf(shown));
  }
  const reopen = async (path: string) => {
    if (open < 0) return;
    await openProjectAt(path, useStore.getState().panes.length);
    const panes = useStore.getState().panes.filter((p) => p !== path);
    if (useStore.getState().panes.includes(path)) { panes.splice(open, 0, path); useStore.setState({ panes, focus: panes.indexOf(path) }); }
  };
  const done = await api.projectRelocate(root, change).catch((e) => { toast("error", errMsg(e), undefined, { sticky: true }); return null; });
  if (!done) { await reopen(shown); return null; }
  const cur = useStore.getState().settings;
  await saveSettingsPatch({ recent_projects: movedValue(cur.recent_projects, root, done.path), prefs: movedValue(cur.prefs, root, done.path) });
  moveStorage(localStorage, root, done.path);
  await reopen(done.path);
  if (done.left_behind) toast("info", t("Le projet est bien déplacé, mais des restes de l'ancien dossier n'ont pas pu être effacés : vous pouvez supprimer « {path} » à la main.", { path: root }), undefined, { sticky: true });
  if (useStore.getState().teams) void loadTeams(!!done.repo);
  return done;
}

/**
 * « Renommer le projet… » : le dossier sur l'ordinateur et, si on le veut, le dépôt GitHub. Un projet qui est sur GitHub
 * n'est renommé que par un de ses administrateurs (vérifié ici avant toute question, et de nouveau par le moteur).
 */
export async function renameProject(root: string) {
  const old = nameOf(root);
  let repo: string | null;
  try { repo = await api.projectRenameRight(root); } catch (e) { return void toast("error", errMsg(e)); }
  const name = (await askText({ title: "Renommer le projet", label: "Nouveau nom", initial: old, confirm: "Renommer" }))?.trim();
  if (!name || name === old) return;
  const repoName = repoNameFrom(name);
  const [owner, current] = repo?.split("/") ?? [];
  let everywhere = false;
  if (repo && useStore.getState().online && repoName !== current) {
    const where = await askChoice({
      title: "Renommer aussi sur GitHub ?",
      message: t("Sur GitHub, « {old} » deviendra « {new} ». Vos collègues n'ont rien à faire : leurs copies continuent de marcher et suivent le nouveau nom toutes seules. Évitez seulement de créer ensuite un autre projet avec l'ancien nom.", { old: repo, new: `${owner}/${repoName}` }),
      options: [{ id: "here", label: "Seulement sur l'ordinateur", kind: "plain" }, { id: "all", label: "Renommer partout", kind: "primary" }],
    });
    if (!where) return;
    everywhere = where === "all";
  }
  const done = await relocate(root, { name, ...(everywhere ? { repoName } : {}) });
  if (!done) return;
  toast("success", done.repo ? t("Projet renommé sur l'ordinateur et sur GitHub (« {repo} »).", { repo: done.repo }) : "Projet renommé sur cet ordinateur.");
}

/** « Déplacer le dossier… » : ailleurs sur l'ordinateur. Rien ne change sur GitHub (il ne connaît pas les dossiers). */
export async function moveProject(root: string) {
  const here = parentOf(root);
  const parent = await openDialog({ directory: true, multiple: false, defaultPath: here, title: t("Dans quel dossier déplacer « {name} » ?", { name: nameOf(root) }) });
  if (typeof parent !== "string") return;
  if (samePath(parent, here)) return void toast("info", "Le projet est déjà dans ce dossier.");
  const done = await relocate(root, { parent });
  if (done) toast("success", t("Projet déplacé : {path}", { path: done.path }), { label: "Afficher", run: () => void revealItemInDir(done.path) });
}

/** Renommer depuis la page « Équipes » : la copie de l'ordinateur suit s'il y en a une. */
export async function renameTeamProject(repo: TeamRepo) {
  if (repo.local_path) return renameProject(repo.local_path);
  if (!requireOnline()) return;
  const name = (await askText({ title: "Renommer le projet", label: "Nouveau nom (sur GitHub, pour toute l'équipe)", initial: repo.name, confirm: "Renommer" }))?.trim();
  if (!name) return;
  const next = repoNameFrom(name);
  if (next === repo.name) return;
  const full = await guard(() => api.githubRenameRepo(repo.full_name, next));
  if (!full) return;
  toast("success", t("Projet renommé sur GitHub : « {repo} ».", { repo: full }));
  await loadTeams(true);
}
