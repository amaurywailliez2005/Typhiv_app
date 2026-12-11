// Modèles partagés par une équipe ou une sous-équipe : les lire, en ajouter, les changer, les retirer, en faire une copie.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».) Rangés par le moteur dans le dépôt
// privé de l'équipe (team_templates.rs) ; une copie reste sur l'ordinateur, utilisable hors ligne.
import { api, errMsg, type TemplateInfo } from "../api";
import { t } from "../i18n";
import { askConfirm, toast, useStore } from "../store";
import { requireOnline } from "./base";

export const templatesKey = (org: string, sub: string | null) => `${org.toLowerCase()}/${sub ?? ""}`;

const keep = (org: string, sub: string | null, list: TemplateInfo[]) =>
  useStore.setState((s) => ({ teamTemplates: { ...s.teamTemplates, [templatesKey(org, sub)]: list } }));

/** Montre tout de suite les modèles déjà connus, puis les relit sur GitHub. Renvoie le message si la relecture échoue. */
export async function loadTeamTemplates(org: string, sub: string | null): Promise<string | null> {
  if (!useStore.getState().teamTemplates[templatesKey(org, sub)]) {
    const known = await api.teamTemplates(org, sub, false).catch(() => []);
    keep(org, sub, known);
  }
  if (!useStore.getState().online) return null;
  try { keep(org, sub, await api.teamTemplates(org, sub, true)); return null; } catch (e) { return errMsg(e); }
}

export interface TemplateForm { name: string; description: string; /** « mine:x », dossier d'un projet, ou `null` : garder les fichiers */ source: string | null }

/** Ajoute un modèle (`id` absent) ou change celui qui existe. Renvoie `true` si c'est fait. */
export async function saveTeamTemplate(org: string, sub: string | null, id: string | null, f: TemplateForm): Promise<boolean> {
  if (!requireOnline()) return false;
  const list = await api.teamTemplateSave(org, sub, id, f.name.trim(), f.description.trim(), f.source).catch((e) => { toast("error", errMsg(e)); return null; });
  if (!list) return false;
  keep(org, sub, list);
  toast("success", id ? "Modèle de l'équipe mis à jour" : t("« {name} » est maintenant dans les modèles de l'équipe.", { name: f.name.trim() }));
  return true;
}

export async function removeTeamTemplate(org: string, sub: string | null, tpl: TemplateInfo) {
  if (!requireOnline()) return;
  if (!(await askConfirm({ title: t("Supprimer le modèle « {name} » ?", { name: tpl.name }), message: "Il disparaît pour toute l'équipe. Les projets déjà créés avec lui ne changent pas.", confirm: "Supprimer", danger: true }))) return;
  const list = await api.teamTemplateRemove(org, sub, tpl.id).catch((e) => { toast("error", errMsg(e)); return null; });
  if (!list) return;
  keep(org, sub, list);
  toast("success", t("Modèle « {name} » supprimé", { name: tpl.name }));
}

/** Copie dans « Mes modèles », pour changer le contenu sans toucher à celui de l'équipe. */
export async function copyTeamTemplate(tpl: TemplateInfo) {
  const id = await api.teamTemplateCopy(tpl.id).catch((e) => { toast("error", errMsg(e)); return null; });
  if (id) toast("success", t("« {name} » est copié dans « Mes modèles » : vous pouvez le modifier.", { name: tpl.name }), { label: "Ouvrir", run: () => useStore.setState({ modal: { type: "my-templates" } }) });
}
