// Parcours complets du gestionnaire de fichiers et des onglets, de bout en bout dans l'interface, avec un faux
// disque en mémoire derrière les mêmes commandes que l'application (src/lib/fake-api.ts). Les délais réels
// (enregistrement automatique 0,8 s après la dernière frappe) sont gardés : c'est là que se cachent les défauts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeTab, deleteEntry, importDropped, moveEntry, newFile, newFolder, openFile, openProjectAt, removeEntries, renameEntry, saveAll, setActive, setBuffer, setMainFile, reloadAll } from "../actions";
import { api } from "../api";
import { editors, type EditorHandle } from "./bridge";
import { dirtyPaths, getProject, useStore } from "../store";
import { answerModal, installFakeApi, installMemoryStorage, sleep, until, type FakeDisk } from "./fake-api";

const ROOT = "C:/projets/memoire";
let disk: FakeDisk;
const initialSettings = useStore.getState().settings;
const p = () => getProject(ROOT)!;
const toasts = () => useStore.getState().toasts.map((t) => `${t.kind}: ${t.text}`);

async function open(files: Record<string, string>) {
  disk = installFakeApi(files);
  await openProjectAt(ROOT, 0, { remember: false });
  await until(() => !!getProject(ROOT)?.tree.length, "arbre du projet chargé");
}

beforeEach(() => {
  installMemoryStorage();
  useStore.setState({ panes: [], focus: 0, projects: {}, modal: null, toasts: [], online: true, settings: { ...initialSettings, autosave: true } });
});
afterEach(async () => {
  await sleep(50);
  vi.restoreAllMocks();
  useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], settings: initialSettings });
});

describe("ouvrir, écrire, enregistrer", () => {
  it("ouvrir le dossier ouvre le fichier principal ; une frappe est enregistrée seule moins d'une seconde après", async () => {
    await open({ "main.typ": "= Titre\n", "chapitres/intro.typ": "Intro" });
    expect(p().main).toBe("main.typ");
    expect(p().tabs).toEqual(["main.typ"]);
    expect(p().buffers["main.typ"]).toBe("= Titre\n");
    setBuffer(ROOT, "main.typ", "= Titre\nBonjour");
    expect(dirtyPaths(p())).toEqual(["main.typ"]);
    await until(() => disk.files.get("main.typ") === "= Titre\nBonjour", "enregistrement automatique", 2000);
    expect(dirtyPaths(p())).toEqual([]);
  });

  it("frappe rapide : une seule écriture à la fin, et c'est toujours le dernier texte qui reste sur le disque", async () => {
    await open({ "main.typ": "" });
    let text = "";
    for (let i = 0; i < 40; i++) {
      text += "abcdefghij"[i % 10];
      setBuffer(ROOT, "main.typ", text);
      await sleep(i % 7 === 0 ? 30 : 2);
    }
    await until(() => disk.files.get("main.typ") === text, "dernier texte enregistré", 3000);
    expect(disk.writes.length).toBeLessThanOrEqual(2);
    // Enregistrements explicites concurrents (Ctrl+S répété pendant la frappe) : le disque finit sur le dernier texte
    const saves: Promise<boolean>[] = [];
    for (let i = 0; i < 10; i++) {
      text += i;
      setBuffer(ROOT, "main.typ", text);
      saves.push(saveAll(ROOT));
    }
    expect((await Promise.all(saves)).every(Boolean)).toBe(true);
    expect(disk.files.get("main.typ")).toBe(text);
    expect(disk.writes.at(-1)?.[1]).toBe(text);
  });

  it("écriture impossible : erreur affichée, le texte reste en mémoire (non enregistré), et fermer l'onglet demande confirmation", async () => {
    await open({ "main.typ": "A", "notes.typ": "N" });
    await openFile(ROOT, "notes.typ");
    disk.failWrite.add("notes.typ");
    setBuffer(ROOT, "notes.typ", "N modifié");
    expect(await saveAll(ROOT)).toBe(false);
    expect(toasts().some((t) => t.startsWith("error:") && t.includes("accès refusé"))).toBe(true);
    expect(p().buffers["notes.typ"]).toBe("N modifié");
    expect(dirtyPaths(p())).toEqual(["notes.typ"]);
    // Fermer : on demande ; « non » garde l'onglet et le texte
    const closing = closeTab(ROOT, "notes.typ");
    const m = await answerModal(false);
    expect(m.title).toBe("Fichier non enregistré");
    await closing;
    expect(p().tabs).toContain("notes.typ");
    expect(p().buffers["notes.typ"]).toBe("N modifié");
    // Le disque redevient accessible : l'enregistrement suivant passe
    disk.failWrite.clear();
    expect(await saveAll(ROOT)).toBe(true);
    expect(disk.files.get("notes.typ")).toBe("N modifié");
    await closeTab(ROOT, "notes.typ");
    expect(p().tabs).toEqual(["main.typ"]);
  });
});

describe("renommer, déplacer, supprimer pendant qu'on écrit", () => {
  it("supprimer un fichier juste après avoir tapé dans un autre ne perd pas la frappe", async () => {
    await open({ "main.typ": "Début", "brouillon.typ": "x" });
    setBuffer(ROOT, "main.typ", "Début et la suite tapée à l'instant");
    // Moins de 0,8 s plus tard (avant l'enregistrement automatique) : suppression d'un autre fichier
    const del = deleteEntry(ROOT, "brouillon.typ");
    await answerModal(true);
    await del;
    expect(disk.files.has("brouillon.typ")).toBe(false);
    expect(p().buffers["main.typ"]).toBe("Début et la suite tapée à l'instant");
    await until(() => disk.files.get("main.typ") === "Début et la suite tapée à l'instant", "frappe enregistrée", 2000);
  });

  it("supprimer plusieurs fichiers (fenêtre « fichiers inutilisés ») juste après une frappe ne la perd pas non plus", async () => {
    await open({ "main.typ": "Début", "a.png": "", "b.png": "" });
    setBuffer(ROOT, "main.typ", "Début, suite");
    expect(await removeEntries(ROOT, ["a.png", "b.png"])).toEqual(["a.png", "b.png"]);
    expect(p().buffers["main.typ"]).toBe("Début, suite");
    await until(() => disk.files.get("main.typ") === "Début, suite", "frappe enregistrée", 2000);
  });

  it("renommer un autre fichier juste après une frappe ne la perd pas", async () => {
    await open({ "main.typ": "Début", "chap.typ": "C" });
    setBuffer(ROOT, "main.typ", "Début modifié");
    const r = renameEntry(ROOT, "chap.typ");
    await answerModal("chapitres/chap.typ");
    await r;
    expect(disk.files.has("chapitres/chap.typ")).toBe(true);
    expect(p().buffers["main.typ"]).toBe("Début modifié");
    expect(disk.files.get("main.typ")).toBe("Début modifié");
  });

  it("renommer « code.typ » en « code » (extension oubliée) : l'extension est gardée, avec un message", async () => {
    await open({ "main.typ": '#include "code.typ"', "code.typ": "C" });
    await openFile(ROOT, "code.typ");
    const r = renameEntry(ROOT, "code.typ");
    await answerModal("code");
    await r;
    expect(disk.files.has("code")).toBe(false);
    expect(disk.files.get("code.typ")).toBe("C");
    expect(p().active).toBe("code.typ");
    expect(useStore.getState().toasts.some((t) => t.kind === "info" && t.text.includes("« code.typ »"))).toBe(true);
    // Un vrai nouveau nom sans extension : l'extension suit aussi (la mise à jour des #include est faite par le
    // moteur Rust et testée là-bas ; le faux disque ne la simule pas)
    const r2 = renameEntry(ROOT, "code.typ");
    await answerModal("chapitres/annexe");
    await r2;
    expect(disk.files.get("chapitres/annexe.typ")).toBe("C");
    expect(p().active).toBe("chapitres/annexe.typ");
  });

  it("un fichier déjà sans extension se renomme en « code.typ » ; un dossier ne reçoit jamais d'extension", async () => {
    await open({ "main.typ": "M", "code": "C", "images/a.png": "" });
    const r = renameEntry(ROOT, "code");
    await answerModal("code.typ");
    await r;
    expect(disk.files.get("code.typ")).toBe("C");
    const r2 = renameEntry(ROOT, "images");
    await answerModal("figures");
    await r2;
    expect(disk.files.has("figures/a.png")).toBe(true);
    expect(useStore.getState().toasts.some((t) => t.text.includes("L'extension a été gardée") && t.text.includes("figures"))).toBe(false);
  });

  it("un fichier ouvert renommé : son onglet, son texte non enregistré et le fichier principal suivent ; « Annuler » remet tout", async () => {
    await open({ "main.typ": "M", "chap.typ": "C" });
    await openFile(ROOT, "chap.typ");
    setBuffer(ROOT, "chap.typ", "C modifié");
    const r = renameEntry(ROOT, "chap.typ");
    await answerModal("parties/chap1.typ");
    await r;
    expect(p().tabs).toEqual(["main.typ", "parties/chap1.typ"]);
    expect(p().active).toBe("parties/chap1.typ");
    expect(p().buffers["parties/chap1.typ"]).toBe("C modifié");
    expect(disk.files.get("parties/chap1.typ")).toBe("C modifié");
    // Annuler (bouton du message)
    const undo = useStore.getState().toasts.find((t) => t.action?.label === "Annuler");
    expect(undo).toBeDefined();
    undo!.action!.run();
    await until(() => disk.files.has("chap.typ"), "annulation");
    await until(() => p().tabs.includes("chap.typ"), "onglet revenu");
    expect(p().buffers["chap.typ"]).toBe("C modifié");
    // Le fichier principal renommé reste le fichier principal
    const r2 = renameEntry(ROOT, "main.typ");
    await answerModal("these.typ");
    await r2;
    expect(p().main).toBe("these.typ");
  });

  it("supprimer un dossier ferme les onglets des fichiers qu'il contenait", async () => {
    await open({ "main.typ": "M", "annexes/a.typ": "A", "annexes/b.typ": "B", "autres/c.typ": "C" });
    await openFile(ROOT, "annexes/a.typ");
    await openFile(ROOT, "autres/c.typ");
    await openFile(ROOT, "annexes/b.typ");
    const del = deleteEntry(ROOT, "annexes");
    await answerModal(true);
    await del;
    expect(p().tabs).toEqual(["main.typ", "autres/c.typ"]);
    expect(Object.keys(p().buffers).sort()).toEqual(["autres/c.typ", "main.typ"]);
    expect(p().active === "main.typ" || p().active === "autres/c.typ").toBe(true);
  });

  it("le fichier principal et les consignes de l'IA ne se suppriment pas", async () => {
    await open({ "main.typ": "M", "settings/consignes-ia.md": "Sois bref." });
    await deleteEntry(ROOT, "main.typ");
    expect(disk.files.has("main.typ")).toBe(true);
    await deleteEntry(ROOT, "settings/consignes-ia.md");
    expect(disk.files.has("settings/consignes-ia.md")).toBe(true);
    expect(await removeEntries(ROOT, ["main.typ", "settings/consignes-ia.md"])).toEqual([]);
    expect(useStore.getState().modal).toBeNull();
    // Renommer les consignes sous un autre nom : refusé ; les déplacer : permis
    const r = renameEntry(ROOT, "settings/consignes-ia.md");
    await answerModal("settings/notes.md");
    await r;
    expect(disk.files.has("settings/consignes-ia.md")).toBe(true);
    const r2 = renameEntry(ROOT, "settings/consignes-ia.md");
    await answerModal("consignes-ia.md");
    await r2;
    expect(disk.files.get("consignes-ia.md")).toBe("Sois bref.");
  });
});

describe("créer", () => {
  it("nouveau fichier : « .typ » ajouté si besoin, ouvert tout de suite ; un nom déjà pris est refusé proprement", async () => {
    await open({ "main.typ": "M" });
    const a = newFile(ROOT, "chapitres");
    await answerModal("conclusion");
    await a;
    expect(disk.files.get("chapitres/conclusion.typ")).toBe("= Nouveau fichier\n");
    expect(p().active).toBe("chapitres/conclusion.typ");
    const b = newFile(ROOT, "chapitres");
    await answerModal("conclusion.typ");
    await b;
    expect(toasts().some((t) => t.includes("existe déjà"))).toBe(true);
    expect(disk.files.get("chapitres/conclusion.typ")).toBe("= Nouveau fichier\n");
    const c = newFile(ROOT, "");
    await answerModal("notes.md");
    await c;
    expect(disk.files.get("notes.md")).toBe("");
    // Fenêtre fermée sans nom : rien
    const n = disk.files.size;
    const d = newFile(ROOT, "");
    await answerModal(null);
    await d;
    expect(disk.files.size).toBe(n);
  });
});

describe("relire le disque", () => {
  it("après une récupération (le disque a changé) les onglets montrent le nouveau texte ; sinon la frappe en cours est gardée", async () => {
    await open({ "main.typ": "v1", "b.typ": "b1" });
    await openFile(ROOT, "b.typ");
    setActive(ROOT, "main.typ");
    const rev = p().rev["main.typ"] ?? 0;
    disk.files.set("main.typ", "v2 venue de GitHub");
    await reloadAll(ROOT);
    expect(p().buffers["main.typ"]).toBe("v2 venue de GitHub");
    expect(p().rev["main.typ"]).toBe(rev + 1);
    // Fichier disparu du disque : son onglet se ferme
    disk.files.delete("b.typ");
    await reloadAll(ROOT);
    expect(p().tabs).toEqual(["main.typ"]);
    // Frappe pas encore enregistrée, fichier inchangé sur le disque : la frappe reste
    setBuffer(ROOT, "main.typ", "v2 venue de GitHub + ma phrase");
    await reloadAll(ROOT);
    expect(p().buffers["main.typ"]).toBe("v2 venue de GitHub + ma phrase");
  });
});

describe("importer, dossiers, fichier principal", () => {
  it("nouveau dossier choisi puis fichiers glissés dedans ; « Insérer dans le code » écrit le chemin vu du fichier ouvert", async () => {
    await open({ "main.typ": "M", "chapitres/intro.typ": "I" });
    const f = newFolder(ROOT, "chapitres");
    await answerModal("figures/");
    await f;
    expect(p().selectedDir).toBe("chapitres/figures");
    vi.mocked(api.importPaths).mockImplementation((async (_r: string, dest: string, src: string[]) => src.map((s) => {
      const name = s.split(/[\\/]/).pop()!;
      disk.files.set(`${dest}/${name}`, "");
      return `${dest}/${name}`;
    })) as never);
    const inserted: string[] = [];
    editors[ROOT] = { insert: (t: string) => inserted.push(t) } as unknown as EditorHandle;
    await openFile(ROOT, "chapitres/intro.typ");
    await importDropped(["C:\\Users\\moi\\Images\\carte.png"]);
    expect(vi.mocked(api.importPaths).mock.calls.at(-1)).toEqual([ROOT, "chapitres/figures", ["C:\\Users\\moi\\Images\\carte.png"]]);
    const t = useStore.getState().toasts.at(-1)!;
    expect(t.text).toBe("1 fichier(s) importé(s) dans chapitres/figures/");
    t.action!.run();
    // Typst lit le chemin depuis le dossier de chapitres/intro.typ
    expect(inserted).toEqual(["#image(\"figures/carte.png\", width: 80%)\n"]);
    delete editors[ROOT];
  });

  it("aucun dossier choisi : les images vont dans assets/, les .typ à la racine", async () => {
    await open({ "main.typ": "M" });
    vi.mocked(api.importPaths).mockResolvedValue([] as never);
    await importDropped(["C:/a.png", "C:/b.typ"]);
    await importDropped(["C:/c.typ"]);
    expect(vi.mocked(api.importPaths).mock.calls.map((c) => c[1])).toEqual(["assets", ""]);
  });

  it("déplacer pendant qu'un fichier refuse d'être enregistré : rien ne bouge (les références réécrites écraseraient la frappe)", async () => {
    await open({ "main.typ": "#image(\"logo.png\")\n", "logo.png": "" });
    disk.failWrite.add("main.typ");
    setBuffer(ROOT, "main.typ", "#image(\"logo.png\")\nMa frappe\n");
    await moveEntry(ROOT, "logo.png", "images");
    expect(disk.files.has("logo.png")).toBe(true);
    expect(p().buffers["main.typ"]).toBe("#image(\"logo.png\")\nMa frappe\n");
    expect(toasts().some((t) => t.startsWith("error:") && t.includes("rien n'a été déplacé"))).toBe(true);
    // Disque de nouveau d'accord : le déplacement se fait ; glisser un dossier dans lui-même : ignoré
    disk.failWrite.clear();
    await moveEntry(ROOT, "logo.png", "images");
    expect(disk.files.has("images/logo.png")).toBe(true);
    const n = vi.mocked(api.renameEntry).mock.calls.length;
    await moveEntry(ROOT, "images", "images");
    await moveEntry(ROOT, "images", "images/sous");
    expect(vi.mocked(api.renameEntry).mock.calls.length).toBe(n);
  });

  it("choisir le fichier principal : l'aperçu repasse sur le fichier principal", async () => {
    await open({ "main.typ": "M", "these.typ": "T" });
    await setMainFile(ROOT, "these.typ");
    expect(p().main).toBe("these.typ");
    expect(p().compileMode).toBe("main");
    expect(toasts().at(-1)).toBe("success: « these.typ » est maintenant le fichier principal");
  });
});
