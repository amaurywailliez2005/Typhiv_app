// Boîte d'envoi de l'équipe, de bout en bout : on écrit hors ligne (rappels, discussions, réponses), c'est gardé sur
// l'ordinateur (même après fermeture), visible tout de suite, puis envoyé dans l'ordre au retour d'internet.
// Faux GitHub : une petite équipe en mémoire qui répond comme les vraies commandes (rappels, sujets, réponses).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type Reminder, type ReminderOp, type Team, type TeamsOut, type Topic } from "../api";
import { cancelOutbox, changeReminder, loadTeams, replyTopic, retryOutbox, sendOutbox, setTopicOpen, startTopic } from "../actions";
import { useStore } from "../store";
import { installFakeApi, sleep } from "./fake-api";
import { topicKey } from "./discussions";

const KEY = "typhive-team-outbox:camille";

// Le stockage de l'ordinateur (celui de la fenêtre de Typhive) : Node récent en a un ; sinon on en installe un en mémoire.
beforeAll(() => {
  if (typeof globalThis.localStorage?.getItem === "function") return;
  const mem = new Map<string, string>();
  const fake: Storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
    key: () => null,
    length: 0,
  };
  Object.defineProperty(globalThis, "localStorage", { value: fake, configurable: true, writable: true });
});
const saved = () => localStorage.getItem(KEY);

const user = { login: "camille", id: 42, name: "Camille", avatar_url: "", noreply_email: "42+camille@users.noreply.github.com" };
const toasts = () => useStore.getState().toasts.map((t) => `${t.kind}: ${t.text}`);
const box = () => useStore.getState().outbox;

// ───────────── faux GitHub ─────────────

interface Gh { reminders: Reminder[]; topics: Topic[]; replies: Record<number, string[]>; down: boolean; refuse: string | null; calls: string[] }
let gh: Gh;
let next = 1;
const team = (): Team => ({ login: "labo", avatar_url: "", repos: [], reminders: gh.reminders.map((r) => ({ ...r })), reminders_error: null, topics: gh.topics.map((x) => ({ ...x })), topics_error: null, subteams: [], all_subteams: true, owner: false, everyone_sees_all: null });
const out = (): TeamsOut => ({ teams: [team()], fetched_at: "2026-12-08T09:00:00Z", error: null });
const now = () => new Date().toISOString();

function check(what: string) {
  gh.calls.push(what);
  if (gh.down) throw new Error("Erreur réseau : error sending request for url (https://api.github.com/repos/labo/typhive-equipe)");
  if (gh.refuse) throw new Error(gh.refuse);
}

function installGh() {
  gh = { reminders: [], topics: [], replies: {}, down: false, refuse: null, calls: [] };
  vi.mocked(api.teamList).mockImplementation((async () => out()) as never);
  vi.mocked(api.teamReminder).mockImplementation((async (_org: string, _sub: string | null, op: ReminderOp) => {
    check(`rappel:${op.kind}`);
    if (op.kind === "add") gh.reminders.push({ id: `r${next++}`, text: op.text, due: op.due, project: op.project, author: "camille", created: now(), done_by: null, done_at: null });
    else if (op.kind === "set_done") gh.reminders = gh.reminders.map((r) => (r.id === op.id ? { ...r, done_by: op.done ? "camille" : null, done_at: op.done ? now() : null } : r));
    else gh.reminders = gh.reminders.filter((r) => r.id !== op.id);
    return gh.reminders.map((r) => ({ ...r }));
  }) as never);
  vi.mocked(api.teamTopicNew).mockImplementation((async (_o: string, _s: string | null, title: string, body: string) => {
    check(`sujet:${title}`);
    const tp: Topic = { number: next++, title, body, author: "camille", created: now(), updated: now(), replies: 0, open: true };
    gh.topics.unshift(tp);
    return { ...tp };
  }) as never);
  vi.mocked(api.teamReply).mockImplementation((async (_o: string, _s: string | null, number: number, body: string) => {
    check(`réponse:${body}`);
    const tp = gh.topics.find((x) => x.number === number);
    if (!tp) throw new Error("Erreur GitHub : Introuvable, ou vous n'avez pas accès à ce dépôt.");
    (gh.replies[number] ??= []).push(body);
    tp.replies++; tp.updated = now();
    return { message: { id: next++, author: "camille", body, created: now() }, topic: { ...tp } };
  }) as never);
  vi.mocked(api.teamTopicOpen).mockImplementation((async (_o: string, _s: string | null, number: number, open: boolean) => {
    check(`ouvert:${number}:${open}`);
    const tp = gh.topics.find((x) => x.number === number)!;
    tp.open = open; tp.updated = now();
    return { ...tp };
  }) as never);
}

beforeEach(async () => {
  localStorage.removeItem(KEY);
  localStorage.removeItem("typhive-team-outbox:zoe");
  installFakeApi({ "main.typ": "= Labo\n" });
  installGh();
  useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], notices: [], online: true, user: null, teams: null, outbox: [], seenTopics: {} });
  await sendOutbox(); // oublie le compte du test précédent
  useStore.setState({ user });
});
afterEach(async () => {
  await sleep(10);
  vi.restoreAllMocks();
  useStore.setState({ toasts: [], user: null, teams: null, outbox: [], online: true });
});

/** Simule une fermeture puis réouverture de Typhive : la mémoire est vidée, seule la copie sur l'ordinateur reste. */
async function restart() {
  useStore.setState({ user: null, outbox: [], online: false });
  await sendOutbox();
  useStore.setState({ user });
  await sendOutbox(); // hors ligne : relit la boîte, n'envoie rien
}

describe("hors ligne, puis retour d'internet", () => {
  it("tout ce qui est écrit hors ligne part dans l'ordre au retour d'internet, puis la boîte est vide", async () => {
    gh.reminders = [{ id: "r0", text: "Ancien", due: null, project: null, author: "malik", created: "2026-12-01T08:00:00Z", done_by: null, done_at: null }];
    gh.topics = [{ number: 50, title: "Planning", body: "", author: "malik", created: "2026-12-01T08:00:00Z", updated: "2026-12-01T08:00:00Z", replies: 0, open: true }];
    await loadTeams(true);
    useStore.setState({ online: false });

    expect(await changeReminder("labo", null, { kind: "add", text: "Rendre le chapitre 2", due: "2026-12-12", project: null })).toBe(true);
    expect(await changeReminder("labo", null, { kind: "set_done", id: "r0", done: true })).toBe(true);
    expect(await startTopic("labo", null, "Qui relit ?", "Le chapitre 3")).toBe("queued");
    expect(await replyTopic("labo", null, 50, "D'accord pour lundi")).toBe("queued");
    expect(await setTopicOpen("labo", null, 50, false)).toBe(true);
    expect(gh.calls).toEqual([]);
    expect(box()).toHaveLength(5);
    expect(JSON.parse(saved()!)).toHaveLength(5); // gardé sur l'ordinateur

    useStore.setState({ online: true });
    expect(await sendOutbox()).toBe(5);
    expect(gh.calls).toEqual(["rappel:add", "rappel:set_done", "sujet:Qui relit ?", "réponse:D'accord pour lundi", "ouvert:50:false"]);
    expect(box()).toEqual([]);
    expect(saved()).toBeNull();
    const t = useStore.getState().teams!.teams[0]!;
    expect(t.reminders.map((r) => [r.text, r.done_by])).toEqual([["Ancien", "camille"], ["Rendre le chapitre 2", null]]);
    expect(t.topics.map((x) => [x.title, x.open, x.replies])).toEqual([["Planning", false, 1], ["Qui relit ?", true, 0]]);
    // Ses propres envois ne sont pas annoncés comme nouveautés.
    const mine = t.topics.find((x) => x.title === "Qui relit ?")!;
    expect(useStore.getState().seenTopics[topicKey("labo", null, mine.number)]).toBe(mine.updated);
    expect(toasts().at(-1)).toBe("success: 5 envoi(s) gardé(s) hors ligne sont partis vers l'équipe.");
  });

  it("la boîte survit à la fermeture de Typhive, puis part au retour d'internet", async () => {
    useStore.setState({ online: false });
    await changeReminder("labo", null, { kind: "add", text: "Ne pas oublier", due: null, project: null });
    await startTopic("labo", null, "Réunion", "");
    await restart();
    expect(box().map((x) => x.op.kind)).toEqual(["reminder", "topic"]);
    useStore.setState({ online: true });
    expect(await sendOutbox()).toBe(2);
    expect(gh.reminders.map((r) => r.text)).toEqual(["Ne pas oublier"]);
    expect(gh.topics.map((x) => x.title)).toEqual(["Réunion"]);
  });

  it("chaque compte a sa propre boîte : celle d'un autre compte n'est jamais envoyée", async () => {
    useStore.setState({ online: false });
    await changeReminder("labo", null, { kind: "add", text: "De Camille", due: null, project: null });
    useStore.setState({ user: { ...user, login: "zoe", id: 7 }, online: true });
    expect(await sendOutbox()).toBe(0);
    expect(box()).toEqual([]);
    expect(gh.calls).toEqual([]);
    useStore.setState({ user });
    expect(await sendOutbox()).toBe(1);
    expect(gh.reminders.map((r) => r.text)).toEqual(["De Camille"]);
  });

  it("le retour d'internet signalé par Windows déclenche l'envoi (comme au démarrage de Typhive)", async () => {
    useStore.setState({ online: false });
    await changeReminder("labo", null, { kind: "add", text: "Tout seul", due: null, project: null });
    useStore.setState({ online: true });
    await loadTeams(true); // une actualisation réussie envoie aussi ce qui attend
    await vi.waitFor(() => expect(box()).toEqual([]));
    expect(gh.reminders.map((r) => r.text)).toEqual(["Tout seul"]);
  });
});

describe("GitHub injoignable ou qui refuse", () => {
  it("en ligne mais GitHub ne répond pas : l'action est gardée et renvoyée plus tard", async () => {
    await loadTeams(true);
    gh.down = true;
    expect(await changeReminder("labo", null, { kind: "add", text: "Plus tard", due: null, project: null })).toBe(true);
    expect(box()).toHaveLength(1);
    expect(toasts()).toEqual(["info: GitHub ne répond pas : c'est gardé sur l'ordinateur et sera renvoyé tout seul un peu plus tard."]);
    // Toujours en panne : on s'arrête au premier échec, rien n'est perdu ni marqué refusé.
    expect(await sendOutbox()).toBe(0);
    expect(box()[0]!.error ?? null).toBeNull();
    gh.down = false;
    expect(await sendOutbox()).toBe(1);
    expect(gh.reminders.map((r) => r.text)).toEqual(["Plus tard"]);
  });

  it("un refus de GitHub est signalé, l'envoi reste (⚠) sans bloquer les suivants ; « Réessayer » puis « Annuler »", async () => {
    gh.topics = [{ number: 50, title: "Planning", body: "", author: "malik", created: "x", updated: "x", replies: 0, open: true }];
    await loadTeams(true);
    useStore.setState({ online: false });
    await replyTopic("labo", null, 99, "Sujet supprimé entre-temps");
    await changeReminder("labo", null, { kind: "add", text: "Après", due: null, project: null });
    useStore.setState({ online: true });
    expect(await sendOutbox()).toBe(1);
    expect(gh.reminders.map((r) => r.text)).toEqual(["Après"]);
    expect(box()).toHaveLength(1);
    expect(box()[0]!.error).toBe("Erreur GitHub : Introuvable, ou vous n'avez pas accès à ce dépôt.");
    const err = useStore.getState().toasts.find((x) => x.kind === "error")!;
    expect(err.text).toBe("Pas envoyé à l'équipe « labo » : une réponse dans une discussion. GitHub a refusé ; vous pouvez réessayer ou annuler depuis la page d'accueil.");
    expect(err.details).toContain("Introuvable");
    // Un envoi refusé ne repart pas tout seul (pas d'erreur répétée toutes les minutes)…
    gh.calls = [];
    expect(await sendOutbox()).toBe(0);
    expect(gh.calls).toEqual([]);
    // … mais « Réessayer » le renvoie (toujours refusé ici), et « Annuler » l'oublie.
    await retryOutbox(box()[0]!.id);
    expect(gh.calls).toEqual(["réponse:Sujet supprimé entre-temps"]);
    expect(box()[0]!.error).toContain("Introuvable");
    cancelOutbox(box()[0]!.id);
    expect(box()).toEqual([]);
    expect(saved()).toBeNull();
  });

  it("une action faite en ligne remplace une ancienne coche refusée du même rappel", async () => {
    gh.reminders = [{ id: "r0", text: "A", due: null, project: null, author: "malik", created: "x", done_by: null, done_at: null }];
    await loadTeams(true);
    useStore.setState({ online: false });
    await changeReminder("labo", null, { kind: "set_done", id: "r0", done: true });
    useStore.setState({ online: true });
    gh.refuse = "Erreur GitHub : Validation Failed";
    await sendOutbox();
    expect(box()[0]!.error).toBe("Erreur GitHub : Validation Failed");
    gh.refuse = null;
    expect(await changeReminder("labo", null, { kind: "delete", id: "r0" })).toBe(true);
    expect(gh.reminders).toEqual([]);
    expect(box()).toEqual([]); // l'ancienne coche ne repartira pas
  });
});

describe("en ligne, quand des envois attendent encore", () => {
  it("une nouvelle action passe après eux, dans l'ordre", async () => {
    await loadTeams(true);
    useStore.setState({ online: false });
    await changeReminder("labo", null, { kind: "add", text: "Premier", due: null, project: null });
    useStore.setState({ online: true });
    expect(await changeReminder("labo", null, { kind: "add", text: "Second", due: null, project: null })).toBe(true);
    await vi.waitFor(() => expect(box()).toEqual([]));
    expect(gh.reminders.map((r) => r.text)).toEqual(["Premier", "Second"]);
  });

  it("cocher puis décocher hors ligne : rien n'est envoyé", async () => {
    gh.reminders = [{ id: "r0", text: "A", due: null, project: null, author: "malik", created: "x", done_by: null, done_at: null }];
    await loadTeams(true);
    useStore.setState({ online: false });
    await changeReminder("labo", null, { kind: "set_done", id: "r0", done: true });
    await changeReminder("labo", null, { kind: "set_done", id: "r0", done: false });
    expect(box()).toEqual([]);
  });

  it("supprimer un rappel ajouté hors ligne l'oublie simplement", async () => {
    useStore.setState({ online: false });
    await changeReminder("labo", null, { kind: "add", text: "Erreur de frappe", due: null, project: null });
    const id = box()[0]!.id;
    expect(await changeReminder("labo", null, { kind: "delete", id })).toBe(true);
    expect(await changeReminder("labo", null, { kind: "set_done", id, done: true })).toBe(false);
    expect(box()).toEqual([]);
    useStore.setState({ online: true });
    expect(await sendOutbox()).toBe(0);
    expect(gh.calls).toEqual([]);
  });

  it("pas connecté à GitHub : rien n'est gardé, on le dit", async () => {
    useStore.setState({ user: null, online: false });
    expect(await changeReminder("labo", null, { kind: "add", text: "x", due: null, project: null })).toBe(false);
    expect(box()).toEqual([]);
    expect(toasts()).toEqual(["error: Connectez-vous à GitHub d'abord (panneau Partage)."]);
  });
});

describe("à l'écran", { timeout: 30_000 }, () => {
  const init = useStore.getInitialState();
  async function render(el: () => Promise<unknown>) {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const C = (await el()) as Parameters<typeof createElement>[0];
    return (props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(C, props));
  }

  it("page « Équipes » hors ligne : formulaires utilisables, envois en attente visibles avec « Annuler »", async () => {
    gh.reminders = [{ id: "r0", text: "Relire", due: null, project: null, author: "malik", created: "x", done_by: null, done_at: null }];
    gh.topics = [{ number: 50, title: "Planning", body: "", author: "malik", created: "x", updated: "x", replies: 0, open: true }];
    await loadTeams(true);
    useStore.setState({ online: false });
    await changeReminder("labo", null, { kind: "add", text: "Rendre le chapitre 2", due: null, project: null });
    await changeReminder("labo", null, { kind: "delete", id: "r0" });
    await startTopic("labo", null, "Qui relit ?", "");
    await setTopicOpen("labo", null, 50, false);
    const saved = { user: init.user, teams: init.teams, outbox: init.outbox, online: init.online, teamsPage: init.teamsPage };
    Object.assign(init, { user, teams: useStore.getState().teams, outbox: useStore.getState().outbox, online: false, teamsPage: { open: true, org: "labo", sub: null } });
    try {
      const html = (await render(async () => (await import("../components/TeamsPage")).TeamsPage))();
      expect(html).toContain("Rendre le chapitre 2");
      expect(html).toContain("Qui relit ?");
      expect(html).toContain("⏳ en attente d&#x27;envoi");
      expect(html).toContain("⏳ suppression en attente");
      expect(html).toContain("▸ 1 discussion(s) close(s)"); // « Planning », close en attente, rangée avec les closes
      expect(html).toContain("⏳ 4 envoi(s) en attente : ils partiront tout seuls au retour d&#x27;internet.");
      expect(html).toContain("Hors ligne : vous pouvez quand même ajouter, cocher ou écrire.");
      expect(html).not.toContain("Envoyer maintenant"); // hors ligne : rien à forcer
      expect((html.match(/>Annuler</g) ?? []).length).toBe(3); // la close en attente est dans le volet replié
      expect(html).not.toMatch(/aria-label="Nouveau rappel"[^>]*disabled/);
    } finally {
      Object.assign(init, saved);
    }
  });

  it("fenêtre d'une discussion hors ligne : la réponse en attente est affichée, et on peut encore écrire", async () => {
    gh.topics = [{ number: 50, title: "Planning", body: "On se voit quand ?", author: "malik", created: "x", updated: "x", replies: 0, open: true }];
    await loadTeams(true);
    useStore.setState({ online: false });
    await replyTopic("labo", null, 50, "Lundi matin");
    const saved = { user: init.user, teams: init.teams, outbox: init.outbox, online: init.online };
    Object.assign(init, { user, teams: useStore.getState().teams, outbox: useStore.getState().outbox, online: false });
    try {
      const html = (await render(async () => (await import("../components/Discussion")).DiscussionModal))({ org: "labo", sub: null, number: 50 });
      expect(html).toContain("Lundi matin");
      expect(html).toContain("⏳ en attente d&#x27;envoi");
      expect(html).toContain("Hors ligne : votre réponse sera gardée et envoyée au retour d&#x27;internet (Ctrl + Entrée).");
      expect(html).not.toMatch(/<textarea[^>]*disabled/);
    } finally {
      Object.assign(init, saved);
    }
  });
});
