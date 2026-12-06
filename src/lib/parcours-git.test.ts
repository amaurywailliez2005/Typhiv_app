// Parcours Git complets dans l'interface : synchroniser avec conflits (texte et image), résoudre fichier par fichier,
// terminer la fusion puis envoyer ; enregistrer une version sans identité ; revenir à une ancienne version avec des
// modifications en cours ; étiquettes en ligne et hors ligne. Le moteur Git est imité en mémoire (src/lib/fake-api.ts
// pour les fichiers, une petite machine à états ici pour Git) : on vérifie ce que l'interface demande, dans quel ordre.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { abortMerge, finishMerge, gitCommit, setIdentity, gitCreateTag, gitDeleteTag, gitRestoreVersion, gitSync, openProjectAt, resolveConflictFile, setBuffer, setConflictChoice } from "../actions";
import { getProject, useStore } from "../store";
import { answerModal, installFakeApi, installFakeGit, seg, sleep, text, until, type FakeDisk, type FakeGit } from "./fake-api";

const ROOT = "C:/projets/equipe";
const initialSettings = useStore.getState().settings;
const p = () => getProject(ROOT)!;
const toasts = () => useStore.getState().toasts.map((t) => `${t.kind}: ${t.text}`);

let disk: FakeDisk;
let git: FakeGit;

const calls = (k: string) => git.log.filter((x) => x === k).length;

beforeEach(async () => {
  disk = installFakeApi({ "main.typ": "= Rapport\n", "chap.typ": "Chapitre", "logo.png": "" });
  git = installFakeGit(disk);
  useStore.setState({ panes: [], focus: 0, projects: {}, modal: null, toasts: [], online: true, settings: { ...initialSettings, autosave: true } });
  await openProjectAt(ROOT, 0, { remember: false });
  await until(() => !!p().git, "état Git chargé");
});
afterEach(async () => {
  await sleep(30);
  vi.restoreAllMocks();
  useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], settings: initialSettings });
});

describe("synchroniser avec des conflits", () => {
  it("texte puis image : chaque fichier se résout à son tour, la fusion se termine, puis l'envoi part", async () => {
    git.ahead = 1;
    git.nextPull = { conflicts: { "chap.typ": [text("Début\n"), seg("le mien\n", "le leur\n"), text("milieu\n"), seg("A\n", "B\n")], "logo.png": null } };
    await gitSync(ROOT);
    expect(calls("gitPush")).toBe(0);
    let c = p().conflict!;
    expect(c.files).toEqual(["chap.typ", "logo.png"]);
    expect(c.current).toBe("chap.typ");
    expect(c.binary).toBe(false);
    expect(c.choices).toEqual([null, null]);
    // Un seul choix fait : refusé avec un message, rien n'est envoyé au moteur
    setConflictChoice(ROOT, 0, { kind: "both" });
    await resolveConflictFile(ROOT);
    expect(calls("gitResolveConflicts")).toBe(0);
    expect(toasts().some((t) => t.includes("Choisissez une version pour chaque conflit"))).toBe(true);
    setConflictChoice(ROOT, 1, { kind: "custom", text: "Réécrit à la main\n" });
    await resolveConflictFile(ROOT);
    const sent = vi.mocked(api.gitResolveConflicts).mock.calls.at(-1)!;
    expect(sent[1]).toBe("chap.typ");
    expect(sent[2]).toEqual([{ choice: "both" }, { choice: "custom", text: "Réécrit à la main\n" }]);
    // Fichier suivant : l'image, traitée comme un fichier binaire (une seule question : quelle version garder)
    c = p().conflict!;
    expect(c.current).toBe("logo.png");
    expect(c.binary).toBe(true);
    expect(c.choices).toEqual([null]);
    setConflictChoice(ROOT, 0, { kind: "both" }); // impossible pour une image : ignoré
    await resolveConflictFile(ROOT);
    expect(calls("gitResolveSide")).toBe(0);
    setConflictChoice(ROOT, 0, { kind: "theirs" });
    await resolveConflictFile(ROOT);
    expect(vi.mocked(api.gitResolveSide).mock.calls.at(-1)).toEqual([ROOT, "logo.png", false]);
    expect(p().conflict?.files).toEqual([]);
    await finishMerge(ROOT);
    expect(p().conflict).toBeNull();
    expect(git.inMerge).toBe(false);
    // Synchroniser de nouveau : cette fois l'envoi part
    await gitSync(ROOT);
    expect(calls("gitPush")).toBe(1);
    expect(git.ahead).toBe(0);
    // Rien n'a été tapé pendant ce temps : pas de fausse alerte « Remettre ma frappe »
    expect(useStore.getState().toasts.some((t) => t.action?.label === "Remettre ma frappe")).toBe(false);
  });

  it("« Annuler la fusion » demande confirmation, puis tout redevient comme avant", async () => {
    git.nextPull = { conflicts: { "chap.typ": [seg("x\n", "y\n")] } };
    await gitSync(ROOT);
    expect(p().conflict?.files).toEqual(["chap.typ"]);
    const a = abortMerge(ROOT);
    await answerModal(true);
    await a;
    expect(p().conflict).toBeNull();
    expect(git.inMerge).toBe(false);
  });

  it("la frappe en cours est enregistrée avant de récupérer, et les fichiers modifiés par la récupération sont relus", async () => {
    setBuffer(ROOT, "main.typ", "= Rapport\nMa phrase");
    git.nextPull = { conflicts: {}, disk: { "chap.typ": "Chapitre modifié par une collègue" } };
    await gitSync(ROOT);
    expect(disk.files.get("main.typ")).toBe("= Rapport\nMa phrase");
    await until(() => p().buffers["main.typ"] === "= Rapport\nMa phrase", "frappe gardée");
    // Rouvrir chap.typ montre la version récupérée
    expect(await api.readText(ROOT, "chap.typ")).toBe("Chapitre modifié par une collègue");
  });

  it("un fichier que le disque refuse d'enregistrer : la récupération est reportée (elle pourrait écraser la frappe)", async () => {
    setBuffer(ROOT, "chap.typ", "ma frappe pas encore sur le disque");
    disk.failWrite.add("chap.typ");
    git.nextPull = { conflicts: {}, disk: { "chap.typ": "version de la collègue" } };
    await gitSync(ROOT);
    expect(calls("gitPull")).toBe(0);
    expect(p().buffers["chap.typ"]).toBe("ma frappe pas encore sur le disque");
    expect(toasts().some((t) => t.includes("la récupération est reportée"))).toBe(true);
  });

  it("frappe pendant la récupération dans un fichier qu'elle modifie : la version reçue s'affiche, « Remettre ma frappe » la rend", async () => {
    await (await import("../actions")).openFile(ROOT, "chap.typ");
    vi.mocked(api.gitPull).mockImplementation((async () => {
      setBuffer(ROOT, "chap.typ", "Chapitre + tapé pendant la récupération"); // l'utilisateur tape pendant ce temps
      disk.files.set("chap.typ", "Chapitre revu par la collègue");
      return { up_to_date: false, conflicts: [], message: "Changements récupérés" };
    }) as never);
    await gitSync(ROOT);
    expect(p().buffers["chap.typ"]).toBe("Chapitre revu par la collègue");
    const back = useStore.getState().toasts.find((t) => t.action?.label === "Remettre ma frappe");
    expect(back?.text).toContain("chap.typ");
    back!.action!.run();
    expect(p().buffers["chap.typ"]).toBe("Chapitre + tapé pendant la récupération");
    // Fichier non touché par la récupération : rien à dire
    expect(useStore.getState().toasts.filter((t) => t.action?.label === "Remettre ma frappe").length).toBe(1);
  });

  it("hors ligne : la synchronisation ne fait rien (pas d'erreur Git bizarre)", async () => {
    useStore.setState({ online: false });
    await gitSync(ROOT);
    expect(calls("gitPull") + calls("gitPush")).toBe(0);
  });
});

describe("enregistrer une version", () => {
  it("sans identité Git : la fenêtre d'identité s'ouvre, puis la version est créée avec le texte en cours", async () => {
    git.identity = false;
    await openProjectAt(ROOT, 0, { remember: false });
    useStore.setState((s) => ({ projects: { ...s.projects, [ROOT]: { ...s.projects[ROOT]!, git: { ...s.projects[ROOT]!.git!, identity_missing: true } } } }));
    setBuffer(ROOT, "main.typ", "= Rapport\nAvant la version");
    expect(await gitCommit(ROOT, "Première version")).toBe(false);
    const m = useStore.getState().modal as { type: string; then?: () => void };
    expect(m.type).toBe("identity");
    expect(calls("gitCommit")).toBe(0);
    expect(disk.files.get("main.typ")).toBe("= Rapport\nAvant la version"); // enregistré avant même de demander
    // Comme la fenêtre d'identité : enregistrer le nom et l'e-mail, fermer, puis reprendre
    expect(await setIdentity(ROOT, "Camille", "c@x.fr")).toBe(true);
    useStore.setState({ modal: null });
    m.then!();
    await until(() => calls("gitCommit") === 1, "version créée après l'identité");
  });

  it("un fichier impossible à enregistrer : aucune version n'est créée (elle serait incomplète)", async () => {
    setBuffer(ROOT, "chap.typ", "texte");
    disk.failWrite.add("chap.typ");
    expect(await gitCommit(ROOT, "Version")).toBe(false);
    expect(calls("gitCommit")).toBe(0);
    expect(toasts().some((t) => t.includes("la version n'a pas été créée"))).toBe(true);
  });

  it("revenir à une ancienne version avec des modifications en cours : elles sont d'abord gardées dans une version", async () => {
    useStore.setState((s) => ({ projects: { ...s.projects, [ROOT]: { ...s.projects[ROOT]!, git: { ...s.projects[ROOT]!.git!, files: [{ path: "main.typ", index: " ", worktree: "M", conflicted: false }] } } } }));
    const r = gitRestoreVersion(ROOT, "0123456789", "0123456", "Ancienne version");
    const m = await answerModal(true);
    expect(m.title).toBe("Revenir à cette version");
    await r;
    const commits = vi.mocked(api.gitCommit).mock.calls.map((c) => c[1]);
    expect(commits).toEqual(["Sauvegarde avant retour en arrière", "Retour à « Ancienne version »"]);
    expect(git.log.indexOf("gitRestoreVersion")).toBeGreaterThan(git.log.indexOf("gitCommit"));
  });
});

describe("annuler les modifications d'un fichier", () => {
  it("demande d'abord ; « oui » remet la dernière version, y compris ce qui venait d'être tapé ; les autres fichiers gardent leur frappe", async () => {
    vi.mocked(api.gitDiscard).mockImplementation((async (_r: string, path: string) => {
      disk.files.set(path, git.committed.get(path)!);
    }) as never);
    const { gitDiscard, openFile } = await import("../actions");
    await openFile(ROOT, "chap.typ");
    setBuffer(ROOT, "chap.typ", "Chapitre raté");
    setBuffer(ROOT, "main.typ", "= Rapport\nà garder");
    // « Non » : rien ne change
    const a = gitDiscard(ROOT, "chap.typ");
    const m = await answerModal(false);
    expect(m.title).toBe("Annuler les modifications");
    await a;
    expect(p().buffers["chap.typ"]).toBe("Chapitre raté");
    const b = gitDiscard(ROOT, "chap.typ");
    await answerModal(true);
    await b;
    expect(disk.files.get("chap.typ")).toBe("Chapitre");
    expect(p().buffers["chap.typ"]).toBe("Chapitre");
    expect(p().buffers["main.typ"]).toBe("= Rapport\nà garder");
    expect(disk.files.get("main.typ")).toBe("= Rapport\nà garder");
  });
});

describe("étiquettes", () => {
  it("en ligne : envoyée tout de suite ; hors ligne : gardée pour le prochain envoi ; envoi raté : message clair", async () => {
    await gitCreateTag(ROOT, "abc", "v1", "");
    expect(vi.mocked(api.gitShareTag).mock.calls.at(-1)).toEqual([ROOT, "v1", false]);
    useStore.setState({ online: false });
    await gitCreateTag(ROOT, "abc", "v2", "");
    expect(calls("gitShareTag")).toBe(1);
    expect(toasts().some((t) => t.includes("hors ligne"))).toBe(true);
    useStore.setState({ online: true });
    git.shareFails = true;
    await gitCreateTag(ROOT, "abc", "v3", "");
    expect(toasts().some((t) => t.startsWith("error:") && t.includes("pas envoyée sur GitHub"))).toBe(true);
    git.shareFails = false;
    const d = gitDeleteTag(ROOT, "v1");
    const m = await answerModal(true);
    expect(m.title).toBe("Supprimer l'étiquette");
    await d;
    expect(vi.mocked(api.gitShareTag).mock.calls.at(-1)).toEqual([ROOT, "v1", true]);
  });
});
