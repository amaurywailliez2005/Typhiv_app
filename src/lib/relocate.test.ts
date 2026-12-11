// Renommer ou déplacer un projet : tout ce que Typhive retient au sujet du dossier suit, le projet ouvert est enregistré,
// fermé puis rouvert, et rien ne change si le disque ou GitHub refuse. Faux moteur : src/lib/fake-api.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, type TeamRepo } from "../api";
import { moveProject, openProjectAt, renameBlocked, renameProject, renameTeamProject, setBuffer } from "../actions";
import { useStore } from "../store";
import { answerModal, installFakeApi, sleep, type FakeDisk } from "./fake-api";
import { movedPath, movedValue, moveStorage } from "./relocate";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));

const A = "C:\\Projets\\these", B = "C:\\Projets\\Mémoire";

describe("le chemin suit partout", () => {
  it("le dossier lui-même, ce qu'il contient, et rien d'autre", () => {
    expect(movedPath(A, A, B)).toBe(B);
    expect(movedPath("c:/projets/THESE/", A, B)).toBe(B);
    expect(movedPath("C:\\Projets\\these\\img", A, B)).toBe("C:\\Projets\\Mémoire\\img");
    expect(movedPath("C:/Projets/these/img/a", A, B)).toBe("C:\\Projets\\Mémoire\\img\\a");
    for (const p of ["C:\\Projets\\these2", "C:\\Projets", "these", "dark", "", "D:\\Projets\\these"]) expect(movedPath(p, A, B)).toBe(p);
    expect(movedPath("/home/a/x", "/home/a", "/srv/b")).toBe("/srv/b/x");
    expect(movedPath("/home/A/x", "/home/a", "/srv/b")).toBe("/home/A/x"); // la casse compte hors de Windows
  });
  it("dans tous les réglages, quelle que soit leur forme", () => {
    const prefs = {
      pinnedFolders: ["D:\\autre", A], pinnedFiles: [{ root: A, path: "main.typ" }], projectAccounts: { [A]: "ecole", "D:\\x": "perso" },
      spellOff: { [A]: ["annexes/"] }, theme: "dark", n: 3, on: true, rien: null,
    };
    expect(movedValue(prefs, A, B)).toEqual({
      pinnedFolders: ["D:\\autre", B], pinnedFiles: [{ root: B, path: "main.typ" }], projectAccounts: { [B]: "ecole", "D:\\x": "perso" },
      spellOff: { [B]: ["annexes/"] }, theme: "dark", n: 3, on: true, rien: null,
    });
  });
  it("onglets ouverts, lecture seule et commentaires déjà annoncés ; une mémoire abîmée ne bloque rien", () => {
    installFakeApi({});
    localStorage.setItem("typhive-sessions", JSON.stringify({ [A]: { tabs: ["a.typ"] }, autre: {} }));
    localStorage.setItem("typhive-readonly", JSON.stringify({ "c:/projets/these": "labo/these" }));
    localStorage.setItem("typhive-seen-mentions", JSON.stringify(["c:/projets/these|a.typ|x1", "d:/z|a.typ|x2"]));
    moveStorage(localStorage, A, B);
    expect(JSON.parse(localStorage.getItem("typhive-sessions")!)).toEqual({ [B]: { tabs: ["a.typ"] }, autre: {} });
    expect(JSON.parse(localStorage.getItem("typhive-readonly")!)).toEqual({ "c:/projets/mémoire": "labo/these" });
    expect(JSON.parse(localStorage.getItem("typhive-seen-mentions")!)).toEqual(["c:/projets/mémoire|a.typ|x1", "d:/z|a.typ|x2"]);
    localStorage.setItem("typhive-sessions", "{pas du json");
    expect(() => moveStorage(localStorage, B, A)).not.toThrow();
  });
});

const initial = useStore.getState().settings;
const user = { login: "cam", id: 1, name: "Cam", avatar_url: "", noreply_email: "" };
const toasts = () => useStore.getState().toasts.map((x) => x.text).join("\n");
const info = (can_admin: boolean) => ({ owner: "labo", name: "these", private: true, html_url: "h", personal: false, can_write: true, can_admin });

describe("parcours", () => {
  let disk: FakeDisk;
  beforeEach(() => {
    disk = installFakeApi({ "main.typ": "= Thèse\n", "b.typ": "b" });
    vi.mocked(api.githubRepoInfo).mockResolvedValue(info(true) as never);
    vi.mocked(api.projectRenameRight).mockResolvedValue("labo/these");
    vi.mocked(api.projectRelocate).mockImplementation(async (_r, o) => ({ path: o.parent ? `${o.parent}\\these` : `C:\\Projets\\${o.name}`, left_behind: false, repo: o.repoName ? `labo/${o.repoName}` : null }));
    useStore.setState({ panes: [], focus: 0, projects: {}, modal: null, toasts: [], notices: [], online: true, user, accounts: [user], teams: null, readOnly: {}, settings: { ...initial, recent_projects: ["D:\\autre", A], prefs: { pinnedFolders: [A], projectAccounts: { [A]: "cam" } } } });
  });
  afterEach(async () => { await sleep(20); vi.restoreAllMocks(); useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], user: null, accounts: [], settings: initial }); });

  it("« Renommer partout » : ordinateur et GitHub, texte en cours enregistré, projet rouvert au même endroit", async () => {
    await openProjectAt("D:\\autre");
    await openProjectAt(A, 1);
    setBuffer(A, "main.typ", "= Thèse modifiée\n");
    useStore.setState((s) => ({ panes: [...s.panes].reverse() })); // le projet est à gauche
    const run = renameProject(A);
    expect((await answerModal("Mémoire de fin d'études")).type).toBe("prompt");
    const q = (await answerModal("all")) as { message?: string };
    expect(q.message).toContain("labo/Memoire-de-fin-d-etudes");
    await run;
    const to = "C:\\Projets\\Mémoire de fin d'études";
    expect(api.projectRelocate).toHaveBeenCalledExactlyOnceWith(A, { name: "Mémoire de fin d'études", repoName: "Memoire-de-fin-d-etudes" });
    expect(disk.files.get("main.typ")).toBe("= Thèse modifiée\n");
    expect(vi.mocked(api.writeText).mock.invocationCallOrder.at(-1)!).toBeLessThan(vi.mocked(api.projectRelocate).mock.invocationCallOrder[0]!); // enregistré avant
    const s = useStore.getState();
    expect(s.panes).toEqual([to, "D:\\autre"]);
    expect(s.focus).toBe(0);
    expect(s.settings.recent_projects).toEqual(["D:\\autre", to]);
    expect(s.settings.prefs).toEqual({ pinnedFolders: [to], projectAccounts: { [to]: "cam" } });
    expect(toasts()).toContain("sur GitHub");
  });

  it("« Seulement sur l'ordinateur », ou projet qui n'est pas sur GitHub : aucun dépôt n'est touché", async () => {
    let run = renameProject(A);
    await answerModal("Mémoire"); await answerModal("here"); await run;
    expect(api.projectRelocate).toHaveBeenLastCalledWith(A, { name: "Mémoire" });
    vi.mocked(api.projectRenameRight).mockResolvedValue(null);
    run = renameProject(B);
    await answerModal("Autre"); await run; // aucune question sur GitHub
    expect(api.projectRelocate).toHaveBeenLastCalledWith(B, { name: "Autre" });
  });

  it("pas administrateur : refusé avant toute question, rien n'est renommé ; déplacer sa copie reste permis", async () => {
    vi.mocked(api.projectRenameRight).mockRejectedValue("Seul un administrateur du projet « labo/these » peut le renommer.");
    await renameProject(A);
    await renameTeamProject({ name: "these", full_name: "labo/these", can_admin: false, local_path: A } as TeamRepo);
    expect(useStore.getState().modal).toBeNull();
    expect(toasts()).toContain("Seul un administrateur du projet « labo/these »");
    expect(api.projectRelocate).not.toHaveBeenCalled();
    vi.mocked(openDialog).mockResolvedValueOnce("D:\\Cours" as never);
    await moveProject(A);
    expect(api.projectRelocate).toHaveBeenCalledExactlyOnceWith(A, { parent: "D:\\Cours" });
  });

  it("boutons « Renommer » : retirés quand on sait déjà que le projet est à un autre administrateur", () => {
    const teams = (can_admin: boolean, local_path: string | null = "c:/projets/these/") => ({ teams: [{ repos: [{ can_admin, local_path }] }] }) as never;
    expect(renameBlocked({ teams: teams(false), readOnly: {} }, A)).toBe(true);
    expect(renameBlocked({ teams: null, readOnly: { [A]: "labo/these" } }, A)).toBe(true);
    for (const x of [teams(true), teams(false, "C:/autre"), teams(false, null), null]) expect(renameBlocked({ teams: x, readOnly: {} }, A)).toBe(false);
  });

  it("annulé à une étape ou l'autre, ou nom inchangé : rien", async () => {
    for (const steps of [[null], ["these"], ["Mémoire", null]]) {
      const run = renameProject(A);
      for (const x of steps) await answerModal(x);
      await run;
    }
    expect(api.projectRelocate).not.toHaveBeenCalled();
  });

  it("refus du disque ou de GitHub : le projet est rouvert tel qu'il était, réglages inchangés", async () => {
    await openProjectAt(A);
    vi.mocked(api.projectRelocate).mockRejectedValue("Rien n'a changé. GitHub refuse");
    const run = renameProject(A);
    await answerModal("Mémoire"); await answerModal("all"); await run;
    expect(useStore.getState().panes).toEqual([A]);
    expect(useStore.getState().settings.recent_projects).toContain(A);
    expect(toasts()).toContain("Rien n'a changé");
  });

  it("un fichier qui ne peut pas être enregistré : on ne touche à rien et le projet reste ouvert", async () => {
    await openProjectAt(A);
    disk.failWrite.add("main.typ");
    setBuffer(A, "main.typ", "perdu ?");
    const run = renameProject(A);
    await answerModal("Mémoire"); await answerModal("here"); await run;
    expect(api.projectRelocate).not.toHaveBeenCalled();
    expect(useStore.getState().projects[A]!.buffers["main.typ"]).toBe("perdu ?");
    disk.failWrite.clear();
  });

  it("« Déplacer » : choisir un dossier ; le même dossier ou « Annuler » ne fait rien", async () => {
    vi.mocked(openDialog).mockResolvedValueOnce(null as never).mockResolvedValueOnce("c:/Projets" as never).mockResolvedValueOnce("D:\\Cours" as never);
    await moveProject(A); await moveProject(A);
    expect(api.projectRelocate).not.toHaveBeenCalled();
    await moveProject(A);
    expect(api.projectRelocate).toHaveBeenCalledExactlyOnceWith(A, { parent: "D:\\Cours" });
    expect(useStore.getState().settings.recent_projects).toContain("D:\\Cours\\these");
    expect(useStore.getState().panes).toEqual([]); // il n'était pas ouvert : il ne s'ouvre pas
  });

  it("projet d'équipe absent de l'ordinateur : renommé sur GitHub seulement", async () => {
    vi.mocked(api.githubRenameRepo).mockResolvedValue("labo/guide-2027" as never);
    const run = renameTeamProject({ name: "guide", full_name: "labo/guide", local_path: null } as TeamRepo);
    await answerModal("Guide 2027"); await run;
    expect(api.githubRenameRepo).toHaveBeenCalledExactlyOnceWith("labo/guide", "Guide-2027");
    expect(api.projectRelocate).not.toHaveBeenCalled();
  });
});
