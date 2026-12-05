// Avant d'enregistrer ou d'envoyer une version : si le document ne compile pas, Typhive demande « êtes-vous sûr ? ».
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type Diag } from "../api";
import { compileErrorCount, gitPush, okDespiteErrors } from "../actions";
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

afterEach(() => {
  vi.restoreAllMocks();
  useStore.setState({ projects: {}, modal: null, toasts: [] });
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
});
