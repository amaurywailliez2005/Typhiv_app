// Espace « Équipe » : projets d'une organisation GitHub et de ses sous-équipes, copie en un clic, création d'un projet
// dans l'équipe, rappels et discussions internes. `sub` = une sous-équipe (identifiant GitHub), `null` = toute l'équipe.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { api, errMsg, type Message, type Reminder, type ReminderOp, type Team, type TeamRepo, type Topic } from "../api";
import { t } from "../i18n";
import { allSpaces, baseline, markSeen, upsertTopic, type Seen } from "../lib/discussions";
import { repoNameFrom } from "../lib/team";
import { dismissToast, toast, useStore } from "../store";
import { guard, requireOnline } from "./base";
import { rememberAccount } from "./github";
import { refreshGit } from "./git";
import { openProjectAt } from "./projects";

let loading: Promise<void> | null = null;

// ───────────── « déjà lu » (gardé sur l'ordinateur, pour chaque compte) ─────────────

let seenLogin: string | null = null;
const seenStorage = (login: string) => `typhive-seen-topics:${login.toLowerCase()}`;

/** Recharge les discussions déjà lues quand le compte change. */
function syncSeenAccount() {
  const login = useStore.getState().user?.login ?? null;
  if (login === seenLogin) return;
  seenLogin = login;
  let seen: Seen = {};
  if (login) {
    try { seen = JSON.parse(localStorage.getItem(seenStorage(login)) ?? "{}") as Seen; } catch { seen = {}; }
  }
  useStore.setState({ seenTopics: seen && typeof seen === "object" ? seen : {} });
}

function saveSeen(seen: Seen) {
  useStore.setState({ seenTopics: seen });
  if (!seenLogin) return;
  try { localStorage.setItem(seenStorage(seenLogin), JSON.stringify(seen)); } catch { /* stockage indisponible */ }
}

/** Premier passage sur un espace : ses discussions existantes ne sont pas annoncées comme nouvelles. */
function applyBaseline() {
  const teams = useStore.getState().teams?.teams;
  if (!teams) return;
  const next = baseline(useStore.getState().seenTopics, allSpaces(teams), new Date().toISOString());
  if (next) saveSeen(next);
}

/** Marque un sujet comme lu (jusqu'à sa dernière activité). */
export function markTopicSeen(org: string, sub: string | null, topic: Topic) {
  syncSeenAccount();
  const cur = useStore.getState().seenTopics;
  const next = markSeen(cur, org, sub, topic);
  if (next !== cur) saveSeen(next);
}

// ───────────── équipes et projets ─────────────

/**
 * Lit les équipes du compte connecté. D'abord la dernière liste connue (instantané, marche hors ligne), puis, si on est
 * en ligne et que `refresh` est demandé, la liste à jour sur GitHub. Deux appels en même temps n'en font qu'un.
 */
export function loadTeams(refresh = true): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    syncSeenAccount();
    const st = useStore.getState();
    if (!st.user) { useStore.setState({ teams: null }); return; }
    if (!st.teams) {
      const cached = await api.teamList(false).catch(() => null);
      if (cached) { useStore.setState({ teams: cached }); applyBaseline(); }
    }
    if (!refresh || !useStore.getState().online) return;
    const fresh = await api.teamList(true).catch((e) => ({ teams: useStore.getState().teams?.teams ?? [], fetched_at: useStore.getState().teams?.fetched_at ?? null, error: errMsg(e) }));
    if (fresh && useStore.getState().user?.login === st.user.login) { useStore.setState({ teams: fresh }); applyBaseline(); }
  })().finally(() => { loading = null; });
  return loading;
}

/**
 * Ouvre un projet de l'équipe : la copie déjà présente sur l'ordinateur, sinon on la télécharge d'abord en un clic
 * (dans Documents\Typhive, sous un nom libre).
 */
export async function openTeamProject(repo: TeamRepo) {
  if (repo.local_path) {
    await openProjectAt(repo.local_path);
    return;
  }
  if (!requireOnline()) return;
  const id = toast("info", t("Téléchargement de « {name} »…", { name: repo.name }), undefined, { sticky: true });
  let root: string | undefined;
  try {
    root = await api.teamClone(repo.clone_url, repo.name);
  } catch (e) {
    toast("error", errMsg(e));
  } finally {
    dismissToast(id);
  }
  if (!root) return;
  const u = useStore.getState().user;
  if (u) await rememberAccount(root, u.login);
  await openProjectAt(root);
  void loadTeams(false).then(() => markLocal(repo.full_name, root!));
}

/** Note tout de suite qu'un projet de l'équipe est maintenant sur l'ordinateur (sans attendre GitHub). */
function markLocal(fullName: string, root: string) {
  const cur = useStore.getState().teams;
  if (!cur) return;
  useStore.setState({
    teams: { ...cur, teams: cur.teams.map((tm) => ({ ...tm, repos: tm.repos.map((r) => (r.full_name === fullName ? { ...r, local_path: root } : r)) })) },
  });
}

/**
 * Met un projet déjà créé sur l'ordinateur dans une équipe (et, si `sub` est donné, le confie à une sous-équipe) : le
 * dépôt est créé chez l'équipe (privé) et le projet y est envoyé. En cas d'échec, le projet reste intact sur l'ordinateur.
 */
export async function publishToTeam(root: string, org: string, name: string, sub: string | null = null): Promise<boolean> {
  if (!requireOnline()) return false;
  const id = toast("info", t("Envoi dans l'équipe « {org} »…", { org }), undefined, { sticky: true });
  try {
    const r = await api.githubPublish(root, repoNameFrom(name), true, "", org, sub);
    dismissToast(id);
    toast("success", r.note ?? (sub
      ? t("Projet créé dans la sous-équipe « {sub} » de « {org} ».", { sub, org })
      : t("Projet créé dans l'équipe « {org} » : tous ses membres le voient.", { org })));
    const u = useStore.getState().user;
    if (u) await rememberAccount(root, u.login);
    await refreshGit(root);
    void loadTeams(true);
    return true;
  } catch (e) {
    dismissToast(id);
    toast(
      "error",
      `${t("Le projet est bien créé sur votre ordinateur, mais pas encore dans l'équipe « {org} ».", { org })}\n--\n${errMsg(e)}`,
      { label: "Réessayer", run: () => useStore.setState({ modal: { type: "publish", root, owner: org, ...(sub ? { sub } : {}) } }) },
      { sticky: true },
    );
    return false;
  }
}

// ───────────── espaces : rappels et discussions ─────────────

interface SpacePatch { reminders?: Reminder[]; reminders_error?: string | null; topics?: (list: Topic[]) => Topic[] }

/** Change un espace (toute l'équipe ou une sous-équipe) dans la liste affichée. */
function patchSpace(org: string, sub: string | null, p: SpacePatch) {
  const cur = useStore.getState().teams;
  if (!cur) return;
  const apply = <S extends { reminders: Reminder[]; reminders_error: string | null; topics: Topic[] }>(s: S): S => ({
    ...s,
    ...(p.reminders ? { reminders: p.reminders, reminders_error: p.reminders_error ?? null } : {}),
    ...(p.topics ? { topics: p.topics(s.topics ?? []) } : {}),
  });
  const teams = cur.teams.map((tm): Team => {
    if (tm.login.toLowerCase() !== org.toLowerCase()) return tm;
    if (!sub) return apply(tm);
    return { ...tm, subteams: (tm.subteams ?? []).map((s) => (s.slug === sub ? apply(s) : s)) };
  });
  useStore.setState({ teams: { ...cur, teams } });
}

/** Trouve un sujet dans la liste affichée. */
export function findTopic(org: string, sub: string | null, number: number): Topic | undefined {
  const tm = useStore.getState().teams?.teams.find((x) => x.login.toLowerCase() === org.toLowerCase());
  const list = sub ? tm?.subteams?.find((s) => s.slug === sub)?.topics : tm?.topics;
  return list?.find((x) => x.number === number);
}

/** Ajoute, coche, décoche ou supprime un rappel (en ligne seulement). Renvoie vrai si c'est fait. */
export async function changeReminder(org: string, sub: string | null, op: ReminderOp): Promise<boolean> {
  if (!requireOnline()) return false;
  const list = await guard(() => api.teamReminder(org, sub, op));
  if (!list) return false;
  patchSpace(org, sub, { reminders: list });
  return true;
}

/** Ouvre une discussion. Renvoie le sujet créé (déjà marqué comme lu), ou null. */
export async function startTopic(org: string, sub: string | null, title: string, body: string): Promise<Topic | null> {
  if (!requireOnline()) return null;
  const topic = await guard(() => api.teamTopicNew(org, sub, title, body));
  if (!topic) return null;
  patchSpace(org, sub, { topics: (l) => upsertTopic(l, topic) });
  markTopicSeen(org, sub, topic);
  return topic;
}

/**
 * Réponses d'un sujet : `refresh` = relire sur GitHub (sinon celles gardées sur l'ordinateur). Lève une erreur si
 * GitHub ne répond pas et que rien n'est gardé.
 */
export function topicMessages(org: string, sub: string | null, number: number, refresh: boolean): Promise<Message[]> {
  return api.teamMessages(org, sub, number, refresh && useStore.getState().online);
}

/** Répond dans un sujet. Renvoie le message envoyé, ou null. Sa propre réponse n'est pas annoncée comme nouvelle. */
export async function replyTopic(org: string, sub: string | null, number: number, body: string): Promise<Message | null> {
  if (!requireOnline()) return null;
  const r = await guard(() => api.teamReply(org, sub, number, body));
  if (!r) return null;
  patchSpace(org, sub, { topics: (l) => upsertTopic(l, r.topic) });
  markTopicSeen(org, sub, r.topic);
  return r.message;
}

/** Clôt (open = false) ou rouvre une discussion. */
export async function setTopicOpen(org: string, sub: string | null, number: number, open: boolean): Promise<boolean> {
  if (!requireOnline()) return false;
  const topic = await guard(() => api.teamTopicOpen(org, sub, number, open));
  if (!topic) return false;
  patchSpace(org, sub, { topics: (l) => upsertTopic(l, topic) });
  markTopicSeen(org, sub, topic);
  return true;
}
