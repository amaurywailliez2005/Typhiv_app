// Notifications de travail en équipe : « X a ajouté une version » et « X travaille sur tel fichier ».
// Utiles seulement tant qu'on n'a pas synchronisé : elles disparaissent ensuite toutes seules.
import type { Notice } from "../store";

type ClaimInfo = { who: string; since: string; login?: string };

/**
 * Notifications à garder :
 * - une annonce de nouvelles versions disparaît dès que le projet n'a plus rien à récupérer ;
 * - une annonce de réservation disparaît si la réservation a été retirée entre-temps ;
 * - un rappel d'équipe disparaît dès qu'il est fait (ou supprimé), par vous ou par un collègue ;
 * - une annonce de discussion disparaît dès que le sujet a été lu (jusqu'à cette activité ou plus loin).
 * Projet fermé ou état inconnu : on la garde.
 */
export function freshNotices(
  notices: Notice[],
  behindOf: (root: string) => number | undefined,
  claimsOf: (root: string) => Record<string, ClaimInfo> | undefined = () => undefined,
  reminderOpen: (org: string, id: string, sub: string | null) => boolean | undefined = () => undefined,
  topicSeen: (org: string, sub: string | null, number: number, updated: string) => boolean = () => false,
): Notice[] {
  return notices.filter((n) => {
    if (n.kind === "reminder" && n.org && n.reminderId) return reminderOpen(n.org, n.reminderId, n.sub ?? null) !== false;
    if (n.kind === "topic" && n.org && n.topic) return !topicSeen(n.org, n.sub ?? null, n.topic.number, n.topic.updated);
    if (!n.root) return true;
    if (n.kind === "commits") return behindOf(n.root) !== 0;
    if (n.kind === "claim" && n.path) { const c = claimsOf(n.root); return !c || !!c[n.path]; }
    return true;
  });
}

/**
 * Nouvelles réservations d'AUTRES personnes entre deux lectures. Première lecture (`before` inconnu) : rien,
 * pour ne pas annoncer à l'ouverture des réservations déjà anciennes.
 */
export function newClaims(before: Record<string, ClaimInfo> | undefined, after: Record<string, ClaimInfo>, isMine: (c: ClaimInfo) => boolean): [string, ClaimInfo][] {
  if (!before) return [];
  return Object.entries(after).filter(([path, c]) => {
    const old = before[path];
    const changed = !old || old.since !== c.since || old.who !== c.who || (old.login ?? "") !== (c.login ?? "");
    return changed && !isMine(c);
  });
}

/** Retire les notifications d'équipe d'un projet (après une synchronisation réussie). Les invitations restent. */
export const withoutTeamNotices = (notices: Notice[], root: string) => notices.filter((n) => n.kind === "invitation" || n.root !== root);
