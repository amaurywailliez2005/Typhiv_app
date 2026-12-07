// Dossiers et fichiers épinglés (menu « 📌 Épinglés ») : épingler, désépingler, réordonner, ouvrir ; les fichiers
// épinglés suivent les renommages et suppressions faits dans Typhive.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { t } from "../i18n";
import { MAX_PINNED, MAX_PINNED_FILES, PINNED_FILES_PREF, PINNED_PREF, isPinned, movePinned, forgetPinnedFiles, pinnedFiles, pinnedFolders, renamePinnedFiles, toggleFilePinned, togglePinned, type PinnedFile } from "../lib/pinned";
import { getProject, toast, useStore } from "../store";
import { setPref } from "./base";
import { openFile } from "./files";
import { openProjectAt } from "./projects";

const current = () => pinnedFolders(useStore.getState().settings.prefs);

/** Épingle ou désépingle un dossier. Renvoie vrai si la liste a changé. */
export async function togglePinFolder(path: string): Promise<boolean> {
  const next = togglePinned(current(), path);
  if (!next) {
    toast("info", t("Vous avez déjà {n} dossiers épinglés : désépinglez-en un d'abord.", { n: MAX_PINNED }));
    return false;
  }
  await setPref(PINNED_PREF, next);
  return true;
}

/** Retire un dossier de la liste (le dossier lui-même n'est pas touché). */
export async function unpinFolder(path: string) {
  if (isPinned(current(), path)) await togglePinFolder(path);
}

/** Monte (-1) ou descend (+1) un dossier dans la liste. */
export async function movePinnedFolder(path: string, delta: -1 | 1) {
  const list = current();
  const next = movePinned(list, path, delta);
  if (next !== list) await setPref(PINNED_PREF, next);
}

/** Choisit un dossier sur l'ordinateur et l'épingle, sans l'ouvrir. */
export async function pinPickedFolder() {
  const dir = await openDialog({ directory: true, multiple: false, title: t("Dossier à épingler") });
  if (typeof dir !== "string") return;
  if (isPinned(current(), dir)) {
    toast("info", "Ce dossier est déjà épinglé.");
    return;
  }
  if (await togglePinFolder(dir)) toast("success", "Dossier épinglé : il est dans le menu « 📌 Épinglés ».");
}

// ───────────── fichiers épinglés ─────────────

const currentFiles = () => pinnedFiles(useStore.getState().settings.prefs);

/** Épingle ou désépingle un fichier d'un projet. Renvoie vrai si la liste a changé. */
export async function togglePinFile(root: string, path: string): Promise<boolean> {
  const next = toggleFilePinned(currentFiles(), root, path);
  if (!next) {
    toast("info", t("Vous avez déjà {n} fichiers épinglés : désépinglez-en un d'abord.", { n: MAX_PINNED_FILES }));
    return false;
  }
  await setPref(PINNED_FILES_PREF, next);
  return true;
}

/** Ouvre un fichier épinglé : son projet d'abord (s'il n'est pas déjà ouvert), puis le fichier. */
export async function openPinnedFile(f: PinnedFile, pane?: number) {
  await openProjectAt(f.root, getProject(f.root) ? undefined : pane);
  const p = getProject(f.root);
  if (!p) return; // projet introuvable : le message d'erreur est déjà affiché
  if (!p.tree.some((e) => e.path === f.path && !e.is_dir)) {
    toast("error", t("« {f} » n'existe plus dans ce projet (renommé ou supprimé en dehors de Typhive ?).", { f: f.path }), {
      label: "Désépingler", run: () => void togglePinFile(f.root, f.path),
    });
    return;
  }
  await openFile(f.root, f.path);
}

/** Un fichier ou dossier a été renommé ou déplacé dans Typhive : les fichiers épinglés suivent. */
export async function followPinnedRename(root: string, from: string, to: string) {
  const list = currentFiles();
  const next = renamePinnedFiles(list, root, from, to);
  if (next !== list) await setPref(PINNED_FILES_PREF, next);
}

/** Un fichier ou dossier a été supprimé dans Typhive : ses fichiers épinglés disparaissent de la liste. */
export async function forgetPinnedEntry(root: string, path: string) {
  const list = currentFiles();
  const next = forgetPinnedFiles(list, root, path);
  if (next !== list) await setPref(PINNED_FILES_PREF, next);
}
