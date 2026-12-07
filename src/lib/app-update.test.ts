// Mise à jour de Typhive : le message « Mettre à jour » reste affiché, le téléchargement montre son avancement,
// un échec réseau donne un message clair avec « Réessayer », et fermer pendant le téléchargement demande d'abord.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const win = vi.hoisted(() => ({ destroyed: 0 }));
const events = vi.hoisted(() => ({ handlers: new Map<string, (e: { payload: unknown }) => void>(), unlistened: 0 }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ destroy: async () => { win.destroyed++; }, close: async () => undefined, onCloseRequested: async () => () => undefined }),
}));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => undefined }) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, h: (e: { payload: unknown }) => void) => { events.handlers.set(name, h); return () => { events.unlistened++; events.handlers.delete(name); }; },
}));

import { api } from "../api";
import { checkAppUpdate, installAppUpdate, quitSafely } from "../actions";
import { releaseToast, TOAST_MS, useStore } from "../store";
import { answerModal, installFakeApi, until } from "./fake-api";

const initial = useStore.getState();
let finishInstall: { resolve: () => void; reject: (e: unknown) => void };

beforeEach(() => {
  win.destroyed = 0;
  events.unlistened = 0;
  installFakeApi({ "main.typ": "= A\n" });
  useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], online: true, info: { ...(initial.info ?? {}), updater: true } as never });
  vi.spyOn(api, "updaterCheck").mockResolvedValue({ version: "0.3.3", notes: null } as never);
  vi.spyOn(api, "updaterInstall").mockImplementation(() => new Promise<void>((resolve, reject) => { finishInstall = { resolve, reject }; }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  useStore.setState({ toasts: [], modal: null, info: initial.info });
});

const toasts = () => useStore.getState().toasts;
const installCalls = () => (api.updaterInstall as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
/** Attend que le téléchargement ait vraiment commencé (écoute posée ET demande envoyée). */
const started = (n = 1) => until(() => events.handlers.has("update-progress") && installCalls() === n, "téléchargement lancé");

describe("mise à jour de Typhive", () => {
  it("le message « Mettre à jour » ne disparaît pas tout seul, même après avoir été survolé", async () => {
    vi.useFakeTimers();
    await checkAppUpdate(true);
    const offer = toasts().find((t) => t.text === "Typhive 0.3.3 est disponible");
    expect(offer?.action?.label).toBe("Mettre à jour et redémarrer");
    releaseToast(offer!.id); // la souris quitte le message
    vi.advanceTimersByTime(TOAST_MS * 20);
    expect(toasts().some((t) => t.id === offer!.id)).toBe(true);
    // un message ordinaire, lui, s'en va
    useStore.setState({ toasts: [] });
  });

  it("téléchargement : avancement affiché, 2e clic sans effet ; à la fin l'écoute est retirée", async () => {
    const run = installAppUpdate();
    await started();
    await installAppUpdate(); // 2e clic pendant le téléchargement
    expect(api.updaterInstall).toHaveBeenCalledTimes(1);
    events.handlers.get("update-progress")!({ payload: { percent: 42 } });
    expect(toasts().some((t) => t.text === "Téléchargement de la mise à jour… 42 %" && t.sticky)).toBe(true);
    events.handlers.get("update-progress")!({ payload: { percent: null } }); // taille inconnue : le texte ne bouge pas
    expect(toasts().some((t) => t.text === "Téléchargement de la mise à jour… 42 %")).toBe(true);
    finishInstall.resolve(); // aucune mise à jour trouvée finalement (sinon Typhive aurait redémarré)
    await run;
    expect(events.unlistened).toBe(1);
    expect(toasts().some((t) => t.text.startsWith("Téléchargement"))).toBe(false);
    expect(toasts().some((t) => t.text === "Typhive est à jour")).toBe(true);
  });

  it("échec réseau : phrase claire, adresse seulement dans le détail, message qui reste, « Réessayer » relance", async () => {
    const url = "error sending request for url (https://github.com/x/y/releases/latest/download/latest.json)";
    const run = installAppUpdate();
    await started();
    finishInstall.reject(`Le téléchargement de la mise à jour a échoué. Vérifiez votre connexion à Internet (un réseau d'école ou d'entreprise peut la bloquer), puis réessayez.\n--\n${url}`);
    await run;
    const err = toasts().find((t) => t.kind === "error")!;
    expect(err.text).toBe("Le téléchargement de la mise à jour a échoué. Vérifiez votre connexion à Internet (un réseau d'école ou d'entreprise peut la bloquer), puis réessayez.");
    expect(err.text).not.toContain("http");
    expect(err.details).toBe(url);
    expect(err.sticky).toBe(true);
    expect(err.action?.label).toBe("Réessayer");
    err.action!.run();
    await started(2);
    finishInstall.resolve();
    await until(() => !toasts().some((t) => t.text.startsWith("Téléchargement")), "fin du nouvel essai");
  });

  it("fermer Typhive pendant le téléchargement : on demande ; « Attendre la fin » garde la fenêtre, « Fermer quand même » ferme", async () => {
    const run = installAppUpdate();
    await started();
    const q = quitSafely();
    const m = (await answerModal("wait")) as unknown as { title: string };
    expect(m.title).toBe("Mise à jour en cours");
    await q;
    expect(win.destroyed).toBe(0);
    const q2 = quitSafely();
    await answerModal("quit");
    await q2;
    expect(win.destroyed).toBe(1);
    finishInstall.resolve();
    await run;
  });
});
