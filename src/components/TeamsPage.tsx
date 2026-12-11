// Page « Équipes » : à gauche, l'organigramme de l'organisation (équipe, sous-équipes, sous-équipes contenues), à droite
// le contenu de ce qu'on a choisi. Toutes les sous-équipes visibles sont nommées ; celles où l'on ne peut pas entrer
// portent un cadenas. Avec plusieurs organisations, chacune a sa carte en haut et son propre organigramme.
import { useEffect, useMemo, useState } from "react";
import type { People, Person, SubTeam, Team } from "../api";
import { closePages, loadPeople, loadTeams, openExternal, openTeams, readSubteam } from "../actions";
import { t } from "../i18n";
import { teamSpaces, unreadCount } from "../lib/discussions";
import { buildTeamTree, canEnter, childrenOf, filterTree, isInvolved, pathTo, resolveSelection, teamColor, teamInitials, type TreeNode } from "../lib/team-tree";
import { useStore } from "../store";
import { CREATE_TEAM_URL, countProjects, countTeams, Discussions, NoTeam, OutboxLine, Privacy, Projects, Reminders, teamUnread } from "./TeamSection";
import { AdminBar, Members } from "./TeamAdmin";
import { TeamTemplates } from "./TeamTemplates";
import { Avatar, Btn, Seg, cx } from "./ui";

const NO_PEOPLE: People = { everyone: [], subteams: {}, admins: [], invited: [] };
/** À partir de ce nombre de sous-équipes, une case de recherche apparaît. */
const SEARCH_FROM = 8;

export function TeamsPage() {
  const user = useStore((s) => s.user);
  const data = useStore((s) => s.teams);
  const online = useStore((s) => s.online);
  const want = useStore((s) => s.teamsPage);
  const hasProject = useStore((s) => s.panes.length > 0);
  const [busy, setBusy] = useState(false);
  const sel = useMemo(() => resolveSelection(data?.teams ?? [], want), [data, want]);
  const org = sel?.team.login ?? null;
  useEffect(() => { if (user) void loadTeams(true); }, [user, online]);
  useEffect(() => { if (org) void loadPeople(org); }, [org, online]);
  const refresh = () => { setBusy(true); void loadTeams(true).then(() => (org ? loadPeople(org, true) : undefined)).finally(() => setBusy(false)); };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="teams-page">
      <header className="flex flex-wrap items-center gap-2 border-b border-line bg-pane px-4 py-2.5">
        <h1 className="text-[16px] font-semibold">Équipes</h1>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {user && <Btn kind="ghost" onClick={() => void openExternal(CREATE_TEAM_URL)} title="Une équipe est une « organisation » GitHub, gratuite">+ Créer une équipe…</Btn>}
          {user && <Btn disabled={busy || !online} title="Relire les équipes, leurs projets, leurs rappels et leurs discussions sur GitHub" onClick={refresh}>{busy ? "Actualisation…" : "↻ Actualiser"}</Btn>}
          <Btn kind="primary" onClick={closePages}>{hasProject ? "← Revenir au projet" : "← Accueil"}</Btn>
        </div>
      </header>
      {data?.error && sel && (
        <div className="border-b border-warn/40 bg-warn/10 px-4 py-1.5 text-[12px] text-warn">
          {online ? "Impossible de relire les équipes sur GitHub : voici la dernière liste connue." : "Hors ligne : voici la dernière liste connue des équipes."}
        </div>
      )}
      {!user ? <NotSignedIn /> : !data ? <div className="p-8 text-dim">Lecture des équipes…</div> : !sel ? <div className="mx-auto w-full max-w-2xl p-8"><NoTeam error={data.error} /></div> : (
        <>
          {data.teams.length > 1 && <OrgSwitcher teams={data.teams} current={sel.team} />}
          <div className="flex min-h-0 flex-1 flex-col overflow-auto min-[900px]:flex-row min-[900px]:overflow-hidden">
            <Chart key={sel.team.login} team={sel.team} sub={sel.sub} />
            <Detail key={`${sel.team.login}/${sel.sub?.slug ?? ""}`} team={sel.team} sub={sel.sub} />
          </div>
        </>
      )}
    </div>
  );
}

function NotSignedIn() {
  return (
    <div className="mx-auto mt-16 max-w-md space-y-3 p-6 text-center">
      <p className="text-[15px] font-medium">Connectez-vous à GitHub pour voir vos équipes.</p>
      <Btn kind="primary" className="px-4 py-2" onClick={() => useStore.setState({ modal: { type: "login" } })}>Se connecter à GitHub</Btn>
    </div>
  );
}

const Unread = ({ n }: { n: number }) => (n > 0 ? <span className="shrink-0 rounded-full bg-acc px-1.5 text-[10px] font-medium text-[var(--on-acc)]" title={t("{n} discussion(s) non lue(s)", { n })}>{n}</span> : null);

/** Une carte par organisation : on passe de l'une à l'autre en un clic, rien n'est mélangé. */
function OrgSwitcher({ teams, current }: { teams: Team[]; current: Team }) {
  const seen = useStore((s) => s.seenTopics);
  return (
    <div className="flex shrink-0 gap-2 overflow-x-auto border-b border-line bg-pane/50 px-4 py-2" role="tablist" aria-label="Vos organisations">
      {teams.map((tm) => (
        <button key={tm.login} role="tab" aria-selected={tm === current} onClick={() => openTeams(tm.login)}
          className={cx("flex shrink-0 items-center gap-2.5 rounded-lg border px-3 py-1.5 text-left", tm === current ? "border-acc bg-acc/10" : "border-line bg-pane hover:bg-raise")}>
          <Avatar size={28} src={tm.avatar_url} name={tm.login} />
          <span>
            <span className={cx("block text-[13px] font-medium", tm === current && "text-acc")} data-no-i18n>{tm.login}</span>
            <span className="block text-[11px] text-dim" data-no-i18n>{countTeams(tm.subteams.length)} · {countProjects(tm.repos.length)}</span>
          </span>
          <Unread n={teamUnread(seen, tm)} />
        </button>
      ))}
    </div>
  );
}

/** Pastille carrée et colorée d'une sous-équipe (grise quand on ne peut pas y entrer). */
function TeamBadge({ team, size = 32 }: { team: SubTeam; size?: number }) {
  const open = canEnter(team);
  const c = `var(--team-${teamColor(team.slug)})`;
  return (
    <span aria-hidden data-no-i18n className={cx("grid shrink-0 place-items-center rounded-lg font-semibold", !open && "bg-line text-dim")}
      style={{ width: size, height: size, fontSize: size * 0.4, ...(open ? { color: c, background: `color-mix(in srgb, ${c} 20%, transparent)` } : {}) }}>
      {teamInitials(team.name)}
    </span>
  );
}

/** Portraits qui se chevauchent, les premiers seulement, puis « +3 ». */
function Faces({ people, max = 4 }: { people: Person[] | undefined; max?: number }) {
  if (!people?.length) return null;
  return (
    <span className="isolate flex items-center" title={people.map((p) => p.login).join(", ")} data-no-i18n>
      {people.slice(0, max).map((p, i) => (
        <span key={p.login} className={cx("relative rounded-full ring-2 ring-[var(--pane)]", i > 0 && "-ml-1")} style={{ zIndex: max - i }}><Avatar size={18} src={p.avatar_url} name={p.login} /></span>
      ))}
      {people.length > max && <span className="ml-1 text-[10px] text-dim">+{people.length - max}</span>}
    </span>
  );
}

// ───────────── organigramme ─────────────

function Chart({ team, sub }: { team: Team; sub: SubTeam | null }) {
  const people = useStore((s) => s.teamPeople[team.login.toLowerCase()]) ?? NO_PEOPLE;
  const seen = useStore((s) => s.seenTopics);
  const [text, setText] = useState("");
  const [who, setWho] = useState<"all" | "mine">("all");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const spaces = useMemo(() => teamSpaces(team), [team]);
  const tree = useMemo(() => buildTeamTree(team.subteams), [team.subteams]);
  const shown = useMemo(() => filterTree(tree, { text, mine: who === "mine" }), [tree, text, who]);
  const others = team.subteams.some((s) => !isInvolved(s));
  const unread = (slug: string | null) => { const s = spaces.find((x) => x.sub === slug); return s ? unreadCount(seen, s) : 0; };
  const toggle = (slug: string) => setClosed((c) => { const n = new Set(c); if (!n.delete(slug)) n.add(slug); return n; });
  const filtering = !!text.trim() || who === "mine";

  const branch = (nodes: TreeNode[]) => (
    <ul className="team-branch">
      {nodes.map((n) => {
        const folded = !filtering && closed.has(n.team.slug);
        return (
          <li key={n.team.slug}>
            <div className="flex items-center gap-1">
              <TeamCard team={n.team} members={people.subteams[n.team.slug]} unread={isInvolved(n.team) ? unread(n.team.slug) : 0} selected={sub?.slug === n.team.slug} onOpen={() => openTeams(team.login, n.team.slug)} />
              {n.children.length > 0 && !filtering && (
                <button className="grid h-7 w-6 shrink-0 place-items-center rounded text-dim hover:bg-raise hover:text-fg" aria-expanded={!folded}
                  title={folded ? "Montrer ses sous-équipes" : "Replier ses sous-équipes"} aria-label={folded ? "Montrer ses sous-équipes" : "Replier ses sous-équipes"} onClick={() => toggle(n.team.slug)}>
                  {folded ? <span data-no-i18n className="text-[11px]">+{n.children.length}</span> : "▾"}
                </button>
              )}
            </div>
            {n.children.length > 0 && !folded && branch(n.children)}
          </li>
        );
      })}
    </ul>
  );

  return (
    <section aria-label="Organigramme de l'équipe" className="shrink-0 border-b border-line bg-pane/40 p-4 min-[900px]:w-[380px] min-[900px]:overflow-y-auto min-[900px]:border-b-0 min-[900px]:border-r min-[1300px]:w-[440px]">
      {(team.subteams.length >= SEARCH_FROM || others) && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {team.subteams.length >= SEARCH_FROM && <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Chercher une sous-équipe…")} aria-label="Chercher une sous-équipe" className="min-w-[140px] flex-1 px-2 py-1 text-[12px]" />}
          {others && <Seg value={who} onChange={setWho} options={[["all", "Toutes"], ["mine", "Les miennes"]]} />}
        </div>
      )}
      <button onClick={() => openTeams(team.login)} aria-current={!sub}
        className={cx("flex w-full items-center gap-3 rounded-xl border-2 p-3 text-left", !sub ? "border-acc bg-acc/10" : "border-line bg-pane hover:border-acc/50")}>
        <Avatar size={40} src={team.avatar_url} name={team.login} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold" data-no-i18n>{team.login}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-dim">
            <span>Toute l'équipe</span>
            <span data-no-i18n>· {countProjects(team.repos.length)}</span>
            <Faces people={people.everyone} max={5} />
          </span>
        </span>
        <Unread n={unread(null)} />
      </button>
      {shown.length > 0 ? branch(shown) : (
        <p className="mt-3 pl-2 text-[12px] text-dim">
          {team.subteams.length > 0 ? "Aucune sous-équipe ne correspond." : team.owner ? "Pas encore de sous-équipe. Créez-en une avec « + Nouvelle sous-équipe »." : "Pas encore de sous-équipe. Un administrateur de l'équipe peut en créer."}
        </p>
      )}
      <div className="mt-4 space-y-1 text-[11px] text-dim">
        {team.subteams.some((s) => !canEnter(s)) && <p>🔒 Vous voyez que la sous-équipe existe, mais GitHub ne vous laisse pas y entrer.</p>}
        {!team.all_subteams && <p>GitHub n'a pas donné la liste complète : seules vos sous-équipes sont affichées.</p>}
      </div>
    </section>
  );
}

function TeamCard({ team, members, unread, selected, onOpen }: { team: SubTeam; members: Person[] | undefined; unread: number; selected: boolean; onOpen: () => void }) {
  const open = canEnter(team);
  return (
    <button onClick={onOpen} aria-current={selected} title={open ? undefined : "Vous n'êtes pas membre de cette sous-équipe"}
      className={cx("flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left", selected ? "border-acc bg-acc/10" : open ? "border-line bg-pane hover:border-acc/50" : "border-dashed border-line bg-transparent hover:bg-raise/50")}>
      <TeamBadge team={team} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className={cx("truncate text-[13px] font-medium", !open && "text-dim")} data-no-i18n>{team.name}</span>
          {team.secret && <span className="shrink-0 rounded bg-line px-1 text-[10px] text-dim" title="Seuls ses membres et les administrateurs de l'équipe savent qu'elle existe">secrète</span>}
        </span>
        <span className="mt-0.5 flex h-[18px] items-center gap-2 text-[11px] text-dim">
          {isInvolved(team) && <span className="shrink-0" data-no-i18n>{countProjects(team.repos.length)}</span>}
          <Faces people={members} />
          {!members?.length && team.description && <span className="truncate" data-no-i18n>{team.description}</span>}
        </span>
      </span>
      <Unread n={unread} />
      {!open && <span className="shrink-0" role="img" aria-label="Fermée">🔒</span>}
    </button>
  );
}

// ───────────── contenu de l'équipe choisie ─────────────

const ACCESS_LABEL = { member: "Vous en êtes membre", inherited: "Accès par votre sous-équipe", owner: "Accès comme administrateur", none: "Fermée" } as const;

function Detail({ team, sub }: { team: Team; sub: SubTeam | null }) {
  const people = useStore((s) => s.teamPeople[team.login.toLowerCase()]) ?? NO_PEOPLE;
  const online = useStore((s) => s.online);
  const [reading, setReading] = useState(false);
  const tree = useMemo(() => buildTeamTree(team.subteams), [team.subteams]);
  const path = sub ? pathTo(team.subteams, sub.slug) : [];
  const kids = childrenOf(tree, sub?.slug ?? null);
  const space = teamSpaces(team).find((s) => s.sub === (sub?.slug ?? null));
  const page = sub?.html_url ?? `https://github.com/${team.login}`;
  // Administrateur qui n'est pas membre : le contenu est lu au moment où il ouvre la sous-équipe.
  const onDemand = sub?.access === "owner" ? sub.slug : null;
  useEffect(() => {
    if (!onDemand || !online) return;
    let alive = true;
    setReading(true);
    void readSubteam(team.login, onDemand).finally(() => { if (alive) setReading(false); });
    return () => { alive = false; };
  }, [team.login, onDemand, online]);

  return (
    <section className="min-w-0 flex-1 p-5 min-[900px]:overflow-y-auto" aria-label={sub?.name ?? team.login}>
      <div className="mx-auto max-w-3xl space-y-5">
        {sub && (
          <nav className="flex flex-wrap items-center gap-1 text-[12px] text-dim" aria-label="Chemin">
            <button className="hover:text-acc hover:underline" onClick={() => openTeams(team.login)} data-no-i18n>{team.login}</button>
            {path.slice(0, -1).map((p) => (
              <span key={p.slug} className="flex items-center gap-1"><span aria-hidden>›</span><button className="hover:text-acc hover:underline" onClick={() => openTeams(team.login, p.slug)} data-no-i18n>{p.name}</button></span>
            ))}
            <span aria-hidden>›</span><span className="text-fg" data-no-i18n>{sub.name}</span>
          </nav>
        )}
        <div className="flex items-start gap-4">
          {sub ? <TeamBadge team={sub} size={52} /> : <Avatar size={52} src={team.avatar_url} name={team.login} />}
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-[20px] font-semibold leading-tight" data-no-i18n>{sub?.name ?? team.login}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-dim">
              {sub ? <span className={cx("rounded px-1.5 py-0.5 text-[11px]", canEnter(sub) ? "bg-acc/15 text-acc" : "bg-line")}>{ACCESS_LABEL[sub.access]}</span>
                : <span className="rounded bg-acc/15 px-1.5 py-0.5 text-[11px] text-acc">{team.owner ? "Vous êtes administrateur" : "Toute l'équipe"}</span>}
              {sub?.description && <span data-no-i18n>{sub.description}</span>}
              {reading && <span>Lecture…</span>}
            </div>
          </div>
          <button className="shrink-0 text-[12px] text-dim hover:text-fg" title="Ouvrir la page de l'équipe sur GitHub (membres, sous-équipes, réglages)" onClick={() => void openExternal(page)}>Voir sur GitHub ↗</button>
        </div>
        {sub && !canEnter(sub) && (
          <div className="rounded-lg border border-line bg-pane p-4 text-[13px]" data-testid="team-locked">
            <p className="font-medium">🔒 Vous n'êtes pas membre de cette sous-équipe.</p>
            <p className="mt-1 text-dim">GitHub montre qu'elle existe, mais garde ses projets, ses rappels et ses discussions pour ses membres. Demandez à la rejoindre sur GitHub, ou à un administrateur de l'équipe.</p>
            {sub.html_url && <Btn className="mt-3" kind="primary" onClick={() => void openExternal(sub.html_url!)}>Demander à la rejoindre sur GitHub ↗</Btn>}
          </div>
        )}
        {!sub && <OutboxLine org={team.login} />}
        <AdminBar team={team} sub={sub} />
        <Members key={sub?.slug ?? ""} team={team} sub={sub} people={people} />
        {sub && kids.length > 0 && <Kids team={team} kids={kids} />}
        {space && (
          <>
            <Card><Projects team={team} space={space} /></Card>
            <Card><TeamTemplates key={sub?.slug ?? ""} org={team.login} sub={sub?.slug ?? null} owner={team.owner} /></Card>
            <Card><Reminders space={space} /></Card>
            <Card><Discussions space={space} /></Card>
            {sub && <Privacy team={team} label={sub.name} />}
          </>
        )}
      </div>
    </section>
  );
}

const Card = ({ children }: { children: React.ReactNode }) => <div className="rounded-lg border border-line bg-pane p-4">{children}</div>;

function Kids({ team, kids }: { team: Team; kids: SubTeam[] }) {
  return (
    <div>
      <div className="mb-1.5 text-[12px] font-medium">Contient</div>
      <div className="flex flex-wrap gap-2">
        {kids.map((k) => (
          <button key={k.slug} onClick={() => openTeams(team.login, k.slug)} className={cx("flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] hover:border-acc/50", canEnter(k) ? "border-line bg-pane" : "border-dashed border-line text-dim")}>
            <TeamBadge team={k} size={22} /><span data-no-i18n>{k.name}</span>{!canEnter(k) && <span role="img" aria-label="Fermée">🔒</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
