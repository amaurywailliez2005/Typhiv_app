import { api, errMsg } from "./api";
import { currentLang, t } from "./i18n";
import { checkMentions, claimWho, gitPull, isMyClaim, loadClaims, loadTeams, refreshGit, requireOnline } from "./actions";
import { getProject, toast, useStore, type Notice } from "./store";
import { personName } from "./lib/people";
import { freshNotices, newClaims } from "./lib/notices";
import { dueReminders, reminderStillOpen, shortDate, todayIso } from "./lib/team";
import { allSpaces, topicKey, unreadTopics } from "./lib/discussions";

const POLL_MS = 2 * 60_000;
const FOCUS_MIN_GAP_MS = 20_000;
let lastPoll = 0;
const seenCommits = new Set<string>();
let timer: ReturnType<typeof setInterval> | null = null;

function push(n: Notice, announce = true): boolean {
  const cur = useStore.getState().notices;
  if (cur.some((x) => x.id === n.id)) return false;
  useStore.setState({ notices: [n, ...cur].slice(0, 50) });
  if (announce) toast("info", n.title, { label: "Voir", run: () => useStore.setState({ noticesOpen: true }) });
  return true;
}

export function dismissNotice(id: string) {
  useStore.setState((s) => ({ notices: s.notices.filter((n) => n.id !== id) }));
}

let running: Promise<number> | null = null;

/**
 * Invitations reçues + nouvelles versions de collaborateurs : lancé au démarrage, toutes les 5 minutes, et à la demande
 * (bouton « Actualiser »). À la demande, on affiche toujours un résultat. Renvoie le nombre de nouveautés.
 */
export function pollNotifications(manual = false): Promise<number> {
  if (running) return running;
  running = doPoll(manual).finally(() => { running = null; });
  return running;
}

async function doPoll(manual: boolean): Promise<number> {
  lastPoll = Date.now();
  const st = useStore.getState();
  if (manual) for (const root of st.panes) await refreshGit(root); // l'état local (fichiers modifiés…) est relu même sans réseau
  if (!st.user && !st.panes.length) { if (manual) toast("info", "Rien à actualiser : connectez-vous à GitHub ou ouvrez un projet."); return 0; }
  if (!st.online || !requireOnline(!manual)) { if (manual) toast("info", "Hors ligne : impossible d'actualiser pour le moment."); return 0; }
  let fresh = 0;
  let failed = false;
  if (st.user) {
    try {
      for (const inv of await api.githubReceivedInvitations()) {
        if (push({
          id: `inv:${inv.id}`, kind: "invitation", time: inv.created_at || new Date().toISOString(),
          title: `@${inv.inviter} vous invite sur « ${inv.repo} »`,
          detail: inv.role === "read" ? "Accès en lecture" : inv.role === "admin" ? "Accès administrateur" : "Accès en écriture",
          invitation: { id: inv.id, repo: inv.repo, clone_url: inv.clone_url },
        }, !manual)) fresh++;
      }
    } catch { failed = true; /* hors ligne ou droits insuffisants : on réessaiera */ }
    // Rappels des équipes : en retard, pour aujourd'hui ou pour demain (relus sur GitHub, sinon la dernière liste connue).
    await loadTeams(true);
    const teams = useStore.getState().teams?.teams ?? [];
    for (const { org, sub, label, reminder: r, state } of dueReminders(teams, todayIso())) {
      const when = state === "late" ? t("En retard : c'était pour le {date}.", { date: shortDate(r.due!, currentLang()) }) : state === "today" ? t("Pour aujourd'hui.") : t("Pour demain.");
      const where = label ? t("Équipe {org} › {sub}", { org, sub: label }) : t("Équipe {org}", { org });
      if (push({
        id: `rem:${org}:${sub ?? ""}:${r.id}:${r.due}`, kind: "reminder", org, sub, reminderId: r.id, time: r.created || new Date().toISOString(),
        title: t("📌 {where} : {text}", { where, text: r.text }),
        detail: r.project ? `${when}\n${t("Projet « {name} »", { name: r.project })}` : when,
      }, !manual)) fresh++;
    }
    // Discussions : nouveaux sujets et nouvelles réponses depuis la dernière lecture (les siennes ne comptent pas).
    for (const { space, topic } of unreadTopics(useStore.getState().seenTopics, allSpaces(teams))) {
      const where = space.label ? t("Équipe {org} › {sub}", { org: space.org, sub: space.label }) : t("Équipe {org}", { org: space.org });
      if (push({
        id: `topic:${topicKey(space.org, space.sub, topic.number)}:${topic.updated}`, kind: "topic", org: space.org, sub: space.sub,
        topic: { number: topic.number, updated: topic.updated }, time: topic.updated,
        title: `💬 ${topic.title}`,
        detail: topic.replies > 0 ? `${where} · ${t("{n} réponse(s)", { n: topic.replies })}` : `${where} · ${t("nouvelle discussion")}`,
      }, !manual)) fresh++;
    }
  }
  for (const root of useStore.getState().panes) {
    const g = getProject(root)?.git;
    if (!g?.is_repo || !g.has_remote) continue;
    // Qui travaille sur quel fichier : relu à chaque vérification ; une nouvelle réservation d'un collègue est annoncée.
    // Commentaires « // @vous : … » arrivés (versions récupérées par la synchronisation automatique, par exemple).
    fresh += await checkMentions(root, !manual);
    const before = useStore.getState().claims[root];
    await loadClaims(root);
    for (const [path, c] of newClaims(before, useStore.getState().claims[root] ?? {}, isMyClaim)) {
      if (push({
        id: `claim:${root}:${path}:${c.since}`, kind: "claim", root, path, time: c.since,
        title: t("✋ {who} travaille maintenant sur « {path} »", { who: claimWho(c), path }),
        detail: t("Projet « {name} » : parlez-lui avant de modifier ce fichier.", { name: getProject(root)?.name ?? root }),
      }, !manual)) fresh++;
    }
    if (g.in_merge) continue;
    try {
      const incoming = await api.gitIncoming(root);
      await refreshGit(root); // l'état « des changements en ligne » est à jour après la récupération
      const news = incoming.filter((c) => !seenCommits.has(c.hash));
      if (!news.length) continue;
      news.forEach((c) => seenCommits.add(c.hash));
      const prefs = useStore.getState().settings.prefs;
      const who = [...new Set(news.map((c) => personName(prefs, c.author, c.email)))];
      if (push({
        id: `commits:${root}:${news[0]!.hash}`, kind: "commits", root, time: news[0]!.date,
        title: `${who.join(", ")} ${news.length > 1 ? `a ajouté ${news.length} versions` : "a ajouté une version"} à « ${getProject(root)?.name ?? root} »`,
        detail: news.slice(0, 3).map((c) => `• ${c.subject}`).join("\n"),
      }, !manual)) fresh++;
    } catch { failed = true; /* pas de réseau ou dépôt injoignable */ }
  }
  if (manual) {
    if (fresh > 0) toast("success", `${fresh} nouveauté(s)`, { label: "Voir", run: () => useStore.setState({ noticesOpen: true }) });
    else if (failed) toast("error", "Impossible de joindre GitHub pour le moment.");
    else toast("success", "Tout est à jour : rien de nouveau.");
  }
  return fresh;
}

export function startNotifications() {
  if (timer) return;
  // Versions déjà récupérées (à la main, en mode simple ou par la synchronisation automatique) : l'annonce disparaît.
  useStore.subscribe((s) => {
    const kept = freshNotices(
      s.notices, (root) => s.projects[root]?.git?.behind, (root) => s.claims[root],
      (org, id, sub) => reminderStillOpen(s.teams?.teams ?? null, org, id, sub),
      (org, sub, n, updated) => { const seen = s.seenTopics[topicKey(org, sub, n)]; return !!seen && seen >= updated; },
    );
    if (kept.length !== s.notices.length) useStore.setState({ notices: kept });
  });
  setTimeout(() => void pollNotifications(), 4000);
  timer = setInterval(() => void pollNotifications(), POLL_MS);
  // En revenant sur la fenêtre (après avoir travaillé ailleurs), on revérifie tout de suite plutôt que d'attendre.
  window.addEventListener("focus", () => { if (Date.now() - lastPoll > FOCUS_MIN_GAP_MS) void pollNotifications(); });
}

export async function answerInvitation(n: Notice, accept: boolean) {
  if (!n.invitation) return;
  try {
    await api.githubAnswerInvitation(n.invitation.id, accept);
    dismissNotice(n.id);
    if (accept) {
      toast("success", `Invitation acceptée : vous pouvez maintenant travailler sur « ${n.invitation.repo} »`, {
        label: "Cloner sur cet ordinateur", run: () => useStore.setState({ modal: { type: "clone", url: n.invitation!.clone_url }, noticesOpen: false }),
      });
    } else {
      toast("info", "Invitation refusée");
    }
  } catch (e) { toast("error", errMsg(e)); }
}

export async function fetchNewVersions(n: Notice) {
  if (!n.root) return;
  const ok = await gitPull(n.root);
  await refreshGit(n.root);
  if (ok) dismissNotice(n.id); // hors ligne ou conflit : l'annonce reste, rien n'a encore été récupéré
}
