// Ce que Typhive fait tout seul pendant qu'on travaille : mode simple (version + envoi toutes les N minutes),
// versions automatiques, sauvegardes locales. Règle d'or : une tâche automatique ne fait jamais surgir de fenêtre, ne
// perd rien, n'affiche pas d'erreur pour une simple coupure de réseau, et ne publie jamais la vraie adresse e-mail.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { autoVersionTick, backupTick, openProjectAt, setBuffer, simpleTick, AUTO_VERSION_SUBJECT, SIMPLE_SUBJECT } from "../actions";
import { getProject, useStore } from "../store";
import { installFakeApi, installFakeGit, seg, sleep, until, type FakeDisk, type FakeGit } from "./fake-api";

const ROOT = "C:/projets/auto";
const initialSettings = useStore.getState().settings;
const p = () => getProject(ROOT)!;
const toasts = () => useStore.getState().toasts.map((t) => `${t.kind}: ${t.text}`);
const realNow = Date.now.bind(Date);
let shift = 0;
/** Avance l'horloge de l'application (les délais des tâches automatiques se comptent en minutes). */
const advance = (minutes: number) => { shift += minutes * 60_000; };
const user = { login: "camille", id: 42, name: "Camille", avatar_url: "", noreply_email: "42+camille@users.noreply.github.com" };

let disk: FakeDisk;
let git: FakeGit;
const calls = (k: string) => git.log.filter((x) => x === k).length;

async function setup(prefs: Record<string, unknown>) {
  disk = installFakeApi({ "main.typ": "= Rapport\n" });
  git = installFakeGit(disk);
  vi.spyOn(Date, "now").mockImplementation(() => realNow() + shift);
  useStore.setState({
    panes: [], focus: 0, projects: {}, modal: null, toasts: [], online: true, user,
    settings: { ...initialSettings, autosave: true, prefs: { ...initialSettings.prefs, ...prefs } },
  });
  await openProjectAt(ROOT, 0, { remember: false });
  await until(() => !!p().git, "état Git chargé");
  advance(60); // délais écoulés
}

beforeEach(() => { shift += 24 * 3600_000; }); // chaque test part loin du précédent (horloges internes par projet)
afterEach(async () => {
  await sleep(30);
  vi.restoreAllMocks();
  useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], user: null, settings: initialSettings });
});

describe("mode simple : version et envoi automatiques", () => {
  it("enregistre la frappe, crée une version, récupère puis envoie — sans question ni message quand tout va bien", async () => {
    await setup({ gitSimple: true, gitSimpleMin: 10 });
    setBuffer(ROOT, "main.typ", "= Rapport\nPhrase du jour");
    await simpleTick();
    expect(disk.files.get("main.typ")).toBe("= Rapport\nPhrase du jour");
    expect(vi.mocked(api.gitCommit).mock.calls.map((c) => c[1])).toEqual([SIMPLE_SUBJECT]);
    expect(calls("gitPull")).toBe(1);
    expect(calls("gitPush")).toBe(1);
    expect(useStore.getState().modal).toBeNull();
    expect(toasts()).toEqual([]);
    // Pas de nouvelle synchronisation avant le délai choisi
    await simpleTick();
    expect(calls("gitPull")).toBe(1);
    advance(11);
    await simpleTick();
    expect(calls("gitPull")).toBe(2);
    expect(calls("gitCommit")).toBe(1); // rien de nouveau : pas de version vide
  });

  it("hors ligne : la version est créée sur l'ordinateur, rien n'est tenté sur GitHub, aucun message", async () => {
    await setup({ gitSimple: true });
    useStore.setState({ online: false });
    disk.files.set("main.typ", "modifié hors ligne");
    await simpleTick();
    expect(calls("gitCommit")).toBe(1);
    expect(calls("gitPull") + calls("gitPush")).toBe(0);
    expect(toasts()).toEqual([]);
  });

  it("coupure de réseau pendant la récupération : pas de message d'erreur (on réessaiera), la version reste", async () => {
    await setup({ gitSimple: true });
    disk.files.set("main.typ", "x");
    git.pullError = "Pas de connexion internet";
    await simpleTick();
    expect(calls("gitCommit")).toBe(1);
    expect(toasts().filter((t) => t.startsWith("error:"))).toEqual([]);
    expect(vi.mocked(api.logEvent).mock.calls.some((c) => c[0] === "INFO" && String(c[1]).includes("reportée"))).toBe(true);
  });

  it("conflit à la récupération : l'écran de conflit s'ouvre, rien n'est envoyé", async () => {
    await setup({ gitSimple: true });
    git.ahead = 1;
    git.nextPull = { conflicts: { "main.typ": [seg("a\n", "b\n")] } };
    await simpleTick();
    expect(p().conflict?.files).toEqual(["main.typ"]);
    expect(calls("gitPush")).toBe(0);
    expect(toasts().some((t) => t.startsWith("error:"))).toBe(true);
  });

  it("identité Git manquante et compte GitHub connecté : l'adresse « noreply » de GitHub est utilisée, jamais une autre", async () => {
    await setup({ gitSimple: true });
    git.identity = false;
    disk.files.set("main.typ", "x");
    await simpleTick();
    expect(vi.mocked(api.gitSetIdentity).mock.calls).toEqual([[ROOT, "Camille", "42+camille@users.noreply.github.com"]]);
    expect(calls("gitCommit")).toBe(1);
  });

  it("identité Git manquante sans compte GitHub : aucune fenêtre ne surgit pendant la frappe, un seul message", async () => {
    await setup({ gitSimple: true });
    useStore.setState({ user: null });
    git.identity = false;
    disk.files.set("main.typ", "x");
    await simpleTick();
    expect(useStore.getState().modal).toBeNull();
    expect(calls("gitCommit")).toBe(0);
    const n = toasts().length;
    expect(n).toBe(1);
    advance(11);
    await simpleTick();
    expect(useStore.getState().modal).toBeNull();
    expect(toasts().length).toBe(n); // pas répété toutes les 10 minutes
  });

  it("pas connecté à GitHub : la version est gardée sur l'ordinateur, le message n'est dit qu'une fois", async () => {
    await setup({ gitSimple: true });
    useStore.setState({ user: null });
    disk.files.set("main.typ", "x");
    await simpleTick();
    expect(calls("gitCommit")).toBe(1);
    expect(calls("gitPush")).toBe(0);
    expect(toasts().length).toBe(1);
    disk.files.set("main.typ", "y");
    advance(11);
    await simpleTick();
    expect(calls("gitCommit")).toBe(2);
    expect(toasts().length).toBe(1);
  });

  it("mode simple coupé, ou mode local : rien ne se passe", async () => {
    await setup({ gitSimple: false });
    disk.files.set("main.typ", "x");
    await simpleTick();
    await setup({ gitSimple: true, localMode: true });
    disk.files.set("main.typ", "x");
    await simpleTick();
    expect(calls("gitCommit") + calls("gitPull")).toBe(0);
  });
});

describe("versions automatiques (sans envoi)", () => {
  it("une version seulement s'il y a des changements, jamais pendant une fusion ni sans identité", async () => {
    await setup({ autoVersionMin: 5 });
    await autoVersionTick();
    expect(calls("gitCommit")).toBe(0); // rien de changé
    setBuffer(ROOT, "main.typ", "nouveau texte");
    await until(() => disk.files.get("main.typ") === "nouveau texte", "enregistré");
    await autoVersionTick();
    expect(vi.mocked(api.gitCommit).mock.calls.map((c) => c[1])).toEqual([AUTO_VERSION_SUBJECT]);
    disk.files.set("main.typ", "encore");
    await autoVersionTick();
    expect(calls("gitCommit")).toBe(1); // délai de 5 minutes pas écoulé
    advance(6);
    git.inMerge = true;
    await autoVersionTick();
    expect(calls("gitCommit")).toBe(1);
    git.inMerge = false;
    git.identity = false;
    await autoVersionTick();
    expect(calls("gitCommit")).toBe(1);
    git.identity = true;
    await autoVersionTick();
    expect(calls("gitCommit")).toBe(2);
    expect(useStore.getState().modal).toBeNull();
  });
});

describe("sauvegardes locales automatiques", () => {
  it("toutes les 10 minutes au plus ; un échec (disque plein) est réessayé à la minute suivante, sans message", async () => {
    await setup({ autoBackup: true });
    let fail = true;
    vi.mocked(api.backupNow).mockImplementation((async () => {
      if (fail) throw new Error("disque plein");
      return null;
    }) as never);
    await backupTick();
    expect(vi.mocked(api.backupNow)).toHaveBeenCalledTimes(1);
    fail = false;
    advance(1);
    await backupTick();
    expect(vi.mocked(api.backupNow)).toHaveBeenCalledTimes(2);
    advance(1);
    await backupTick();
    expect(vi.mocked(api.backupNow)).toHaveBeenCalledTimes(2); // réussie il y a 1 minute
    advance(10);
    await backupTick();
    expect(vi.mocked(api.backupNow)).toHaveBeenCalledTimes(3);
    expect(toasts()).toEqual([]);
  });
});
