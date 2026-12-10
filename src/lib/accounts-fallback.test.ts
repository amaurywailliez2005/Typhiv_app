// Compte GitHub dont la connexion a expiré : Typhive ne doit jamais rester bloqué sur lui s'il existe un compte qui marche.
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type GhUser } from "../api";
import { switchAccount, verifyGithub } from "../actions";
import { useStore } from "../store";
import { GITHUB_DAYS_PREF, connectionDays } from "./accounts";

const user = (login: string): GhUser => ({ login, id: 1, name: login, avatar_url: "", noreply_email: "" });
const lastToast = () => useStore.getState().toasts.at(-1);

/** Faux GitHub : « ancien » est refusé (connexion annulée), « nouveau » marche. Retient le compte actif. */
function fakeGithub(active: string) {
  const state = { active };
  vi.spyOn(api, "githubSwitch").mockImplementation(async (login: string) => {
    state.active = login;
    return login === "ancien" ? null : user(login);
  });
  vi.spyOn(api, "githubAccounts").mockImplementation(async () => ({ active: state.active, accounts: [user("nouveau"), user("ancien")] }));
  vi.spyOn(api, "githubUser").mockImplementation(async () => (state.active === "ancien" ? null : user(state.active)));
  return state;
}

afterEach(() => {
  vi.restoreAllMocks();
  useStore.setState({ user: null, toasts: [] });
});

describe("compte GitHub expiré", () => {
  it("ouvrir un projet lié au compte expiré : on reste sur le compte qui marche, avec un message clair", async () => {
    const gh = fakeGithub("nouveau");
    useStore.setState({ user: user("nouveau") });
    await switchAccount("ancien", true);
    expect(useStore.getState().user?.login).toBe("nouveau");
    expect(gh.active).toBe("nouveau");
    expect(lastToast()?.text).toContain("« ancien » a expiré");
    expect(lastToast()?.text).toContain("« nouveau »");
  });

  it("au démarrage, compte actif expiré : on passe sur l'autre compte qui marche", async () => {
    const gh = fakeGithub("ancien");
    await verifyGithub(true);
    expect(useStore.getState().user?.login).toBe("nouveau");
    expect(gh.active).toBe("nouveau");
    expect(lastToast()?.kind).toBe("info");
  });

  it("aucun compte ne marche : déconnecté, avec le message de reconnexion", async () => {
    vi.spyOn(api, "githubUser").mockResolvedValue(null);
    vi.spyOn(api, "githubAccounts").mockResolvedValue({ active: "ancien", accounts: [user("ancien")] });
    const sw = vi.spyOn(api, "githubSwitch").mockResolvedValue(null);
    await verifyGithub(true);
    expect(useStore.getState().user).toBeNull();
    expect(lastToast()?.kind).toBe("error");
    expect(sw).toHaveBeenCalledWith("ancien"); // on remet le compte d'origine
  });

  it("une panne de réseau ne déconnecte jamais", async () => {
    vi.spyOn(api, "githubUser").mockRejectedValue(new Error("réseau"));
    useStore.setState({ user: user("nouveau") });
    await verifyGithub(true);
    expect(useStore.getState().user?.login).toBe("nouveau");
  });
});

describe("durée maximale de connexion (Réglages)", { timeout: 30_000 }, () => {
  it("durée atteinte : le message dit pourquoi et propose de se reconnecter", async () => {
    vi.spyOn(api, "githubUser").mockResolvedValue(null);
    vi.spyOn(api, "githubSwitch").mockResolvedValue(null);
    vi.spyOn(api, "githubAccounts").mockResolvedValue({ active: "Ancien", accounts: [user("ancien")], over: ["ancien"] });
    useStore.setState({ user: user("ancien") });
    await verifyGithub(true);
    expect(useStore.getState().user).toBeNull();
    expect(lastToast()?.text).toMatch(/^Votre durée maximale de connexion à GitHub est atteinte/);
    expect(lastToast()?.action?.label).toBe("Se connecter");
  });

  it("6 mois par défaut ; un réglage abîmé revient à 6 mois ; « sans limite » est respecté", () => {
    expect(connectionDays({})).toBe(183);
    for (const bad of ["7", null, -1, 12, Number.NaN]) expect(connectionDays({ [GITHUB_DAYS_PREF]: bad })).toBe(183);
    expect(connectionDays({ [GITHUB_DAYS_PREF]: 0 })).toBe(0);
    expect(connectionDays({ [GITHUB_DAYS_PREF]: 7 })).toBe(7);
  });

  it("la page des réglages montre le choix, avec « 6 mois » sélectionné au départ", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { SettingsModal } = await import("../components/SettingsModal");
    const html = renderToStaticMarkup(createElement(SettingsModal, { onClose: () => {} }));
    expect(html).toContain("Rester connecté à GitHub");
    expect(html).toContain('<option value="183" selected="">6 mois (par défaut)</option>');
    expect(html).toContain('<option value="0">Sans limite</option>');
  });
});
