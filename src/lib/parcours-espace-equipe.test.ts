// Espace « Équipe », côté interface : liste des équipes (hors ligne aussi), projet ouvert ou téléchargé en un clic,
// projet créé dans l'équipe, rappels internes et leurs annonces dans la cloche. Faux moteur : src/lib/fake-api.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type Reminder, type SubTeam, type Team, type TeamRepo, type TeamsOut, type Topic } from "../api";
import { changeReminder, loadTeams, markTopicSeen, openTeamProject, publishToTeam, replyTopic, setTopicOpen, startTopic, topicMessages } from "../actions";
import { topicKey } from "./discussions";
import { pollNotifications } from "../notifications";
import { useStore } from "../store";
import { addDays, todayIso } from "./team";
import { installFakeApi, sleep, until } from "./fake-api";

const initialSettings = useStore.getState().settings;
const user = { login: "camille", id: 42, name: "Camille", avatar_url: "", noreply_email: "42+camille@users.noreply.github.com" };
const toasts = () => useStore.getState().toasts.map((t) => `${t.kind}: ${t.text}`);

const repo = (name: string, extra: Partial<TeamRepo> = {}): TeamRepo => ({
  name, full_name: `labo/${name}`, private: true, html_url: `https://github.com/labo/${name}`, clone_url: `https://github.com/labo/${name}.git`,
  description: null, pushed_at: "2026-12-01T10:00:00Z", can_write: true, can_admin: false, local_path: null, ...extra,
});
const rem = (id: string, due: string | null, extra: Partial<Reminder> = {}): Reminder => ({
  id, text: `Rappel ${id}`, due, project: null, author: "malik", created: "2026-12-01T08:00:00Z", done_by: null, done_at: null, ...extra,
});
const team = (extra: Partial<Team> = {}): Team => ({ login: "labo", avatar_url: "", repos: [repo("memoire")], reminders: [], reminders_error: null, topics: [], topics_error: null, subteams: [], all_subteams: true, owner: false, everyone_sees_all: null, ...extra });
const out = (teams: Team[], extra: Partial<TeamsOut> = {}): TeamsOut => ({ teams, fetched_at: "2026-12-07T09:00:00Z", error: null, ...extra });

beforeEach(() => {
  installFakeApi({ "main.typ": "= Labo\n" });
  vi.mocked(api.gitIncoming).mockResolvedValue([] as never);
  vi.mocked(api.githubReceivedInvitations).mockResolvedValue([] as never);
  useStore.setState({ panes: [], focus: 0, projects: {}, modal: null, toasts: [], notices: [], online: true, user, teams: null, outbox: [], settings: { ...initialSettings } });
});
afterEach(async () => {
  await sleep(20);
  vi.restoreAllMocks();
  useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], notices: [], user: null, teams: null, outbox: [], settings: initialSettings });
});

describe("liste des équipes", () => {
  it("affiche d'abord la dernière liste connue (instantané), puis la liste à jour de GitHub", async () => {
    const order: boolean[] = [];
    vi.mocked(api.teamList).mockImplementation(async (refresh: boolean) => {
      order.push(refresh);
      return refresh ? out([team({ repos: [repo("memoire"), repo("nouveau")] })]) : out([team()], { fetched_at: "2026-12-01T00:00:00Z" });
    });
    await loadTeams(true);
    expect(order).toEqual([false, true]);
    expect(useStore.getState().teams!.teams[0]!.repos.map((r) => r.name)).toEqual(["memoire", "nouveau"]);
    // Déjà en mémoire : on ne relit plus la copie locale, seulement GitHub.
    await loadTeams(true);
    expect(order).toEqual([false, true, true]);
  });

  it("hors ligne : la dernière liste connue, sans rien demander à GitHub", async () => {
    useStore.setState({ online: false });
    vi.mocked(api.teamList).mockResolvedValue(out([team()]) as never);
    await loadTeams(true);
    expect(vi.mocked(api.teamList).mock.calls).toEqual([[false]]);
    expect(useStore.getState().teams!.teams).toHaveLength(1);
  });

  it("GitHub injoignable : on garde la liste connue et on dit pourquoi", async () => {
    vi.mocked(api.teamList).mockImplementation(async (refresh: boolean) => {
      if (refresh) throw new Error("Pas de connexion internet");
      return out([team()]);
    });
    await loadTeams(true);
    const st = useStore.getState().teams!;
    expect(st.teams.map((x) => x.login)).toEqual(["labo"]);
    expect(st.error).toBe("Pas de connexion internet");
  });

  it("deux demandes en même temps (accueil + cloche) ne font qu'une lecture", async () => {
    let calls = 0;
    vi.mocked(api.teamList).mockImplementation(async () => { calls++; await sleep(20); return out([team()]); });
    await Promise.all([loadTeams(true), loadTeams(true), loadTeams(true)]);
    expect(calls).toBe(2); // copie locale + GitHub, une seule fois
  });

  it("changement de compte pendant la lecture : la liste de l'ancien compte n'est pas affichée", async () => {
    vi.mocked(api.teamList).mockImplementation(async (refresh: boolean) => {
      if (refresh) { useStore.setState({ user: { ...user, login: "autre" } }); return out([team()]); }
      return null as never;
    });
    await loadTeams(true);
    expect(useStore.getState().teams).toBeNull();
  });

  it("sans compte GitHub : aucune équipe, aucune demande", async () => {
    useStore.setState({ user: null, teams: out([team()]) });
    await loadTeams(true);
    expect(useStore.getState().teams).toBeNull();
    expect(api.teamList).not.toHaveBeenCalled();
  });
});

describe("ouvrir un projet de l'équipe", () => {
  it("déjà sur l'ordinateur : il s'ouvre directement, sans téléchargement", async () => {
    await openTeamProject(repo("memoire", { local_path: "C:/Docs/Typhive/memoire" }));
    expect(vi.mocked(api.openProject).mock.calls[0]![0]).toBe("C:/Docs/Typhive/memoire");
    expect(api.teamClone).not.toHaveBeenCalled();
  });

  it("pas encore sur l'ordinateur : téléchargé en un clic puis ouvert, et noté comme présent", async () => {
    useStore.setState({ teams: out([team()]) });
    vi.mocked(api.teamList).mockResolvedValue(out([team()]) as never);
    vi.mocked(api.teamClone).mockImplementation(async () => { await sleep(10); return "C:/Docs/Typhive/memoire"; });
    const p = openTeamProject(repo("memoire"));
    await until(() => toasts().some((x) => x.includes("Téléchargement de « memoire »")), "message d'attente");
    await p;
    expect(vi.mocked(api.teamClone).mock.calls).toEqual([["https://github.com/labo/memoire.git", "memoire"]]);
    expect(vi.mocked(api.openProject).mock.calls[0]![0]).toBe("C:/Docs/Typhive/memoire");
    expect(toasts().some((x) => x.includes("Téléchargement"))).toBe(false);
    await until(() => useStore.getState().teams!.teams[0]!.repos[0]!.local_path === "C:/Docs/Typhive/memoire", "projet noté comme présent");
  });

  it("téléchargement impossible : message clair, rien n'est ouvert", async () => {
    vi.mocked(api.teamClone).mockRejectedValue(new Error("Introuvable, ou vous n'avez pas accès à ce dépôt.") as never);
    await openTeamProject(repo("memoire"));
    expect(api.openProject).not.toHaveBeenCalled();
    expect(toasts()).toEqual(["error: Introuvable, ou vous n'avez pas accès à ce dépôt."]);
  });

  it("hors ligne : on explique, sans essayer de télécharger", async () => {
    useStore.setState({ online: false });
    await openTeamProject(repo("memoire"));
    expect(api.teamClone).not.toHaveBeenCalled();
    expect(toasts()[0]).toMatch(/^info: Vous êtes hors ligne/);
  });
});

describe("créer un projet dans l'équipe", () => {
  it("le projet est envoyé dans l'équipe, en privé, sous un nom accepté par GitHub", async () => {
    vi.mocked(api.githubPublish).mockResolvedValue({ repo: { name: "x", full_name: "labo/x", private: true, html_url: "", clone_url: "", description: null }, pushed: true, note: null } as never);
    vi.mocked(api.teamList).mockResolvedValue(out([team()]) as never);
    expect(await publishToTeam("C:/Docs/Typhive/Mémoire final", "labo", "Mémoire final")).toBe(true);
    expect(vi.mocked(api.githubPublish).mock.calls).toEqual([["C:/Docs/Typhive/Mémoire final", "Memoire-final", true, "", "labo", null]]);
    expect(toasts()).toEqual(["success: Projet créé dans l'équipe « labo » : tous ses membres le voient."]);
  });

  it("échec : le projet reste sur l'ordinateur, le message le dit et propose de réessayer", async () => {
    vi.mocked(api.githubPublish).mockRejectedValue(new Error("GitHub refuse de créer un projet dans l'équipe « labo »") as never);
    expect(await publishToTeam("C:/p/rapport", "labo", "rapport")).toBe(false);
    const t = useStore.getState().toasts;
    expect(t).toHaveLength(1);
    expect(t[0]!.kind).toBe("error");
    expect(t[0]!.text).toBe("Le projet est bien créé sur votre ordinateur, mais pas encore dans l'équipe « labo ».");
    expect(t[0]!.details).toContain("GitHub refuse");
    expect(t[0]!.sticky).toBe(true);
    t[0]!.action!.run();
    expect(useStore.getState().modal).toEqual({ type: "publish", root: "C:/p/rapport", owner: "labo" });
  });
});

describe("rappels de l'équipe", () => {
  it("un rappel ajouté apparaît tout de suite dans l'équipe", async () => {
    useStore.setState({ teams: out([team(), team({ login: "asso" })]) });
    const after = [rem("r1", "2026-12-12")];
    vi.mocked(api.teamReminder).mockResolvedValue(after as never);
    const op = { kind: "add" as const, text: "Rendre le chapitre 2", due: "2026-12-12", project: "memoire" };
    expect(await changeReminder("Labo", null, op)).toBe(true);
    expect(vi.mocked(api.teamReminder).mock.calls).toEqual([["Labo", null, op]]);
    const teams = useStore.getState().teams!.teams;
    expect(teams[0]!.reminders).toEqual(after);
    expect(teams[1]!.reminders).toEqual([]);
  });

  it("refus (date invalide, réseau…) : message, la liste ne change pas", async () => {
    useStore.setState({ teams: out([team({ reminders: [rem("r1", null)] })]) });
    vi.mocked(api.teamReminder).mockRejectedValue(new Error("Date invalide : « 31/12 » (attendu : AAAA-MM-JJ).") as never);
    expect(await changeReminder("labo", null, { kind: "add", text: "x", due: "31/12", project: null })).toBe(false);
    expect(useStore.getState().teams!.teams[0]!.reminders.map((r) => r.id)).toEqual(["r1"]);
    expect(toasts()).toEqual(["error: Date invalide : « 31/12 » (attendu : AAAA-MM-JJ)."]);
  });

  it("hors ligne : la coche est gardée sur l'ordinateur (boîte d'envoi), sans rien demander à GitHub", async () => {
    useStore.setState({ online: false, teams: out([team({ reminders: [rem("r1", null)] })]) });
    expect(await changeReminder("labo", null, { kind: "set_done", id: "r1", done: true })).toBe(true);
    expect(api.teamReminder).not.toHaveBeenCalled();
    expect(useStore.getState().outbox.map((x) => x.op)).toEqual([{ kind: "reminder", op: { kind: "set_done", id: "r1", done: true } }]);
    expect(useStore.getState().teams!.teams[0]!.reminders[0]!.done_by).toBeNull(); // la liste de GitHub ne change pas
    expect(toasts()).toEqual(["info: Hors ligne : c'est gardé sur l'ordinateur et partira vers l'équipe au retour d'internet."]);
  });

  it("la cloche annonce une fois les rappels en retard, du jour et du lendemain, pas les autres", async () => {
    const today = todayIso();
    vi.mocked(api.teamList).mockResolvedValue(out([team({
      reminders: [
        rem("retard", addDays(today, -2)), rem("auj", today, { project: "memoire" }), rem("demain", addDays(today, 1)),
        rem("loin", addDays(today, 10)), rem("sans", null), rem("fait", today, { done_by: "bob", done_at: "2026-12-06T10:00:00Z" }),
      ],
    })]) as never);
    expect(await pollNotifications()).toBe(3);
    const n = useStore.getState().notices.filter((x) => x.kind === "reminder");
    expect(n.map((x) => x.reminderId).sort()).toEqual(["auj", "demain", "retard"]);
    const auj = n.find((x) => x.reminderId === "auj")!;
    expect(auj.title).toBe("📌 Équipe labo : Rappel auj");
    expect(auj.detail).toBe("Pour aujourd'hui.\nProjet « memoire »");
    expect(auj.org).toBe("labo");
    expect(n.find((x) => x.reminderId === "retard")!.detail).toMatch(/^En retard : c'était pour le /);
    expect(toasts().filter((x) => x.includes("📌")).length).toBe(3);
    expect(await pollNotifications()).toBe(0); // pas d'annonce en double
  });

  it("depuis la cloche, « C'est fait » coche le rappel pour toute l'équipe", async () => {
    const today = todayIso();
    useStore.setState({ teams: out([team({ reminders: [rem("auj", today)] })]) });
    vi.mocked(api.teamReminder).mockResolvedValue([rem("auj", today, { done_by: "camille", done_at: "2026-12-07T10:00:00Z" })] as never);
    expect(await changeReminder("labo", null, { kind: "set_done", id: "auj", done: true })).toBe(true);
    expect(vi.mocked(api.teamReminder).mock.calls[0]).toEqual(["labo", null, { kind: "set_done", id: "auj", done: true }]);
    expect(useStore.getState().teams!.teams[0]!.reminders[0]!.done_by).toBe("camille");
  });
});

// ───────────── sous-équipes et discussions ─────────────

const topic = (number: number, updated: string, extra: Partial<Topic> = {}): Topic => ({
  number, title: `Sujet ${number}`, body: "", author: "malik", created: "2026-12-01T08:00:00Z", updated, replies: 0, open: true, ...extra,
});
const redac = (extra: Partial<SubTeam> = {}): SubTeam => ({
  slug: "redaction", name: "Rédaction", description: null, parent: null, parent_slug: null, access: "member", secret: false, html_url: null, repos: ["labo/memoire"], reminders: [], reminders_error: null, topics: [], topics_error: null, ...extra,
});

describe("sous-équipes : rappels et projets", () => {
  beforeEach(() => useStore.setState({ seenTopics: {} }));

  it("un rappel de sous-équipe ne change que la sous-équipe", async () => {
    useStore.setState({ teams: out([team({ reminders: [rem("e1", null)], subteams: [redac(), redac({ slug: "figures", name: "Figures" })] })]) });
    const after = [rem("s1", "2026-12-12")];
    vi.mocked(api.teamReminder).mockResolvedValue(after as never);
    const op = { kind: "add" as const, text: "Relire", due: "2026-12-12", project: null };
    expect(await changeReminder("labo", "redaction", op)).toBe(true);
    expect(vi.mocked(api.teamReminder).mock.calls).toEqual([["labo", "redaction", op]]);
    const t = useStore.getState().teams!.teams[0]!;
    expect(t.reminders.map((r) => r.id)).toEqual(["e1"]);
    expect(t.subteams[0]!.reminders).toEqual(after);
    expect(t.subteams[1]!.reminders).toEqual([]);
  });

  it("un projet créé pour une sous-équipe lui est confié, et le message le dit", async () => {
    vi.mocked(api.githubPublish).mockResolvedValue({ repo: { name: "x", full_name: "labo/x", private: true, html_url: "", clone_url: "", description: null }, pushed: true, note: null } as never);
    vi.mocked(api.teamList).mockResolvedValue(out([team()]) as never);
    expect(await publishToTeam("C:/p/Thèse", "labo", "Thèse", "redaction")).toBe(true);
    expect(vi.mocked(api.githubPublish).mock.calls).toEqual([["C:/p/Thèse", "These", true, "", "labo", "redaction"]]);
    expect(toasts()).toEqual(["success: Projet créé dans la sous-équipe « redaction » de « labo »."]);
  });

  it("échec pour une sous-équipe : « Réessayer » rouvre la publication avec la même sous-équipe", async () => {
    vi.mocked(api.githubPublish).mockRejectedValue(new Error("refus") as never);
    expect(await publishToTeam("C:/p/x", "labo", "x", "redaction")).toBe(false);
    useStore.getState().toasts[0]!.action!.run();
    expect(useStore.getState().modal).toEqual({ type: "publish", root: "C:/p/x", owner: "labo", sub: "redaction" });
  });
});

describe("discussions", () => {
  beforeEach(() => useStore.setState({ seenTopics: {} }));

  it("lancer une discussion : elle apparaît tout de suite, déjà lue, dans le bon espace", async () => {
    useStore.setState({ teams: out([team({ subteams: [redac()] })]) });
    vi.mocked(api.teamTopicNew).mockResolvedValue(topic(7, "2026-12-07T10:00:00Z", { author: "camille" }) as never);
    const t = await startTopic("labo", "redaction", "Qui relit ?", "Le chapitre 3");
    expect(t).toMatchObject({ number: 7 });
    expect(vi.mocked(api.teamTopicNew).mock.calls).toEqual([["labo", "redaction", "Qui relit ?", "Le chapitre 3"]]);
    const st = useStore.getState();
    expect(st.teams!.teams[0]!.subteams[0]!.topics.map((x) => x.number)).toEqual([7]);
    expect(st.teams!.teams[0]!.topics).toEqual([]);
    expect(st.seenTopics[topicKey("labo", "redaction", 7)]).toBe("2026-12-07T10:00:00Z");
  });

  it("répondre : le sujet remonte avec son nombre de réponses, et sa propre réponse n'est pas annoncée", async () => {
    useStore.setState({ teams: out([team({ topics: [topic(2, "2026-12-06T10:00:00Z"), topic(1, "2026-12-05T10:00:00Z")] })]) });
    const message = { id: 99, author: "camille", body: "Moi !", created: "2026-12-07T11:00:00Z" };
    vi.mocked(api.teamReply).mockResolvedValue({ message, topic: topic(1, "2026-12-07T11:00:00Z", { replies: 1 }) } as never);
    expect(await replyTopic("labo", null, 1, "Moi !")).toEqual(message);
    expect(vi.mocked(api.teamReply).mock.calls).toEqual([["labo", null, 1, "Moi !"]]);
    const topics = useStore.getState().teams!.teams[0]!.topics;
    expect(topics.map((x) => [x.number, x.replies])).toEqual([[1, 1], [2, 0]]);
    expect(useStore.getState().seenTopics[topicKey("labo", null, 1)]).toBe("2026-12-07T11:00:00Z");
  });

  it("clore puis rouvrir une discussion", async () => {
    useStore.setState({ teams: out([team({ topics: [topic(1, "2026-12-05T10:00:00Z")] })]) });
    vi.mocked(api.teamTopicOpen).mockResolvedValue(topic(1, "2026-12-07T12:00:00Z", { open: false }) as never);
    expect(await setTopicOpen("labo", null, 1, false)).toBe(true);
    expect(vi.mocked(api.teamTopicOpen).mock.calls).toEqual([["labo", null, 1, false]]);
    expect(useStore.getState().teams!.teams[0]!.topics[0]!.open).toBe(false);
  });

  it("refus de GitHub : message clair, rien ne change", async () => {
    useStore.setState({ teams: out([team()]) });
    vi.mocked(api.teamTopicNew).mockRejectedValue(new Error("GitHub refuse de créer l'espace de la sous-équipe") as never);
    expect(await startTopic("labo", null, "x", "")).toBeNull();
    expect(useStore.getState().teams!.teams[0]!.topics).toEqual([]);
    expect(toasts()).toEqual(["error: GitHub refuse de créer l'espace de la sous-équipe"]);
  });

  it("hors ligne : on lit les réponses gardées sur l'ordinateur ; lancer ou répondre est gardé pour plus tard", async () => {
    useStore.setState({ online: false, teams: out([team()]) });
    vi.mocked(api.teamMessages).mockResolvedValue([] as never);
    await topicMessages("labo", "redaction", 3, true);
    expect(vi.mocked(api.teamMessages).mock.calls).toEqual([["labo", "redaction", 3, false]]);
    expect(await startTopic("labo", null, "x", "")).toBe("queued");
    expect(await replyTopic("labo", null, 1, "y")).toBe("queued");
    expect(await setTopicOpen("labo", null, 1, false)).toBe(true);
    expect(api.teamTopicNew).not.toHaveBeenCalled();
    expect(api.teamReply).not.toHaveBeenCalled();
    expect(api.teamTopicOpen).not.toHaveBeenCalled();
    expect(useStore.getState().outbox.map((x) => x.op.kind)).toEqual(["topic", "reply", "topic_open"]);
    expect(toasts()).toHaveLength(1); // le même message n'est pas répété à chaque envoi gardé
  });

  it("la cloche n'annonce pas les anciennes discussions, puis annonce une fois les nouveautés de chaque espace", async () => {
    vi.mocked(api.teamList).mockResolvedValue(out([team({ topics: [topic(1, "2026-12-01T10:00:00Z")], subteams: [redac({ topics: [topic(1, "2026-12-02T10:00:00Z")] })] })]) as never);
    await pollNotifications();
    expect(useStore.getState().notices.filter((x) => x.kind === "topic")).toEqual([]);
    vi.mocked(api.teamList).mockResolvedValue(out([team({
      topics: [topic(1, "2026-12-07T10:00:00Z", { replies: 2 })],
      subteams: [redac({ topics: [topic(2, "2026-12-07T09:00:00Z", { title: "Qui relit ?" }), topic(1, "2026-12-02T10:00:00Z")] })],
    })]) as never);
    expect(await pollNotifications()).toBe(2);
    const n = useStore.getState().notices.filter((x) => x.kind === "topic");
    expect(n.map((x) => [x.title, x.detail, x.sub, x.topic?.number])).toEqual([
      ["💬 Qui relit ?", "Équipe labo › Rédaction · nouvelle discussion", "redaction", 2],
      ["💬 Sujet 1", "Équipe labo · 2 réponse(s)", null, 1],
    ]);
    expect(await pollNotifications()).toBe(0); // pas d'annonce en double
  });

  it("une réponse lue n'est plus annoncée au tour suivant", async () => {
    vi.mocked(api.teamList).mockResolvedValue(out([team({ topics: [topic(1, "2026-12-01T10:00:00Z")] })]) as never);
    await pollNotifications();
    const fresh = topic(1, "2026-12-07T10:00:00Z", { replies: 1 });
    vi.mocked(api.teamList).mockResolvedValue(out([team({ topics: [fresh] })]) as never);
    markTopicSeen("labo", null, fresh);
    expect(await pollNotifications()).toBe(0);
  });
});
