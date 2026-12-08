// Dossiers épinglés : règles de la liste (doublons, casse sous Windows, noms affichés) et parcours dans l'interface
// (épingler, désépingler, réordonner, épingler un dossier choisi, ouvrir depuis le menu). Faux moteur : src/lib/fake-api.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dialogs = vi.hoisted(() => ({ open: [] as unknown[] }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(async () => dialogs.open.shift() ?? null), save: vi.fn(async () => null) }));

import { api } from "../api";
import { movePinnedFolder, openProjectAt, pinPickedFolder, togglePinFolder, unpinFolder } from "../actions";
import { translate } from "../i18n";
import { useStore, type Project } from "../store";
import { installFakeApi, sleep, until } from "./fake-api";
import { MAX_PINNED, PINNED_PREF, isPinned, movePinned, pathKey, pinnedFolders, pinnedLabels, samePath, togglePinned } from "./pinned";

describe("liste des dossiers épinglés", () => {
  it("un même dossier écrit autrement reste le même (barres, « / » final, casse sous Windows)", () => {
    expect(samePath("C:\\Docs\\These", "c:/docs/these/")).toBe(true);
    expect(samePath("\\\\serveur\\Partage\\X", "//SERVEUR/partage/x")).toBe(true);
    // Sous macOS et Linux, la casse compte : deux dossiers différents.
    expect(samePath("/home/cam/These", "/home/cam/these")).toBe(false);
    expect(samePath("/home/cam/these/", "/home/cam/these")).toBe(true);
    expect(pathKey("C:\\")).toBe("c:/");
    expect(pathKey("/")).toBe("/");
  });

  it("réglage abîmé ou absent : liste vide ; entrées invalides et doublons écartés", () => {
    expect(pinnedFolders({})).toEqual([]);
    expect(pinnedFolders({ [PINNED_PREF]: "C:/x" })).toEqual([]);
    expect(pinnedFolders({ [PINNED_PREF]: ["C:/a", 3, "", "  ", null, "c:\\A\\", "C:/b"] })).toEqual(["C:/a", "C:/b"]);
    const many = Array.from({ length: MAX_PINNED + 5 }, (_, i) => `C:/p${i}`);
    expect(pinnedFolders({ [PINNED_PREF]: many })).toHaveLength(MAX_PINNED);
  });

  it("épingler ajoute à la fin, désépingler retire ; liste pleine : refus", () => {
    expect(togglePinned([], "C:/a")).toEqual(["C:/a"]);
    expect(togglePinned(["C:/a", "C:/b"], "c:\\B")).toEqual(["C:/a"]);
    const full = Array.from({ length: MAX_PINNED }, (_, i) => `C:/p${i}`);
    expect(togglePinned(full, "C:/nouveau")).toBeNull();
    expect(togglePinned(full, "C:/p3")).toHaveLength(MAX_PINNED - 1); // retirer reste possible
    expect(isPinned(["C:/a"], "c:/A/")).toBe(true);
  });

  it("monter et descendre, sans sortir de la liste", () => {
    const l = ["C:/a", "C:/b", "C:/c"];
    expect(movePinned(l, "C:/b", -1)).toEqual(["C:/b", "C:/a", "C:/c"]);
    expect(movePinned(l, "C:/b", 1)).toEqual(["C:/a", "C:/c", "C:/b"]);
    expect(movePinned(l, "C:/a", -1)).toBe(l);
    expect(movePinned(l, "C:/c", 1)).toBe(l);
    expect(movePinned(l, "C:/inconnu", 1)).toBe(l);
  });

  it("noms affichés : le nom du dossier, ou « parent/nom » si deux dossiers épinglés s'appellent pareil", () => {
    expect(pinnedLabels(["C:\\Docs\\These", "C:/Cours/memoire", "D:/Archives/Memoire/", "E:/"])).toEqual(["These", "Cours/memoire", "Archives/Memoire", "E:"]);
    expect(pinnedLabels([])).toEqual([]);
  });
});

const initialSettings = useStore.getState().settings;
const toasts = () => useStore.getState().toasts.map((t) => `${t.kind}: ${t.text}`);
const pins = () => pinnedFolders(useStore.getState().settings.prefs);

describe("épingler dans l'interface", () => {
  beforeEach(() => {
    dialogs.open = [];
    installFakeApi({ "main.typ": "= Thèse\n" });
    useStore.setState({ panes: [], focus: 0, projects: {}, modal: null, toasts: [], settings: { ...initialSettings, prefs: { autre: 1 } } });
  });
  afterEach(async () => {
    await sleep(20);
    vi.restoreAllMocks();
    useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], settings: initialSettings });
  });

  it("épingler puis désépingler : gardé dans les réglages, sans toucher aux autres réglages", async () => {
    expect(await togglePinFolder("C:/projets/these")).toBe(true);
    expect(pins()).toEqual(["C:/projets/these"]);
    expect(useStore.getState().settings.prefs["autre"]).toBe(1);
    const saved = vi.mocked(api.saveSettings).mock.calls.at(-1)![0];
    expect(saved.prefs[PINNED_PREF]).toEqual(["C:/projets/these"]);
    await togglePinFolder("C:/projets/memoire");
    await movePinnedFolder("C:/projets/memoire", -1);
    expect(pins()).toEqual(["C:/projets/memoire", "C:/projets/these"]);
    await unpinFolder("c:\\projets\\THESE");
    expect(pins()).toEqual(["C:/projets/memoire"]);
    await unpinFolder("C:/jamais-epingle"); // rien à faire, aucune écriture inutile
    expect(pins()).toEqual(["C:/projets/memoire"]);
  });

  it("liste pleine : message clair, rien n'est enregistré", async () => {
    const full = Array.from({ length: MAX_PINNED }, (_, i) => `C:/p${i}`);
    useStore.setState({ settings: { ...initialSettings, prefs: { [PINNED_PREF]: full } } });
    vi.mocked(api.saveSettings).mockClear();
    expect(await togglePinFolder("C:/nouveau")).toBe(false);
    expect(api.saveSettings).not.toHaveBeenCalled();
    expect(toasts()).toEqual([`info: Vous avez déjà ${MAX_PINNED} dossiers épinglés : désépinglez-en un d'abord.`]);
  });

  it("« Épingler un autre dossier… » : le dossier choisi est épinglé sans être ouvert", async () => {
    dialogs.open = ["D:/Cours/memoire"];
    await pinPickedFolder();
    expect(pins()).toEqual(["D:/Cours/memoire"]);
    expect(api.openProject).not.toHaveBeenCalled();
    expect(toasts()).toEqual(["success: Dossier épinglé : il est dans le menu « 📌 Épinglés »."]);
    // Le même dossier une deuxième fois : déjà là, on ne le retire pas par erreur.
    dialogs.open = ["d:\\cours\\memoire\\"];
    await pinPickedFolder();
    expect(pins()).toEqual(["D:/Cours/memoire"]);
    expect(toasts().at(-1)).toBe("info: Ce dossier est déjà épinglé.");
    // Fenêtre fermée sans choisir : rien ne change.
    await pinPickedFolder();
    expect(pins()).toEqual(["D:/Cours/memoire"]);
  });

  it("ouvrir un dossier épinglé l'ouvre comme un projet", async () => {
    await togglePinFolder("C:/projets/these");
    await openProjectAt(pins()[0]!, 0, { remember: false });
    await until(() => useStore.getState().panes[0] === "C:/projets/these", "projet ouvert");
    expect(vi.mocked(api.openProject).mock.calls[0]![0]).toBe("C:/projets/these");
  });

  it("textes traduits en anglais et en allemand", () => {
    for (const k of ["Dossiers épinglés", "📌 Épingler ce dossier", "Désépingler ce dossier", "Épingler un autre dossier…", "📌 Épinglés ({n}) ▾", "Dossier épinglé : il est dans le menu « 📌 Épinglés »."]) {
      expect(translate(k, "en"), `EN : ${k}`).not.toBe(k);
      expect(translate(k, "de"), `DE : ${k}`).not.toBe(k);
    }
  });
});

// ───────────── fichiers épinglés ─────────────

import { forgetPinnedFiles, isFilePinned, pinnedFileLabel, pinnedFiles, renamePinnedFiles, toggleFilePinned, MAX_PINNED_FILES, PINNED_FILES_PREF, type PinnedFile } from "./pinned";
import { moveEntry, openPinnedFile, removeEntries, togglePinFile } from "../actions";
import { getProject } from "../store";

describe("liste des fichiers épinglés", () => {
  const A = "C:/projets/these";
  it("réglage abîmé : liste vide ; entrées incomplètes et doublons écartés", () => {
    expect(pinnedFiles({})).toEqual([]);
    expect(pinnedFiles({ [PINNED_FILES_PREF]: { root: A, path: "x" } })).toEqual([]);
    expect(pinnedFiles({ [PINNED_FILES_PREF]: [{ root: A, path: "a.typ" }, { root: "c:\\projets\\THESE\\", path: "a.typ" }, { root: A }, null, "a.typ", { root: A, path: "" }, { root: A, path: "b.typ" }] }))
      .toEqual([{ root: A, path: "a.typ" }, { root: A, path: "b.typ" }]);
  });
  it("épingler, désépingler ; le même nom dans deux projets reste deux fichiers ; liste pleine : refus", () => {
    let l: PinnedFile[] = toggleFilePinned([], A, "intro.typ")!;
    l = toggleFilePinned(l, "C:/projets/memoire", "intro.typ")!;
    expect(l).toHaveLength(2);
    expect(isFilePinned(l, "c:/projets/these/", "intro.typ")).toBe(true);
    expect(isFilePinned(l, A, "Intro.typ")).toBe(false); // le chemin dans le projet garde sa casse
    expect(toggleFilePinned(l, A, "intro.typ")).toEqual([{ root: "C:/projets/memoire", path: "intro.typ" }]);
    const full = Array.from({ length: MAX_PINNED_FILES }, (_, i) => ({ root: A, path: `f${i}.typ` }));
    expect(toggleFilePinned(full, A, "nouveau.typ")).toBeNull();
  });
  it("renommer ou déplacer un fichier ou son dossier : l'épingle suit, seulement dans ce projet", () => {
    const l: PinnedFile[] = [{ root: A, path: "chap/intro.typ" }, { root: A, path: "chapitre.typ" }, { root: "C:/autre", path: "chap/intro.typ" }];
    expect(renamePinnedFiles(l, A, "chap", "parties")).toEqual([{ root: A, path: "parties/intro.typ" }, { root: A, path: "chapitre.typ" }, { root: "C:/autre", path: "chap/intro.typ" }]);
    expect(renamePinnedFiles(l, A, "chapitre.typ", "ch1.typ")[1]).toEqual({ root: A, path: "ch1.typ" });
    expect(renamePinnedFiles(l, A, "rien.typ", "x.typ")).toBe(l);
  });
  it("supprimer un fichier ou son dossier : l'épingle disparaît, seulement dans ce projet", () => {
    const l: PinnedFile[] = [{ root: A, path: "chap/intro.typ" }, { root: A, path: "chapitre.typ" }, { root: "C:/autre", path: "chap/intro.typ" }];
    expect(forgetPinnedFiles(l, A, "chap")).toEqual([{ root: A, path: "chapitre.typ" }, { root: "C:/autre", path: "chap/intro.typ" }]);
    expect(forgetPinnedFiles(l, A, "cha")).toBe(l); // « cha » n'est pas le dossier « chap »
  });
  it("nom affiché : le fichier et son projet", () => {
    expect(pinnedFileLabel({ root: "C:\\projets\\these", path: "chap/intro.typ" })).toEqual({ name: "intro.typ", project: "these" });
  });
});

describe("fichiers épinglés dans l'interface", () => {
  const ROOT = "C:/projets/these";
  const filePins = () => pinnedFiles(useStore.getState().settings.prefs);
  beforeEach(() => {
    installFakeApi({ "main.typ": "= Thèse\n#include \"chap/intro.typ\"\n", "chap/intro.typ": "Intro\n", "notes.typ": "Notes\n" });
    useStore.setState({ panes: [], focus: 0, projects: {}, modal: null, toasts: [], home: true, settings: { ...initialSettings, autosave: true, prefs: {} } });
  });
  afterEach(async () => {
    await sleep(20);
    vi.restoreAllMocks();
    useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], settings: initialSettings });
  });

  it("depuis le menu, un fichier épinglé ouvre son projet puis le fichier", async () => {
    await togglePinFile(ROOT, "chap/intro.typ");
    expect(filePins()).toEqual([{ root: ROOT, path: "chap/intro.typ" }]);
    await openPinnedFile(filePins()[0]!);
    expect(useStore.getState().panes).toEqual([ROOT]);
    expect(getProject(ROOT)!.active).toBe("chap/intro.typ");
    expect(useStore.getState().home).toBe(false);
  });

  it("fichier disparu en dehors de Typhive : message clair et bouton pour le désépingler", async () => {
    await togglePinFile(ROOT, "ancien.typ");
    await openPinnedFile(filePins()[0]!);
    const tt = useStore.getState().toasts.at(-1)!;
    expect(tt.kind).toBe("error");
    expect(tt.text).toBe("« ancien.typ » n'existe plus dans ce projet (renommé ou supprimé en dehors de Typhive ?).");
    tt.action!.run();
    await until(() => filePins().length === 0, "désépinglé");
  });

  it("déplacé dans Typhive : l'épingle suit ; supprimé : elle disparaît", async () => {
    await openProjectAt(ROOT, 0, { remember: false });
    await until(() => !!getProject(ROOT)?.tree.length, "arbre chargé");
    await togglePinFile(ROOT, "chap/intro.typ");
    await togglePinFile(ROOT, "notes.typ");
    await moveEntry(ROOT, "chap/intro.typ", "");
    expect(filePins()).toEqual([{ root: ROOT, path: "intro.typ" }, { root: ROOT, path: "notes.typ" }]);
    expect(await removeEntries(ROOT, ["notes.typ"])).toEqual(["notes.typ"]);
    expect(filePins()).toEqual([{ root: ROOT, path: "intro.typ" }]);
  });

  it("textes traduits en anglais et en allemand", () => {
    for (const k of ["Fichiers épinglés", "📌 Épingler le fichier ouvert ({name})", "Désépingler le fichier ouvert ({name})", "Ouvrir le fichier épinglé : {name} ({project})", "« {f} » n'existe plus dans ce projet (renommé ou supprimé en dehors de Typhive ?)."]) {
      expect(translate(k, "en"), `EN : ${k}`).not.toBe(k);
      expect(translate(k, "de"), `DE : ${k}`).not.toBe(k);
    }
  });
});

// ───────────── page d'accueil : section « Épinglés », repliable comme « Récents » ─────────────

describe("page d'accueil : section « Épinglés »", { timeout: 30_000 }, () => {
  // Affichage hors fenêtre (react-dom/server) : zustand y lit l'état de départ du magasin, on y place donc les réglages du test.
  const init = useStore.getInitialState();
  const savedSettings = init.settings;
  const show = async () => {
    init.settings = useStore.getState().settings;
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { PinnedSection } = await import("../components/PinnedMenu");
    return renderToStaticMarkup(createElement(PinnedSection));
  };
  afterEach(() => { init.settings = savedSettings; useStore.setState({ settings: initialSettings }); });

  it("un dossier ou fichier par ligne, dans l'ordre, avec le nombre ; rien d'autre qu'un en-tête une fois repliée", async () => {
    useStore.setState({ settings: { ...initialSettings, prefs: {
      [PINNED_PREF]: ["C:/projets/these", "D:/cours/memoire"],
      pinnedFiles: [{ root: "C:/projets/these", path: "chap/intro.typ" }],
    } } });
    const html = await show();
    expect(html).toContain("Épinglés");
    expect(html).toContain("(3)");
    const order = ["📁 these", "📁 memoire", "📄 intro.typ"].map((s) => html.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain("these › chap/intro.typ");
    expect(html).toContain("Épingler un dossier…");
    expect(html).not.toContain('role="menu"'); // plus un menu déroulant
    useStore.setState({ settings: { ...useStore.getState().settings, prefs: { ...useStore.getState().settings.prefs, welcomePinnedOpen: false } } });
    const folded = await show();
    expect(folded).toContain("(3)");
    expect(folded).not.toContain("📁 these");
  });

  it("la barre de gauche n'a plus de bouton 📌, même avec des éléments épinglés", async () => {
    useStore.setState({ settings: { ...initialSettings, prefs: { [PINNED_PREF]: ["C:/projets/these"] } } });
    init.settings = useStore.getState().settings;
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { ActivityBar } = await import("../components/Shell");
    const html = renderToStaticMarkup(createElement(ActivityBar));
    expect(html).toContain('aria-label="Accueil"'); // la barre est bien affichée
    expect(html).not.toContain("📌");
    expect(html).not.toContain('aria-label="Épinglés"');
  });

  it("l'en-tête d'un projet ouvert n'a plus de menu 📌 à côté du nom", async () => {
    const root = "C:/projets/Aide_C";
    const project = {
      root, name: "Aide_C", tree: [{ path: "main.typ", is_dir: false, kind: "typst" }], main: "main.typ", tabs: [], active: null,
      buffers: {}, saved: {}, rev: {}, compileMode: "main",
      compile: { ok: true, busy: false, ms: 0, words: 0, diagnostics: [], pages: [], done: true },
      git: null, log: [], conflict: null, view: "both", selectedDir: "", collapsed: [],
    } as unknown as Project;
    useStore.setState({ settings: { ...initialSettings, prefs: { [PINNED_PREF]: [root] } } });
    const saved = { settings: init.settings, projects: init.projects, panes: init.panes };
    Object.assign(init, { settings: useStore.getState().settings, projects: { [root]: project }, panes: [root] });
    try {
      const { createElement } = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");
      const { Pane } = await import("../components/Pane");
      const html = renderToStaticMarkup(createElement(Pane, { index: 0, root }));
      expect(html).toContain("Aide_C"); // l'en-tête est bien affiché
      expect(html).toContain("Fichier principal");
      expect(html).not.toContain("📌");
    } finally {
      Object.assign(init, saved);
    }
  });

  it("rien d'épinglé : la section dit comment faire", async () => {
    useStore.setState({ settings: { ...initialSettings, prefs: {} } });
    const html = await show();
    expect(html).toContain("(0)");
    expect(html).toContain("Rien d&#x27;épinglé pour l&#x27;instant");
  });

  it("textes de la section traduits en anglais et en allemand", () => {
    for (const k of ["Épinglés", "Épingler un dossier…", "Choisir un dossier à garder sous la main", "Rien d'épinglé pour l'instant. Survolez un projet dans « Récents » et cliquez sur 📌, ou cliquez sur 📌 à côté d'un fichier dans un projet.", "Épingler : ce dossier sera dans « Épinglés », juste au-dessus"]) {
      expect(translate(k, "en"), `EN : ${k}`).not.toBe(k);
      expect(translate(k, "de"), `DE : ${k}`).not.toBe(k);
    }
  });
});
