// Parcours de l'administrateur d'une équipe, choix automatique du compte GitHub, carnet d'adresses, et place du bouton
// « Équipes ». Faux moteur : src/lib/fake-api.ts ; les échanges avec GitHub sont testés dans crates/…/tests/org_admin.rs.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type People, type SubTeam, type Team } from "../api";
import { addMember, afterLogin, changeTeam, chooseAccount, closePages, deleteSubteam, openContacts, openTeams, removeMember, saveSubteam, setAdmin, takeProject } from "../actions";
import { ContactsPage } from "../components/Contacts";
import { ActivityBar, Welcome } from "../components/Shell";
import { TeamsPage } from "../components/TeamsPage";
import { useStore } from "../store";
import { answerModal, installFakeApi, sleep } from "./fake-api";
import { addContact, renameContact } from "./people";
import { buildTeamTree, possibleParents } from "./team-tree";

const initial = useStore.getState().settings;
const sub = (slug: string, extra: Partial<SubTeam> = {}): SubTeam => ({ slug, name: slug.toUpperCase(), description: null, parent: null, parent_slug: null, access: "owner", secret: false, html_url: null, repos: [], reminders: [], reminders_error: null, topics: [], topics_error: null, ...extra });
const team = (extra: Partial<Team> = {}): Team => ({ login: "labo", avatar_url: "", repos: [], reminders: [], reminders_error: null, topics: [], topics_error: null, subteams: [sub("a"), sub("b", { parent_slug: "a" }), sub("c", { parent_slug: "b" }), sub("z", { secret: true })], all_subteams: true, owner: true, everyone_sees_all: null, ...extra });
const people: People = { everyone: [{ login: "moi", avatar_url: "" }, { login: "lea", avatar_url: "" }], subteams: { a: [] }, admins: ["moi"], invited: [{ id: 7, name: "zoe@labo.ch" }] };
const acc = (login: string) => ({ login, id: 1, name: login, avatar_url: "", noreply_email: "" });
const toasts = () => useStore.getState().toasts.map((x) => x.text).join("\n");
const ops = () => vi.mocked(api.teamAdmin).mock.calls.map((c) => c[1]);
let n = 0;

beforeEach(() => {
  installFakeApi({ "main.typ": "x" });
  vi.mocked(api.teamCanManage).mockResolvedValue(true);
  vi.mocked(api.teamAdmin).mockResolvedValue({ pending: false, sub: null });
  const out = { teams: [team()], fetched_at: "2026-12-11T09:00:00Z", error: null };
  vi.mocked(api.teamList).mockResolvedValue(out as never);
  vi.mocked(api.teamPeople).mockResolvedValue(people);
  const me = acc(`moi${n++}`); // un compte neuf à chaque essai : l'autorisation n'est vérifiée qu'une fois par compte
  useStore.setState({ panes: [], focus: 0, projects: {}, modal: null, toasts: [], notices: [], online: true, user: me, accounts: [me], teams: out as never, teamPeople: { labo: people }, outbox: [], readOnly: {}, teamsPage: { open: true, org: "labo", sub: null }, settings: { ...initial, prefs: {} } });
});
afterEach(async () => { await sleep(20); vi.restoreAllMocks(); useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], user: null, accounts: [], teams: null, teamPeople: {}, teamsPage: { open: false, org: null, sub: null }, settings: initial }); });

describe("administrateur", () => {
  it("première fois : l'autorisation GitHub est demandée, et rien n'est changé avant", async () => {
    vi.mocked(api.teamCanManage).mockResolvedValue(false);
    const run = addMember("labo", null, "lea");
    await answerModal(true);
    expect(await run).toBe(false);
    expect(useStore.getState().modal).toEqual({ type: "login", extra: "admin:org" });
    expect(api.teamAdmin).not.toHaveBeenCalled();
  });
  it("hors ligne : expliqué, rien n'est demandé", async () => {
    useStore.setState({ online: false });
    expect(await changeTeam("labo", { kind: "cancel_invitation", id: 7 })).toBeNull();
    expect(api.teamCanManage).not.toHaveBeenCalled();
    expect(toasts()).toContain("hors ligne");
  });
  it("inviter, ajouter à une sous-équipe ; l'équipe est relue après chaque changement", async () => {
    vi.mocked(api.teamAdmin).mockResolvedValueOnce({ pending: true, sub: null });
    expect(await addMember("labo", null, "zoe@labo.ch", false)).toBe(true);
    expect(toasts()).toContain("Invitation envoyée à zoe@labo.ch");
    await addMember("labo", "a", "lea");
    expect(ops()).toEqual([{ kind: "set_member", who: "zoe@labo.ch", admin: false }, { kind: "add_to_team", sub: "a", login: "lea" }]);
    expect(vi.mocked(api.teamList).mock.calls.filter((c) => c[0]).length).toBeGreaterThanOrEqual(2);
    expect(api.teamCanManage).toHaveBeenCalledTimes(1);
  });
  it("retirer, nommer administrateur, retirer un projet : une confirmation, et « Annuler » ne fait rien", async () => {
    for (const f of [() => removeMember("labo", null, "lea"), () => removeMember("labo", "a", "lea"), () => setAdmin("labo", "lea", true), () => takeProject("labo", "a", "labo/these"), () => deleteSubteam("labo", "a")]) {
      const run = f(); await answerModal(false); await run;
    }
    expect(ops()).toEqual([]);
    const run = removeMember("labo", "a", "lea"); await answerModal(true); await run;
    await setAdmin("labo", "lea", false); // redevenir simple membre : sans question
    expect(ops()).toEqual([{ kind: "remove_from_team", sub: "a", login: "lea" }, { kind: "set_member", who: "lea", admin: false }]);
  });
  it("supprimer une sous-équipe : la question nomme toutes celles qui partiraient avec elle", async () => {
    const run = deleteSubteam("labo", "a");
    const q = (await answerModal(true)) as { message?: string };
    expect(q.message).toContain("B, C");
    await run;
    expect(ops()).toEqual([{ kind: "delete_team", sub: "a" }]);
  });
  it("créer, renommer et déplacer une sous-équipe", async () => {
    vi.mocked(api.teamAdmin).mockResolvedValueOnce({ pending: false, sub: "neuve" });
    await saveSubteam("labo", null, { name: " Neuve ", description: "", parent: "a", secret: false });
    expect(useStore.getState().teamsPage.sub).toBe("neuve");
    vi.mocked(api.teamAdmin).mockResolvedValueOnce({ pending: false, sub: "bis" });
    await saveSubteam("labo", "b", { name: "Bis", description: "", parent: null, secret: false });
    expect(ops()).toEqual([
      { kind: "create_team", name: "Neuve", description: "", parent: "a", secret: false },
      { kind: "edit_team", sub: "b", name: "Bis", description: "" },
      { kind: "move_team", sub: "bis", parent: null }, // sous son nouvel identifiant
    ]);
    vi.mocked(api.teamAdmin).mockClear();
    await saveSubteam("labo", "b", { name: "B", description: "", parent: "a", secret: false });
    expect(ops()).toEqual([]); // rien n'a changé : rien n'est envoyé
  });
  it("refusé par GitHub : le message est affiché et rien n'est annoncé comme fait", async () => {
    vi.mocked(api.teamAdmin).mockRejectedValue("GitHub refuse ce changement");
    expect(await saveSubteam("labo", null, { name: "X", description: "", parent: null, secret: false })).toBe(false);
    expect(toasts()).toBe("GitHub refuse ce changement");
  });
  it("où placer une sous-équipe : pas en elle-même, ni dans ce qu'elle contient, ni dans une secrète", () => {
    const tree = buildTeamTree(team().subteams);
    expect(possibleParents(tree, "b").map((x) => x.team.slug)).toEqual(["a"]);
    expect(possibleParents(tree, null).map((x) => x.team.slug)).toEqual(["a", "b", "c"]);
  });
});

describe("à l'écran", () => {
  // Rendu « serveur » : React lit l'état de départ du store, on y met donc l'état du moment.
  const init = useStore.getInitialState() as unknown as Record<string, unknown>;
  const html = (c: () => unknown) => {
    const now = useStore.getState() as unknown as Record<string, unknown>;
    const keys = ["user", "teams", "projects", "panes", "readOnly", "teamPeople", "teamsPage", "contactsOpen", "online", "settings"];
    const saved = Object.fromEntries(keys.map((k) => [k, init[k]]));
    Object.assign(init, Object.fromEntries(keys.map((k) => [k, now[k]])));
    try { return renderToStaticMarkup(createElement(c as Parameters<typeof createElement>[0])); } finally { Object.assign(init, saved); }
  };
  const page = () => html(TeamsPage);
  it("les outils ne sont montrés qu'à l'administrateur", () => {
    expect(page()).toContain("Gérer les membres");
    expect(page()).toContain("+ Nouvelle sous-équipe");
    useStore.setState({ teams: { teams: [team({ owner: false })], fetched_at: null, error: null } });
    expect(page()).not.toContain("Gérer les membres");
    expect(page()).not.toContain("team-admin");
  });
  it("le bouton « Équipes » disparaît de la barre pendant qu'un projet est ouvert", () => {
    useStore.setState({ teamsPage: { open: false, org: null, sub: null } });
    const bar = () => html(ActivityBar).includes('data-tour="teams"');
    expect(bar()).toBe(true);
    useStore.setState({ panes: ["C:/p"] });
    expect(bar()).toBe(false);
    useStore.setState({ teamsPage: { open: true, org: null, sub: null } }); // ouverte depuis la cloche : on peut la refermer
    expect(bar()).toBe(true);
  });
  it("« Mes contacts » est un onglet de la barre de gauche, jamais ouvert en même temps que « Équipes »", () => {
    useStore.setState({ teamsPage: { open: true, org: null, sub: null }, settings: { ...initial, prefs: { contacts: [{ login: "lmartin42", nick: "Léa" }] } } });
    const bar = () => html(ActivityBar).includes('data-tour="contacts"');
    expect(bar()).toBe(true);
    openContacts();
    expect(useStore.getState()).toMatchObject({ contactsOpen: true, teamsPage: { open: false } });
    expect(html(ContactsPage)).toMatch(/Mes contacts.*value="Léa".*@lmartin42/s);
    openTeams();
    expect(useStore.getState()).toMatchObject({ contactsOpen: false, teamsPage: { open: true } });
    openContacts(); closePages();
    expect(useStore.getState()).toMatchObject({ contactsOpen: false, teamsPage: { open: false } });
    useStore.setState({ panes: ["C:/p"] });
    expect(bar()).toBe(false); // pendant qu'on écrit : seulement les outils du projet
    expect(html(Welcome)).not.toContain('data-testid="contacts"');
  });
});

describe("le bon compte GitHub", () => {
  const root = "C:/Projets/these";
  const open = (active: string, prefs = {}) => {
    useStore.setState({ panes: [root], user: acc(active), accounts: [acc("perso"), acc("ecole")], settings: { ...initial, prefs } });
    vi.mocked(api.githubSwitch).mockImplementation(async (l) => acc(l) as never);
    vi.mocked(api.githubAccounts).mockResolvedValue({ active: "ecole", accounts: [acc("perso"), acc("ecole")], over: [] } as never);
  };
  it("ouvert avec le mauvais compte : Typhive passe sur le bon, le dit, et s'en souvient", async () => {
    open("perso");
    vi.mocked(api.githubBestAccount).mockResolvedValue("ecole");
    await chooseAccount(root);
    expect(useStore.getState().user!.login).toBe("ecole");
    expect(useStore.getState().settings.prefs["projectAccounts"]).toEqual({ [root]: "ecole" });
    expect(toasts()).toContain("« ecole »");
  });
  it("déjà le bon, aucun ne convient, pas de réponse, projet refermé entre-temps : rien ne change", async () => {
    open("perso");
    for (const answer of [async () => "perso", async () => null, async () => { throw new Error("réseau"); }, async () => { useStore.setState({ panes: [] }); return "ecole"; }]) {
      vi.mocked(api.githubBestAccount).mockImplementation(answer as never);
      await chooseAccount(root);
    }
    expect(api.githubSwitch).not.toHaveBeenCalled();
    expect(toasts()).toBe("");
  });
  it("un seul compte, ou hors ligne : GitHub n'est pas interrogé", async () => {
    open("perso");
    useStore.setState({ online: false });
    await chooseAccount(root);
    useStore.setState({ online: true, accounts: [acc("perso")] });
    await chooseAccount(root);
    expect(api.githubBestAccount).not.toHaveBeenCalled();
  });
  it("le compte déjà associé au projet est essayé en premier", async () => {
    open("ecole", { projectAccounts: { [root]: "perso" } });
    vi.mocked(api.githubBestAccount).mockResolvedValue("ecole");
    await chooseAccount(root);
    expect(api.githubBestAccount).toHaveBeenCalledWith(root, "perso");
  });
  it("connecter un second compte n'associe pas le projet ouvert au mauvais", async () => {
    open("ecole");
    vi.mocked(api.githubBestAccount).mockResolvedValue("perso");
    await afterLogin();
    expect(useStore.getState().settings.prefs["projectAccounts"]).toBeUndefined();
    vi.mocked(api.githubBestAccount).mockResolvedValue("ecole");
    await afterLogin();
    expect(useStore.getState().settings.prefs["projectAccounts"]).toEqual({ [root]: "ecole" });
  });
});

describe("carnet d'adresses", () => {
  const list = [{ login: "lmartin42", nick: "Léa" }];
  it("ajouter : identifiant, « @identifiant » ou adresse de la page GitHub", () => {
    expect(addContact(list, " @jp-dubois ", " Jean ")).toEqual([...list, { login: "jp-dubois", nick: "Jean" }]);
    expect(addContact([], "https://github.com/zoe-k/", "")).toEqual([{ login: "zoe-k", nick: "zoe-k" }]);
    expect(addContact(list, "LMartin42", "x")).toBe("exists");
    for (const bad of ["", "lea@labo.ch", "a b", "a/b", "-x", "é"]) expect(addContact(list, bad, "x"), bad).toBe("invalid");
  });
  it("renommer : le surnom change, vide = l'identifiant, identique = rien", () => {
    expect(renameContact(list, "lmartin42", " Léa M. ")).toEqual([{ login: "lmartin42", nick: "Léa M." }]);
    expect(renameContact(list, "lmartin42", " ")).toEqual([{ login: "lmartin42", nick: "lmartin42" }]);
    expect(renameContact(list, "lmartin42", "Léa")).toBe(list);
    expect(renameContact(list, "absent", "x")).toBe(list);
  });
});
