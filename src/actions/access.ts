// Projets « lecture seule » : savoir si l'on peut modifier un projet, le verrouiller, et en faire sa propre copie.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».) Règles : src/lib/readonly.ts.
import { api } from "../api";
import { isReadOnly, mustLock, READ_ONLY, rootKey, sameRoot, setLocked } from "../lib/readonly";
import { t } from "../i18n";
import { askText, dirtyPaths, getProject, toast, useStore } from "../store";
import { guard } from "./base";
import { saveAll } from "./files";
import { openProjectAt } from "./projects";

// ───────────── mémoire : un projet verrouillé le reste hors ligne et au prochain lancement ─────────────

const STORAGE = "typhive-readonly";
const readMemory = (): Record<string, string> => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? "{}");
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch { return {}; }
};
function remember(root: string, repo: string | null) {
  const all = readMemory();
  if (repo) all[rootKey(root)] = repo;
  else delete all[rootKey(root)];
  try { localStorage.setItem(STORAGE, JSON.stringify(all)); } catch { /* stockage indisponible : revérifié à la prochaine ouverture */ }
}

/** Verrouille (`repo` = son nom sur GitHub) ou déverrouille (`null`) un projet. */
export function setReadOnly(root: string, repo: string | null) {
  setLocked(root, !!repo);
  remember(root, repo);
  if ((useStore.getState().readOnly[root] ?? null) === repo) return;
  useStore.setState((s) => {
    const readOnly = { ...s.readOnly };
    if (repo) readOnly[root] = repo;
    else delete readOnly[root];
    return { readOnly };
  });
}

/** Le projet, s'il fait partie d'une équipe du compte connecté. */
const teamRepoAt = (root: string) => useStore.getState().teams?.teams.flatMap((x) => x.repos).find((r) => r.local_path && sameRoot(r.local_path, root));
/** Sait-on déjà que ce projet n'est pas à renommer par nous ? (Le bouton est alors retiré ; sinon GitHub est interrogé au clic.) */
export const renameBlocked = (s: Pick<ReturnType<typeof useStore.getState>, "teams" | "readOnly">, root: string): boolean =>
  !!s.readOnly[root] || !!s.teams?.teams.some((x) => x.repos.some((r) => !r.can_admin && !!r.local_path && sameRoot(r.local_path, root)));
const inTeams = (fullName: string) => !!useStore.getState().teams?.teams.some((x) => x.repos.some((r) => r.full_name.toLowerCase() === fullName.toLowerCase()));

/** À l'ouverture, sans attendre GitHub : ce que l'on sait déjà (dernière vérification, ou liste des équipes). */
export function restoreAccess(root: string) {
  const known = teamRepoAt(root);
  setReadOnly(root, known ? (known.can_write ? null : known.full_name) : readMemory()[rootKey(root)] ?? null);
}

/** Pose le verrou sur un projet ouvert : ce qui vient d'être tapé est d'abord enregistré. */
async function lock(root: string, repo: string) {
  if (!isReadOnly(root)) {
    await saveAll(root);
    const p = getProject(root);
    if (p && dirtyPaths(p).length) return; // le disque a refusé : on ne bloque pas un texte qui n'est enregistré nulle part
  }
  setReadOnly(root, repo);
}

/** Demande à GitHub si le compte connecté peut modifier ce projet. Sans réponse (hors ligne…), rien ne change. */
export async function checkAccess(root: string) {
  const login = useStore.getState().user?.login;
  if (!login || !useStore.getState().online) return;
  const info = await api.githubRepoInfo(root).catch(() => undefined);
  if (info === undefined || useStore.getState().user?.login !== login) return;
  const name = info ? `${info.owner}/${info.name}` : "";
  if (info && mustLock(info, inTeams(name))) await lock(root, name);
  else setReadOnly(root, null);
}

/** La liste des équipes vient d'être relue : les droits des projets ouverts ont pu changer. */
function applyTeamRights() {
  for (const root of new Set(useStore.getState().panes)) {
    const r = teamRepoAt(root);
    if (!r) continue;
    if (!r.can_write) void lock(root, r.full_name);
    else if (isReadOnly(root)) setReadOnly(root, null);
  }
}

/** Revérifie les projets ouverts quand le compte change ou qu'internet revient. */
export function watchAccess() {
  return useStore.subscribe((s, before) => {
    if (s.teams !== before.teams) applyTeamRights();
    if (s.user?.login !== before.user?.login || (s.online && !before.online)) for (const root of new Set(s.panes)) void checkAccess(root);
  });
}

let saidAt = 0;
/** Dit (au plus toutes les 4 secondes) pourquoi rien ne se passe. Renvoie `true` si le projet est en lecture seule. */
export function refuseIfReadOnly(root: string | null | undefined): boolean {
  if (!root || !isReadOnly(root)) return false;
  if (Date.now() - saidAt > 4000) {
    saidAt = Date.now();
    toast("info", READ_ONLY, { label: "Faire ma copie modifiable", run: () => void copyToEdit(root) });
  }
  return true;
}

/** Copie indépendante du projet (sans lien avec GitHub), que l'on peut modifier, rangée avec les autres projets. */
export async function copyToEdit(root: string) {
  const name = await askText({ title: "Faire ma copie modifiable", label: "Nom de la copie (elle est à vous : rien ne change dans le projet d'origine)", initial: t("{name} (ma copie)", { name: getProject(root)?.name ?? "" }), confirm: "Créer la copie" });
  if (!name?.trim()) return;
  const dest = await guard(async () => api.projectDuplicate(root, await api.defaultProjectsDir(), name.trim(), false));
  if (!dest) return;
  toast("success", "Copie créée : vous pouvez la modifier librement.");
  await openProjectAt(dest);
}

/** « Récupérer » n'a pas pu aboutir dans un projet en lecture seule : des changements faits ici gênent. */
export const explainPullConflict = (root: string) =>
  toast("error", "D'anciennes modifications faites sur cet ordinateur empêchent de récupérer la dernière version. Faites votre copie modifiable pour les garder, puis téléchargez à nouveau le projet depuis la page « Équipes ».",
    { label: "Faire ma copie modifiable", run: () => void copyToEdit(root) }, { sticky: true });

