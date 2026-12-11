// Comptes GitHub : vérification de la connexion, changement de compte, déconnexion.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { api } from "../api";
import { accountOfProject, withProjectAccount } from "../lib/accounts";
import { t } from "../i18n";
import { toast, useStore } from "../store";
import { setPref, guard } from "./base";

/**
 * Vérifie en arrière-plan que GitHub accepte toujours le jeton enregistré. Une panne de réseau ou de GitHub ne change
 * rien : on reste connecté (le jeton ne s'efface jamais tout seul). Seul un refus explicite de GitHub déconnecte.
 */
export async function verifyGithub(hadAccount: boolean) {
  const u = await api.githubUser().then((x) => ({ ok: true as const, x })).catch(() => ({ ok: false as const, x: null }));
  if (!u.ok) return; // erreur inattendue : on ne touche à rien
  if (u.x) {
    useStore.setState({ user: u.x });
    void loadAccounts();
  } else if (hadAccount) {
    // Le compte actif est refusé : si un autre compte enregistré marche encore, on passe dessus au lieu de tout couper.
    const book = await api.githubAccounts().catch(() => null);
    const dead = book?.active ?? null;
    for (const a of book?.accounts ?? []) {
      if (dead && a.login.toLowerCase() === dead.toLowerCase()) continue;
      const ok = await api.githubSwitch(a.login).catch(() => null);
      if (ok) {
        useStore.setState({ user: ok });
        void loadAccounts();
        toast("info", t("La connexion du compte GitHub « {dead} » a expiré : Typhive utilise maintenant « {ok} ».", { dead: dead ?? "?", ok: ok.login }),
          { label: "Se reconnecter", run: () => useStore.setState({ modal: { type: "login" } }) });
        return;
      }
    }
    if (dead) await api.githubSwitch(dead).catch(() => null); // aucun autre ne marche : on garde le compte d'origine
    useStore.setState({ user: null });
    const over = !!dead && !!book?.over?.some((l) => l.toLowerCase() === dead.toLowerCase());
    toast("error", over
      ? "Votre durée maximale de connexion à GitHub est atteinte (Réglages → Général) : reconnectez-vous. Votre travail reste enregistré sur l'ordinateur."
      : "GitHub ne reconnaît plus cette connexion (jeton révoqué ou expiré) : reconnectez-vous une fois, elle sera ensuite conservée.");
  }
}

// ───────────────────────── GitHub ─────────────────────────

export async function loadAccounts() {
  const book = await api.githubAccounts().catch(() => null);
  if (book) useStore.setState({ accounts: book.accounts });
}

/** Après une connexion réussie : la liste des comptes change et le nouveau compte est actif. */
export async function afterLogin() {
  await loadAccounts();
  const root = useStore.getState().panes[useStore.getState().focus];
  const u = useStore.getState().user;
  // Un projet publié ou ouvert sous ce compte s'en souvient pour la prochaine fois.
  if (!root || !u || accountOfProject(useStore.getState().settings.prefs, root)) return;
  // …sauf si c'est un autre de vos comptes qui a accès à ce projet.
  const best = useStore.getState().accounts.length > 1 ? await api.githubBestAccount(root, u.login).catch(() => null) : null;
  if (!best || best.toLowerCase() === u.login.toLowerCase()) await rememberAccount(root, u.login);
}

/**
 * Plusieurs comptes connectés : à l'ouverture d'un projet, Typhive passe tout seul sur celui qui peut le modifier (ou au
 * moins le lire), et s'en souvient. Sans réponse de GitHub, ou si aucun compte n'y a accès, rien ne change.
 */
export async function chooseAccount(root: string) {
  const s = useStore.getState();
  const before = s.user?.login;
  if (!before || s.accounts.length < 2 || !s.online) return;
  const best = await api.githubBestAccount(root, accountOfProject(s.settings.prefs, root) ?? null).catch(() => null);
  const now = useStore.getState();
  if (!best || now.user?.login !== before || !now.panes.includes(root) || best.toLowerCase() === before.toLowerCase()) return;
  await switchAccount(best, true);
  if (useStore.getState().user?.login.toLowerCase() !== best.toLowerCase()) return;
  await rememberAccount(root, best);
  toast("info", t("Ce projet appartient à votre compte « {login} » : Typhive l'utilise maintenant.", { login: best }));
}

export async function rememberAccount(root: string, login: string | null) {
  await setPref("projectAccounts", withProjectAccount(useStore.getState().settings.prefs, root, login));
}

export async function switchAccount(login: string, silent = false) {
  const before = useStore.getState().user?.login ?? null;
  const u = await guard(() => api.githubSwitch(login));
  if (u === undefined) return;
  // GitHub refuse la connexion de ce compte (expirée ou annulée) : on revient au compte qui marchait, et on le dit.
  if (u === null && before && before.toLowerCase() !== login.toLowerCase()) {
    const back = await api.githubSwitch(before).catch(() => null);
    if (back) {
      useStore.setState({ user: back });
      await loadAccounts();
      toast("error", t("La connexion du compte GitHub « {dead} » a expiré : Typhive reste sur « {ok} ». Pour utiliser « {dead} », reconnectez-le.", { dead: login, ok: back.login }),
        { label: "Se reconnecter", run: () => useStore.setState({ modal: { type: "login" } }) });
      return;
    }
  }
  useStore.setState({ user: u });
  await loadAccounts();
  if (u === null) toast("error", t("La connexion du compte GitHub « {dead} » a expiré : reconnectez-le.", { dead: login }), { label: "Se reconnecter", run: () => useStore.setState({ modal: { type: "login" } }) });
  else if (!silent) toast("success", `Compte GitHub : ${u.login}`);
}

/** Déconnecte un compte (le compte actif par défaut) ; s'il en reste un autre, on passe dessus. */
export async function githubLogout(login?: string) {
  const book = await guard(() => api.githubLogout(login));
  if (!book) return;
  const next = book.active ? await api.githubUser().catch(() => null) : null;
  useStore.setState({ user: next, accounts: book.accounts });
  toast("info", next ? `Déconnecté ; compte actif : ${next.login}` : "Déconnecté de GitHub");
}
