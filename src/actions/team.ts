// Espace « Équipe » : projets d'une organisation GitHub et de ses sous-équipes, copie en un clic, création d'un projet
// dans l'équipe, rappels et discussions internes. `sub` = une sous-équipe (identifiant GitHub), `null` = toute l'équipe.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { api, errMsg, type Message, type People, type Reminder, type ReminderOp, type Team, type TeamRepo, type Topic } from "../api";
import { t } from "../i18n";
import { allSpaces, baseline, markSeen, upsertTopic, type Seen } from "../lib/discussions";
import { cancel, enqueue, isLocalId, isTransient, newLocalId, OUTBOX_MAX, parseOutbox, supersede, type OutboxItem, type OutboxOp } from "../lib/outbox";
import { repoNameFrom } from "../lib/team";
import { dismissToast, toast, useStore } from "../store";
import { requireOnline } from "./base";
import { rememberAccount } from "./github";
import { refreshGit } from "./git";
import { openProjectAt } from "./projects";

let loading: Promise<void> | null = null;

// ───────────── page « Équipes » ─────────────

/** Ouvre la page « Équipes », sur une organisation et une sous-équipe si on les donne (sinon : le dernier choix). */
export function openTeams(org?: string | null, sub: string | null = null) {
  useStore.setState((s) => ({ teamsPage: { open: true, org: org ?? s.teamsPage.org, sub: org ? sub : s.teamsPage.sub }, contactsOpen: false, noticesOpen: false }));
}

/** Ouvre la page « Mes contacts ». */
export const openContacts = () => useStore.setState((s) => ({ contactsOpen: true, teamsPage: { ...s.teamsPage, open: false }, noticesOpen: false }));

/** Referme la page ouverte par-dessus les projets (« Équipes » ou « Mes contacts »). */
export const closePages = () => useStore.setState((s) => ({ contactsOpen: false, teamsPage: { ...s.teamsPage, open: false } }));

/** Les membres changent rarement : relus sur GitHub au plus toutes les 10 minutes (sauf « Actualiser »). */
const PEOPLE_MS = 10 * 60_000;
const peopleAt = new Map<string, number>();

/** Membres d'une organisation et de ses sous-équipes : d'abord ceux gardés sur l'ordinateur, puis ceux de GitHub. */
export async function loadPeople(org: string, force = false) {
  const login = useStore.getState().user?.login;
  if (!login) return;
  const key = org.toLowerCase();
  const put = (p: People | null | undefined) => {
    if (p && useStore.getState().user?.login === login) useStore.setState((s) => ({ teamPeople: { ...s.teamPeople, [key]: p } }));
  };
  if (!useStore.getState().teamPeople[key]) put(await api.teamPeople(org, false).catch(() => null));
  const stamp = `${login}/${key}`;
  const last = peopleAt.get(stamp);
  if (!useStore.getState().online || (!force && last !== undefined && Date.now() - last < PEOPLE_MS)) return;
  peopleAt.set(stamp, Date.now());
  // Les portraits sont un plus : s'ils ne peuvent pas être lus, la page marche sans eux.
  put(await api.teamPeople(org, true).catch(() => { peopleAt.delete(stamp); return null; }));
}

/** Contenu d'une sous-équipe ouverte par un administrateur qui n'en est pas membre. */
export async function readSubteam(org: string, sub: string) {
  const login = useStore.getState().user?.login;
  const fresh = await api.teamSubteam(org, sub).catch((e) => { toast("error", errMsg(e)); return null; });
  const cur = useStore.getState().teams;
  if (!fresh || !cur || useStore.getState().user?.login !== login) return;
  useStore.setState({
    teams: { ...cur, teams: cur.teams.map((tm) => (tm.login.toLowerCase() === org.toLowerCase() ? { ...tm, subteams: tm.subteams.map((s) => (s.slug === sub ? fresh : s)) } : tm)) },
  });
}

// ───────────── « déjà lu » (gardé sur l'ordinateur, pour chaque compte) ─────────────

let seenLogin: string | null = null;
const seenStorage = (login: string) => `typhive-seen-topics:${login.toLowerCase()}`;
const outboxStorage = (login: string) => `typhive-team-outbox:${login.toLowerCase()}`;

/** Recharge les discussions déjà lues et la boîte d'envoi quand le compte change. */
function syncSeenAccount() {
  const login = useStore.getState().user?.login ?? null;
  if (login === seenLogin) return;
  useStore.setState({ teamPeople: {} }); // les membres affichés étaient ceux que voyait l'autre compte
  seenLogin = login;
  let seen: Seen = {};
  let outbox: OutboxItem[] = [];
  if (login) {
    try { seen = JSON.parse(localStorage.getItem(seenStorage(login)) ?? "{}") as Seen; } catch { seen = {}; }
    try { outbox = parseOutbox(localStorage.getItem(outboxStorage(login))); } catch { outbox = []; }
  }
  useStore.setState({ seenTopics: seen && typeof seen === "object" ? seen : {}, outbox });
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
    if (fresh && !fresh.error && useStore.getState().outbox.length) void sendOutbox();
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
  markLocal(repo.full_name, root); // ses droits (lecture seule ou non) sont ainsi connus dès l'ouverture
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

/** Rappels ou discussions d'un espace, tels que GitHub les connaît (sans ce qui attend dans la boîte d'envoi). */
function spaceOf(org: string, sub: string | null) {
  const tm = useStore.getState().teams?.teams.find((x) => x.login.toLowerCase() === org.toLowerCase());
  return sub ? tm?.subteams?.find((s) => s.slug === sub) : tm;
}

// ───────────── boîte d'envoi : ce qui est écrit hors ligne part au retour d'internet ─────────────

function saveOutbox(list: OutboxItem[]) {
  useStore.setState({ outbox: list });
  if (!seenLogin) return;
  try {
    if (list.length) localStorage.setItem(outboxStorage(seenLogin), JSON.stringify(list));
    else localStorage.removeItem(outboxStorage(seenLogin));
  } catch { /* stockage indisponible : la boîte reste en mémoire jusqu'à la fermeture */ }
}

const QUEUED_OFFLINE = "Hors ligne : c'est gardé sur l'ordinateur et partira vers l'équipe au retour d'internet.";
const QUEUED_UNREACHABLE = "GitHub ne répond pas : c'est gardé sur l'ordinateur et sera renvoyé tout seul un peu plus tard.";

/**
 * Met un envoi dans la boîte. `current` = l'état connu de GitHub (coché / ouvert), pour qu'un double changement
 * revienne à « rien à envoyer ». `why` = message à afficher (aucun si null). Renvoie faux si ce n'est pas possible.
 */
function queue(org: string, sub: string | null, op: OutboxOp, current?: boolean, why: string | null = QUEUED_OFFLINE): boolean {
  syncSeenAccount();
  if (!seenLogin) { toast("error", "Connectez-vous à GitHub d'abord (panneau Partage)."); return false; }
  const cur = useStore.getState().outbox;
  if (cur.length >= OUTBOX_MAX) {
    toast("error", t("Déjà {n} envois en attente pour l'équipe : attendez le retour d'internet avant d'en ajouter.", { n: cur.length }));
    return false;
  }
  saveOutbox(enqueue(cur, { id: newLocalId(), org, sub, created: new Date().toISOString(), op }, current));
  if (why && !useStore.getState().toasts.some((x) => x.text === why)) toast("info", why);
  return true;
}

/**
 * Fait une action d'équipe : tout de suite si on est en ligne et que rien n'attend avant elle ; sinon elle passe par la
 * boîte d'envoi (dans l'ordre). Si GitHub ne répond pas, elle y est gardée pour plus tard. Renvoie le résultat de GitHub,
 * « queued » si c'est gardé pour plus tard, ou null en cas de refus (message déjà affiché).
 */
async function act<T>(org: string, sub: string | null, op: OutboxOp, run: () => Promise<T>, current?: boolean): Promise<T | "queued" | null> {
  syncSeenAccount();
  if (!useStore.getState().online) return queue(org, sub, op, current) ? "queued" : null;
  if (useStore.getState().outbox.some((x) => !x.error)) {
    if (!queue(org, sub, op, current, null)) return null;
    void sendOutbox();
    return "queued";
  }
  try {
    const r = await run();
    const left = supersede(useStore.getState().outbox, org, sub, op);
    if (left.length !== useStore.getState().outbox.length) saveOutbox(left);
    return r;
  } catch (e) {
    const msg = errMsg(e);
    if (isTransient(msg)) return queue(org, sub, op, current, QUEUED_UNREACHABLE) ? "queued" : null;
    toast("error", msg);
    return null;
  }
}

/** Fait un envoi de la boîte et met l'affichage à jour avec la réponse de GitHub. */
async function deliver(it: OutboxItem) {
  const { org, sub, op } = it;
  switch (op.kind) {
    case "reminder": patchSpace(org, sub, { reminders: await api.teamReminder(org, sub, op.op) }); return;
    case "topic": { const tp = await api.teamTopicNew(org, sub, op.title, op.body); patchSpace(org, sub, { topics: (l) => upsertTopic(l, tp) }); markTopicSeen(org, sub, tp); return; }
    case "reply": { const r = await api.teamReply(org, sub, op.number, op.body); patchSpace(org, sub, { topics: (l) => upsertTopic(l, r.topic) }); markTopicSeen(org, sub, r.topic); return; }
    case "topic_open": { const tp = await api.teamTopicOpen(org, sub, op.number, op.open); patchSpace(org, sub, { topics: (l) => upsertTopic(l, tp) }); markTopicSeen(org, sub, tp); return; }
  }
}

function whatOf(op: OutboxOp): string {
  switch (op.kind) {
    case "reminder": return op.op.kind === "add" ? t("le rappel « {text} »", { text: op.op.text }) : op.op.kind === "delete" ? t("la suppression d'un rappel") : t("la coche d'un rappel");
    case "topic": return t("la discussion « {title} »", { title: op.title });
    case "reply": return t("une réponse dans une discussion");
    case "topic_open": return op.open ? t("la réouverture d'une discussion") : t("la clôture d'une discussion");
  }
}

let sending: Promise<number> | null = null;

/**
 * Envoie la boîte d'envoi, dans l'ordre. S'arrête dès que GitHub ne répond pas (on réessaiera : retour d'internet,
 * toutes les minutes, après chaque actualisation). Un refus de GitHub (droits…) est signalé et l'envoi reste dans la boîte,
 * marqué ⚠, sans bloquer les suivants : l'utilisateur choisit « Réessayer » ou « Annuler ». Renvoie le nombre d'envois faits.
 */
export function sendOutbox(): Promise<number> {
  if (sending) return sending;
  sending = (async () => {
    syncSeenAccount();
    const login = seenLogin;
    let sent = 0;
    while (login) {
      const st = useStore.getState();
      if (!st.online || st.user?.login !== login) break;
      const it = st.outbox.find((x) => !x.error);
      if (!it) break;
      try {
        await deliver(it);
        sent++;
        if (seenLogin === login) saveOutbox(cancel(useStore.getState().outbox, it.id));
      } catch (e) {
        const msg = errMsg(e);
        if (isTransient(msg)) break;
        if (seenLogin === login) saveOutbox(useStore.getState().outbox.map((x) => (x.id === it.id ? { ...x, error: msg } : x)));
        toast("error", `${t("Pas envoyé à l'équipe « {org} » : {what}. GitHub a refusé ; vous pouvez réessayer ou annuler depuis la page d'accueil.", { org: it.org, what: whatOf(it.op) })}\n--\n${msg}`);
      }
    }
    if (sent) toast("success", t("{n} envoi(s) gardé(s) hors ligne sont partis vers l'équipe.", { n: sent }));
    return sent;
  })().finally(() => { sending = null; });
  return sending;
}

/** « Annuler » : l'envoi en attente est oublié (rien ne part vers GitHub). */
export function cancelOutbox(id: string) {
  syncSeenAccount();
  saveOutbox(cancel(useStore.getState().outbox, id));
}

/** « Réessayer » un envoi refusé par GitHub. */
export async function retryOutbox(id: string) {
  syncSeenAccount();
  saveOutbox(useStore.getState().outbox.map((x) => (x.id === id ? { ...x, error: null } : x)));
  if (!requireOnline()) return;
  await sendOutbox();
}

/**
 * Ajoute, coche, décoche ou supprime un rappel. Hors ligne (ou GitHub injoignable), le changement est gardé et part plus
 * tard. Renvoie vrai si c'est fait ou gardé.
 */
export async function changeReminder(org: string, sub: string | null, op: ReminderOp): Promise<boolean> {
  // Rappel ajouté hors ligne, pas encore envoyé : le supprimer = annuler son ajout.
  if (op.kind !== "add" && isLocalId(op.id)) {
    if (op.kind === "delete") cancelOutbox(op.id);
    return op.kind === "delete";
  }
  const known = op.kind === "set_done" ? spaceOf(org, sub)?.reminders.find((r) => r.id === op.id) : undefined;
  const r = await act(org, sub, { kind: "reminder", op }, () => api.teamReminder(org, sub, op), known ? !!known.done_by : undefined);
  if (r === null) return false;
  if (r !== "queued") patchSpace(org, sub, { reminders: r });
  return true;
}

/**
 * Ouvre une discussion. Renvoie le sujet créé (déjà marqué comme lu), « queued » si elle est gardée pour plus tard
 * (hors ligne), ou null.
 */
export async function startTopic(org: string, sub: string | null, title: string, body: string): Promise<Topic | "queued" | null> {
  const topic = await act(org, sub, { kind: "topic", title, body }, () => api.teamTopicNew(org, sub, title, body));
  if (topic === null || topic === "queued") return topic;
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

/**
 * Répond dans un sujet. Renvoie le message envoyé, « queued » s'il est gardé pour plus tard (hors ligne), ou null.
 * Sa propre réponse n'est pas annoncée comme nouvelle.
 */
export async function replyTopic(org: string, sub: string | null, number: number, body: string): Promise<Message | "queued" | null> {
  const r = await act(org, sub, { kind: "reply", number, body }, () => api.teamReply(org, sub, number, body));
  if (r === null || r === "queued") return r;
  patchSpace(org, sub, { topics: (l) => upsertTopic(l, r.topic) });
  markTopicSeen(org, sub, r.topic);
  return r.message;
}

/** Clôt (open = false) ou rouvre une discussion ; hors ligne, c'est gardé et part plus tard. */
export async function setTopicOpen(org: string, sub: string | null, number: number, open: boolean): Promise<boolean> {
  const known = spaceOf(org, sub)?.topics?.find((x) => x.number === number);
  const topic = await act(org, sub, { kind: "topic_open", number, open }, () => api.teamTopicOpen(org, sub, number, open), known?.open);
  if (topic === null) return false;
  if (topic === "queued") return true;
  patchSpace(org, sub, { topics: (l) => upsertTopic(l, topic) });
  markTopicSeen(org, sub, topic);
  return true;
}
