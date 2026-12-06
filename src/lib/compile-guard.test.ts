// Avant d'enregistrer ou d'envoyer une version : si le document ne compile pas, Typhive demande « êtes-vous sûr ? ».
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type Diag } from "../api";
import { autoSyncTick, compileErrorCount, gitPush, gitSync, okDespiteErrors } from "../actions";
import { useStore, type Project } from "../store";

const ROOT = "C:/projets/rapport";
const diag = (severity: "error" | "warning"): Diag => ({ severity, message: "x", file: "main.typ", line: 1, column: 1, hints: [] } as unknown as Diag);

function setup(diagnostics: Diag[]) {
  useStore.setState({
    online: true, modal: null, toasts: [],
    projects: { [ROOT]: { root: ROOT, buffers: {}, saved: {}, git: { is_repo: true, has_remote: true, ahead: 1 }, compile: { ok: !diagnostics.length, busy: false, ms: 0, words: 0, diagnostics, pages: [], done: true } } as unknown as Project },
  });
}
async function answer(yes: boolean) {
  for (let i = 0; i < 50 && !useStore.getState().modal; i++) await new Promise((r) => setTimeout(r, 0));
  const m = useStore.getState().modal as { title?: string; resolve?: (v: boolean) => void } | null;
  expect(m?.title).toBe("Le document ne compile pas");
  useStore.setState({ modal: null });
  m!.resolve!(yes);
}

const initialSettings = useStore.getState().settings;
afterEach(() => {
  vi.restoreAllMocks();
  useStore.setState({ projects: {}, modal: null, toasts: [], panes: [], settings: initialSettings });
});

describe("version d'un document qui ne compile pas", () => {
  it("ne compte que les erreurs (pas les avertissements)", () => {
    setup([diag("error"), diag("warning"), diag("error")]);
    expect(compileErrorCount(ROOT)).toBe(2);
    setup([diag("warning")]);
    expect(compileErrorCount(ROOT)).toBe(0);
  });
  it("document sans erreur : aucune question", async () => {
    setup([diag("warning")]);
    expect(await okDespiteErrors(ROOT, "send")).toBe(true);
    expect(useStore.getState().modal).toBeNull();
  });
  it("avec erreurs : on demande, et la réponse décide", async () => {
    setup([diag("error")]);
    const p = okDespiteErrors(ROOT, "save");
    await answer(false);
    expect(await p).toBe(false);
    const q = okDespiteErrors(ROOT, "send");
    await answer(true);
    expect(await q).toBe(true);
  });
  it("« Envoyer » refusé : rien n'est envoyé sur GitHub", async () => {
    setup([diag("error")]);
    const push = vi.spyOn(api, "gitPush").mockResolvedValue("ok" as never);
    const done = gitPush(ROOT);
    await answer(false);
    await done;
    expect(push).not.toHaveBeenCalled();
  });

  it("synchronisation automatique : aucune question ne surgit, l'envoi se fait comme avant", async () => {
    setup([diag("error")]);
    vi.spyOn(api, "gitPull").mockResolvedValue({ up_to_date: true, conflicts: [], message: "" } as never);
    vi.spyOn(api, "gitStatus").mockResolvedValue({ is_repo: true, has_remote: true, ahead: 1, files: [] } as never);
    vi.spyOn(api, "gitLog").mockResolvedValue([] as never);
    vi.spyOn(api, "claimsLoad").mockResolvedValue({} as never);
    const push = vi.spyOn(api, "gitPush").mockResolvedValue("ok" as never);
    await gitSync(ROOT, { auto: true });
    expect(useStore.getState().modal).toBeNull();
    expect(push).toHaveBeenCalledTimes(1);
  });
  it("le réglage « synchroniser toutes les N minutes » passe par le chemin automatique (sans question)", async () => {
    setup([diag("error")]);
    useStore.setState((s) => ({ panes: [ROOT], settings: { ...s.settings, auto_sync_minutes: 5, prefs: { ...s.settings.prefs, gitSimple: false } } }));
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 24 * 3600_000); // délai largement écoulé
    vi.spyOn(api, "gitPull").mockResolvedValue({ up_to_date: true, conflicts: [], message: "" } as never);
    vi.spyOn(api, "gitStatus").mockResolvedValue({ is_repo: true, has_remote: true, ahead: 1, files: [] } as never);
    vi.spyOn(api, "gitLog").mockResolvedValue([] as never);
    vi.spyOn(api, "claimsLoad").mockResolvedValue({} as never);
    const push = vi.spyOn(api, "gitPush").mockResolvedValue("ok" as never);
    await autoSyncTick();
    expect(useStore.getState().modal).toBeNull();
    expect(push).toHaveBeenCalledTimes(1);
  });
  it("bouton « Synchroniser » cliqué : la question est posée avant l'envoi", async () => {
    setup([diag("error")]);
    vi.spyOn(api, "gitPull").mockResolvedValue({ up_to_date: true, conflicts: [], message: "" } as never);
    vi.spyOn(api, "gitStatus").mockResolvedValue({ is_repo: true, has_remote: true, ahead: 1, files: [] } as never);
    vi.spyOn(api, "gitLog").mockResolvedValue([] as never);
    vi.spyOn(api, "claimsLoad").mockResolvedValue({} as never);
    const push = vi.spyOn(api, "gitPush").mockResolvedValue("ok" as never);
    const done = gitSync(ROOT);
    await answer(false);
    await done;
    expect(push).not.toHaveBeenCalled();
  });
});
