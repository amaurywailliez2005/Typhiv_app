// Travail en équipe, côté interface : annonces (invitations, nouvelles versions des collègues), dictionnaire et
// snippets du projet partagés par Git, grammaire en ligne. Faux moteur en mémoire : src/lib/fake-api.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type Commit } from "../api";
import { gitPull, openProjectAt, syncNow } from "../actions";
import { answerInvitation, fetchNewVersions, pollNotifications } from "../notifications";
import { addWord, checkGrammar, isKnown, removeWord } from "../spell-actions";
import { getProject, useStore } from "../store";
import { installFakeApi, installFakeGit, sleep, until, type FakeDisk, type FakeGit } from "./fake-api";

const ROOT = "C:/projets/labo";
const initialSettings = useStore.getState().settings;
const toasts = () => useStore.getState().toasts.map((t) => `${t.kind}: ${t.text}`);
const user = { login: "camille", id: 42, name: "Camille", avatar_url: "", noreply_email: "42+camille@users.noreply.github.com" };
let serial = 0;
const commit = (author: string, subject: string): Commit => {
  serial++;
  return { hash: `h${serial}-${Math.random()}`, short: `h${serial}`, subject, body: "", author, email: `${author}@x.fr`, date: "2026-12-05T08:00:00Z", tags: [], unpushed: false };
};

let disk: FakeDisk;
let git: FakeGit;

async function setup(files: Record<string, string> = { "main.typ": "= Labo\n" }, prefs: Record<string, unknown> = {}) {
  disk = installFakeApi(files);
  git = installFakeGit(disk);
  vi.mocked(api.gitIncoming).mockResolvedValue([] as never);
  vi.mocked(api.githubReceivedInvitations).mockResolvedValue([] as never);
  useStore.setState({
    panes: [], focus: 0, projects: {}, modal: null, toasts: [], notices: [], online: true, user, projectWords: {}, projectSnippets: {},
    settings: { ...initialSettings, autosave: true, prefs: { ...initialSettings.prefs, ...prefs } },
  });
  await openProjectAt(ROOT, 0, { remember: false });
  await until(() => !!getProject(ROOT)?.git, "état Git chargé");
}

beforeEach(() => setup());
afterEach(async () => {
  await sleep(30);
  vi.restoreAllMocks();
  useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], notices: [], user: null, settings: initialSettings });
});

describe("annonces", () => {
  it("invitation reçue : annoncée une fois (pas à chaque vérification) ; accepter propose de cloner", async () => {
    vi.mocked(api.githubReceivedInvitations).mockResolvedValue([
      { id: 7, repo: "dupont/these", html_url: "", clone_url: "https://github.com/dupont/these.git", inviter: "dupont", inviter_avatar: "", role: "write", created_at: "2026-12-04T10:00:00Z" },
    ] as never);
    expect(await pollNotifications()).toBe(1);
    expect(await pollNotifications()).toBe(0);
    const n = useStore.getState().notices;
    expect(n.map((x) => x.title)).toEqual(["@dupont vous invite sur « dupont/these »"]);
    expect(n[0]!.detail).toBe("Accès en écriture");
    expect(toasts().filter((t) => t.includes("vous invite")).length).toBe(1);
    // Accepter échoue (réseau) : message, l'annonce reste
    vi.mocked(api.githubAnswerInvitation).mockRejectedValueOnce(new Error("Pas de connexion internet") as never);
    await answerInvitation(n[0]!, true);
    expect(useStore.getState().notices.length).toBe(1);
    expect(toasts().at(-1)).toMatch(/^error:/);
    await answerInvitation(n[0]!, true);
    expect(useStore.getState().notices).toEqual([]);
    const clone = useStore.getState().toasts.at(-1)!;
    expect(clone.action?.label).toBe("Cloner sur cet ordinateur");
    clone.action!.run();
    expect(useStore.getState().modal).toEqual({ type: "clone", url: "https://github.com/dupont/these.git" });
  });

  it("nouvelles versions d'un collègue : une annonce par lot ; « Récupérer » les récupère et retire l'annonce", async () => {
    vi.mocked(api.gitIncoming).mockResolvedValue([commit("Dominique", "Chapitre 2"), commit("Dominique", "Figures")] as never);
    expect(await pollNotifications()).toBe(1);
    expect(await pollNotifications()).toBe(0); // mêmes versions : pas d'annonce en double
    const n = useStore.getState().notices[0]!;
    expect(n.title).toContain("Dominique a ajouté 2 versions");
    expect(n.detail).toBe("• Chapitre 2\n• Figures");
    git.nextPull = { conflicts: {}, disk: { "main.typ": "= Labo\nChapitre 2" } };
    await fetchNewVersions(n);
    expect(git.log).toContain("gitPull");
    expect(useStore.getState().notices).toEqual([]);
    expect(getProject(ROOT)!.buffers["main.typ"]).toBe("= Labo\nChapitre 2");
  });

  it("« Récupérer » hors ligne : rien n'est récupéré, donc l'annonce reste", async () => {
    vi.mocked(api.gitIncoming).mockResolvedValue([commit("Dominique", "Annexe")] as never);
    await pollNotifications();
    const n = useStore.getState().notices[0]!;
    useStore.setState({ online: false });
    await fetchNewVersions(n);
    expect(git.log).not.toContain("gitPull");
    expect(useStore.getState().notices.map((x) => x.id)).toEqual([n.id]);
  });

  it("actualiser à la main : résultat toujours dit (hors ligne, GitHub injoignable, rien de neuf)", async () => {
    useStore.setState({ online: false });
    await pollNotifications(true);
    expect(toasts().at(-1)).toContain("Hors ligne");
    useStore.setState({ online: true });
    vi.mocked(api.githubReceivedInvitations).mockRejectedValue(new Error("réseau") as never);
    await pollNotifications(true);
    expect(toasts().at(-1)).toBe("error: Impossible de joindre GitHub pour le moment.");
    vi.mocked(api.githubReceivedInvitations).mockResolvedValue([] as never);
    await pollNotifications(true);
    expect(toasts().at(-1)).toBe("success: Tout est à jour : rien de nouveau.");
  });

  it("deux vérifications en même temps (minuterie + bouton) : une seule interroge GitHub", async () => {
    const [a, b] = [pollNotifications(), pollNotifications()];
    await Promise.all([a, b]);
    expect(vi.mocked(api.githubReceivedInvitations)).toHaveBeenCalledTimes(1);
  });

  it("pendant une fusion en cours : pas de récupération des versions des autres", async () => {
    git.inMerge = true;
    useStore.setState((s) => ({ projects: { ...s.projects, [ROOT]: { ...s.projects[ROOT]!, git: { ...s.projects[ROOT]!.git!, in_merge: true } } } }));
    await pollNotifications();
    expect(vi.mocked(api.gitIncoming)).not.toHaveBeenCalled();
  });
});

describe("dictionnaire et snippets du projet, partagés par Git", () => {
  const DICT = ".typhive-dictionary.json";
  const SNIP = ".vscode/typst.code-snippets";

  it("après une récupération, les mots ajoutés par un collègue sont connus, et ajouter un mot ne les efface pas", async () => {
    await setup({ "main.typ": "M", [DICT]: JSON.stringify({ fr: ["Typhive"] }) });
    await until(() => isKnown(ROOT, "fr", "Typhive"), "dictionnaire chargé");
    git.nextPull = { conflicts: {}, disk: { [DICT]: JSON.stringify({ fr: ["Typhive", "Zorglub"] }) } };
    await gitPull(ROOT);
    await until(() => isKnown(ROOT, "fr", "Zorglub"), "mot du collègue connu après la récupération");
    await addWord(ROOT, "fr", "Bidule", "project");
    expect(JSON.parse(disk.files.get(DICT)!)).toEqual({ fr: ["Bidule", "Typhive", "Zorglub"] });
  });

  it("fichier du dictionnaire changé sur le disque sans que Typhive le sache : ajouter ou retirer un mot garde les autres", async () => {
    await setup({ "main.typ": "M", [DICT]: JSON.stringify({ fr: ["Alpha"] }) });
    await until(() => isKnown(ROOT, "fr", "Alpha"), "dictionnaire chargé");
    disk.files.set(DICT, JSON.stringify({ fr: ["Alpha", "Bêta"], en: ["Gamma"] }));
    await addWord(ROOT, "fr", "Delta", "project");
    expect(JSON.parse(disk.files.get(DICT)!)).toEqual({ fr: ["Alpha", "Bêta", "Delta"], en: ["Gamma"] });
    disk.files.set(DICT, JSON.stringify({ fr: ["Alpha", "Bêta", "Delta", "Epsilon"], en: ["Gamma"] }));
    await removeWord(ROOT, "fr", "Alpha", "project");
    expect(JSON.parse(disk.files.get(DICT)!)).toEqual({ fr: ["Bêta", "Delta", "Epsilon"], en: ["Gamma"] });
    expect(isKnown(ROOT, "fr", "Epsilon")).toBe(true);
    expect(isKnown(ROOT, "fr", "alpha")).toBe(false);
  });

  it("dictionnaire impossible à écrire : message clair, pas d'erreur silencieuse", async () => {
    disk.failWrite.add(DICT);
    await addWord(ROOT, "fr", "Mot", "project");
    expect(toasts().some((t) => t.startsWith("error:"))).toBe(true);
  });

  it("apostrophes typographiques : « aujourd’hui » ajouté = « aujourd'hui » reconnu", async () => {
    await addWord(ROOT, "fr", "Lab’Info", "project");
    expect(isKnown(ROOT, "fr", "lab'info")).toBe(true);
    expect(isKnown(ROOT, "fr", "LAB’INFO")).toBe(true);
  });

  it("après une synchronisation, les snippets ajoutés par un collègue sont là", async () => {
    git.nextPull = { conflicts: {}, disk: { [SNIP]: JSON.stringify({ Encadré: { prefix: "box", body: ["#box[$1]"] } }) } };
    expect(await syncNow(ROOT)).toBe(true);
    await until(() => (useStore.getState().projectSnippets[ROOT] ?? []).some((s) => s.name === "Encadré"), "snippet du collègue chargé");
  });
});

describe("grammaire en ligne", () => {
  it("seul le texte est envoyé (le code devient des espaces), règles ignorées et fautes d'orthographe déjà soulignées écartées", async () => {
    await setup(undefined, { grammarOn: true, spellLang: "fr" });
    const text = "#let x = 1\nIl a manger une pome.\n";
    const start = text.indexOf("Il");
    vi.mocked(api.spellZones).mockResolvedValue({ ranges: [{ from: start, to: text.length - 1 }], langs: [] } as never);
    const sent: string[] = [];
    vi.mocked(api.grammarCheck).mockImplementation((async (t: string) => {
      sent.push(t);
      const at = (w: string) => t.indexOf(w);
      return [
        { offset: at("manger"), length: 6, message: "Participe passé attendu", replacements: ["mangé"], rule: "PP" },
        { offset: at("pome"), length: 4, message: "Faute", replacements: ["pomme"], rule: "SPELL" },
        { offset: at("une"), length: 3, message: "Ignorée", replacements: [], rule: "IGNOREE" },
        { offset: 0, length: 4, message: "Dans le code", replacements: [], rule: "CODE" },
      ];
    }) as never);
    useStore.setState((s) => ({
      faults: { ...s.faults, [ROOT + "\0main.typ"]: [{ from: text.indexOf("pome"), to: text.indexOf("pome") + 4, word: "pome", lang: "fr" }] },
      settings: { ...s.settings, prefs: { ...s.settings.prefs, grammarIgnored: ["IGNOREE"] } },
    }));
    const found = await checkGrammar(ROOT, "main.typ", text);
    expect(sent[0]).not.toContain("#let");
    expect(sent[0]!.length).toBe(text.length); // positions exactes
    expect(found.map((f) => f.word)).toEqual(["manger"]);
    expect(found[0]!.grammar?.replacements).toEqual(["mangé"]);
    // Même texte : pas de nouvel envoi
    await checkGrammar(ROOT, "main.typ", text);
    expect(sent.length).toBe(1);
    // Hors ligne : rien n'est envoyé, les remarques disparaissent
    useStore.setState({ online: false });
    expect(await checkGrammar(ROOT, "main.typ", text + " ")).toEqual([]);
    expect(sent.length).toBe(1);
  });

  it("orthographe désactivée : grammaire coupée aussi ; service indisponible : un seul message", async () => {
    await setup(undefined, { grammarOn: true, spellEnabled: false });
    expect(await checkGrammar(ROOT, "main.typ", "Texte.")).toEqual([]);
    expect(vi.mocked(api.grammarCheck)).not.toHaveBeenCalled();
    await setup(undefined, { grammarOn: true, spellLang: "fr" });
    vi.mocked(api.spellZones).mockResolvedValue({ ranges: [{ from: 0, to: 6 }], langs: [] } as never);
    vi.mocked(api.grammarCheck).mockRejectedValue(new Error("Service saturé") as never);
    await checkGrammar(ROOT, "a.typ", "Texte.");
    await checkGrammar(ROOT, "b.typ", "Autre.");
    expect(toasts().filter((t) => t.includes("grammaire indisponible")).length).toBeLessThanOrEqual(1);
  });
});

describe("comptes GitHub", () => {
  const dominique = { ...user, login: "dominique", id: 43, name: "Dominique", noreply_email: "43+dominique@users.noreply.github.com" };
  const book = (active: string | null, logins: string[]) => ({ active, accounts: logins.map((login) => ({ login, name: login, avatar_url: "" })) });

  it("après une connexion, le projet ouvert se souvient du compte ; il rebascule dessus à la réouverture", async () => {
    vi.mocked(api.githubAccounts).mockResolvedValue(book("camille", ["camille", "dominique"]) as never);
    const { afterLogin } = await import("../actions");
    await afterLogin();
    expect(useStore.getState().accounts.map((a) => a.login)).toEqual(["camille", "dominique"]);
    expect((useStore.getState().settings.prefs["projectAccounts"] as Record<string, string>)[ROOT]).toBe("camille");
    // Plus tard, Dominique est le compte actif ; rouvrir le projet rebascule sur Camille, sans message
    useStore.setState({ user: dominique, panes: [], projects: {} });
    vi.mocked(api.githubSwitch).mockResolvedValue(user as never);
    await openProjectAt(ROOT, 0, { remember: false });
    expect(vi.mocked(api.githubSwitch).mock.calls).toEqual([["camille"]]);
    expect(useStore.getState().user?.login).toBe("camille");
    expect(toasts().filter((t) => t.startsWith("success: Compte GitHub"))).toEqual([]);
  });

  it("se déconnecter : s'il reste un autre compte, on passe dessus ; sinon plus personne", async () => {
    const { githubLogout } = await import("../actions");
    vi.mocked(api.githubLogout).mockResolvedValue(book("dominique", ["dominique"]) as never);
    vi.mocked(api.githubUser).mockResolvedValue(dominique as never);
    await githubLogout();
    expect(useStore.getState().user?.login).toBe("dominique");
    expect(toasts().at(-1)).toBe("info: Déconnecté ; compte actif : dominique");
    vi.mocked(api.githubLogout).mockResolvedValue(book(null, []) as never);
    await githubLogout("dominique");
    expect(useStore.getState().user).toBeNull();
    expect(useStore.getState().accounts).toEqual([]);
    expect(toasts().at(-1)).toBe("info: Déconnecté de GitHub");
  });
});
