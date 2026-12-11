// Équipes : le résumé de la page d'accueil (une carte par organisation, le reste est dans TeamsPage.tsx), et les blocs
// « projets », « rappels », « discussions » d'une équipe ou d'une sous-équipe, utilisés par la page « Équipes ».
import { useEffect, useMemo, useState } from "react";
import type { Team, TeamRepo } from "../api";
import { cancelOutbox, changeReminder, loadTeams, moveProject, openExternal, openTeamProject, openTeams, renameTeamProject, retryOutbox, takeProject, sendOutbox, startTopic } from "../actions";
import { currentLang, t } from "../i18n";
import { allSpaces, isUnread, unreadCount, type Seen, type Space, type SpaceView } from "../lib/discussions";
import { applyReminders, applyTopics, pendingTopics, type ShownReminder, type ShownTopic } from "../lib/outbox";
import { personName } from "../lib/people";
import { dueReminders, dueState, shortDate, todayIso, type DueState } from "../lib/team";
import { useStore } from "../store";
import { GiveProject } from "./TeamAdmin";
import { Section } from "./TemplateBrowser";
import { Avatar, Btn, cx, timeAgo } from "./ui";

export const CREATE_TEAM_URL = "https://github.com/account/organizations/new?plan=free";
/** Projets récents montrés par organisation sur la page d'accueil. */
const HOME_PROJECTS = 3;

/** Discussions non lues d'une organisation, dans les espaces qui concernent la personne. */
export const teamUnread = (seen: Seen, team: Team) => allSpaces([team]).reduce((n, s) => n + unreadCount(seen, s), 0);

export const countTeams = (n: number) => (n === 0 ? t("aucune sous-équipe") : n === 1 ? t("1 sous-équipe") : t("{n} sous-équipes", { n }));
export const countProjects = (n: number) => (n === 0 ? t("aucun projet") : n === 1 ? t("1 projet") : t("{n} projets", { n }));

/** Page d'accueil : vos équipes en bref, ou l'explication pour en créer une. */
export function TeamSections() {
  const user = useStore((s) => s.user);
  const data = useStore((s) => s.teams);
  const online = useStore((s) => s.online);
  useEffect(() => {
    if (user) void loadTeams(true);
  }, [user, online]);
  if (!user || !data) return null;
  return (
    <Section prefKey="welcomeTeamsOpen" title="Équipes" count={data.teams.length || undefined}
      right={<button className="text-[11px] text-dim hover:text-fg" title="Organigramme, membres, projets, rappels et discussions" onClick={() => openTeams()}>Tout voir →</button>}>
      {!data.teams.length ? <NoTeam error={data.error} /> : (
        <div className="space-y-3">
          {data.error && <div className="text-[12px] text-warn">{online ? "Impossible de relire les équipes sur GitHub : voici la dernière liste connue." : "Hors ligne : voici la dernière liste connue des équipes."}</div>}
          {data.teams.map((team) => <TeamSummary key={team.login} team={team} />)}
        </div>
      )}
    </Section>
  );
}

/** Pas encore d'équipe : à quoi cela sert et comment en créer une. */
export function NoTeam({ error }: { error: string | null }) {
  return (
    <div className="space-y-2 text-[12px]">
      <p>Travaillez à plusieurs : une équipe réunit vos projets communs. Chaque membre les voit tous, sans invitation projet par projet, et l'équipe partage ses rappels et ses discussions.</p>
      <p className="text-dim">Une équipe est une « organisation » GitHub, gratuite. Créez-la une seule fois sur GitHub (2 minutes), invitez-y vos collègues, puis revenez ici et cliquez sur « Actualiser ».</p>
      {error && <p className="text-warn">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Btn kind="primary" onClick={() => void openExternal(CREATE_TEAM_URL)}>Créer une équipe sur GitHub…</Btn>
      </div>
      <p className="text-[11px] text-dim">Votre équipe existe mais n'apparaît pas ? Déconnectez-vous puis reconnectez-vous une fois à GitHub : Typhive demande maintenant le droit de voir vos équipes.</p>
    </div>
  );
}

function TeamSummary({ team }: { team: Team }) {
  const seen = useStore((s) => s.seenTopics);
  const unread = teamUnread(seen, team);
  const due = dueReminders([team], todayIso()).length;
  return (
    <div className="rounded-lg border border-line bg-pane">
      <button onClick={() => openTeams(team.login)} className="flex w-full items-center gap-3 rounded-lg p-2.5 text-left hover:bg-raise">
        <Avatar size={34} src={team.avatar_url} name={team.login} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-medium" data-no-i18n>{team.login}</span>
          <span className="block text-[11px] text-dim" data-no-i18n>{countTeams((team.subteams ?? []).length)} · {countProjects(team.repos.length)}</span>
        </span>
        {due > 0 && <span className="rounded bg-warn/20 px-1.5 py-0.5 text-[11px] text-warn" data-no-i18n>{due === 1 ? t("📌 1 rappel proche") : t("📌 {n} rappels proches", { n: due })}</span>}
        {unread > 0 && <span className="rounded bg-acc/15 px-1.5 py-0.5 text-[11px] text-acc" data-no-i18n>{unread === 1 ? t("💬 1 non lue") : t("💬 {n} non lues", { n: unread })}</span>}
        <span className="text-dim" aria-hidden>→</span>
      </button>
      {team.repos.length > 0 && <div className="border-t border-line px-1 py-1">{team.repos.slice(0, HOME_PROJECTS).map((r) => <RepoRow key={r.full_name} repo={r} />)}</div>}
    </div>
  );
}

/** Ce qui attend dans la boîte d'envoi pour cette équipe (écrit hors ligne) : combien, et « Envoyer maintenant ». */
export function OutboxLine({ org }: { org: string }) {
  const outbox = useStore((s) => s.outbox);
  const online = useStore((s) => s.online);
  const [busy, setBusy] = useState(false);
  const mine = useMemo(() => outbox.filter((x) => x.org.toLowerCase() === org.toLowerCase()), [outbox, org]);
  if (!mine.length) return null;
  const failed = mine.filter((x) => x.error).length;
  const waiting = mine.length - failed;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded border border-line bg-raise px-2 py-1 text-[11px]">
      {waiting > 0 && <span data-no-i18n>{online ? t("⏳ {n} envoi(s) en attente vers l'équipe.", { n: waiting }) : t("⏳ {n} envoi(s) en attente : ils partiront tout seuls au retour d'internet.", { n: waiting })}</span>}
      {failed > 0 && <span className="text-warn" data-no-i18n>{t("⚠ {n} envoi(s) refusé(s) par GitHub : réessayez ou annulez-les ci-dessous.", { n: failed })}</span>}
      {online && waiting > 0 && (
        <button className="ml-auto text-dim underline hover:text-fg disabled:opacity-50" disabled={busy} onClick={() => { setBusy(true); void sendOutbox().finally(() => setBusy(false)); }}>
          {busy ? "Envoi…" : "Envoyer maintenant"}
        </button>
      )}
    </div>
  );
}

/** Petite mention « ⏳ en attente d'envoi » (ou « ⚠ refusé ») avec « Réessayer » / « Annuler ». */
export function PendingBadge({ id, error, label }: { id: string; error: string | null; label?: string }) {
  if (error) {
    return (
      <span className="ml-2 inline-flex flex-wrap items-center gap-1 text-[10px] text-warn">
        <span title={error} data-no-i18n>{t("⚠ pas envoyé : {error}", { error })}</span>
        <button className="underline hover:text-fg" onClick={() => void retryOutbox(id)}>Réessayer</button>
        <button className="underline hover:text-fg" onClick={() => cancelOutbox(id)}>Annuler</button>
      </span>
    );
  }
  return (
    <span className="ml-2 inline-flex items-center gap-1 whitespace-nowrap text-[10px] text-dim" title="Gardé sur l'ordinateur : partira vers l'équipe au retour d'internet">
      <span>{label ?? "⏳ en attente d'envoi"}</span>
      <button className="underline hover:text-fg" onClick={() => cancelOutbox(id)}>Annuler</button>
    </span>
  );
}

/** Qui voit les rappels et discussions d'une sous-équipe : dépend du réglage « Base permissions » de l'équipe. */
export function Privacy({ team, label }: { team: Team; label: string }) {
  const settings = () => void openExternal(`https://github.com/organizations/${team.login}/settings/member_privileges`);
  if (team.everyone_sees_all === true) {
    return (
      <p className="rounded border border-warn/40 bg-warn/10 px-2 py-1 text-[11px] text-warn">
        Attention : dans cette équipe, tous les membres peuvent voir tous les projets (réglage « Base permissions »). Les rappels et discussions de cette sous-équipe ne sont donc pas cachés au reste de l'équipe.{" "}
        <button className="underline" onClick={settings}>Ouvrir ce réglage</button>
      </p>
    );
  }
  return (
    <p className="text-[11px] text-dim" data-no-i18n>
      {team.everyone_sees_all === false
        ? t("🔒 Visible seulement par les membres de « {sub} » et les administrateurs de l'équipe.", { sub: label })
        : t("🔒 Visible par les membres de « {sub} » et les administrateurs de l'équipe (et par tous les membres si l'équipe donne accès à tous les projets).", { sub: label })}
    </p>
  );
}

export function Projects({ team, space }: { team: Team; space: SpaceView }) {
  const readOnly = space.repos.some((r) => !r.can_write);
  const sub = space.sub ? team.subteams.find((s) => s.slug === space.sub) : undefined;
  return (
    <div>
      <div className="mb-1 flex items-center gap-2 text-[12px] font-medium">
        <span>{space.sub ? "📁 Projets de la sous-équipe" : "📁 Projets de l'équipe"}</span>
      </div>
      {space.repos.length === 0 ? (
        <div className="text-[12px] text-dim">
          {space.sub
            ? "Aucun projet confié à cette sous-équipe pour le moment. Créez-en un ci-dessous."
            : "Aucun projet visible pour le moment. Créez-en un ci-dessous. Si l'équipe a déjà des projets, un administrateur doit peut-être autoriser Typhive dans les réglages de l'équipe sur GitHub (« Third-party access »)."}
        </div>
      ) : (
        space.repos.map((r) => <RepoRow key={r.full_name} repo={r} from={space.sub && team.owner ? { org: team.login, sub: space.sub } : undefined} />)
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <Btn onClick={() => useStore.setState({ modal: { type: "welcome-new", team: team.login, ...(space.sub ? { sub: space.sub } : {}) } })}>
          {space.sub ? "+ Nouveau projet dans la sous-équipe" : "+ Nouveau projet dans l'équipe"}
        </Btn>
        {sub && <GiveProject team={team} sub={sub} />}
      </div>
      {readOnly && (
        <p className="mt-2 text-[11px] text-dim">
          « lecture seule » : vous pouvez ouvrir ce projet, le lire et produire le PDF, mais pas le modifier. Pour que tous les membres puissent modifier tous les projets, un administrateur règle « Base permissions » sur « Write » dans les réglages de l'équipe sur GitHub.{" "}
          <button className="underline hover:text-fg" onClick={() => void openExternal(`https://github.com/organizations/${team.login}/settings/member_privileges`)}>Ouvrir ce réglage</button>
        </p>
      )}
    </div>
  );
}

/** `from` : la sous-équipe dont un administrateur peut retirer le projet. */
function RepoRow({ repo, from }: { repo: TeamRepo; from?: { org: string; sub: string } }) {
  const [busy, setBusy] = useState(false);
  const small = "px-1.5 text-[11px] text-dim opacity-0 hover:text-fg group-hover:opacity-100 focus:opacity-100";
  const go = () => { setBusy(true); void openTeamProject(repo).finally(() => setBusy(false)); };
  return (
    <div className="group flex items-center gap-2 rounded hover:bg-raise">
      <button disabled={busy} onClick={go} className="min-w-0 flex-1 px-2 py-1.5 text-left" title={repo.local_path ? t("Ouvrir (copie sur cet ordinateur : {path})", { path: repo.local_path }) : "Télécharger ce projet sur cet ordinateur, puis l'ouvrir"}>
        <span className="font-medium" data-no-i18n>{repo.name}</span>
        {!repo.can_write && <span className="ml-2 rounded bg-line px-1 text-[10px] text-dim" title="Vous pouvez l'ouvrir, le lire et produire le PDF, mais pas le modifier">lecture seule</span>}
        {repo.description && <span className="ml-2 text-[11px] text-dim" data-no-i18n>{repo.description}</span>}
        {repo.pushed_at && <span className="ml-2 text-[10px] text-dim">{timeAgo(repo.pushed_at)}</span>}
      </button>
      {repo.can_admin && <button className={small} title="Changer le nom du projet sur GitHub, et celui de votre copie" onClick={() => void renameTeamProject(repo)}>Renommer</button>}
      {repo.local_path && <button className={small} title="Le range ailleurs sur l'ordinateur ; rien ne change sur GitHub" onClick={() => void moveProject(repo.local_path!)}>Déplacer</button>}
      {from && <button className={small} title="Le projet reste dans l'équipe" onClick={() => void takeProject(from.org, from.sub, repo.full_name)}>Retirer</button>}
      <Btn kind={repo.local_path ? "plain" : "primary"} disabled={busy} onClick={go}>{busy ? "Téléchargement…" : repo.local_path ? "Ouvrir" : "Télécharger"}</Btn>
    </div>
  );
}

// ───────────── discussions ─────────────

const openTopic = (space: Space, n: number) => useStore.setState({ modal: { type: "discussion", org: space.org, sub: space.sub, number: n } });

/** Discussions de l'espace : en cours d'abord (les plus récentes en haut), les closes repliées. */
export function Discussions({ space }: { space: SpaceView }) {
  const seen = useStore((s) => s.seenTopics);
  const outbox = useStore((s) => s.outbox);
  const [writing, setWriting] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const topics = useMemo(() => applyTopics(space.topics, outbox, space.org, space.sub), [space.topics, outbox, space.org, space.sub]);
  const waiting = useMemo(() => pendingTopics(outbox, space.org, space.sub), [outbox, space.org, space.sub]);
  const open = topics.filter((x) => x.open);
  const closed = topics.filter((x) => !x.open);
  const shown = showAll ? open : open.slice(0, 8);
  const create = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    const topic = await startTopic(space.org, space.sub, title.trim(), body.trim());
    setBusy(false);
    if (!topic) return;
    setTitle(""); setBody(""); setWriting(false);
    if (topic !== "queued") openTopic(space, topic.number);
  };
  return (
    <div>
      <div className="mb-1 flex items-center gap-2 text-[12px] font-medium">
        <span>{space.sub ? "💬 Discussions de la sous-équipe" : "💬 Discussions de l'équipe"}</span>
        {!writing && <button className="ml-auto text-[11px] text-dim hover:text-fg disabled:opacity-50" onClick={() => setWriting(true)}>+ Nouvelle discussion</button>}
      </div>
      {space.topics_error && <div className="mb-1 text-[11px] text-warn" data-no-i18n>{t(space.topics_error)}</div>}
      {waiting.map((x) => (
        <div key={x.id} className="flex w-full flex-wrap items-center gap-x-2 rounded px-1 py-1 text-[12px]">
          <span className="h-2 w-2 shrink-0" />
          <span className="min-w-0 flex-1 truncate italic" data-no-i18n>{x.op.title}</span>
          <PendingBadge id={x.id} error={x.error ?? null} />
        </div>
      ))}
      {!space.topics.length && !waiting.length && !space.topics_error && !writing && (
        <div className="text-[12px] text-dim">{space.sub ? "Aucune discussion. Posez une question ou partagez une info : seuls les membres de la sous-équipe la verront." : "Aucune discussion. Posez une question ou partagez une info : seuls les membres de l'équipe la verront."}</div>
      )}
      {shown.map((x) => <TopicRow key={x.number} topic={x} unread={isUnread(seen, space.org, space.sub, x)} onOpen={() => openTopic(space, x.number)} />)}
      {open.length > shown.length && <button className="mt-1 text-[11px] text-dim hover:text-fg" onClick={() => setShowAll(true)}>{t("Voir les {n} autres", { n: open.length - shown.length })}</button>}
      {closed.length > 0 && (
        <button className="mt-1 block text-[11px] text-dim hover:text-fg" onClick={() => setShowClosed(!showClosed)}>
          {showClosed ? "▾" : "▸"} {t("{n} discussion(s) close(s)", { n: closed.length })}
        </button>
      )}
      {showClosed && closed.map((x) => <TopicRow key={x.number} topic={x} unread={isUnread(seen, space.org, space.sub, x)} onOpen={() => openTopic(space, x.number)} />)}
      {writing && (
        <form className="mt-2 space-y-1" onSubmit={(e) => { e.preventDefault(); void create(); }}>
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder={t("Sujet (ex. : qui relit le chapitre 3 ?)")} className="w-full px-2 py-1 text-[12px]" aria-label="Sujet de la discussion" />
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={20000} placeholder={t("Message (facultatif)")} className="w-full resize-y px-2 py-1 text-[12px]" aria-label="Message" />
          <div className="flex justify-end gap-2">
            <Btn type="button" kind="ghost" onClick={() => setWriting(false)}>Annuler</Btn>
            <Btn type="submit" kind="primary" disabled={!title.trim() || busy}>{busy ? "Envoi…" : "Lancer la discussion"}</Btn>
          </div>
        </form>
      )}
    </div>
  );
}

function TopicRow({ topic, unread, onOpen }: { topic: ShownTopic; unread: boolean; onOpen: () => void }) {
  const prefs = useStore((s) => s.settings.prefs);
  return (
    <button onClick={onOpen} className={cx("flex w-full items-center gap-2 rounded px-1 py-1 text-left text-[12px] hover:bg-raise", !topic.open && "opacity-60")}>
      <span className={cx("h-2 w-2 shrink-0 rounded-full", unread ? "bg-acc" : "bg-transparent")} aria-label={unread ? t("non lu") : undefined} />
      <span className={cx("min-w-0 flex-1 truncate", unread && "font-semibold")} data-no-i18n>{topic.title}</span>
      <span className="shrink-0 text-[10px] text-dim" data-no-i18n>
        {personName(prefs, `@${topic.author}`, null, topic.author)} · {topic.replies > 0 ? t("{n} réponse(s)", { n: topic.replies }) : t("aucune réponse")} · {timeAgo(topic.updated)}{topic.pendingOpen && ` · ${topic.open ? t("⏳ réouverture en attente") : t("⏳ clôture en attente")}`}
      </span>
    </button>
  );
}

// ───────────── rappels ─────────────

const DUE_STYLE: Record<DueState, string> = { late: "bg-bad/20 text-bad", today: "bg-warn/20 text-warn", tomorrow: "bg-acc/15 text-acc", later: "bg-line text-dim", none: "" };

function dueLabel(state: DueState, due: string): string {
  if (state === "late") return t("en retard · {date}", { date: shortDate(due, currentLang()) });
  if (state === "today") return t("aujourd'hui");
  if (state === "tomorrow") return t("demain");
  return shortDate(due, currentLang());
}

/** Rappels internes à l'espace : visibles seulement par ses membres (dépôt privé de l'équipe ou de la sous-équipe). */
export function Reminders({ space }: { space: SpaceView }) {
  const online = useStore((s) => s.online);
  const outbox = useStore((s) => s.outbox);
  const me = useStore((s) => s.user?.login ?? "");
  const [text, setText] = useState("");
  const [due, setDue] = useState("");
  const [project, setProject] = useState("");
  const [busy, setBusy] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const today = todayIso();
  // Ce qui attend dans la boîte d'envoi (écrit hors ligne) est déjà visible, marqué « ⏳ en attente d'envoi ».
  const shown = useMemo(() => applyReminders(space.reminders, outbox, space.org, space.sub, me), [space.reminders, outbox, space.org, space.sub, me]);
  const open = shown.filter((r) => !r.done_by);
  const done = shown.filter((r) => r.done_by);
  const add = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    const ok = await changeReminder(space.org, space.sub, { kind: "add", text: text.trim(), due: due || null, project: project || null });
    setBusy(false);
    if (ok) { setText(""); setDue(""); setProject(""); }
  };
  return (
    <div>
      <div className="mb-1 text-[12px] font-medium">{space.sub ? "📌 Rappels de la sous-équipe" : "📌 Rappels de l'équipe"}</div>
      {space.reminders_error && <div className="mb-1 text-[11px] text-warn" data-no-i18n>{t(space.reminders_error)}</div>}
      {open.length === 0 && !space.reminders_error && (
        <div className="text-[12px] text-dim">{space.sub ? "Aucun rappel. Ajoutez une échéance ou une chose à ne pas oublier : seuls les membres de la sous-équipe la verront." : "Aucun rappel. Ajoutez une échéance ou une chose à ne pas oublier : seuls les membres de l'équipe la verront."}</div>
      )}
      {open.map((r) => <ReminderRow key={r.id} space={space} r={r} today={today} />)}
      {done.length > 0 && (
        <button className="mt-1 text-[11px] text-dim hover:text-fg" onClick={() => setShowDone(!showDone)}>
          {showDone ? "▾" : "▸"} {t("{n} rappel(s) fait(s)", { n: done.length })}
        </button>
      )}
      {showDone && done.map((r) => <ReminderRow key={r.id} space={space} r={r} today={today} />)}
      <form className="mt-2 flex flex-wrap items-center gap-1" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder={t("Nouveau rappel (ex. : rendre le chapitre 2)")} className="min-w-[180px] flex-1 px-2 py-1 text-[12px]" aria-label="Nouveau rappel" />
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="px-1 py-1 text-[12px]" aria-label="Échéance (facultatif)" title="Échéance (facultatif)" />
        {space.repos.length > 0 && (
          <select value={project} onChange={(e) => setProject(e.target.value)} className="max-w-[150px] px-1 py-1 text-[12px]" aria-label="Projet concerné (facultatif)">
            <option value="">Tous les projets</option>
            {space.repos.map((r) => <option key={r.name} value={r.name} data-no-i18n>{r.name}</option>)}
          </select>
        )}
        <Btn type="submit" kind="primary" disabled={!text.trim() || busy}>{busy ? "Ajout…" : "Ajouter"}</Btn>
      </form>
      {!online && <div className="mt-1 text-[11px] text-dim">Hors ligne : vous pouvez quand même ajouter, cocher ou écrire. C'est gardé sur l'ordinateur et partira vers l'équipe au retour d'internet.</div>}
    </div>
  );
}

function ReminderRow({ space, r, today }: { space: SpaceView; r: ShownReminder; today: string }) {
  const prefs = useStore((s) => s.settings.prefs);
  const [busy, setBusy] = useState(false);
  const isDone = !!r.done_by;
  const state = dueState(r.due, today);
  const run = async (f: () => Promise<boolean>) => { setBusy(true); await f(); setBusy(false); };
  const nick = (login: string) => personName(prefs, `@${login}`, null, login);
  const p = r.pending;
  // Rappel pas encore envoyé (ajout ou suppression en attente) : seul « Annuler » a un sens.
  const frozen = p?.what === "add" || p?.what === "delete";
  return (
    <div className={cx("group flex items-start gap-2 rounded px-1 py-1 hover:bg-raise", isDone && "opacity-60", p?.what === "delete" && "opacity-50")}>
      <input type="checkbox" className="mt-0.5" checked={isDone} disabled={busy || frozen} aria-label={isDone ? "Marquer comme à faire" : "Marquer comme fait"}
        onChange={(e) => void run(() => changeReminder(space.org, space.sub, { kind: "set_done", id: r.id, done: e.target.checked }))} />
      <div className="min-w-0 flex-1 text-[12px]">
        <span className={cx("break-words [overflow-wrap:anywhere]", (isDone || p?.what === "delete") && "line-through")} data-no-i18n>{r.text}</span>
        {r.due && !isDone && <span className={cx("ml-2 whitespace-nowrap rounded px-1 text-[10px]", DUE_STYLE[state])}>{dueLabel(state, r.due)}</span>}
        {r.project && <span className="ml-2 rounded bg-line px-1 text-[10px] text-dim" data-no-i18n>{r.project}</span>}
        {p && <PendingBadge id={p.id} error={p.error} label={p.what === "delete" ? "⏳ suppression en attente" : undefined} />}
        <div className="text-[10px] text-dim" data-no-i18n>
          {isDone ? t("fait par {who}", { who: nick(r.done_by!) }) : t("ajouté par {who}", { who: nick(r.author) })}
        </div>
      </div>
      {!frozen && (
        <button className="px-1 text-dim opacity-0 hover:text-bad group-hover:opacity-100 focus:opacity-100 disabled:opacity-30" disabled={busy} title={space.sub ? "Supprimer ce rappel pour toute la sous-équipe" : "Supprimer ce rappel pour toute l'équipe"} aria-label="Supprimer ce rappel"
          onClick={() => void run(() => changeReminder(space.org, space.sub, { kind: "delete", id: r.id }))}>✕</button>
      )}
    </div>
  );
}
