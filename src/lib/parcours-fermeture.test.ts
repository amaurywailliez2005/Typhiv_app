// Fermer la fenêtre de Typhive (✕) : tout est enregistré ; sans rien en attente, pas de question ; un fichier que le
// disque refuse d'enregistrer n'est jamais perdu sans question. Faux disque : src/lib/fake-api.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const win = vi.hoisted(() => ({ destroyed: 0 }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ destroy: async () => { win.destroyed++; }, close: async () => undefined, onCloseRequested: async () => () => undefined }),
}));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => undefined }) }));

import { openProjectAt, quitSafely, setBuffer } from "../actions";
import { getProject, useStore } from "../store";
import { answerModal, installFakeApi, installFakeGit, sleep, until, type FakeDisk } from "./fake-api";

const ROOT = "C:/projets/fin";
const initialSettings = useStore.getState().settings;
let disk: FakeDisk;

beforeEach(async () => {
  win.destroyed = 0;
  disk = installFakeApi({ "main.typ": "= Fin\n" });
  useStore.setState({ panes: [], focus: 0, projects: {}, modal: null, toasts: [], online: true, settings: { ...initialSettings, autosave: true } });
  await openProjectAt(ROOT, 0, { remember: false });
  await until(() => !!getProject(ROOT)?.tree.length, "projet ouvert");
});
afterEach(async () => {
  await sleep(30);
  vi.restoreAllMocks();
  useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], settings: initialSettings });
});

describe("fermer la fenêtre", () => {
  it("disque qui refuse d'enregistrer : on demande ; « non » garde la fenêtre et le texte", async () => {
    disk.failWrite.add("main.typ");
    setBuffer(ROOT, "main.typ", "texte précieux");
    const q = quitSafely();
    const m = await answerModal(false);
    expect(m.title).toBe("Fichiers non enregistrés");
    await q;
    expect(win.destroyed).toBe(0);
    expect(getProject(ROOT)!.buffers["main.typ"]).toBe("texte précieux");
  });

  it("des versions pas encore sur GitHub : envoi raté = on demande avant de fermer ; envoi réussi = la fenêtre se ferme", async () => {
    const git = installFakeGit(disk);
    useStore.setState({ user: { login: "camille", id: 42, name: "Camille", avatar_url: "", noreply_email: "42+camille@users.noreply.github.com" } });
    git.ahead = 1;
    git.online = false; // GitHub injoignable au moment d'envoyer
    const q = quitSafely();
    const m = (await answerModal("go")) as unknown as { title: string };
    expect(m.title).toBe("Fermer le projet");
    // L'envoi échoue : on le dit, et on demande avant de fermer ; « non » = on reste
    const m2 = (await answerModal(false)) as unknown as { message: string };
    expect(m2.message).toContain("L'envoi n'a pas abouti");
    await q;
    expect(git.log).toContain("gitPush");
    expect(win.destroyed).toBe(0);
    // GitHub de nouveau joignable : « Envoyer et fermer » envoie puis ferme, sans autre question
    git.online = true;
    const q2 = quitSafely();
    await answerModal("go");
    await q2;
    expect(git.ahead).toBe(0);
    expect(win.destroyed).toBe(1);
    useStore.setState({ user: null });
  });
});

// La fenêtre est fermée pour de bon après le test précédent : les tests suivants réimportent l'application à neuf
// (sinon elle se croit déjà en train de se fermer).
async function freshApp(files: Record<string, string>) {
  vi.resetModules();
  const actions = await import("../actions");
  const store = await import("../store");
  const fake = await import("./fake-api");
  const d = fake.installFakeApi(files);
  store.useStore.setState({ panes: [], focus: 0, projects: {}, modal: null, toasts: [], online: true, settings: { ...store.useStore.getState().settings, autosave: true } });
  await actions.openProjectAt(ROOT, 0, { remember: false });
  await until(() => !!store.getProject(ROOT)?.tree.length, "projet ouvert");
  return { actions, store, disk: d };
}

// Chaque test recharge toute l'application : plus de 5 s quand toute la suite tourne en même temps sur la machine.
describe("fermer la fenêtre (à neuf)", { timeout: 30_000 }, () => {
  it("rien à enregistrer ni à envoyer : la fenêtre se ferme tout de suite, sans question", async () => {
    const { actions, store } = await freshApp({ "main.typ": "= Fin\n" });
    let asked = false;
    const off = store.useStore.subscribe((s) => { if (s.modal) asked = true; });
    await actions.quitSafely();
    off();
    expect(asked).toBe(false);
    expect(win.destroyed).toBe(1);
  });

  it("frappe à l'instant : enregistrée sur le disque, puis la fenêtre se ferme sans question", async () => {
    const { actions, store, disk: d } = await freshApp({ "main.typ": "= Fin\n" });
    actions.setBuffer(ROOT, "main.typ", "= Fin\nDernière phrase");
    let asked = false;
    const off = store.useStore.subscribe((s) => { if (s.modal) asked = true; });
    await actions.quitSafely();
    off();
    expect(asked).toBe(false);
    expect(d.files.get("main.typ")).toBe("= Fin\nDernière phrase");
    expect(win.destroyed).toBe(1);
  });

  it("aucun projet ouvert : la fenêtre se ferme sans question", async () => {
    vi.resetModules();
    const actions = await import("../actions");
    const store = await import("../store");
    const fake = await import("./fake-api");
    fake.installFakeApi({ "main.typ": "= Fin\n" });
    store.useStore.setState({ panes: [], projects: {}, modal: null, toasts: [] });
    await actions.quitSafely();
    expect(store.useStore.getState().modal).toBe(null);
    expect(win.destroyed).toBe(1);
  });

  it("un deuxième clic sur ✕ pendant une question ne ferme pas sans réponse", async () => {
    const { actions, store, disk: d } = await freshApp({ "main.typ": "= Fin\n" });
    d.failWrite.add("main.typ");
    actions.setBuffer(ROOT, "main.typ", "texte précieux");
    const q = actions.quitSafely();
    await until(() => !!store.useStore.getState().modal, "question affichée");
    await actions.quitSafely(); // 2e clic : ignoré
    expect(win.destroyed).toBe(0);
    const m = store.useStore.getState().modal as { resolve: (v: unknown) => void; title: string };
    expect(m.title).toBe("Fichiers non enregistrés");
    store.useStore.setState({ modal: null });
    m.resolve(true);
    await q;
    expect(win.destroyed).toBe(1);
  });
});
