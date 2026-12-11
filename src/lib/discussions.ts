// Discussions d'équipe : espaces (toute l'équipe ou une sous-équipe), sujets « non lus », sans effet de bord.
// Les noms des dépôts techniques suivent exactement ceux du moteur (crates/typhive-core/src/team.rs : space_repo, topic_key).
import type { Reminder, SubTeam, Team, TeamRepo, Topic } from "../api";
import { canEnter, isInvolved } from "./team-tree";

export const TEAM_REPO = "typhive-equipe";

/** Dépôt technique d'un espace : toute l'équipe (`null`) ou une sous-équipe. */
export function spaceRepo(sub: string | null | undefined): string {
  if (!sub) return TEAM_REPO;
  return `${TEAM_REPO}-${sub}`.slice(0, 100).replace(/[-.]+$/, "");
}

/** Clé d'un sujet (« equipe/depot#numero »), la même que celle du moteur. */
export function topicKey(org: string, sub: string | null | undefined, n: number): string {
  return `${org.toLowerCase()}/${spaceRepo(sub)}#${n}`;
}

/** Clé d'un espace, pour savoir si on l'a déjà lu au moins une fois. */
export const spaceKey = (org: string, sub: string | null | undefined) => `space:${org.toLowerCase()}/${spaceRepo(sub)}`;

export interface Space {
  org: string;
  /** Sous-équipe (identifiant GitHub), `null` = toute l'équipe. */
  sub: string | null;
  /** Nom affiché de la sous-équipe (« Rédaction », « Rédaction › Figures »), `null` = toute l'équipe. */
  label: string | null;
  topics: Topic[];
}

export const subLabel = (s: SubTeam) => (s.parent ? `${s.parent} › ${s.name}` : s.name);

/** Espaces de discussion qui concernent la personne : chaque organisation, puis les équipes dont elle fait partie. */
export function allSpaces(teams: Team[]): Space[] {
  return teams.flatMap((t) => [
    { org: t.login, sub: null, label: null, topics: t.topics ?? [] },
    ...(t.subteams ?? []).filter(isInvolved).map((s) => ({ org: t.login, sub: s.slug, label: subLabel(s), topics: s.topics ?? [] })),
  ]);
}

/** « Déjà lu » : clé d'un sujet → date de dernière activité vue ; clé d'un espace → date de première lecture. */
export type Seen = Record<string, string>;

/**
 * Premier passage sur un espace : tous ses sujets existants sont considérés comme lus (on n'annonce pas d'un coup des
 * discussions anciennes). Renvoie `null` si rien n'a changé.
 */
export function baseline(seen: Seen, spaces: Space[], now: string): Seen | null {
  let out: Seen | null = null;
  for (const sp of spaces) {
    const k = spaceKey(sp.org, sp.sub);
    if (seen[k]) continue;
    out ??= { ...seen };
    out[k] = now;
    for (const t of sp.topics) out[topicKey(sp.org, sp.sub, t.number)] = t.updated;
  }
  return out;
}

/** Le sujet a-t-il bougé depuis la dernière fois qu'on l'a vu ? (Espace jamais lu : non, voir `baseline`.) */
export function isUnread(seen: Seen, org: string, sub: string | null, t: Topic): boolean {
  if (!seen[spaceKey(org, sub)]) return false;
  const last = seen[topicKey(org, sub, t.number)];
  return !last || t.updated > last;
}

/** Sujets non lus de tous les espaces (ouverts ou clos). */
export function unreadTopics(seen: Seen, spaces: Space[]): { space: Space; topic: Topic }[] {
  return spaces.flatMap((space) => space.topics.filter((t) => isUnread(seen, space.org, space.sub, t)).map((topic) => ({ space, topic })));
}

/** Nombre de sujets non lus d'un espace. */
export const unreadCount = (seen: Seen, space: Space) => space.topics.filter((t) => isUnread(seen, space.org, space.sub, t)).length;

/** Marque un sujet comme lu jusqu'à sa date de dernière activité (jamais en arrière). */
export function markSeen(seen: Seen, org: string, sub: string | null, t: Topic): Seen {
  const k = topicKey(org, sub, t.number);
  if (seen[k] && seen[k]! >= t.updated) return seen;
  return { ...seen, [k]: t.updated };
}

/** Ajoute ou remplace un sujet, le plus récemment actif en premier (comme le moteur : upsert_topic). */
export function upsertTopic(list: Topic[], t: Topic): Topic[] {
  return [...list.filter((x) => x.number !== t.number), t].sort((a, b) => (a.updated === b.updated ? b.number - a.number : a.updated < b.updated ? 1 : -1));
}

/** Un espace affiché : toute l'équipe ou une sous-équipe, avec ses rappels, ses discussions et ses projets. */
export interface SpaceView extends Space {
  reminders: Reminder[];
  reminders_error: string | null;
  topics_error: string | null;
  repos: TeamRepo[];
}

/** Espaces d'une organisation : tout le monde d'abord, puis chaque équipe où l'on peut entrer. */
export function teamSpaces(team: Team): SpaceView[] {
  const byName = new Map(team.repos.map((r) => [r.full_name.toLowerCase(), r]));
  return [
    { org: team.login, sub: null, label: null, topics: team.topics ?? [], topics_error: team.topics_error ?? null, reminders: team.reminders, reminders_error: team.reminders_error, repos: team.repos },
    ...(team.subteams ?? []).filter(canEnter).map((s) => ({
      org: team.login, sub: s.slug, label: subLabel(s), topics: s.topics ?? [], topics_error: s.topics_error ?? null,
      reminders: s.reminders ?? [], reminders_error: s.reminders_error ?? null,
      repos: (s.repos ?? []).map((n) => byName.get(n.toLowerCase())).filter((r): r is TeamRepo => !!r),
    })),
  ];
}
