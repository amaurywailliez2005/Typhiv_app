// Notifications de travail en équipe : « X a ajouté une version » et « X travaille sur tel fichier ».
// Utiles seulement tant qu'on n'a pas synchronisé : elles disparaissent ensuite toutes seules.
import type { Notice } from "../store";

type ClaimInfo = { who: string; since: string; login?: string };

/**
 * Notifications à garder :
 * - une annonce de nouvelles versions disparaît dès que le projet n'a plus rien à récupérer ;
 * - une annonce de réservation disparaît si la réservation a été retirée entre-temps.
 * Projet fermé ou état inconnu : on la garde.
 */
export function freshNotices(
  notices: Notice[],
  behindOf: (root: string) => number | undefined,
  claimsOf: (root: string) => Record<string, ClaimInfo> | undefined = () => undefined,
): Notice[] {
  return notices.filter((n) => {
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
