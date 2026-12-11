// Projets « lecture seule » : GitHub laisse la personne les lire, pas y envoyer de versions. On peut tout regarder,
// compiler et exporter, mais rien modifier.
//
// Le verrou est posé à un seul endroit, la porte de sortie vers le moteur (src/api.ts) : même si un bouton, un raccourci
// ou une tâche automatique était oublié dans l'interface, la commande est refusée ici. Les boutons sont retirés en plus,
// pour que l'écran reste clair. (Un test vérifie que chaque commande liée à un projet est rangée dans l'une des deux listes.)

export const READ_ONLY = "Ce projet est en lecture seule : vous pouvez le lire, le compiler et l'exporter, mais pas le modifier.";

/** Même dossier, écrit « C:\\Projets\\X » ou « c:/projets/x/ ». */
export const sameRoot = (a: string, b: string) => rootKey(a) === rootKey(b);
export const rootKey = (root: string) => {
  const s = root.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[A-Za-z]:/.test(s) ? s.toLowerCase() : s;
};

const locked = new Set<string>();
export const isReadOnly = (root: string | null | undefined) => !!root && locked.has(rootKey(root));
export function setLocked(root: string, on: boolean) {
  if (on) locked.add(rootKey(root));
  else locked.delete(rootKey(root));
}

/** Commandes qui changent le projet, ses versions ou son dépôt GitHub : refusées en lecture seule. */
export const WRITE_COMMANDS: ReadonlySet<string> = new Set([
  "write_text", "create_file", "create_dir", "delete_entry", "rename_entry", "import_paths", "set_main_file", "replace_project",
  "save_pasted_image", "rename_label", "project_template_set", "clean_comments", "bib_add", "backup_restore", "reduce_images",
  "claims_set", "git_init", "git_stage", "git_stage_all", "git_unstage", "git_commit", "git_create_tag", "git_delete_tag", "git_share_tag",
  "git_restore_version", "git_push", "git_resolve_conflicts", "git_resolve_side", "git_finish_merge",
  "github_publish", "github_set_visibility", "github_invite", "github_remove_collaborator", "github_cancel_invitation",
]);

/**
 * Commandes liées à un projet qui restent permises : lire, compiler, exporter, copier ailleurs, récupérer la dernière
 * version. « git_discard », « git_abort_merge » et « git_clean_untracked » ne font que revenir à la version de l'équipe ;
 * « project_relocate » ne fait que ranger le dossier ailleurs (le moteur réserve le renommage à l'administrateur du projet) ;
 * « git_remove_remote » et « git_remove_repo » détachent le dossier de GitHub (il devient alors un projet à soi).
 */
export const READ_COMMANDS: ReadonlySet<string> = new Set([
  "open_project", "list_tree", "read_text", "read_blob", "open_in_system", "get_main_file", "search_project", "render_page", "scan_comments",
  "hover_info", "definition_at", "project_duplicate", "project_template_get", "outline_document", "export_clean_zip", "bib_analyze",
  "template_save", "prefetch_packages", "backup_now", "backup_list", "claims_load", "git_incoming", "zip_export", "list_fonts", "check_files",
  "preview_click", "preview_locate", "preview_search", "git_status", "git_log", "git_diff", "git_changed_between", "git_file_at",
  "git_set_identity", "git_pull", "git_conflict_segments", "git_abort_merge", "git_discard", "project_functions", "git_maintenance", "git_repo_size",
  "git_clean_preview", "git_clean_untracked", "git_remove_remote", "git_remove_repo", "github_repo_info", "github_collaborators",
  "github_best_account", "project_relocate", "project_rename_right",
]);

/** La commande doit-elle être refusée ? (`args.rootPath` = le dossier concerné) */
export const refuses = (cmd: string, args?: Record<string, unknown>) =>
  WRITE_COMMANDS.has(cmd) && typeof args?.["rootPath"] === "string" && isReadOnly(args["rootPath"]);

export interface RepoAccess { private: boolean; can_write?: boolean }

/**
 * Faut-il verrouiller ? Oui si GitHub refuse l'écriture sur un projet privé ou d'une de ses équipes. Non pour le projet
 * public de quelqu'un d'autre (un exemple téléchargé, qu'on adapte chez soi), ni quand GitHub ne dit rien.
 */
export const mustLock = (repo: RepoAccess | null, inTeam: boolean) => !!repo && repo.can_write === false && (repo.private || inTeam);

/** Panneaux de gauche qui ont un sens sans pouvoir modifier. */
export const READ_PANELS = ["files", "search", "git", "outline"] as const;
export const panelAllowed = (panel: string, readOnly: boolean) => !readOnly || (READ_PANELS as readonly string[]).includes(panel);
