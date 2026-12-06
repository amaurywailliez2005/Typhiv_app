// Aides à l'écriture, de bout en bout dans l'interface : mise en forme du code, renommer une étiquette dans tout le
// projet, image collée, export PDF/PNG, compilation du fichier ouvert. L'éditeur est remplacé par un petit éditeur en
// mémoire (même interface que CodeMirror pour ce qui sert ici). Faux disque : src/lib/fake-api.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dialogs = vi.hoisted(() => ({ save: [] as unknown[] }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(async () => null), save: vi.fn(async () => dialogs.save.shift() ?? null) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn(async () => undefined), openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));

import { api } from "../api";
import { commitPastedImage, compileTarget, exportDoc, formatCurrent, openFile, openProjectAt, renameLabel, setBuffer, setCompileMode } from "../actions";
import { editors, refsCache, type EditorHandle } from "./bridge";
import { getProject, useStore } from "../store";
import { answerModal, installFakeApi, sleep, until, type FakeDisk } from "./fake-api";

const ROOT = "C:/projets/memoire";
const initialSettings = useStore.getState().settings;
const p = () => getProject(ROOT)!;
const toasts = () => useStore.getState().toasts.map((t) => `${t.kind}: ${t.text}`);
const called = (k: keyof typeof api) => vi.mocked(api[k]).mock.calls;

let disk: FakeDisk;
/** Éditeur en mémoire : le texte du fichier actif, relié au store comme le vrai (chaque changement = setBuffer). */
let editorText = "";
const inserted: string[] = [];
function fakeEditor(): EditorHandle {
  const set = (t: string) => { editorText = t; const a = p().active; if (a) setBuffer(ROOT, a, t); };
  return {
    insert: (t: string) => { inserted.push(t); set(editorText + t); },
    getText: () => editorText,
    replaceAll: (t: string) => set(t),
  } as unknown as EditorHandle;
}

beforeEach(async () => {
  dialogs.save = [];
  inserted.length = 0;
  disk = installFakeApi({ "main.typ": "#include \"chapitres/intro.typ\"\n", "chapitres/intro.typ": "= Intro <intro>\nVoir @intro.\n", "images/.keep": "" });
  useStore.setState({ panes: [], focus: 0, projects: {}, modal: null, toasts: [], settings: { ...initialSettings, autosave: true } });
  await openProjectAt(ROOT, 0, { remember: false });
  await until(() => !!p().tree.length, "arbre chargé");
  editors[ROOT] = fakeEditor();
});
afterEach(async () => {
  await sleep(30);
  delete editors[ROOT];
  delete refsCache[ROOT];
  vi.restoreAllMocks();
  useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], settings: initialSettings });
});

describe("mettre en forme le code", () => {
  it("remplace le texte par la version mise en forme ; « déjà bien présenté » si rien ne change", async () => {
    await openFile(ROOT, "chapitres/intro.typ");
    editorText = p().buffers["chapitres/intro.typ"]!;
    vi.mocked(api.formatTypst).mockImplementation((async (t: string) => t.replace("Voir", "Voir  ").replace("Voir  ", "Voir")) as never);
    await formatCurrent();
    expect(toasts().at(-1)).toBe("info: Le code était déjà bien présenté.");
    vi.mocked(api.formatTypst).mockImplementation((async (t: string) => t.toUpperCase()) as never);
    await formatCurrent();
    expect(editorText).toBe("= INTRO <INTRO>\nVOIR @INTRO.\n");
    expect(p().buffers["chapitres/intro.typ"]).toBe(editorText);
  });

  it("une frappe pendant la mise en forme n'est pas effacée", async () => {
    await openFile(ROOT, "chapitres/intro.typ");
    editorText = "a = 1";
    vi.mocked(api.formatTypst).mockImplementation((async (t: string) => {
      await sleep(30);
      return t.replace("=", " = ");
    }) as never);
    const f = formatCurrent();
    await sleep(5);
    editorText = "a = 1 et la suite tapée pendant ce temps";
    await f;
    expect(editorText).toBe("a = 1 et la suite tapée pendant ce temps");
    expect(toasts().at(-1)).toMatch(/^info:/);
  });

  it("pas de fichier .typ ouvert : un message simple", async () => {
    delete editors[ROOT];
    await formatCurrent();
    expect(toasts().at(-1)).toBe("info: Ouvrez un fichier .typ pour le mettre en forme.");
  });
});

describe("renommer une étiquette", () => {
  it("la frappe est enregistrée avant ; le nom tapé avec < > ou @ est nettoyé ; les onglets montrent le résultat", async () => {
    await openFile(ROOT, "chapitres/intro.typ");
    setBuffer(ROOT, "chapitres/intro.typ", "= Intro <intro>\nVoir @intro. Et la suite.\n");
    vi.mocked(api.renameLabel).mockImplementation((async (_r: string, old: string, name: string) => {
      const t = disk.files.get("chapitres/intro.typ")!;
      expect(t).toContain("Et la suite"); // enregistré avant
      disk.files.set("chapitres/intro.typ", t.replaceAll(`<${old}>`, `<${name}>`).replaceAll(`@${old}`, `@${name}`));
      return ["chapitres/intro.typ"];
    }) as never);
    const r = renameLabel(ROOT, "intro");
    const m = (await answerModal("<sec:intro>")) as unknown as { initial: string };
    expect(m.initial).toBe("intro");
    await r;
    expect(called("renameLabel").at(-1)).toEqual([ROOT, "intro", "sec:intro"]);
    expect(p().buffers["chapitres/intro.typ"]).toBe("= Intro <sec:intro>\nVoir @sec:intro. Et la suite.\n");
    expect(toasts().at(-1)).toBe("success: Étiquette renommée dans 1 fichier(s)");
    // Même nom, ou fenêtre fermée : rien
    const r2 = renameLabel(ROOT, "sec:intro");
    await answerModal("@sec:intro");
    await r2;
    expect(called("renameLabel").length).toBe(1);
  });

  it("un fichier impossible à enregistrer : le renommage n'a pas lieu (il écraserait la frappe)", async () => {
    await openFile(ROOT, "chapitres/intro.typ");
    disk.failWrite.add("chapitres/intro.typ");
    setBuffer(ROOT, "chapitres/intro.typ", "= Intro <intro>\nMa frappe @intro\n");
    const r = renameLabel(ROOT, "intro");
    await answerModal("debut");
    await r;
    expect(called("renameLabel")).toEqual([]);
    expect(p().buffers["chapitres/intro.typ"]).toBe("= Intro <intro>\nMa frappe @intro\n");
  });
});

describe("rechercher et tout remplacer", () => {
  it("enregistrement automatique coupé : la frappe est enregistrée avant le remplacement, puis le résultat s'affiche", async () => {
    useStore.setState((s) => ({ settings: { ...s.settings, autosave: false } }));
    await openFile(ROOT, "chapitres/intro.typ");
    setBuffer(ROOT, "chapitres/intro.typ", "= Intro <intro>\nVoir @intro.\nParagraphe tapé il y a dix minutes, jamais enregistré.\n");
    vi.mocked(api.replaceProject).mockImplementation((async (_r: string, o: { query: string }, w: string) => {
      const t = disk.files.get("chapitres/intro.typ")!;
      disk.files.set("chapitres/intro.typ", t.replaceAll(o.query, w));
      return [["chapitres/intro.typ", 1]];
    }) as never);
    const { replaceInProject } = await import("../actions");
    expect(await replaceInProject(ROOT, { query: "Paragraphe", case_sensitive: true, only: [] }, "Texte")).toBe(true);
    expect(p().buffers["chapitres/intro.typ"]).toBe("= Intro <intro>\nVoir @intro.\nTexte tapé il y a dix minutes, jamais enregistré.\n");
    expect(toasts().at(-1)).toBe("success: 1 remplacement(s) dans 1 fichier(s)");
    expect(useStore.getState().toasts.some((t) => t.action?.label === "Remettre ma frappe")).toBe(false);
  });

  it("un fichier impossible à enregistrer : rien n'est remplacé", async () => {
    await openFile(ROOT, "chapitres/intro.typ");
    disk.failWrite.add("chapitres/intro.typ");
    setBuffer(ROOT, "chapitres/intro.typ", "frappe");
    const { replaceInProject } = await import("../actions");
    expect(await replaceInProject(ROOT, { query: "a", case_sensitive: false, only: [] }, "b")).toBe(false);
    expect(called("replaceProject")).toEqual([]);
    expect(p().buffers["chapitres/intro.typ"]).toBe("frappe");
  });
});

describe("image collée", () => {
  it("le code inséré pointe vers l'image depuis le dossier du fichier ouvert, avec une étiquette unique", async () => {
    await openFile(ROOT, "chapitres/intro.typ");
    refsCache[ROOT] = { entries: [], labels: [["fig:schema", "chapitres/intro.typ"]], missing: [], unused: [] } as never;
    vi.mocked(api.savePastedImage).mockImplementation((async (_r: string, rel: string) => rel.replace(".png", "-2.png")) as never);
    vi.mocked(api.bibAnalyze).mockResolvedValue({ entries: [], labels: [["fig:schema", "chapitres/intro.typ"]], missing: [], unused: [] } as never);
    expect(await commitPastedImage(ROOT, "images/schema.png", "AAAA", "#image(\"{path}\") <{label}>")).toBe(true);
    expect(inserted.at(-1)).toBe("#image(\"../images/schema-2.png\") <fig:schema-2>");
    expect(toasts().at(-1)).toBe("success: Le nom existait déjà : enregistrée sous images/schema-2.png");
  });

  it("enregistrement refusé (disque plein) : rien n'est inséré", async () => {
    vi.mocked(api.savePastedImage).mockRejectedValue(new Error("disque plein") as never);
    expect(await commitPastedImage(ROOT, "images/a.png", "AAAA", "{path}")).toBe(false);
    expect(inserted).toEqual([]);
    expect(toasts().at(-1)).toMatch(/^error:/);
  });
});

describe("compiler et exporter", () => {
  it("« fichier ouvert » compile le .typ ouvert, sinon le fichier principal", async () => {
    await openFile(ROOT, "chapitres/intro.typ");
    expect(compileTarget(p())).toBe("main.typ");
    setCompileMode(ROOT, "current");
    expect(compileTarget(p())).toBe("chapitres/intro.typ");
    await openFile(ROOT, "images/.keep");
    expect(compileTarget(p())).toBe("main.typ");
  });

  it("export dans build/ : le PDF part du texte en cours, même si un fichier n'a pas pu être enregistré", async () => {
    await openFile(ROOT, "chapitres/intro.typ");
    disk.failWrite.add("chapitres/intro.typ");
    setBuffer(ROOT, "chapitres/intro.typ", "= Intro\nDernière phrase\n");
    vi.mocked(api.exportPages).mockResolvedValue(["C:/projets/memoire/build/main.pdf"] as never);
    await exportDoc(ROOT, "pdf", "build");
    const [req, dest, format] = called("exportPages").at(-1)!;
    expect(dest).toBe("C:/projets/memoire/build/main.pdf");
    expect(format).toBe("pdf");
    expect((req as { overlay: Record<string, string> }).overlay["chapitres/intro.typ"]).toBe("= Intro\nDernière phrase\n");
    expect(toasts().at(-1)).toBe("success: PDF enregistré");
  });

  it("long document avec photos : la mémoire de l'aperçu reste sous 60 Mo, sans jamais vider les pages à l'écran", async () => {
    const { ensurePage, setNear } = await import("../actions");
    const MB = 1024 * 1024;
    const pages = Array.from({ length: 40 }, (_, i) => ({ index: i, width: 595, height: 842, hash: `p${i}`, url: null }));
    useStore.setState((s) => ({ projects: { ...s.projects, [ROOT]: { ...s.projects[ROOT]!, compile: { ...s.projects[ROOT]!.compile, ok: true, pages } } } }));
    vi.mocked(api.renderPage).mockImplementation((async (_r: string, i: number) => ({ kind: "png", data: `data:image/png;base64,${i}`, bytes: 8 * MB })) as never);
    // On fait défiler tout le document : seules les 3 pages autour de l'écran sont « proches »
    for (let i = 0; i < 40; i++) {
      if (i >= 3) setNear(ROOT, `p${i - 3}`, false);
      setNear(ROOT, `p${i}`, true);
      await ensurePage(ROOT, `p${i}`, 800);
      const live = p().compile.pages.filter((pg) => pg.url);
      const total = live.reduce((n, pg) => n + (pg.bytes ?? 0), 0);
      expect(total).toBeLessThanOrEqual(60 * MB);
      for (let k = Math.max(0, i - 2); k <= i; k++) expect(p().compile.pages[k]!.url).not.toBeNull(); // à l'écran : gardées
    }
    // Les plus anciennes ont été libérées, les plus récentes gardées
    expect(p().compile.pages[0]!.url).toBeNull();
    expect(p().compile.pages[39]!.url).not.toBeNull();
    // Revenir en haut redessine la page libérée
    setNear(ROOT, "p0", true);
    await ensurePage(ROOT, "p0", 800);
    expect(p().compile.pages[0]!.url).toBe("data:image/png;base64,0");
  });

  it("« Enregistrer sous » annulé : rien ; erreur de compilation : la liste des problèmes s'ouvre", async () => {
    await exportDoc(ROOT, "png", "ask");
    expect(called("exportPages")).toEqual([]);
    dialogs.save.push("C:/export/doc.png");
    vi.mocked(api.exportPages).mockRejectedValue(new Error("erreur de compilation") as never);
    useStore.setState({ problemsOpen: false });
    await exportDoc(ROOT, "png", "ask");
    expect(useStore.getState().problemsOpen).toBe(true);
    dialogs.save.push("C:/export/doc.png");
    vi.mocked(api.exportPages).mockResolvedValue(["C:/export/doc-1.png", "C:/export/doc-2.png"] as never);
    await exportDoc(ROOT, "png", "ask", 300);
    expect(called("exportPages").at(-1)?.[3]).toBe(300);
    expect(toasts().at(-1)).toBe("success: 2 images PNG enregistrées");
  });
});
