// Pont typé vers les commandes Rust (src-tauri/src/lib.rs).
// Les arguments sont en camelCase côté JS : Tauri les convertit en snake_case côté Rust.
import { invoke } from "@tauri-apps/api/core";
import { READ_ONLY, refuses } from "./lib/readonly";
import { currentLang } from "./i18n";
import { friendlySubject } from "./lib/commit-subject";

export type EntryKind = "dir" | "typst" | "image" | "pdf" | "bib" | "text" | "other";
export interface Entry { path: string; is_dir: boolean; kind: EntryKind; size: number }

/** Question à l'assistant IA (les champs restent en camelCase : Rust les lit tels quels). */
/** Fonction définie dans le projet (`#let nom(…)`). */
export interface FnDef { name: string; params: string; file: string; line: number; doc: string }

export interface AiRequest {
  provider: string;
  kind: "ollama" | "gemini" | "claude" | "openai";
  base: string | null;
  model: string;
  lang: string;
  scope: "none" | "file" | "project";
  rootPath: string | null;
  main: string | null;
  active: string | null;
  /** Ligne du curseur dans le fichier ouvert (à partir de 1). */
  line: number | null;
  /** Erreurs de compilation actuelles, en texte (null : aucune). */
  problems: string | null;
  unsaved: Record<string, string>;
  messages: { role: string; content: string }[];
}

export interface PageOut { index: number; width: number; height: number; hash: string }
export interface Diag {
  severity: "error" | "warning";
  file: string | null;
  line: number; column: number; end_line: number; end_column: number;
  message: string; hints: string[];
}
export interface RenderedPage { kind: "svg" | "png"; data: string; bytes: number }
export interface CompileOutput { ok: boolean; superseded: boolean; pages: PageOut[]; diagnostics: Diag[]; ms: number; words: number }
export interface CompileRequest { root: string; main: string; overlay: Record<string, string> }
export interface JumpTarget {
  kind: "file" | "url" | "page";
  file: string | null; line: number; column: number; url: string | null;
  page: number; x: number; y: number;
}
export interface FileIssue { kind: "broken" | "mentioned" | "unused"; file: string; line: number; target: string; bytes: number; mentions: string[] }
export interface ReduceReport { files: number; before: number; after: number; folder: string }
export interface CommentItem { file: string; line: number; start: number; end: number; raw: string; author: string | null; message: string; block: boolean }
export interface BibEntry { key: string; kind: string; title: string; authors: string; year: string; file: string; line: number }
export interface RefReport { entries: BibEntry[]; labels: [string, string, number][]; missing: [string, string, number][]; unused: string[]; glossary: string[]; used_bibs: string[] }
export interface DocHeading { file: string; level: number; title: string; line: number }
export interface SpellZones { ranges: { from: number; to: number }[]; langs: { at: number; lang: string }[] }
export interface UniTemplate {
  name: string; version: string; description: string; categories: string[]; disciplines: string[]; keywords: string[]; authors: string[];
  template_path: string; entrypoint: string; updated_at: number;
}
export interface UniCatalog { items: UniTemplate[]; fetched: number | null; stale: boolean }
export interface TemplateInfo { id: string; name: string; description: string; source: string; preview: string | null; /** qui l'a partagé (modèles d'équipe) */ author: string | null }

export interface PackageFetch { spec: string; ok: boolean; cached: boolean; error: string | null }

export interface GrammarMatch { offset: number; length: number; message: string; replacements: string[]; rule: string }

export interface Backup { id: string; time: number; bytes: number }

export interface ReceivedInvitation { id: number; repo: string; html_url: string; clone_url: string; inviter: string; inviter_avatar: string; role: string; created_at: string }
export interface PreviewHit { page: number; x: number; y: number; w: number; h: number }

export interface FileStatus { path: string; index: string; worktree: string; conflicted: boolean }
export interface GitStatus {
  is_repo: boolean; branch: string; upstream: string | null; ahead: number; behind: number;
  files: FileStatus[]; has_remote: boolean; in_merge: boolean; identity_missing: boolean;
}
export interface Commit { hash: string; short: string; subject: string; body: string; author: string; email: string; date: string; tags: string[]; unpushed: boolean }
/** Les titres automatiques de Git/GitHub (« Merge remote-tracking branch… ») sont affichés dans la langue de l'interface. */
const readable = (list: Commit[]): Commit[] => list.map((c) => ({ ...c, subject: friendlySubject(c.subject, currentLang()) }));
export type Claims = Record<string, { who: string; since: string; login?: string }>;
export interface PullOutcome { up_to_date: boolean; conflicts: string[]; message: string }
export type Segment =
  | { type: "text"; text: string }
  | { type: "conflict"; ours: string; theirs: string; base: string | null; ours_label: string; theirs_label: string };
export type Choice = { choice: "ours" } | { choice: "theirs" } | { choice: "both" } | { choice: "custom"; text: string };

export interface CatalogItem { name: string; category: string; prefix: string; body: string; description: string; repo: string }
export interface Snippet { id: string; name: string; category: string; prefix: string; shortcut: string; body: string; /** « project » = stocké dans .vscode/typst.code-snippets du projet */ scope?: "global" | "project"; description?: string }
export interface Settings { github_client_id: string | null; recent_projects: string[]; autosave: boolean; auto_sync_minutes: number; prefs: Record<string, unknown> }
export interface AppInfo {
  client_id_builtin: boolean; updater: boolean; version: string; typst: string; git: string | null; git_bundled: boolean; os: string; profile: string; log_path: string | null }
export interface TypstUpdate { current: string; latest: string; update_available: boolean; url: string }

/** `over` : comptes déconnectés parce que la durée maximale de connexion (Réglages) est atteinte. */
export interface AccountsOut { active: string | null; accounts: GhUser[]; over?: string[] }
export interface GhUser { login: string; id: number; name: string; avatar_url: string; noreply_email: string }
export interface DeviceCode { device_code: string; user_code: string; verification_uri: string; expires_in: number; interval: number }
export interface Repo { name: string; full_name: string; private: boolean; html_url: string; clone_url: string; description: string | null }
export interface Collaborator { login: string; avatar_url: string; role: "read" | "write" | "admin"; pending: boolean; invitation_id: number | null }
export interface RepoInfo { owner: string; name: string; private: boolean; html_url: string; personal?: boolean; can_write?: boolean; can_admin?: boolean }
export interface Published { repo: Repo; pushed: boolean; note: string | null }
/** Rappel interne à une équipe (fichier rappels.json du dépôt privé « typhive-equipe » de l'équipe). */
export interface Reminder { id: string; text: string; due: string | null; project: string | null; author: string; created: string; done_by: string | null; done_at: string | null }
/** Projet d'une équipe (dépôt d'une organisation GitHub). `local_path` : copie déjà présente sur cet ordinateur. */
export interface TeamRepo { name: string; full_name: string; private: boolean; html_url: string; clone_url: string; description: string | null; pushed_at: string | null; can_write: boolean; can_admin: boolean; local_path: string | null }
/** Sujet de discussion d'un espace (une « issue » du dépôt privé de l'équipe ou de la sous-équipe). */
export interface Topic { number: number; title: string; body: string; author: string; created: string; updated: string; replies: number; open: boolean }
export interface Message { id: number; author: string; body: string; created: string }
export interface ReplyOut { message: Message; topic: Topic }
/** Membre, membre d'une sous-équipe contenue, propriétaire de l'organisation, ou rien (on ne voit que le nom). */
export type TeamAccess = "member" | "inherited" | "owner" | "none";
/** Équipe d'une organisation (« team » GitHub) : `repos` = projets auxquels elle a accès (« organisation/projet »). */
export interface SubTeam { slug: string; name: string; description: string | null; parent: string | null; parent_slug: string | null; access: TeamAccess; secret: boolean; html_url: string | null; repos: string[]; reminders: Reminder[]; reminders_error: string | null; topics: Topic[]; topics_error: string | null }
export interface Team {
  login: string; avatar_url: string; repos: TeamRepo[]; reminders: Reminder[]; reminders_error: string | null;
  topics: Topic[]; topics_error: string | null; subteams: SubTeam[];
  /** GitHub a-t-il donné la liste complète des équipes (sinon : seulement les siennes) ? */
  all_subteams: boolean;
  /** La personne connectée est-elle propriétaire de l'organisation ? */
  owner: boolean;
  /** Tous les membres voient-ils tous les projets ? `null` : GitHub ne le dit pas à ce compte. */
  everyone_sees_all: boolean | null;
}
export interface Person { login: string; avatar_url: string }
/** Membres d'une organisation, et de chacune de ses équipes (absente = GitHub ne l'a pas dit). */
export interface People {
  everyone: Person[]; subteams: Record<string, Person[]>;
  /** Administrateurs et invitations en attente : vides si l'on n'est pas administrateur. */
  admins: string[]; invited: PendingMember[];
}
export interface PendingMember { id: number; /** identifiant GitHub ou adresse e-mail */ name: string }
/** Changement demandé par l'administrateur d'une équipe (voir org_admin.rs). `sub` : identifiant d'une sous-équipe. */
export type OrgOp =
  | { kind: "set_member"; who: string; admin: boolean }
  | { kind: "remove_member"; login: string }
  | { kind: "cancel_invitation"; id: number }
  | { kind: "create_team"; name: string; description: string; parent: string | null; secret: boolean }
  | { kind: "edit_team"; sub: string; name: string; description: string }
  | { kind: "move_team"; sub: string; parent: string | null }
  | { kind: "delete_team"; sub: string }
  | { kind: "add_to_team"; sub: string; login: string }
  | { kind: "remove_from_team"; sub: string; login: string }
  | { kind: "give_project"; sub: string; repo: string; write: boolean }
  | { kind: "take_project"; sub: string; repo: string };
export interface OrgDone { pending: boolean; sub: string | null }
export interface Relocated { path: string; left_behind: boolean; repo: string | null }
/** Autorisation GitHub demandée seulement quand on en a besoin. */
export type ExtraAccess = "delete_repo" | "admin:org";
export interface TeamsOut { teams: Team[]; fetched_at: string | null; error: string | null }
export type ReminderOp =
  | { kind: "add"; text: string; due: string | null; project: string | null }
  | { kind: "set_done"; id: string; done: boolean }
  | { kind: "delete"; id: string };
export interface LoginEvent { status: "done" | "expired" | "cancelled" | "error"; user: GhUser | null; error: string | null }
export interface Blob { mime: string; data: string }
export interface SearchOptions { query: string; case_sensitive: boolean; only: string[] }
export interface SearchHit { path: string; line: number; column: number; text: string }
export interface Heading { level: number; title: string; line: number }

/** Appelle le moteur. Un projet en lecture seule refuse ici toute commande qui le modifierait (voir lib/readonly.ts). */
const c = <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => (refuses(cmd, args) ? Promise.reject(new Error(READ_ONLY)) : invoke<T>(cmd, args));

export const api = {
  appInfo: () => c<AppInfo>("app_info"),
  logEvent: (level: string, message: string) => c<void>("log_event", { level, message }).catch(() => {}),
  initialProject: () => c<string | null>("initial_project"),
  defaultProjectsDir: () => c<string>("default_projects_dir"),
  checkTypstUpdate: () => c<TypstUpdate>("check_typst_update"),
  getSettings: () => c<Settings>("get_settings"),
  saveSettings: (settings: Settings) => c<void>("save_settings", { settings }),
  snippetCatalog: (refresh: boolean) => c<{ items: CatalogItem[]; problems: string[] }>("snippet_catalog", { refresh }),
  getSnippets: () => c<Snippet[]>("get_snippets"),
  saveSnippets: (snippets: Snippet[]) => c<void>("save_snippets", { snippets }),

  createProject: (parent: string, name: string) => c<string>("create_project", { parent, name }),
  openProject: (rootPath: string, remember = true) => c<string>("open_project", { rootPath, remember }),
  listTree: (rootPath: string) => c<Entry[]>("list_tree", { rootPath }),
  readText: (rootPath: string, rel: string) => c<string>("read_text", { rootPath, rel }),
  readBlob: (rootPath: string, rel: string) => c<Blob>("read_blob", { rootPath, rel }),
  writeText: (rootPath: string, rel: string, content: string) => c<void>("write_text", { rootPath, rel, content }),
  createFile: (rootPath: string, rel: string, content: string) => c<void>("create_file", { rootPath, rel, content }),
  createDir: (rootPath: string, rel: string) => c<void>("create_dir", { rootPath, rel }),
  deleteEntry: (rootPath: string, rel: string) => c<void>("delete_entry", { rootPath, rel }),
  openInSystem: (rootPath: string, rel: string) => c<void>("open_in_system", { rootPath, rel }),
  renameEntry: (rootPath: string, old: string, newPath: string) => c<string[]>("rename_entry", { rootPath, old, new: newPath }),
  importPaths: (rootPath: string, dest: string, sources: string[]) => c<string[]>("import_paths", { rootPath, dest, sources }),
  getMainFile: (rootPath: string) => c<string | null>("get_main_file", { rootPath }),
  setMainFile: (rootPath: string, rel: string) => c<void>("set_main_file", { rootPath, rel }),
  searchProject: (rootPath: string, options: SearchOptions) => c<SearchHit[]>("search_project", { rootPath, options }),
  replaceProject: (rootPath: string, options: SearchOptions, withText: string) =>
    c<[string, number][]>("replace_project", { rootPath, options, with: withText }),

  compile: (request: CompileRequest) => c<CompileOutput>("compile", { request }),
  renderPage: (rootPath: string, index: number, hash: string, widthPx: number) => c<RenderedPage | null>("render_page", { rootPath, index, hash, widthPx }),
  exportPages: (request: CompileRequest, dest: string, format: "pdf" | "pdfa" | "png" | "svg", ppi: number) => c<string[]>("export_pages", { request, dest, format, ppi }),
  savePastedImage: (rootPath: string, rel: string, base64: string) => c<string>("save_pasted_image", { rootPath, rel, base64 }),
  scanComments: (rootPath: string, overrides?: Record<string, string>) => c<CommentItem[]>("scan_comments", { rootPath, overrides: overrides ?? null }),
  hoverInfo: (rootPath: string, file: string, line: number, column: number) => c<[string, string] | null>("hover_info", { rootPath, file, line, column }),
  definitionAt: (rootPath: string, file: string, line: number, column: number) => c<JumpTarget | null>("definition_at", { rootPath, file, line, column }),
  formatTypst: (text: string) => c<string>("format_typst", { text }),
  renameLabel: (rootPath: string, old: string, newName: string) => c<string[]>("rename_label", { rootPath, old, new: newName }),
  projectDuplicate: (rootPath: string, parent: string, name: string, withGit: boolean) => c<string>("project_duplicate", { rootPath, parent, name, withGit }),
  projectTemplateGet: (rootPath: string) => c<string | null>("project_template_get", { rootPath }),
  projectTemplateSet: (rootPath: string, name: string | null) => c<void>("project_template_set", { rootPath, name }),
  outlineDocument: (rootPath: string, main: string, overrides?: Record<string, string>) => c<DocHeading[]>("outline_document", { rootPath, main, overrides: overrides ?? null }),
  cleanComments: (rootPath: string, items: CommentItem[]) => c<number>("clean_comments", { rootPath, items }),
  exportCleanZip: (rootPath: string, dest: string, items: CommentItem[]) => c<number>("export_clean_zip", { rootPath, dest, items }),
  bibAnalyze: (rootPath: string) => c<RefReport>("bib_analyze", { rootPath }),
  bibAdd: (rootPath: string, file: string, entry: string) => c<string>("bib_add", { rootPath, file, entry }),
  bibDoi: (doi: string) => c<string>("bib_doi", { doi }),
  readExternalText: (path: string) => c<string>("read_external_text", { path }),
  writeExternalText: (dir: string, name: string, content: string) => c<void>("write_external_text", { dir, name, content }),
  spellZones: (text: string) => c<SpellZones>("spell_zones", { text }),
  updaterCheck: () => c<{ version: string; notes: string | null } | null>("updater_check"),
  updaterInstall: () => c<void>("updater_install"),
  templateList: () => c<TemplateInfo[]>("template_list"),
  templateRefresh: () => c<string[]>("template_refresh"),
  universeList: () => c<UniCatalog>("universe_list"),
  universeRefresh: () => c<number>("universe_refresh"),
  universeThumb: (name: string, version: string, large = false) => c<string>("universe_thumb", { name, version, large }),
  templateCreate: (id: string, parent: string, name: string) => c<string>("template_create", { id, parent, name }),
  templateSave: (rootPath: string, name: string, description: string) => c<string>("template_save", { rootPath, name, description }),
  templateDelete: (id: string) => c<void>("template_delete", { id }),
  templateRename: (id: string, name: string, description: string) => c<string>("template_rename", { id, name, description }),
  templateDuplicate: (id: string) => c<string>("template_duplicate", { id }),
  templatePreview: (id: string) => c<string>("template_preview", { id }),
  templatePath: (id: string) => c<string>("template_path", { id }),
  templateTouch: (id: string) => c<void>("template_touch", { id }),
  prefetchPackages: (rootPath: string | null, popular: boolean) => c<PackageFetch[]>("prefetch_packages", { rootPath, popular }),
  grammarCheck: (text: string, lang: string, url: string | null) => c<GrammarMatch[]>("grammar_check", { text, lang, url }),
  logTail: (lines: number) => c<string>("log_tail", { lines }),
  backupNow: (rootPath: string) => c<Backup | null>("backup_now", { rootPath }),
  backupList: (rootPath: string) => c<Backup[]>("backup_list", { rootPath }),
  backupRestore: (rootPath: string, id: string) => c<number>("backup_restore", { rootPath, id }),
  githubReceivedInvitations: () => c<ReceivedInvitation[]>("github_received_invitations"),
  githubAnswerInvitation: (id: number, accept: boolean) => c<void>("github_answer_invitation", { id, accept }),
  claimsLoad: (rootPath: string) => c<Claims>("claims_load", { rootPath }),
  /** `keepOthers` : ne pas écraser la réservation d'une autre personne (l'état actuel est alors renvoyé tel quel). */
  claimsSet: (rootPath: string, path: string, claim: { who: string; since: string; login?: string } | null, author: string, keepOthers = false) => c<Claims>("claims_set", { rootPath, path, claim, author, keepOthers }),
  gitIncoming: (rootPath: string) => c<Commit[]>("git_incoming", { rootPath }).then(readable),
  zipExport: (rootPath: string, dest: string, withGit: boolean) => c<number>("zip_export", { rootPath, dest, withGit }),
  zipImport: (zipPath: string, dest: string) => c<number>("zip_import", { zipPath, dest }),
  listFonts: (rootPath: string) => c<[string, boolean][]>("list_fonts", { rootPath }),
  checkFiles: (rootPath: string) => c<FileIssue[]>("check_files", { rootPath }),
  reduceImages: (rootPath: string, minKb: number, maxPx: number, quality: number) => c<ReduceReport>("reduce_images", { rootPath, minKb, maxPx, quality }),
  exportPdf: (request: CompileRequest, dest: string) => c<number>("export_pdf", { request, dest }),
  previewClick: (rootPath: string, page: number, x: number, y: number) => c<JumpTarget | null>("preview_click", { rootPath, page, x, y }),
  previewLocate: (rootPath: string, file: string, line: number, column: number) =>
    c<JumpTarget | null>("preview_locate", { rootPath, file, line, column }),
  previewSearch: (rootPath: string, query: string, caseSensitive: boolean) =>
    c<PreviewHit[]>("preview_search", { rootPath, query, caseSensitive }),

  gitStatus: (rootPath: string) => c<GitStatus>("git_status", { rootPath }),
  gitInit: (rootPath: string) => c<void>("git_init", { rootPath }),
  gitStage: (rootPath: string, paths: string[]) => c<void>("git_stage", { rootPath, paths }),
  gitStageAll: (rootPath: string) => c<void>("git_stage_all", { rootPath }),
  gitUnstage: (rootPath: string, paths: string[]) => c<void>("git_unstage", { rootPath, paths }),
  gitDiscard: (rootPath: string, path: string) => c<void>("git_discard", { rootPath, path }),
  gitCommit: (rootPath: string, subject: string, body: string) => c<string>("git_commit", { rootPath, subject, body }),
  gitLog: (rootPath: string, limit: number) => c<Commit[]>("git_log", { rootPath, limit }).then(readable),
  gitDiff: (rootPath: string, path: string, staged: boolean) => c<string>("git_diff", { rootPath, path, staged }),
  gitCreateTag: (rootPath: string, name: string, commit: string, message: string | null) =>
    c<void>("git_create_tag", { rootPath, name, commit, message }),
  gitDeleteTag: (rootPath: string, name: string) => c<void>("git_delete_tag", { rootPath, name }),
  /** Envoie (ou retire, `remove`) une étiquette sur GitHub tout de suite. */
  gitShareTag: (rootPath: string, name: string, remove: boolean) => c<void>("git_share_tag", { rootPath, name, remove }),
  gitRestoreVersion: (rootPath: string, commit: string, force: boolean) => c<void>("git_restore_version", { rootPath, commit, force }),
  gitChangedBetween: (rootPath: string, a: string, b: string) => c<{ status: string; path: string }[]>("git_changed_between", { rootPath, a, b }),
  gitFileAt: (rootPath: string, commit: string, path: string) => c<string>("git_file_at", { rootPath, commit, path }),
  gitSetIdentity: (rootPath: string, name: string, email: string) => c<void>("git_set_identity", { rootPath, name, email }),
  gitPull: (rootPath: string) => c<PullOutcome>("git_pull", { rootPath }),
  gitPush: (rootPath: string) => c<string>("git_push", { rootPath }),
  gitConflictSegments: (rootPath: string, path: string) => c<Segment[]>("git_conflict_segments", { rootPath, path }),
  gitResolveConflicts: (rootPath: string, path: string, choices: Choice[]) => c<void>("git_resolve_conflicts", { rootPath, path, choices }),
  gitResolveSide: (rootPath: string, path: string, ours: boolean) => c<void>("git_resolve_side", { rootPath, path, ours }),
  gitFinishMerge: (rootPath: string, message: string | null) => c<void>("git_finish_merge", { rootPath, message }),
  gitAbortMerge: (rootPath: string) => c<void>("git_abort_merge", { rootPath }),

  githubLoginStart: (extra: ExtraAccess | null = null) => c<DeviceCode>("github_login_start", { extra }),
  githubCanDelete: () => c<boolean>("github_can_delete"),
  aiKeySet: (provider: string, key: string) => c<void>("ai_key_set", { provider, key }),
  aiKeyStatus: (provider: string) => c<boolean>("ai_key_status", { provider }),
  aiChat: (req: AiRequest) => c<string>("ai_chat", { req }),
  aiModels: (provider: string, kind: AiRequest["kind"], base: string | null) => c<string[]>("ai_models", { provider, kind, base }),
  aiPrompt: (req: AiRequest) => c<string>("ai_prompt", { req }),
  projectFunctions: (rootPath: string, unsaved: Record<string, string>) => c<FnDef[]>("project_functions", { rootPath, unsaved }),
  githubDeleteRepo: (fullName: string) => c<void>("github_delete_repo", { fullName }),
  gitMaintenance: (rootPath: string) => c<[number, number]>("git_maintenance", { rootPath }),
  gitRepoSize: (rootPath: string) => c<number>("git_repo_size", { rootPath }),
  gitCleanPreview: (rootPath: string) => c<string[]>("git_clean_preview", { rootPath }),
  gitCleanUntracked: (rootPath: string) => c<void>("git_clean_untracked", { rootPath }),
  gitRemoveRemote: (rootPath: string) => c<void>("git_remove_remote", { rootPath }),
  gitRemoveRepo: (rootPath: string) => c<void>("git_remove_repo", { rootPath }),
  githubLoginCancel: () => c<void>("github_login_cancel"),
  githubTokenLogin: (token: string) => c<GhUser>("github_token_login", { token }),
  githubUser: () => c<GhUser | null>("github_user"),
  /** Compte enregistré sur cet ordinateur, sans réseau (affichage immédiat « connecté »). */
  githubUserCached: () => c<GhUser | null>("github_user_cached"),
  githubLogout: (login?: string) => c<AccountsOut>("github_logout", { login: login ?? null }),
  githubAccounts: () => c<AccountsOut>("github_accounts"),
  githubSwitch: (login: string) => c<GhUser | null>("github_switch", { login }),
  /** `owner` : une équipe (organisation GitHub) ; absent = le compte personnel. `team` : une sous-équipe qui reçoit le droit d'écrire. */
  githubPublish: (rootPath: string, name: string, isPrivate: boolean, description: string, owner?: string | null, team?: string | null) =>
    c<Published>("github_publish", { rootPath, name, private: isPrivate, description, owner: owner ?? null, team: team ?? null }),
  teamList: (refresh: boolean) => c<TeamsOut>("team_list", { refresh }),
  teamSubteam: (org: string, sub: string) => c<SubTeam>("team_subteam", { org, sub }),
  teamPeople: (org: string, refresh: boolean) => c<People>("team_people", { org, refresh }),
  teamCanManage: () => c<boolean>("team_can_manage"),
  teamAdmin: (org: string, op: OrgOp) => c<OrgDone>("team_admin", { org, op }),
  /** Modèles d'une équipe (`sub` null) ou d'une sous-équipe ; `refresh` : les relire sur GitHub. */
  teamTemplates: (org: string, sub: string | null, refresh: boolean) => c<TemplateInfo[]>("team_templates", { org, sub, refresh }),
  /** Relit ceux de toutes mes équipes (la liste arrive ensuite avec templateList). */
  teamTemplatesRefresh: () => c<void>("team_templates_refresh"),
  /** `source` : « mine:x », dossier d'un projet, ou null (garder les fichiers). */
  teamTemplateSave: (org: string, sub: string | null, id: string | null, name: string, description: string, source: string | null) =>
    c<TemplateInfo[]>("team_template_save", { org, sub, id, name, description, source }),
  teamTemplateRemove: (org: string, sub: string | null, id: string) => c<TemplateInfo[]>("team_template_remove", { org, sub, id }),
  teamTemplateCopy: (id: string) => c<string>("team_template_copy", { id }),
  teamClone: (cloneUrl: string, name: string) => c<string>("team_clone", { cloneUrl, name }),
  /** `sub` : une sous-équipe (son identifiant GitHub) ; `null` = toute l'équipe. */
  teamReminder: (org: string, sub: string | null, op: ReminderOp) => c<Reminder[]>("team_reminder", { org, sub, op }),
  teamTopicNew: (org: string, sub: string | null, title: string, body: string) => c<Topic>("team_topic_new", { org, sub, title, body }),
  teamMessages: (org: string, sub: string | null, number: number, refresh: boolean) => c<Message[]>("team_messages", { org, sub, number, refresh }),
  teamReply: (org: string, sub: string | null, number: number, body: string) => c<ReplyOut>("team_reply", { org, sub, number, body }),
  teamTopicOpen: (org: string, sub: string | null, number: number, open: boolean) => c<Topic>("team_topic_open", { org, sub, number, open }),
  githubListRepos: () => c<Repo[]>("github_list_repos"),
  githubClone: (cloneUrl: string, parent: string) => c<string>("github_clone", { cloneUrl, parent }),
  githubRenameRepo: (fullName: string, name: string) => c<string>("github_rename_repo", { fullName, name }),
  githubBestAccount: (rootPath: string, prefer: string | null) => c<string | null>("github_best_account", { rootPath, prefer }),
  /** Renomme ou déplace le dossier ; `repoName` : nouveau nom sur GitHub en même temps. */
  /** Nom du projet sur GitHub (« propriétaire/nom »), `null` s'il n'y est pas ; erreur si l'on n'en est pas administrateur. */
  projectRenameRight: (rootPath: string) => c<string | null>("project_rename_right", { rootPath }),
  projectRelocate: (rootPath: string, o: { parent?: string; name?: string; repoName?: string }) =>
    c<Relocated>("project_relocate", { rootPath, parent: o.parent ?? null, name: o.name ?? null, repoName: o.repoName ?? null }),
  githubRepoInfo: (rootPath: string) => c<RepoInfo | null>("github_repo_info", { rootPath }),
  githubSetVisibility: (rootPath: string, isPrivate: boolean) => c<boolean>("github_set_visibility", { rootPath, private: isPrivate }),
  githubCollaborators: (rootPath: string) => c<Collaborator[]>("github_collaborators", { rootPath }),
  githubInvite: (rootPath: string, username: string, role: string) => c<boolean>("github_invite", { rootPath, username, role }),
  githubRemoveCollaborator: (rootPath: string, username: string) => c<void>("github_remove_collaborator", { rootPath, username }),
  githubCancelInvitation: (rootPath: string, id: number) => c<void>("github_cancel_invitation", { rootPath, id }),
};

/** Les erreurs Rust arrivent sous forme de texte. */
export const errMsg = (e: unknown): string => (typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));
