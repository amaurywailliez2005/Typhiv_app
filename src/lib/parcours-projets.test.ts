// Parcours « projet » de bout en bout dans l'interface : fermer un dossier (avec frappe pas encore enregistrée,
// avec des versions à envoyer, hors ligne, avec un disque qui refuse d'écrire), dupliquer, archives zip, modifier un
// modèle personnel, sauvegardes locales, snippets du projet. Faux disque en mémoire : src/lib/fake-api.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dialogs = vi.hoisted(() => ({ open: [] as unknown[], save: [] as unknown[] }));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(async () => dialogs.open.shift() ?? null),
  save: vi.fn(async () => dialogs.save.shift() ?? null),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn(async () => undefined), openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));

import { api, type Snippet } from "../api";
import {
  backupNow, backupRestore, closeFolder, closePane, duplicateProject, editTemplate, exportSnippets, findByPrefix, finishTemplateEdit, goHome,
  importSnippets, leaveProjectDetailed, moveSnippetScope, openProjectAt, persistSnippets, setBuffer, zipExport, zipImport,
} from "../actions";
import { getProject, useStore } from "../store";
import { answerModal, installFakeApi, installFakeGit, sleep, until, type FakeDisk, type FakeGit } from "./fake-api";

const ROOT = "C:/projets/these";
const initialSettings = useStore.getState().settings;
const p = () => getProject(ROOT)!;
const toasts = () => useStore.getState().toasts.map((t) => `${t.kind}: ${t.text}`);
const user = { login: "camille", id: 42, name: "Camille", avatar_url: "", noreply_email: "42+camille@users.noreply.github.com" };
const called = (k: keyof typeof api) => vi.mocked(api[k]).mock.calls;

let disk: FakeDisk;

async function open(files: Record<string, string>, root = ROOT) {
  disk = installFakeApi(files);
  await openProjectAt(root, 0, { remember: false });
  await until(() => !!getProject(root)?.tree.length, "arbre chargé");
}

beforeEach(() => {
  dialogs.open = [];
  dialogs.save = [];
  useStore.setState({ panes: [], focus: 0, projects: {}, modal: null, toasts: [], online: true, user, templateEdit: {}, snippets: [], projectSnippets: {}, settings: { ...initialSettings, autosave: true } });
});
afterEach(async () => {
  await sleep(30);
  vi.restoreAllMocks();
  useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], user: null, templateEdit: {}, snippets: [], projectSnippets: {}, settings: initialSettings });
});

describe("fermer un dossier", () => {
  it("« Fermer ce dossier » juste après avoir tapé : la frappe est enregistrée avant que le projet ne quitte la mémoire", async () => {
    await open({ "main.typ": "Début" });
    setBuffer(ROOT, "main.typ", "Début et la phrase tapée à l'instant");
    await closeFolder(0);
    expect(useStore.getState().panes).toEqual([]);
    expect(getProject(ROOT)).toBeUndefined();
    await until(() => disk.files.get("main.typ") === "Début et la phrase tapée à l'instant", "frappe enregistrée", 2000);
    await sleep(900); // l'enregistrement automatique prévu ne réécrit rien d'ancien
    expect(disk.files.get("main.typ")).toBe("Début et la phrase tapée à l'instant");
  });

  it("fermer directement le volet (sans question) garde aussi la frappe en cours", async () => {
    await open({ "main.typ": "A" });
    setBuffer(ROOT, "main.typ", "A + B");
    closePane(0);
    await until(() => disk.files.get("main.typ") === "A + B", "frappe enregistrée", 2000);
  });

  it("disque qui refuse d'écrire : « Fermer ce dossier » demande avant de perdre la frappe ; « non » garde tout ouvert", async () => {
    await open({ "main.typ": "A" });
    disk.failWrite.add("main.typ");
    setBuffer(ROOT, "main.typ", "texte précieux");
    const c = closeFolder(0);
    const m = await answerModal(false);
    expect(m.title).toBe("Fichiers non enregistrés");
    expect(await c).toBe(false);
    expect(useStore.getState().panes).toEqual([ROOT]);
    expect(p().buffers["main.typ"]).toBe("texte précieux");
    const c2 = closeFolder(0);
    await answerModal(true);
    expect(await c2).toBe(true);
    expect(useStore.getState().panes).toEqual([]);
  });

  it("sans Git : rien à demander (bouton du volet) ; bouton Accueil : « Voulez-vous vraiment quitter ? »", async () => {
    await open({ "main.typ": "A" });
    expect(await leaveProjectDetailed(ROOT, false)).toBe("clean");
    expect(useStore.getState().modal).toBeNull();
    const a = leaveProjectDetailed(ROOT, true);
    const m = await answerModal("stay");
    expect(m.title).toBe("Fermer le projet");
    expect(await a).toBe("stay");
    const b = leaveProjectDetailed(ROOT, true);
    await answerModal("close");
    expect(await b).toBe("answered");
  });

  describe("avec Git et GitHub", () => {
    let git: FakeGit;
    beforeEach(async () => {
      await open({ "main.typ": "= Thèse\n" });
      git = installFakeGit(disk);
    });

    it("modifications pas encore envoyées : « Envoyer et fermer » crée la version, récupère puis envoie", async () => {
      setBuffer(ROOT, "main.typ", "= Thèse\nChapitre 1");
      const a = leaveProjectDetailed(ROOT, true);
      const m = (await answerModal("go")) as unknown as { message: string };
      expect(m.message).toContain("pas encore sur GitHub");
      expect(await a).toBe("answered");
      expect(disk.files.get("main.typ")).toBe("= Thèse\nChapitre 1");
      expect(String(called("gitCommit").at(-1)?.[1])).toMatch(/^Modifications du /);
      expect(git.log.indexOf("gitPull")).toBeLessThan(git.log.indexOf("gitPush"));
      expect(git.ahead).toBe(0);
    });

    it("l'envoi échoue : on le dit et on demande ; « non » = on reste, rien n'est perdu", async () => {
      git.ahead = 2;
      git.online = false; // GitHub injoignable au moment d'envoyer
      const a = leaveProjectDetailed(ROOT, true);
      await answerModal("go");
      const m = await answerModal(false);
      expect(m.title).toBe("Fermer le projet");
      expect(await a).toBe("stay");
      expect(git.ahead).toBe(2);
      expect(toasts().some((t) => t.startsWith("error:"))).toBe(true);
    });

    it("hors ligne : on propose une version gardée sur l'ordinateur, sans rien tenter sur GitHub", async () => {
      useStore.setState({ online: false });
      disk.files.set("main.typ", "= Thèse\nhors ligne");
      const a = leaveProjectDetailed(ROOT, true);
      const m = (await answerModal("go")) as unknown as { message: string };
      expect(m.message).toContain("hors ligne");
      expect(await a).toBe("answered");
      expect(git.log.filter((x) => x === "gitCommit").length).toBe(1);
      expect(git.log.filter((x) => x === "gitPull" || x === "gitPush").length).toBe(0);
    });

    it("« Fermer sans rien faire » : aucune version, aucun envoi ; Accueil ferme ensuite tous les volets", async () => {
      disk.files.set("main.typ", "changé");
      const h = goHome();
      await answerModal("close");
      await h;
      expect(git.log.filter((x) => x === "gitCommit" || x === "gitPush").length).toBe(0);
      expect(useStore.getState().panes).toEqual([]);
      expect(getProject(ROOT)).toBeUndefined();
    });

    it("Accueil puis « Rester » : le projet reste ouvert, avec sa frappe", async () => {
      setBuffer(ROOT, "main.typ", "ma frappe");
      const h = goHome();
      await answerModal("stay");
      await h;
      expect(useStore.getState().panes).toEqual([ROOT]);
      expect(p().buffers["main.typ"]).toBe("ma frappe");
    });
  });
});

describe("dupliquer, archives, modèles", () => {
  it("dupliquer : la frappe est enregistrée avant la copie, l'historique n'est demandé que pour un dépôt Git", async () => {
    await open({ "main.typ": "M" });
    setBuffer(ROOT, "main.typ", "M modifié");
    vi.mocked(api.projectDuplicate).mockImplementation((async () => {
      expect(disk.files.get("main.typ")).toBe("M modifié"); // la copie part du texte à jour
      return "C:/projets/these (copie)";
    }) as never);
    dialogs.open.push("C:/projets");
    const d = duplicateProject(ROOT);
    const m = await answerModal("these (copie)");
    expect(m.title).toBe("Dupliquer ce projet");
    await d;
    expect(called("projectDuplicate").at(-1)).toEqual([ROOT, "C:/projets", "these (copie)", false]);
    expect(useStore.getState().panes).toEqual(["C:/projets/these (copie)"]);
  });

  it("dupliquer : nom vide ou dossier non choisi = rien ; enregistrement impossible = copie annulée", async () => {
    await open({ "main.typ": "M" });
    const a = duplicateProject(ROOT);
    await answerModal("   ");
    await a;
    const b = duplicateProject(ROOT);
    await answerModal("copie"); // puis la fenêtre « dossier » est fermée sans choix
    await b;
    disk.failWrite.add("main.typ");
    setBuffer(ROOT, "main.typ", "ne s'enregistre pas");
    dialogs.open.push("C:/projets");
    const c = duplicateProject(ROOT);
    await answerModal("copie");
    await c;
    expect(called("projectDuplicate")).toEqual([]);
    expect(toasts().some((t) => t.includes("la copie est annulée"))).toBe(true);
  });

  it("exporter en zip : la frappe est enregistrée avant ; importer : l'archive est dépliée dans le dossier choisi puis ouverte", async () => {
    await open({ "main.typ": "M" });
    setBuffer(ROOT, "main.typ", "M à jour");
    vi.mocked(api.zipExport).mockImplementation((async () => {
      expect(disk.files.get("main.typ")).toBe("M à jour");
      return 3;
    }) as never);
    dialogs.save.push("C:/sauve/these.zip");
    await zipExport(ROOT, false);
    expect(called("zipExport").at(-1)).toEqual([ROOT, "C:/sauve/these.zip", false]);
    expect(toasts().some((t) => t.includes("Archive créée (3 fichiers"))).toBe(true);
    // Annulé dans la fenêtre « Enregistrer sous » : rien
    await zipExport(ROOT, true);
    expect(called("zipExport").length).toBe(1);
    // Import
    vi.mocked(api.zipImport).mockResolvedValue(5 as never);
    dialogs.open.push("C:/Téléchargements/rapport v2.zip", "C:/projets");
    const i = zipImport();
    const m = (await answerModal("rapport v2")) as unknown as { initial: string };
    expect(m.initial).toBe("rapport v2");
    await i;
    expect(called("zipImport").at(-1)).toEqual(["C:/Téléchargements/rapport v2.zip", "C:/projets/rapport v2"]);
    expect(useStore.getState().panes).toContain("C:/projets/rapport v2");
  });

  it("modifier un modèle personnel : « Enregistrer » écrit les fichiers, ferme le modèle et met son aperçu à jour", async () => {
    disk = installFakeApi({ "main.typ": "Modèle" });
    vi.mocked(api.templatePath).mockResolvedValue("C:/modeles/lettre" as never);
    await editTemplate("tpl-1", "Lettre");
    await until(() => !!getProject("C:/modeles/lettre")?.tree.length, "modèle ouvert");
    expect(called("openProject").at(-1)).toEqual(["C:/modeles/lettre", false]); // pas dans les projets récents
    setBuffer("C:/modeles/lettre", "main.typ", "Modèle amélioré");
    // Disque qui refuse : le modèle reste ouvert
    disk.failWrite.add("main.typ");
    await finishTemplateEdit("C:/modeles/lettre");
    expect(useStore.getState().panes).toEqual(["C:/modeles/lettre"]);
    disk.failWrite.clear();
    await finishTemplateEdit("C:/modeles/lettre");
    expect(disk.files.get("main.typ")).toBe("Modèle amélioré");
    expect(useStore.getState().panes).toEqual([]);
    expect(called("templateTouch")).toEqual([["tpl-1"]]);
    expect(useStore.getState().templateEdit).toEqual({});
  });
});

describe("sauvegardes locales", () => {
  it("restaurer : demande, enregistre la frappe d'abord, puis montre le texte restauré", async () => {
    await open({ "main.typ": "v3" });
    setBuffer(ROOT, "main.typ", "v3 + frappe");
    vi.mocked(api.backupRestore).mockImplementation((async () => {
      expect(disk.files.get("main.typ")).toBe("v3 + frappe"); // l'état actuel est sauvegardé avec la frappe
      disk.files.set("main.typ", "v1 d'hier");
      return 1;
    }) as never);
    // « Annuler » : rien
    const a = backupRestore(ROOT, "b1", "4 décembre");
    await answerModal(false);
    expect(await a).toBe(false);
    expect(called("backupRestore")).toEqual([]);
    const b = backupRestore(ROOT, "b1", "4 décembre");
    const m = (await answerModal(true)) as unknown as { message: string };
    expect(m.message).toContain("4 décembre");
    expect(await b).toBe(true);
    expect(p().buffers["main.typ"]).toBe("v1 d'hier");
    expect(p().saved["main.typ"]).toBe("v1 d'hier");
  });

  it("sauvegarder maintenant : la frappe part d'abord ; « rien n'a changé » est dit simplement", async () => {
    await open({ "main.typ": "x" });
    setBuffer(ROOT, "main.typ", "y");
    vi.mocked(api.backupNow).mockImplementation((async () => {
      expect(disk.files.get("main.typ")).toBe("y");
      return null;
    }) as never);
    await backupNow(ROOT);
    expect(toasts()).toEqual(["success: Rien n'a changé depuis la dernière sauvegarde"]);
  });
});

describe("snippets", () => {
  const global = (name: string, prefix: string, body: string): Snippet => ({ id: "g-" + name, name, category: "Perso", prefix, body, description: "", shortcut: "", scope: "global" });
  const vscode = (o: Record<string, { prefix: string; body: string[] }>) => JSON.stringify(o, null, 2);

  it("importer dans le projet : écrit .vscode/typst.code-snippets, ignore les doublons, le projet passe avant l'application", async () => {
    await open({ "main.typ": "M" });
    await persistSnippets([global("Figure", "fig", "#figure()"), global("Note", "note", "#note[]")]);
    vi.mocked(api.readExternalText).mockResolvedValue(vscode({ Figure: { prefix: "fig", body: ["#figure(image(\"$1\"))"] }, Tableau: { prefix: "tab", body: ["#table()"] } }) as never);
    dialogs.open.push("C:/a.code-snippets");
    await importSnippets("project", ROOT);
    expect(useStore.getState().projectSnippets[ROOT]?.map((s) => s.name)).toEqual(["Figure", "Tableau"]);
    expect(disk.files.get(".vscode/typst.code-snippets")).toContain("Tableau");
    expect(findByPrefix(ROOT, "fig")?.body).toBe("#figure(image(\"$1\"))");
    expect(findByPrefix(ROOT, "note")?.body).toBe("#note[]");
    // Même fichier une deuxième fois : rien en double
    dialogs.open.push("C:/a.code-snippets");
    await importSnippets("project", ROOT);
    expect(useStore.getState().projectSnippets[ROOT]?.length).toBe(2);
    expect(toasts().at(-1)).toContain("déjà présent");
    // Fichier illisible : message clair, rien ne change
    vi.mocked(api.readExternalText).mockResolvedValue("{ pas du json" as never);
    dialogs.open.push("C:/b.code-snippets");
    await importSnippets("global", null);
    expect(toasts().at(-1)).toMatch(/^error: Fichier de snippets illisible/);
    expect(useStore.getState().snippets.length).toBe(2);
  });

  it("déplacer un snippet dans le projet puis le rendre à l'application : il n'est jamais perdu ni en double", async () => {
    await open({ "main.typ": "M" });
    const s = global("Encadré", "box", "#box[$1]");
    await persistSnippets([s]);
    await moveSnippetScope(ROOT, s);
    expect(useStore.getState().snippets).toEqual([]);
    const inProject = useStore.getState().projectSnippets[ROOT]!;
    expect(inProject.map((x) => x.name)).toEqual(["Encadré"]);
    expect(disk.files.get(".vscode/typst.code-snippets")).toContain("Encadré");
    await moveSnippetScope(ROOT, inProject[0]!);
    expect(useStore.getState().snippets.map((x) => x.name)).toEqual(["Encadré"]);
    expect(useStore.getState().projectSnippets[ROOT]).toEqual([]);
  });

  it("déplacer dans le projet alors que le fichier ne peut pas être écrit : le snippet reste dans l'application", async () => {
    await open({ "main.typ": "M" });
    const s = global("Encadré", "box", "#box[$1]");
    await persistSnippets([s]);
    disk.failWrite.add(".vscode/typst.code-snippets");
    await moveSnippetScope(ROOT, s);
    expect(useStore.getState().snippets.map((x) => x.name)).toEqual(["Encadré"]);
    expect(useStore.getState().projectSnippets[ROOT] ?? []).toEqual([]);
    expect(toasts().some((t) => t.startsWith("error:"))).toBe(true);
    // Dans l'autre sens : réglages de l'application impossibles à enregistrer → le snippet reste dans le projet
    disk.failWrite.clear();
    await moveSnippetScope(ROOT, s);
    const inProject = useStore.getState().projectSnippets[ROOT]!;
    expect(inProject.map((x) => x.name)).toEqual(["Encadré"]);
    vi.mocked(api.saveSnippets).mockRejectedValue(new Error("disque plein") as never);
    await moveSnippetScope(ROOT, inProject[0]!);
    expect(useStore.getState().projectSnippets[ROOT]?.map((x) => x.name)).toEqual(["Encadré"]);
    expect(disk.files.get(".vscode/typst.code-snippets")).toContain("Encadré");
    expect(useStore.getState().snippets).toEqual([]);
  });

  it("exporter : fichier au format VS Code relisible", async () => {
    await open({ "main.typ": "M" });
    await persistSnippets([global("Figure", "fig", "#figure(\n  $1\n)")]);
    dialogs.save.push("C:/export/mes.code-snippets");
    await exportSnippets("global", null);
    const [dir, name, text] = called("writeExternalText").at(-1)!;
    expect([dir, name]).toEqual(["C:/export", "mes.code-snippets"]);
    const parsed = JSON.parse(String(text)) as Record<string, { prefix: string; body: string[] }>;
    expect(parsed["Figure"]?.prefix).toBe("fig");
    expect(parsed["Figure"]?.body.join("\n")).toBe("#figure(\n  $1\n)");
  });
});
