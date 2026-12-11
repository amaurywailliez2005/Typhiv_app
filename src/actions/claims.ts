// Réservations « ✋ je travaille sur ce fichier », partagées sans toucher au travail en cours.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { api } from "../api";
import { personName } from "../lib/people";
import { t } from "../i18n";
import { askConfirm, getProject, toast, useStore } from "../store";
import { refuseIfReadOnly } from "./access";
import { guard } from "./base";

// ───────────────────────── réservation douce des fichiers ─────────────────────────

export const myName = () => {
  const st = useStore.getState();
  return (st.user?.name?.trim() || st.user?.login || (st.settings.prefs["myName"] as string | undefined) || "Moi");
};

type ClaimInfo = { who: string; since: string; login?: string };
/** La réservation est-elle la mienne ? Par identifiant GitHub quand il est connu, sinon par nom (anciennes réservations). */
export const isMyClaim = (c: ClaimInfo | undefined): boolean => {
  if (!c) return false;
  const login = useStore.getState().user?.login;
  if (c.login && login) return c.login.toLowerCase() === login.toLowerCase();
  return c.who === myName();
};
/** Nom à afficher pour l'auteur d'une réservation : surnom du contact s'il existe. */
export const claimWho = (c: ClaimInfo): string => personName(useStore.getState().settings.prefs, c.who, null, c.login);

/** Relit les réservations (en ligne si possible) : elles viennent d'une branche à part, pas des fichiers du projet. */
export async function loadClaims(root: string) {
  try {
    const claims = await api.claimsLoad(root);
    useStore.setState((s) => ({ claims: { ...s.claims, [root]: claims } }));
  } catch { /* on garde les dernières réservations connues */ }
}

/**
 * Pose ou retire « Je travaille sur ce fichier ». La réservation est partagée aussitôt avec les autres,
 * sans commit ni envoi du travail en cours (branche technique `typhive-claims`).
 */
export async function toggleClaim(root: string, path: string) {
  if (refuseIfReadOnly(root)) return;
  if (!getProject(root)?.git?.is_repo) return toast("info", "Activez l'historique (Git) du projet pour partager vos réservations avec vos collègues.");
  // Rapide : on part des réservations déjà connues (relues toutes les 2 minutes) au lieu de relire GitHub d'abord.
  // Si elles ont changé entre-temps, GitHub refuse l'envoi et Typhive relit puis recommence ; une réservation d'une
  // autre personne n'est jamais écrasée sans le demander (keepOthers).
  const before = useStore.getState().claims[root] ?? {};
  const me = myName();
  const mine = isMyClaim(before[path]);
  const show = (m: Record<string, ClaimInfo>) => useStore.setState((s) => ({ claims: { ...s.claims, [root]: m } }));
  const askTake = (other: ClaimInfo) => askConfirm({ title: "Fichier déjà réservé", message: t("{who} a indiqué travailler sur « {path} ». Le réserver quand même à votre nom ?", { who: claimWho(other), path }), confirm: "Réserver" });
  let force = false;
  if (before[path] && !mine) {
    if (!(await askTake(before[path]))) return;
    force = true;
  }
  const claim = mine ? null : { who: me, since: new Date().toISOString(), login: useStore.getState().user?.login ?? "" };
  // Affiché tout de suite ; l'envoi à GitHub se fait pendant ce temps (quelques secondes).
  const optimistic = { ...before };
  if (claim) optimistic[path] = claim;
  else delete optimistic[path];
  show(optimistic);
  let next = await guard(() => api.claimsSet(root, path, claim, me, !force && !mine));
  if (next && claim && next[path] && !isMyClaim(next[path])) {
    // Quelqu'un d'autre l'a réservé juste avant nous.
    show(next);
    if (!(await askTake(next[path]))) return;
    next = await guard(() => api.claimsSet(root, path, claim, me, false));
  }
  // Échec : on retire tout de suite ce qui était affiché d'avance, puis on relit l'état réel (s'il est joignable).
  if (!next) { show(before); void loadClaims(root); return; }
  show(next);
  const shared = !!getProject(root)?.git?.has_remote;
  toast("success", mine ? "Réservation retirée" : shared ? "Réservé : vos collègues le voient dès leur prochaine vérification (2 minutes au plus)" : "Réservé (ce projet n'est pas encore sur GitHub : personne d'autre ne le voit)");
}
