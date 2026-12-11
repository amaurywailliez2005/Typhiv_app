// Outils de l'administrateur d'une équipe : membres, sous-équipes, projets confiés à une sous-équipe.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».) GitHub vérifie les droits à
// chaque demande ; l'autorisation « gérer l'équipe » est demandée une seule fois, au premier changement.
import { api, errMsg, type OrgDone, type OrgOp, type SubTeam } from "../api";
import { t } from "../i18n";
import { buildTeamTree, childrenOf } from "../lib/team-tree";
import { askConfirm, toast, useStore } from "../store";
import { requireOnline } from "./base";
import { loadPeople, loadTeams, openTeams, sendOutbox } from "./team";

const allowed = new Set<string>(); // comptes dont l'autorisation est déjà vérifiée

/** L'autorisation GitHub est-elle là ? Sinon, explique et propose de la donner. */
async function mayManage(): Promise<boolean> {
  const login = useStore.getState().user?.login;
  if (!login || !requireOnline()) return false;
  if (allowed.has(login)) return true;
  const ok = await api.teamCanManage().catch((e) => { toast("error", errMsg(e)); return null; });
  if (ok === null) return false;
  if (ok) { allowed.add(login); return true; }
  const go = await askConfirm({
    title: "Une autorisation de plus",
    message: "Pour gérer les membres et les sous-équipes, GitHub demande votre accord une seule fois. Une page GitHub va s'ouvrir avec un code à recopier ; revenez ensuite ici et refaites votre changement.",
    confirm: "Donner l'autorisation",
  });
  if (go) useStore.setState({ modal: { type: "login", extra: "admin:org" } });
  return false;
}

/** Relit l'équipe après un changement (une lecture déjà en cours a pu commencer avant : on en refait une). */
async function reread(org: string) {
  await loadTeams(false);
  await loadTeams(true);
  await loadPeople(org, true);
}

/** Demande un changement à GitHub, puis relit l'équipe. `null` : rien n'a été fait (le message est déjà affiché). */
export async function changeTeam(org: string, op: OrgOp): Promise<OrgDone | null> {
  if (!(await mayManage())) return null;
  const done = await api.teamAdmin(org, op).catch((e) => { toast("error", errMsg(e)); return null; });
  if (done) await reread(org);
  return done;
}

const findSub = (org: string, sub: string): SubTeam | undefined =>
  useStore.getState().teams?.teams.find((x) => x.login.toLowerCase() === org.toLowerCase())?.subteams.find((s) => s.slug === sub);

/** Invite quelqu'un dans l'équipe (identifiant ou e-mail), ou l'ajoute à une sous-équipe. */
export async function addMember(org: string, sub: string | null, who: string, admin = false): Promise<boolean> {
  const done = await changeTeam(org, sub ? { kind: "add_to_team", sub, login: who } : { kind: "set_member", who, admin });
  if (!done) return false;
  toast("success", done.pending ? t("Invitation envoyée à {who} : la personne doit l'accepter.", { who }) : t("{who} a été ajouté.", { who }));
  return true;
}

export async function setAdmin(org: string, login: string, admin: boolean) {
  if (admin && !(await askConfirm({ title: "Nommer administrateur ?", message: t("{who} pourra tout faire dans l'équipe : voir et supprimer tous les projets, ajouter et retirer des membres, y compris vous.", { who: login }), confirm: "Nommer administrateur" }))) return;
  if (await changeTeam(org, { kind: "set_member", who: login, admin })) toast("success", "Rôle mis à jour");
}

export async function removeMember(org: string, sub: string | null, login: string) {
  const message = sub
    ? t("{who} ne verra plus ce qui est réservé à cette sous-équipe, mais reste dans l'équipe.", { who: login })
    : t("{who} n'aura plus accès à l'équipe, à ses sous-équipes ni à ses projets privés. Les copies déjà sur son ordinateur y restent.", { who: login });
  if (!(await askConfirm({ title: sub ? "Retirer de la sous-équipe ?" : "Retirer de l'équipe ?", message, confirm: "Retirer", danger: true }))) return;
  if (await changeTeam(org, sub ? { kind: "remove_from_team", sub, login } : { kind: "remove_member", login })) toast("success", t("{who} a été retiré.", { who: login }));
}

export async function cancelInvite(org: string, id: number) {
  if (await changeTeam(org, { kind: "cancel_invitation", id })) toast("success", "Invitation annulée");
}

export interface SubteamForm { name: string; description: string; parent: string | null; secret: boolean }

/** Crée une sous-équipe, ou en change le nom, la description et la place. Renvoie `true` si tout est fait. */
export async function saveSubteam(org: string, sub: string | null, f: SubteamForm): Promise<boolean> {
  const name = f.name.trim(), description = f.description.trim();
  if (!sub) {
    const done = await changeTeam(org, { kind: "create_team", name, description, parent: f.parent, secret: f.secret });
    if (!done) return false;
    openTeams(org, done.sub);
    toast("success", t("Sous-équipe « {name} » créée. Ajoutez-y des membres et des projets.", { name }));
    return true;
  }
  const old = findSub(org, sub);
  if (!old) { toast("error", "Cette sous-équipe n'existe plus : actualisez la liste."); return false; }
  let slug = sub;
  if (old.name !== name || (old.description ?? "") !== description) {
    if (useStore.getState().outbox.some((x) => x.sub === sub && x.org.toLowerCase() === org.toLowerCase())) await sendOutbox(); // ce qui attend part sous l'ancien nom
    const done = await changeTeam(org, { kind: "edit_team", sub, name, description });
    if (!done) return false;
    slug = done.sub ?? sub;
    openTeams(org, slug);
  }
  if ((old.parent_slug ?? null) !== f.parent && !(await changeTeam(org, { kind: "move_team", sub: slug, parent: f.parent }))) return false;
  toast("success", "Sous-équipe mise à jour");
  return true;
}

export async function deleteSubteam(org: string, sub: string) {
  const s = findSub(org, sub);
  const list = useStore.getState().teams?.teams.find((x) => x.login.toLowerCase() === org.toLowerCase())?.subteams ?? [];
  if (!s) return;
  const tree = buildTeamTree(list);
  const inside: string[] = [];
  const walk = (slug: string) => { for (const k of childrenOf(tree, slug)) { inside.push(k.name); walk(k.slug); } };
  walk(sub);
  const message = [
    inside.length ? t("Les sous-équipes qu'elle contient seront supprimées avec elle : {names}.", { names: inside.join(", ") }) : "",
    t("Les projets et les membres restent dans l'équipe. Les rappels et les discussions de la sous-équipe ne seront plus visibles dans Typhive."),
  ].filter(Boolean).join(" ");
  if (!(await askConfirm({ title: t("Supprimer la sous-équipe « {name} » ?", { name: s.name }), message, confirm: "Supprimer", danger: true }))) return;
  if (!(await changeTeam(org, { kind: "delete_team", sub }))) return;
  openTeams(org, s.parent_slug);
  toast("success", t("Sous-équipe « {name} » supprimée", { name: s.name }));
}

/** Confie un projet à une sous-équipe, ou change ce qu'elle peut y faire. */
export async function giveProject(org: string, sub: string, repo: string, write: boolean): Promise<boolean> {
  const done = await changeTeam(org, { kind: "give_project", sub, repo, write });
  if (done) toast("success", write ? "Projet confié à la sous-équipe (elle peut le modifier)" : "Projet confié à la sous-équipe (lecture seule)");
  return !!done;
}

export async function takeProject(org: string, sub: string, repo: string) {
  if (!(await askConfirm({ title: "Retirer ce projet de la sous-équipe ?", message: t("« {repo} » n'est pas supprimé : il reste dans l'équipe. Les membres de la sous-équipe n'y auront plus accès par elle.", { repo }), confirm: "Retirer", danger: true }))) return;
  if (await changeTeam(org, { kind: "take_project", sub, repo })) toast("success", "Projet retiré de la sous-équipe");
}
