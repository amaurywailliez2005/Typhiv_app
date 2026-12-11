// Git : état, versions, envoi et récupération, étiquettes, retour en arrière, conflits de fusion.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { api, errMsg, type Choice } from "../api";
import { t } from "../i18n";
import { withoutTeamNotices } from "../lib/notices";
import { isReadOnly } from "../lib/readonly";
import { askConfirm, getProject, toast, updateProject, useStore, type ChoiceDraft } from "../store";
import { explainPullConflict } from "./access";
import { guard, requireOnline } from "./base";
import { saveAll, reloadAll } from "./files";

// ───────────────────────── Git ─────────────────────────

export async function refreshGit(root: string) {
  const p = getProject(root);
  if (!p) return;
  try {
    const git = await api.gitStatus(root);
    const log = git.is_repo ? await api.gitLog(root, 100) : [];
    updateProject(root, { git, log });
    const conflicted = git.files.filter((f) => f.conflicted);
    if (git.in_merge && conflicted.length && !getProject(root)?.conflict) await loadConflicts(root);
  } catch (e) {
    updateProject(root, { git: null, log: [] });
    if (useStore.getState().info?.git) toast("error", errMsg(e));
  }
}

export async function gitInit(root: string) {
  if (await guard(async () => { await api.gitInit(root); return true; })) {
    await refreshGit(root);
    toast("success", "Dépôt Git créé");
  }
}

export async function gitStage(root: string, paths: string[]) {
  await saveAll(root);
  if (await guard(async () => { await api.gitStage(root, paths); return true; })) await refreshGit(root);
}
export async function gitStageAll(root: string) {
  await saveAll(root);
  if (await guard(async () => { await api.gitStageAll(root); return true; })) await refreshGit(root);
}
export async function gitUnstage(root: string, paths: string[]) {
  if (await guard(async () => { await api.gitUnstage(root, paths); return true; })) await refreshGit(root);
}
export async function gitDiscard(root: string, path: string) {
  const ok = await askConfirm({ title: "Annuler les modifications", message: `Les modifications de « ${path} » seront perdues définitivement.`, confirm: "Annuler les modifications", danger: true });
  if (!ok) return;
  await saveAll(root);
  if (await guard(async () => { await api.gitDiscard(root, path); return true; })) await reloadAll(root);
}

/** Nombre d'erreurs de compilation actuelles du projet (0 si pas encore compilé). */
export function compileErrorCount(root: string): number {
  const c = getProject(root)?.compile;
  return c ? c.diagnostics.filter((d) => d.severity === "error").length : 0;
}

/**
 * Avant d'enregistrer ou d'envoyer une version à la demande de l'utilisateur : si le document ne compile pas,
 * on demande s'il est sûr (les collègues récupéreraient un document cassé). Jamais pour les versions automatiques.
 */
export async function okDespiteErrors(root: string, what: "save" | "send"): Promise<boolean> {
  const n = compileErrorCount(root);
  if (!n) return true;
  return askConfirm({
    title: "Le document ne compile pas",
    message: what === "save"
      ? t("Le document contient {n} erreur(s) : le PDF ne peut pas être produit. Êtes-vous sûr de vouloir enregistrer cette version quand même ?", { n })
      : t("Le document contient {n} erreur(s) : le PDF ne peut pas être produit, et vos collègues récupéreront un document qui ne compile pas. Êtes-vous sûr de vouloir l'envoyer quand même ?", { n }),
    confirm: what === "save" ? "Enregistrer quand même" : "Envoyer quand même",
  });
}

export async function gitCommit(root: string, subject: string, body = "", exclude: string[] = [], confirmErrors = true): Promise<boolean> {
  if (confirmErrors && !(await okDespiteErrors(root, "save"))) return false;
  if (!(await saveAll(root))) {
    toast("error", "Certains fichiers n'ont pas pu être enregistrés : la version n'a pas été créée.");
    return false;
  }
  const g = getProject(root)?.git;
  if (g?.identity_missing) {
    useStore.setState({ modal: { type: "identity", then: () => void gitCommit(root, subject, body, exclude, false) } });
    return false;
  }
  const sha = await guard(async () => {
    // Tout ce qui a changé est inclus, sauf les fichiers que l'utilisateur a décochés.
    await api.gitStageAll(root);
    if (exclude.length) await api.gitUnstage(root, exclude);
    return api.gitCommit(root, subject, body);
  });
  if (!sha) return false;
  toast("success", `Version enregistrée (${sha})`);
  await refreshGit(root);
  return true;
}

export async function setIdentity(root: string, name: string, email: string) {
  return guard(async () => { await api.gitSetIdentity(root, name, email); await refreshGit(root); return true; });
}

/** Renvoie `true` si les changements ont été récupérés sans conflit. */
export async function gitPull(root: string, silent = false): Promise<boolean> {
  if (!requireOnline(silent)) return false;
  // Un fichier que le disque refuse d'enregistrer : la récupération pourrait le changer et la frappe serait perdue.
  if (!(await saveAll(root))) { toast("error", "Certains fichiers n'ont pas pu être enregistrés : la récupération est reportée pour ne rien perdre."); return false; }
  const out = await guard(() => api.gitPull(root));
  if (!out) return false;
  if (out.conflicts.length && isReadOnly(root)) {
    // Impossible de choisir entre deux textes dans un projet qu'on ne peut pas modifier : on revient comme avant.
    await guard(async () => { await api.gitAbortMerge(root); return true; });
    await reloadAll(root);
    explainPullConflict(root);
    return false;
  }
  if (out.conflicts.length) {
    toast("error", out.message);
    await loadConflicts(root, out.conflicts);
    return false;
  }
  if (!silent || !out.up_to_date) toast("success", out.message);
  // Récupéré : les annonces « nouvelle version » et « nouvelle réservation » de ce projet ne servent plus.
  useStore.setState((s) => ({ notices: withoutTeamNotices(s.notices, root) }));
  if (!out.up_to_date) await reloadAll(root);
  else await refreshGit(root);
  return true;
}

/** `auto` : envoi lancé par Typhive lui-même (synchronisation automatique) : aucune question ne doit surgir. */
export async function gitPush(root: string, opts: { auto?: boolean } = {}) {
  if (!requireOnline()) return;
  if (!opts.auto && !(await okDespiteErrors(root, "send"))) return;
  await saveAll(root);
  const g = getProject(root)?.git;
  if (g && !g.has_remote) {
    useStore.setState({ panel: "share" });
    return toast("info", "Ce dossier n'est pas encore relié à GitHub : publiez-le depuis le panneau Partage.");
  }
  const out = await guard(() => api.gitPush(root));
  if (out !== undefined) toast("success", "Envoyé vers le dépôt distant");
  await refreshGit(root);
}

export async function gitSync(root: string, opts: { auto?: boolean } = {}) {
  if (!requireOnline()) return;
  // Récupération impossible (conflit, réseau, fichier non enregistré) : pas d'envoi, il serait refusé ou incomplet.
  if (!(await gitPull(root, true))) return;
  const p = getProject(root);
  if ((p?.git?.ahead ?? 0) > 0 && !isReadOnly(root)) await gitPush(root, opts);
}

export async function backupNow(root: string) {
  if (!(await saveAll(root))) return toast("error", "Certains fichiers n'ont pas pu être enregistrés.");
  try {
    const b = await api.backupNow(root);
    toast("success", b ? "Sauvegarde créée" : "Rien n'a changé depuis la dernière sauvegarde");
  } catch (e) { toast("error", errMsg(e)); }
}

export async function backupRestore(root: string, id: string, when: string) {
  const ok = await askConfirm({
    title: "Restaurer cette sauvegarde",
    message: `Le projet sera remis dans l'état du ${when}. L'état actuel est d'abord sauvegardé : vous pourrez revenir en arrière depuis cette même liste.`,
    confirm: "Restaurer",
  });
  if (!ok) return false;
  if (!(await saveAll(root))) { toast("error", "Certains fichiers n'ont pas pu être enregistrés : la restauration est annulée."); return false; }
  try {
    await api.backupRestore(root, id);
    await reloadAll(root);
    toast("success", "Sauvegarde restaurée");
    return true;
  } catch (e) { toast("error", errMsg(e)); return false; }
}

export async function gitRestoreVersion(root: string, hash: string, short: string, subject: string) {
  const dirty = (getProject(root)?.git?.files.length ?? 0) > 0;
  const ok = await askConfirm({
    title: "Revenir à cette version",
    message:
      `Les fichiers seront remis dans l'état de « ${subject} » (${short}). L'historique n'est pas effacé : une nouvelle version « Retour à… » est créée, vous pourrez revenir en arrière.` +
      (dirty ? " Vos modifications en cours seront d'abord enregistrées dans une version de sauvegarde, rien ne sera perdu." : ""),
    confirm: "Revenir à cette version",
  });
  if (!ok) return;
  if (!(await saveAll(root))) return toast("error", "Certains fichiers n'ont pas pu être enregistrés : la restauration est annulée.");
  if (getProject(root)?.git?.identity_missing) {
    useStore.setState({ modal: { type: "identity", then: () => void gitRestoreVersion(root, hash, short, subject) } });
    return;
  }
  const done = await guard(async () => {
    if (dirty) {
      await api.gitStageAll(root);
      await api.gitCommit(root, "Sauvegarde avant retour en arrière", `Version enregistrée automatiquement avant de revenir à « ${subject} » (${short}).`);
    }
    await api.gitRestoreVersion(root, hash, false);
    await api.gitCommit(root, `Retour à « ${subject} »`, `Retour à la version ${short}.`);
    return true;
  });
  if (done) {
    toast("success", `Retour à la version ${short}`);
    await reloadAll(root);
  } else {
    await reloadAll(root);
  }
}

/** Le projet est relié à GitHub et on est en ligne : les étiquettes y sont envoyées (ou retirées) tout de suite. */
const tagsOnline = (root: string) => !!getProject(root)?.git?.has_remote && useStore.getState().online;

export async function gitCreateTag(root: string, commit: string, name: string, message: string) {
  if (!(await guard(async () => { await api.gitCreateTag(root, name, commit, message || null); return true; }))) return;
  await refreshGit(root);
  if (!tagsOnline(root)) {
    toast("success", getProject(root)?.git?.has_remote
      ? t("Étiquette « {name} » créée sur l'ordinateur (hors ligne) : elle partira sur GitHub avec votre prochain envoi.", { name })
      : t("Étiquette « {name} » créée", { name }));
    return;
  }
  try {
    await api.gitShareTag(root, name, false);
    toast("success", t("Étiquette « {name} » créée et envoyée sur GitHub : vos collègues la verront à leur prochaine récupération.", { name }));
  } catch (e) {
    toast("error", t("Étiquette « {name} » créée sur l'ordinateur, mais pas envoyée sur GitHub : {err}", { name, err: errMsg(e) }));
  }
}

export async function gitDeleteTag(root: string, name: string) {
  const online = tagsOnline(root);
  const ok = await askConfirm({
    title: "Supprimer l'étiquette",
    message: online
      ? t("Supprimer l'étiquette « {name} », ici et sur GitHub ? (Les versions ne sont pas touchées.)", { name })
      : t("Supprimer l'étiquette « {name} » ? (Les versions ne sont pas touchées.)", { name }),
    confirm: "Supprimer", danger: true,
  });
  if (!ok || !(await guard(async () => { await api.gitDeleteTag(root, name); return true; }))) return;
  await refreshGit(root);
  if (!online) return;
  try { await api.gitShareTag(root, name, true); }
  catch (e) { toast("error", t("Étiquette retirée de l'ordinateur, mais pas de GitHub : {err}", { err: errMsg(e) })); }
}

// ───────────────────────── conflits de fusion ─────────────────────────

export async function loadConflicts(root: string, files?: string[]) {
  const git = getProject(root)?.git ?? (await api.gitStatus(root));
  const list = files ?? git.files.filter((f) => f.conflicted).map((f) => f.path);
  if (!list.length) {
    updateProject(root, { conflict: { files: [], current: "", segments: [], binary: false, choices: [] } });
    return;
  }
  await selectConflictFile(root, list[0], list);
}

export async function selectConflictFile(root: string, path: string, files?: string[]) {
  const known = files ?? getProject(root)?.conflict?.files ?? [path];
  let segments: Awaited<ReturnType<typeof api.gitConflictSegments>> = [];
  let binary = false;
  try {
    segments = await api.gitConflictSegments(root, path);
  } catch {
    binary = true;
  }
  const n = segments.filter((s) => s.type === "conflict").length;
  updateProject(root, { conflict: { files: known, current: path, segments, binary, choices: binary ? [null] : Array(n).fill(null) } });
  useStore.setState({ panel: "git" });
}

export function setConflictChoice(root: string, index: number, choice: ChoiceDraft | null) {
  updateProject(root, (p) => (p.conflict ? { conflict: { ...p.conflict, choices: p.conflict.choices.map((c, i) => (i === index ? choice : c)) } } : {}));
}

export async function resolveConflictFile(root: string) {
  const c = getProject(root)?.conflict;
  if (!c || !c.current) return;
  const path = c.current;
  if (c.binary) {
    const ch = c.choices[0];
    if (!ch || ch.kind === "custom" || ch.kind === "both") return;
    if (!(await guard(async () => { await api.gitResolveSide(root, path, ch.kind === "ours"); return true; }))) return;
  } else {
    if (c.choices.some((x) => x === null)) return toast("error", "Choisissez une version pour chaque conflit.");
    const choices: Choice[] = c.choices.map((x) => (x!.kind === "custom" ? { choice: "custom", text: x!.text } : { choice: x!.kind }));
    if (!(await guard(async () => { await api.gitResolveConflicts(root, path, choices); return true; }))) return;
  }
  const status = await api.gitStatus(root);
  const left = status.files.filter((f) => f.conflicted).map((f) => f.path);
  updateProject(root, { git: status });
  await reloadAll(root);
  if (left.length) await loadConflicts(root, left);
  else updateProject(root, { conflict: { files: [], current: "", segments: [], binary: false, choices: [] } });
}

export async function finishMerge(root: string) {
  if (await guard(async () => { await api.gitFinishMerge(root, null); return true; })) {
    updateProject(root, { conflict: null });
    toast("success", "Fusion terminée. Vous pouvez maintenant envoyer vos changements.");
    await reloadAll(root);
  }
}

export async function abortMerge(root: string) {
  const ok = await askConfirm({ title: "Annuler la fusion", message: "Vos fichiers reviennent à l'état d'avant le Pull. Les changements distants ne sont pas appliqués.", confirm: "Annuler la fusion", danger: true });
  if (ok && (await guard(async () => { await api.gitAbortMerge(root); return true; }))) {
    updateProject(root, { conflict: null });
    await reloadAll(root);
  }
}
