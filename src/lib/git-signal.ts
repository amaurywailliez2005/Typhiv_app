import type { GitStatus } from "../api";

export type GitLevel = "none" | "ok" | "send" | "receive";
export interface GitSignal { level: GitLevel; label: string; detail: string }

/**
 * Feu tricolore de Git, d'un coup d'œil :
 * rouge = il faut d'abord recevoir (des changements en ligne, une fusion ou un conflit en cours),
 * orange = il y a quelque chose à enregistrer ou à envoyer, vert = tout est à jour.
 * Quand les deux arrivent en même temps, le rouge passe devant : on reçoit avant d'envoyer.
 * En lecture seule, il n'y a jamais rien à enregistrer ni à envoyer.
 */
export function gitSignal(git: GitStatus | null | undefined, readOnly = false): GitSignal {
  if (!git || !git.is_repo) return { level: "none", label: "", detail: "" };
  const conflicts = git.files.filter((f) => f.conflicted).length;
  const changes = git.files.filter((f) => !f.conflicted).length;
  if (conflicts > 0) return { level: "receive", label: "À résoudre", detail: `${conflicts} fichier(s) en conflit : choisissez quelle version garder (panneau Git).` };
  if (git.in_merge) return { level: "receive", label: "Fusion en cours", detail: "Une fusion est en cours : terminez-la dans le panneau Git." };
  if (git.behind > 0) return { level: "receive", label: "À recevoir", detail: `${git.behind} version(s) plus récente(s) en ligne : cliquez sur « Récupérer » dans le panneau Git.` };
  if (readOnly) return { level: "ok", label: "À jour", detail: "Vous avez la dernière version connue." };
  if (changes > 0) return { level: "send", label: "À enregistrer", detail: `${changes} fichier(s) modifié(s) depuis la dernière version : enregistrez une version dans le panneau Git.` };
  if (git.ahead > 0) return { level: "send", label: "À envoyer", detail: `${git.ahead} version(s) pas encore envoyée(s) sur GitHub : cliquez sur « Envoyer » dans le panneau Git.` };
  return { level: "ok", label: "À jour", detail: git.has_remote ? "Tout est à jour avec GitHub." : "Tout est enregistré. Ce projet n'est pas encore sur GitHub." };
}
