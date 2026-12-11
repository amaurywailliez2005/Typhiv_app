// Parcours : ouvrir un projet que GitHub ne laisse que lire, la page « Équipes », et la copie modifiable.
// Faux moteur : src/lib/fake-api.ts. (Le verrou devant le vrai moteur est testé dans readonly.test.ts.)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type People, type SubTeam, type Team, type TeamRepo } from "../api";
import {
  checkAccess, closePages, copyToEdit, deleteEntry, gitPull, loadPeople, newFile, openFile, openProjectAt, openTeams, readSubteam, renameEntry, setBuffer, setMainFile, setReadOnly, syncNow,
  toggleClaim, watchAccess,
} from "../actions";
import { useStore } from "../store";
import { answerModal, installFakeApi, installFakeGit, sleep, until, type FakeDisk, type FakeGit } from "./fake-api";
import { isReadOnly } from "./readonly";
import { runAction } from "./run-action";

const ROOT = "C:/Projets/guide";
const initialSettings = useStore.getState().settings;
const user = { login: "camille", id: 42, name: "Camille", avatar_url: "", noreply_email: "x@y" };
const toasts = () => useStore.getState().toasts.map((t) => t.text);
const repo = (extra: Partial<TeamRepo> = {}): TeamRepo => ({ name: "guide", full_name: "labo/guide", private: true, html_url: "h", clone_url: "c", description: null, pushed_at: null, can_write: false, can_admin: false, local_path: ROOT, ...extra });
const sub = (slug: string, extra: Partial<SubTeam> = {}): SubTeam => ({ slug, name: slug, description: null, parent: null, parent_slug: null, access: "member", secret: false, html_url: null, repos: [], reminders: [], reminders_error: null, topics: [], topics_error: null, ...extra });
const team = (extra: Partial<Team> = {}): Team => ({ login: "labo", avatar_url: "", repos: [repo()], reminders: [], reminders_error: null, topics: [], topics_error: null, subteams: [], all_subteams: true, owner: false, everyone_sees_all: null, ...extra });
const teams = (...list: Team[]) => ({ teams: list, fetched_at: "2026-12-07T09:00:00Z", error: null });
const info = (extra = {}) => ({ owner: "labo", name: "guide", private: true, html_url: "h", personal: false, can_write: false, ...extra });

let disk: FakeDisk;
let git: FakeGit;
beforeEach(() => {
  disk = installFakeApi({ "main.typ": "= Guide\n", "chapitres/un.typ": "Un\n" });
  git = installFakeGit(disk);
  vi.mocked(api.gitIncoming).mockResolvedValue([] as never);
  vi.mocked(api.githubRepoInfo).mockResolvedValue(info() as never);
  useStore.setState({ panes: [], focus: 0, projects: {}, modal: null, toasts: [], notices: [], online: true, user, teams: teams(team()) as never, outbox: [], readOnly: {}, teamPeople: {}, teamsPage: { open: false, org: null, sub: null }, settings: { ...initialSettings } });
});
afterEach(async () => {
  await sleep(20);
  setReadOnly(ROOT, null);
  vi.restoreAllMocks();
  useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], notices: [], user: null, teams: null, readOnly: {}, teamPeople: {}, teamsPage: { open: false, org: null, sub: null }, settings: initialSettings });
});

describe("ouvrir un projet en lecture seule", () => {
  it("verrouillé dès l'ouverture grâce à la liste des équipes ; on lit les fichiers, rien n'est modifié", async () => {
    await openProjectAt(ROOT);
    expect(useStore.getState().readOnly[ROOT]).toBe("labo/guide");
    await openFile(ROOT, "chapitres/un.typ");
    expect(useStore.getState().projects[ROOT]!.buffers["chapitres/un.typ"]).toBe("Un\n");

    setBuffer(ROOT, "chapitres/un.typ", "changé");
    await newFile(ROOT, "");
    await renameEntry(ROOT, "main.typ");
    await deleteEntry(ROOT, "main.typ");
    await setMainFile(ROOT, "chapitres/un.typ");
    await toggleClaim(ROOT, "main.typ");
    await sleep(1100); // plus long que l'enregistrement automatique
    expect(useStore.getState().projects[ROOT]!.buffers["chapitres/un.typ"]).toBe("Un\n");
    expect(useStore.getState().modal).toBeNull();
    expect(disk.writes).toEqual([]);
    expect(disk.calls.filter((c) => /^(createFile|renameEntry|deleteEntry|setMainFile|claimsSet|writeText)$/.test(c))).toEqual([]);
    expect(toasts().filter((x) => x.startsWith("Ce projet est en lecture seule"))).toHaveLength(1); // dit une fois, pas six
  });

  it("pas dans la liste des équipes : c'est la réponse de GitHub qui verrouille, et la réponse contraire qui déverrouille", async () => {
    useStore.setState({ teams: teams() as never });
    await openProjectAt(ROOT);
    await until(() => isReadOnly(ROOT), "verrou posé après la réponse de GitHub");
    vi.mocked(api.githubRepoInfo).mockResolvedValue(info({ can_write: true }) as never);
    await checkAccess(ROOT);
    expect(isReadOnly(ROOT)).toBe(false);
    setBuffer(ROOT, "main.typ", "= Guide 2\n");
    expect(useStore.getState().projects[ROOT]!.buffers["main.typ"]).toBe("= Guide 2\n");
  });

  it("le projet public de quelqu'un d'autre reste modifiable chez soi", async () => {
    useStore.setState({ teams: teams() as never });
    vi.mocked(api.githubRepoInfo).mockResolvedValue(info({ private: false }) as never);
    await openProjectAt(ROOT);
    await sleep(30);
    expect(isReadOnly(ROOT)).toBe(false);
  });

  it("hors ligne ou GitHub en panne : on garde ce qu'on savait, dans les deux sens", async () => {
    await openProjectAt(ROOT);
    await until(() => vi.mocked(api.githubRepoInfo).mock.calls.length > 0, "vérification");
    useStore.setState({ panes: [], projects: {}, readOnly: {}, teams: null, online: false }); // Typhive relancé sans internet
    await openProjectAt(ROOT);
    expect(useStore.getState().readOnly[ROOT]).toBe("labo/guide");
    useStore.setState({ online: true });
    vi.mocked(api.githubRepoInfo).mockRejectedValue(new Error("503"));
    await checkAccess(ROOT);
    expect(isReadOnly(ROOT)).toBe(true);
    setReadOnly(ROOT, null);
    await checkAccess(ROOT);
    expect(isReadOnly(ROOT)).toBe(false);
  });

  it("droits retirés pendant qu'on écrit : le texte tapé est d'abord enregistré, puis le projet se verrouille", async () => {
    useStore.setState({ teams: teams(team({ repos: [repo({ can_write: true })] })) as never });
    vi.mocked(api.githubRepoInfo).mockResolvedValue(info({ can_write: true }) as never);
    const stop = watchAccess();
    try {
      await openProjectAt(ROOT);
      await openFile(ROOT, "main.typ");
      setBuffer(ROOT, "main.typ", "= Dernière phrase\n");
      useStore.setState({ teams: teams(team()) as never });
      await until(() => isReadOnly(ROOT), "verrou");
      expect(disk.files.get("main.typ")).toBe("= Dernière phrase\n");
      // Les droits reviennent : on peut de nouveau écrire, sans rouvrir.
      useStore.setState({ teams: teams(team({ repos: [repo({ can_write: true })] })) as never });
      expect(isReadOnly(ROOT)).toBe(false);
    } finally { stop(); }
  });

  it("le disque refuse d'enregistrer : pas de verrou, pour ne pas enfermer un texte qui n'est écrit nulle part", async () => {
    useStore.setState({ teams: teams() as never });
    vi.mocked(api.githubRepoInfo).mockResolvedValue(info({ can_write: true }) as never);
    await openProjectAt(ROOT);
    await openFile(ROOT, "main.typ");
    disk.failWrite.add("main.typ");
    setBuffer(ROOT, "main.typ", "= Pas enregistré\n");
    vi.mocked(api.githubRepoInfo).mockResolvedValue(info() as never);
    await checkAccess(ROOT);
    expect(isReadOnly(ROOT)).toBe(false);
    expect(useStore.getState().projects[ROOT]!.buffers["main.typ"]).toBe("= Pas enregistré\n");
  });
});

describe("récupérer la dernière version, sans jamais envoyer", () => {
  it("« Récupérer » et la synchronisation automatique ramènent les changements et n'envoient rien", async () => {
    await openProjectAt(ROOT);
    git.nextPull = { conflicts: {}, disk: { "main.typ": "= Guide, version 2\n" } };
    expect(await gitPull(ROOT)).toBe(true);
    await openFile(ROOT, "main.typ");
    expect(useStore.getState().projects[ROOT]!.buffers["main.typ"]).toBe("= Guide, version 2\n");
    git.log.length = 0;
    expect(await syncNow(ROOT, { silent: true })).toBe(true);
    expect(git.log).toContain("gitPull");
    expect(git.log.filter((c) => /gitPush|gitCommit|gitStage/.test(c))).toEqual([]);
  });

  it("des changements locaux gênent : on revient à l'état d'avant, avec une explication et la copie proposée", async () => {
    await openProjectAt(ROOT);
    vi.mocked(api.gitAbortMerge).mockImplementation((async () => { git.inMerge = false; git.conflicted.clear(); }) as never);
    git.nextPull = { conflicts: { "main.typ": null } };
    expect(await gitPull(ROOT)).toBe(false);
    expect(vi.mocked(api.gitAbortMerge)).toHaveBeenCalledWith(ROOT);
    expect(useStore.getState().modal).toBeNull(); // pas de fenêtre « choisissez une version » : on ne pourrait rien y faire
    const last = useStore.getState().toasts.at(-1)!;
    expect(last.text).toContain("empêchent de récupérer la dernière version");
    expect(last.action?.label).toBe("Faire ma copie modifiable");
  });
});

describe("faire ma copie modifiable", () => {
  it("crée une copie sans lien avec GitHub, l'ouvre, et on peut y écrire ; l'original reste verrouillé", async () => {
    await openProjectAt(ROOT);
    vi.mocked(api.defaultProjectsDir).mockResolvedValue("C:/Projets" as never);
    vi.mocked(api.projectDuplicate).mockResolvedValue("C:/Projets/guide (ma copie)" as never);
    vi.mocked(api.githubRepoInfo).mockImplementation((async (r: string) => (r === ROOT ? info() : null)) as never);
    const done = copyToEdit(ROOT);
    await answerModal("guide (ma copie)");
    await done;
    const COPY = "C:/Projets/guide (ma copie)";
    expect(vi.mocked(api.projectDuplicate)).toHaveBeenCalledWith(ROOT, "C:/Projets", "guide (ma copie)", false);
    expect(useStore.getState().panes).toContain(COPY);
    await openFile(COPY, "main.typ");
    setBuffer(COPY, "main.typ", "= À moi\n");
    expect(useStore.getState().projects[COPY]!.buffers["main.typ"]).toBe("= À moi\n");
    expect(isReadOnly(ROOT)).toBe(true);
    expect(isReadOnly(COPY)).toBe(false);
  });
  it("annuler ne crée rien", async () => {
    await openProjectAt(ROOT);
    const done = copyToEdit(ROOT);
    await answerModal(null);
    await done;
    expect(vi.mocked(api.projectDuplicate)).not.toHaveBeenCalled();
  });
});

describe("page « Équipes »", () => {
  it("s'ouvre sur l'organisation demandée, se ferme en ouvrant un projet", async () => {
    openTeams("labo", "redaction");
    expect(useStore.getState().teamsPage).toEqual({ open: true, org: "labo", sub: "redaction" });
    await openProjectAt(ROOT);
    expect(useStore.getState().teamsPage.open).toBe(false);
    openTeams();
    closePages();
    expect(useStore.getState().teamsPage.open).toBe(false);
  });

  it("membres : rangés par organisation, sans mélange ; une panne garde les derniers connus", async () => {
    const people = (login: string): People => ({ everyone: [{ login, avatar_url: "" }], subteams: {}, admins: [], invited: [] });
    vi.mocked(api.teamPeople).mockImplementation((async (org: string) => people(`de-${org.toLowerCase()}`)) as never);
    await loadPeople("Labo", true);
    await loadPeople("Asso", true);
    expect(useStore.getState().teamPeople["labo"]!.everyone[0]!.login).toBe("de-labo");
    expect(useStore.getState().teamPeople["asso"]!.everyone[0]!.login).toBe("de-asso");
    vi.mocked(api.teamPeople).mockRejectedValue(new Error("503"));
    await loadPeople("Labo", true);
    expect(useStore.getState().teamPeople["labo"]!.everyone[0]!.login).toBe("de-labo");
  });

  it("administrateur : le contenu d'une sous-équipe dont il n'est pas membre est lu quand il l'ouvre, dans la bonne organisation", async () => {
    useStore.setState({ teams: teams(team({ subteams: [sub("compta", { access: "owner" })] }), team({ login: "asso", subteams: [sub("compta")] })) as never });
    vi.mocked(api.teamSubteam).mockResolvedValue(sub("compta", { access: "owner", repos: ["labo/comptes"] }) as never);
    await readSubteam("labo", "compta");
    const [a, b] = useStore.getState().teams!.teams;
    expect(a!.subteams[0]!.repos).toEqual(["labo/comptes"]);
    expect(b!.subteams[0]!.repos).toEqual([]);
  });
});

describe("raccourcis", () => {
  it("un panneau qui ne sert qu'à modifier ne s'ouvre pas en lecture seule ; la recherche, si", async () => {
    await openProjectAt(ROOT);
    useStore.setState({ panel: "files" });
    runAction("snippets");
    expect(useStore.getState().panel).toBe("files");
    runAction("search");
    expect(useStore.getState().panel).toBe("search");
  });
});

describe("à l'écran", { timeout: 30_000 }, () => {
  const init = useStore.getInitialState() as unknown as Record<string, unknown>;
  async function html(load: () => Promise<unknown>, props: Record<string, unknown>) {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const C = (await load()) as Parameters<typeof createElement>[0];
    const now = useStore.getState() as unknown as Record<string, unknown>;
    const keys = ["user", "teams", "projects", "panes", "readOnly", "teamPeople", "teamsPage", "online"];
    const saved = Object.fromEntries(keys.map((k) => [k, init[k]]));
    Object.assign(init, Object.fromEntries(keys.map((k) => [k, now[k]])));
    try { return renderToStaticMarkup(createElement(C, props)); } finally { Object.assign(init, saved); }
  }
  const files = async () => (await import("../panels/FilesPanel")).FilesPanel;
  const gitPanel = async () => (await import("../panels/GitPanel")).GitPanel;
  const teamsPage = async () => (await import("../components/TeamsPage")).TeamsPage;

  it("liste des fichiers : les noms restent, les boutons qui modifient disparaissent", async () => {
    await openProjectAt(ROOT);
    const project = useStore.getState().projects[ROOT]!;
    const locked = await html(files, { project });
    setReadOnly(ROOT, null);
    const open = await html(files, { project });
    const tools = [/Renommer/, /Supprimer/, /Importer/, /Je travaille/];
    for (const r of tools) { expect(open, `présent normalement : ${r}`).toMatch(r); expect(locked, `absent en lecture seule : ${r}`).not.toMatch(r); }
    expect(locked).toContain("main.typ");
    expect(locked).toContain("chapitres");
  });

  it("panneau Git : « Récupérer » et l'historique, sans enregistrer ni envoyer", async () => {
    disk.files.set("main.typ", "= Vieux changement\n");
    await openProjectAt(ROOT);
    await until(() => !!useStore.getState().projects[ROOT]?.git?.files.length, "statut Git");
    const locked = await html(gitPanel, { project: useStore.getState().projects[ROOT]! });
    expect(locked).toContain("↓ Récupérer");
    expect(locked).toContain("Ce dossier contient des modifications faites avant la lecture seule.");
    expect(locked).not.toMatch(/Enregistrer la version|↑ Envoyer|Synchroniser|Publier|Étiqueter|Plus d&#x27;options/);
  });

  it("sous-équipe fermée : son nom est visible, pas son contenu ; deux organisations ont chacune leur carte", async () => {
    useStore.setState({
      teams: teams(team({ subteams: [sub("compta", { name: "Comptabilité", access: "none" }), sub("redaction", { name: "Rédaction" })] }), team({ login: "asso", repos: [], subteams: [sub("bureau", { name: "Bureau asso" })] })) as never,
      teamsPage: { open: true, org: "labo", sub: "compta" },
    });
    const locked = await html(teamsPage, {});
    expect(locked).toContain("Comptabilité");
    expect(locked).toContain("Vous n&#x27;êtes pas membre de cette sous-équipe.");
    expect(locked).not.toMatch(/Nouveau rappel|Nouvelle discussion|Nouveau projet/);
    expect(locked.match(/role="tab"/g)).toHaveLength(2);
    expect(locked).not.toContain("Bureau asso"); // l'autre organisation n'est pas mélangée
    useStore.setState({ teamsPage: { open: true, org: "labo", sub: "redaction" } });
    expect(await html(teamsPage, {})).toContain("Nouveau projet dans la sous-équipe");
    useStore.setState({ teamsPage: { open: true, org: "asso", sub: null } });
    const other = await html(teamsPage, {});
    expect(other).toContain("Bureau asso");
    expect(other).not.toContain("Comptabilité");
  });
});
