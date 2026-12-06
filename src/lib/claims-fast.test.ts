// « ✋ Je travaille dessus » : la réservation s'affiche tout de suite, sans relire GitHub d'abord,
// et n'écrase jamais celle d'une autre personne sans le demander.
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type GhUser } from "../api";
import { toggleClaim } from "../actions";
import { useStore, type Project } from "../store";

const ROOT = "C:/projets/memoire";
const me: GhUser = { login: "camille", id: 1, name: "Camille", avatar_url: "", noreply_email: "" };
type C = { who: string; since: string; login?: string };

function setup(claims: Record<string, C>) {
  useStore.setState({
    user: me,
    toasts: [],
    modal: null,
    claims: { [ROOT]: claims },
    projects: { [ROOT]: { root: ROOT, git: { is_repo: true, has_remote: true } } as unknown as Project },
  });
}
const shown = () => useStore.getState().claims[ROOT] ?? {};
/** Répond à la question ouverte (confirmation). */
async function answer(yes: boolean) {
  for (let i = 0; i < 20 && !useStore.getState().modal; i++) await new Promise((r) => setTimeout(r, 0));
  const m = useStore.getState().modal as { resolve?: (v: boolean) => void } | null;
  expect(m).not.toBeNull();
  useStore.setState({ modal: null });
  m!.resolve!(yes);
}

afterEach(() => {
  vi.restoreAllMocks();
  useStore.setState({ user: null, toasts: [], modal: null, claims: {}, projects: {} });
});

describe("réservation rapide", () => {
  it("le ✋ apparaît avant la réponse de GitHub, sans relecture préalable", async () => {
    setup({});
    const load = vi.spyOn(api, "claimsLoad");
    let finish!: (v: Record<string, C>) => void;
    const set = vi.spyOn(api, "claimsSet").mockImplementation(() => new Promise((r) => { finish = r; }));
    const done = toggleClaim(ROOT, "main.typ");
    await Promise.resolve();
    expect(shown()["main.typ"]?.login).toBe("camille"); // déjà affiché
    expect(load).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith(ROOT, "main.typ", expect.objectContaining({ who: "Camille", login: "camille" }), "Camille", true);
    finish({ "main.typ": { who: "Camille", since: "x", login: "camille" } });
    await done;
    expect(useStore.getState().toasts.at(-1)?.kind).toBe("success");
  });

  it("échec d'envoi ET relecture impossible (hors ligne) : le ✋ affiché d'avance disparaît quand même", async () => {
    setup({ "autre.typ": { who: "Sofia", since: "s", login: "sofia" } });
    vi.spyOn(api, "claimsSet").mockRejectedValue(new Error("pas de connexion"));
    vi.spyOn(api, "claimsLoad").mockRejectedValue(new Error("pas de connexion"));
    await toggleClaim(ROOT, "main.typ");
    await new Promise((r) => setTimeout(r, 0));
    expect(shown()["main.typ"]).toBeUndefined();
    expect(shown()["autre.typ"]?.login).toBe("sofia"); // les réservations des autres restent affichées
  });

  it("retrait qui échoue hors ligne : ma réservation reste affichée (elle existe toujours)", async () => {
    setup({ "main.typ": { who: "Camille", since: "s", login: "camille" } });
    vi.spyOn(api, "claimsSet").mockRejectedValue(new Error("pas de connexion"));
    vi.spyOn(api, "claimsLoad").mockRejectedValue(new Error("pas de connexion"));
    await toggleClaim(ROOT, "main.typ");
    await new Promise((r) => setTimeout(r, 0));
    expect(shown()["main.typ"]?.login).toBe("camille");
  });

  it("échec d'envoi : le ✋ disparaît (retour à l'état réel)", async () => {
    setup({});
    vi.spyOn(api, "claimsSet").mockRejectedValue(new Error("La réservation n'a pas pu être partagée"));
    vi.spyOn(api, "claimsLoad").mockResolvedValue({});
    await toggleClaim(ROOT, "main.typ");
    await new Promise((r) => setTimeout(r, 0));
    expect(shown()["main.typ"]).toBeUndefined();
    expect(useStore.getState().toasts.at(-1)?.kind).toBe("error");
  });

  it("quelqu'un l'a réservé juste avant : on le montre et on demande avant d'écraser", async () => {
    setup({});
    const malik = { who: "Malik", since: "y", login: "malik" };
    const set = vi.spyOn(api, "claimsSet")
      .mockResolvedValueOnce({ "main.typ": malik }) // keepOthers : rien écrasé
      .mockResolvedValueOnce({ "main.typ": { who: "Camille", since: "x", login: "camille" } });
    const done = toggleClaim(ROOT, "main.typ");
    await answer(false); // « non, je le laisse »
    await done;
    expect(set).toHaveBeenCalledTimes(1);
    expect(shown()["main.typ"]?.who).toBe("Malik");

    const again = toggleClaim(ROOT, "main.typ"); // réservé par Malik d'après l'état connu : on demande d'abord
    await answer(true);
    await again;
    expect(set).toHaveBeenLastCalledWith(ROOT, "main.typ", expect.objectContaining({ login: "camille" }), "Camille", false);
    expect(shown()["main.typ"]?.who).toBe("Camille");
  });

  it("retirer sa propre réservation : effacée tout de suite", async () => {
    setup({ "main.typ": { who: "Camille", since: "x", login: "camille" } });
    vi.spyOn(api, "claimsSet").mockResolvedValue({});
    const done = toggleClaim(ROOT, "main.typ");
    expect(shown()["main.typ"]).toBeUndefined();
    await done;
    expect(useStore.getState().toasts.at(-1)?.text).toContain("Réservation retirée");
  });
});
