// Compte GitHub dont la connexion a expiré : Typhive ne doit jamais rester bloqué sur lui s'il existe un compte qui marche.
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type GhUser } from "../api";
import { switchAccount, verifyGithub } from "../actions";
import { useStore } from "../store";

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
