//! Coque Tauri : expose le cœur (`typhive-core`) au frontend sous forme de commandes.
//! Aucune logique métier ici — seulement de la plomberie, pour que tout reste testable dans le cœur.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use typhive_core::engine::{CompileOutput, CompileRequest, Engine, JumpTarget, PreviewHit, RenderedPage};
use typhive_core::accounts::Account;
use typhive_core::git::{Choice, Commit, Git, PullOutcome, Segment, Status};
use typhive_core::github::{self, Collaborator, DeviceCode, GhUser, GitHub, PollResult, Repo, TypstUpdate};
use typhive_core::project::{self, Entry, Hit, SearchOptions};
use typhive_core::store::{Settings, Snippet, Store};
use typhive_core::{Error, Result, TYPST_VERSION};

const KEYRING_SERVICE: &str = "typhive";
const KEYRING_USER: &str = "github";

pub struct AppState {
    engine: Engine,
    store: Store,
    login_cancel: Mutex<Option<Arc<AtomicBool>>>,
}

type S<'a> = State<'a, Arc<AppState>>;

/// Les opérations de fichiers et de git sont bloquantes : on les sort du fil principal.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| Error::msg(format!("Tâche interrompue : {e}")))?
}

fn root(p: &str) -> PathBuf {
    PathBuf::from(p)
}

// ───────────── jeton GitHub : trousseau du système, sinon fichier privé ─────────────

fn keyring_entry(login: Option<&str>) -> Option<keyring::Entry> {
    let user = match login {
        Some(l) => format!("{KEYRING_USER}:{}", l.to_ascii_lowercase()),
        None => KEYRING_USER.to_string(), // ancien emplacement, avant les comptes multiples
    };
    keyring::Entry::new(KEYRING_SERVICE, &user).ok()
}

/// Jeton de l'ancienne version (un seul compte) : repris puis rangé sous l'identifiant du compte à la première connexion.
fn legacy_token(store: &Store) -> Option<String> {
    keyring_entry(None).and_then(|e| e.get_password().ok()).filter(|t| !t.is_empty()).or_else(|| store.load_token_file())
}

fn clear_legacy_token(store: &Store) {
    if let Some(e) = keyring_entry(None) {
        let _ = e.delete_credential();
    }
    store.delete_token_file();
}

/// Lit le jeton dans le trousseau. Une erreur passagère (trousseau verrouillé, occupé au démarrage de la session)
/// est retentée deux fois ; « aucune entrée » ne l'est pas.
fn keyring_token(login: &str) -> Option<String> {
    let e = keyring_entry(Some(login))?;
    for attempt in 0..3 {
        match e.get_password() {
            Ok(t) if !t.is_empty() => return Some(t),
            Ok(_) | Err(keyring::Error::NoEntry) => return None,
            Err(err) => {
                typhive_core::journal::log("ERREUR", &format!("Trousseau : lecture du jeton de {login} impossible (essai {}) : {err}", attempt + 1));
                std::thread::sleep(std::time::Duration::from_millis(150));
            }
        }
    }
    None
}

fn account_token(store: &Store, login: &str) -> Option<String> {
    keyring_token(login).or_else(|| store.load_account_token_file(login))
}

/// Jeton du compte actif (ou, tant que rien n'a été migré, de l'ancien emplacement).
fn load_token(store: &Store) -> Option<String> {
    match store.active_login() {
        Some(login) => account_token(store, &login),
        None => legacy_token(store),
    }
}

fn save_account_token(store: &Store, login: &str, token: &str) -> Result<()> {
    // Le trousseau n'est retenu que si on peut relire le jeton tout de suite : sinon (trousseau absent, verrouillé, refus
    // silencieux) le jeton va dans un fichier privé et la connexion survit au redémarrage de toute façon.
    let in_keyring = keyring_entry(Some(login))
        .map(|e| e.set_password(token).is_ok() && e.get_password().map(|t| t == token).unwrap_or(false))
        .unwrap_or(false);
    typhive_core::journal::log("INFO", &format!("Jeton GitHub de {login} : rangé dans {}", if in_keyring { "le trousseau du système" } else { "un fichier privé (trousseau indisponible)" }));
    if in_keyring {
        store.delete_account_token_file(login);
        Ok(())
    } else {
        store.save_account_token_file(login, token)
    }
}

fn clear_account_token(store: &Store, login: &str) {
    if let Some(e) = keyring_entry(Some(login)) {
        let _ = e.delete_credential();
    }
    store.delete_account_token_file(login);
}

/// Enregistre le compte qui vient de se connecter (jeton + fiche) et le rend actif.
fn register_account(store: &Store, user: &GhUser, token: &str) -> Result<()> {
    save_account_token(store, &user.login, token)?;
    store.upsert_account(
        Account { login: user.login.clone(), name: user.display_name(), avatar_url: user.avatar_url.clone(), id: user.id, noreply_email: user.noreply_email() },
        true,
    )?;
    clear_legacy_token(store);
    Ok(())
}

fn require_token(store: &Store) -> Result<String> {
    load_token(store).ok_or_else(|| Error::GitHub("Connectez-vous à GitHub d'abord (panneau Partage).".into()))
}

/// Client ID intégré à l'application : variable d'environnement à la compilation, sinon `github-client-id.txt`.
fn builtin_client_id() -> Option<String> {
    let from_file = include_str!("../github-client-id.txt")
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with('#'))
        .map(String::from);
    option_env!("TYPHIVE_GITHUB_CLIENT_ID")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or(from_file)
        .filter(|s| s.starts_with("Ov23li") || s.len() >= 16)
}

fn client_id(store: &Store) -> Result<String> {
    store
        .settings()
        .github_client_id
        .filter(|c| !c.trim().is_empty())
        .or_else(builtin_client_id)
        .ok_or_else(|| {
            Error::GitHub(
                "Aucun Client ID GitHub configuré. Créez une « OAuth App » avec Device Flow activé puis collez son Client ID dans les réglages, ou utilisez un jeton personnel."
                    .into(),
            )
        })
}

fn git_net(state: &AppState, root_path: &str) -> Git {
    Git::new(root(root_path)).with_token(load_token(&state.store))
}

// ───────────── application ─────────────

#[derive(Serialize)]
struct AppInfo {
    version: String,
    typst: &'static str,
    git: Option<String>,
    /// `true` quand c'est le Git embarqué dans l'application qui est utilisé
    git_bundled: bool,
    os: &'static str,
    /// « dev » (cargo tauri dev, lent) ou « release » (version finale)
    profile: &'static str,
    log_path: Option<String>,
    /// Un Client ID GitHub est déjà intégré : la connexion se fait en un clic.
    client_id_builtin: bool,
    /// Mise à jour automatique disponible (clé de signature fournie à la compilation)
    updater: bool,
}

/// La mise à jour automatique n'existe que si la clé publique de signature et le dépôt des versions
/// ont été fournis à la compilation (variables TYPHIVE_UPDATER_PUBKEY et TYPHIVE_UPDATE_REPO).
const UPDATER_PUBKEY: Option<&str> = option_env!("TYPHIVE_UPDATER_PUBKEY");
const UPDATE_REPO: Option<&str> = option_env!("TYPHIVE_UPDATE_REPO");

fn updater_on() -> bool {
    UPDATER_PUBKEY.is_some_and(|k| !k.trim().is_empty()) && UPDATE_REPO.is_some_and(|r| r.contains('/'))
}

#[derive(Serialize)]
struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

async fn find_update(app: &AppHandle) -> Result<Option<tauri_plugin_updater::Update>> {
    use tauri_plugin_updater::UpdaterExt;
    if !updater_on() {
        return Ok(None);
    }
    let url = format!("https://github.com/{}/releases/latest/download/latest.json", UPDATE_REPO.unwrap_or_default());
    let url = url.parse().map_err(|_| Error::msg("Adresse de mise à jour invalide."))?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| Error::msg(format!("Mise à jour : {e}")))?
        .build()
        .map_err(|e| Error::msg(format!("Mise à jour : {e}")))?;
    updater.check().await.map_err(|e| Error::msg(format!("Impossible de vérifier les mises à jour : {e}")))
}

#[tauri::command]
async fn updater_check(app: AppHandle) -> Result<Option<UpdateInfo>> {
    Ok(find_update(&app).await?.map(|u| UpdateInfo { version: u.version.clone(), notes: u.body.clone() }))
}

#[tauri::command]
async fn updater_install(app: AppHandle) -> Result<()> {
    let Some(update) = find_update(&app).await? else { return Ok(()) };
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| Error::msg(format!("La mise à jour a échoué : {e}")))?;
    app.restart();
}

#[tauri::command]
async fn app_info(app: AppHandle) -> Result<AppInfo> {
    // Numéro de l'application installée (tauri.conf.json, réglé par l'étiquette de publication).
    let version = app.package_info().version.to_string();
    blocking(move || Ok(app_info_now(version))).await
}

fn app_info_now(version: String) -> AppInfo {
    AppInfo {
        version,
        typst: TYPST_VERSION,
        git: Git::available(),
        git_bundled: Git::is_bundled(),
        os: std::env::consts::OS,
        profile: if cfg!(debug_assertions) { "dev" } else { "release" },
        log_path: typhive_core::journal::path().map(|p| p.to_string_lossy().into_owned()),
        client_id_builtin: builtin_client_id().is_some(),
        updater: updater_on(),
    }
}

/// Le frontend y envoie ses propres erreurs pour qu'elles se retrouvent dans le même journal.
#[tauri::command]
fn log_event(level: String, message: String) {
    let level = if level.len() > 24 { "INFO".to_string() } else { level };
    typhive_core::journal::log(&level, &message.chars().take(4000).collect::<String>());
}

/// Dossier passé en argument (`typhive /chemin/du/projet`), pour ouvrir un projet directement.
#[tauri::command]
fn initial_project() -> Option<String> {
    std::env::args().skip(1).find(|a| Path::new(a).is_dir())
}

#[tauri::command]
fn default_projects_dir(app: AppHandle) -> String {
    app.path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map(|d| d.join("Typhive").to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[tauri::command]
async fn check_typst_update() -> Result<TypstUpdate> {
    github::check_typst_update(github::API).await
}

#[tauri::command]
fn get_settings(state: S<'_>) -> Settings {
    state.store.settings()
}

#[tauri::command]
fn save_settings(state: S<'_>, settings: Settings) -> Result<()> {
    // La liste des projets récents appartient au moteur : l'interface en a une copie qui peut être en retard
    // (un projet ouvert pendant l'enregistrement d'un réglage ne doit pas disparaître de la liste).
    state.store.update_settings(|s| {
        let recent = std::mem::take(&mut s.recent_projects);
        *s = settings;
        s.recent_projects = recent;
    })?;
    Ok(())
}

/// Ouvre un fichier du projet avec l'application du système (PDF, image…). Le chemin est vérifié côté Rust :
/// seul un fichier du projet peut être ouvert, sans dépendre d'une permission de fichiers très large.
#[tauri::command]
async fn open_in_system(app: AppHandle, root_path: String, rel: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let p = project::resolve(&root(&root_path), &rel)?;
    if !p.is_file() {
        return Err(Error::msg(format!("« {rel} » n'existe pas.")));
    }
    app.opener()
        .open_path(p.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| Error::msg(format!("Impossible d'ouvrir ce fichier avec une application du système : {e}")))
}

#[tauri::command]
fn get_snippets(state: S<'_>) -> Vec<Snippet> {
    state.store.snippets()
}

#[tauri::command]
fn save_snippets(state: S<'_>, snippets: Vec<Snippet>) -> Result<()> {
    state.store.save_snippets(&snippets)
}

// ───────────── projets et fichiers ─────────────

#[tauri::command]
async fn create_project(state: S<'_>, parent: String, name: String) -> Result<String> {
    let st = state.inner().clone();
    blocking(move || {
        let path = project::create_project(Path::new(&parent), &name)?;
        if Git::available().is_some() {
            let _ = Git::new(&path).init();
        }
        let p = path.to_string_lossy().into_owned();
        st.store.add_recent(&p)?;
        Ok(p)
    })
    .await
}

/// Dépôts de modèles : celui par défaut (désactivable) + ceux ajoutés dans les réglages.
fn template_repos(store: &Store) -> Vec<String> {
    let prefs = store.settings().prefs;
    let mut repos = vec![];
    if prefs.get("templateDefaultRepo").and_then(|v| v.as_bool()) != Some(false) {
        repos.push(typhive_core::templates::DEFAULT_REPO.to_string());
    }
    if let Some(list) = prefs.get("templateRepos").and_then(|v| v.as_array()) {
        repos.extend(list.iter().filter_map(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()));
    }
    repos.dedup();
    repos
}

#[tauri::command]
async fn template_list(state: S<'_>) -> Result<Vec<typhive_core::templates::TemplateInfo>> {
    let dir = state.store.dir().to_path_buf();
    let repos = template_repos(&state.store);
    blocking(move || Ok(typhive_core::templates::list(&dir, &repos))).await
}

/// Met à jour les copies locales des dépôts de modèles. Renvoie les messages d'échec (jamais bloquant : hors ligne, on garde la copie).
fn snippet_repos(store: &Store) -> Vec<String> {
    let prefs = store.settings().prefs;
    let mut repos = vec![typhive_core::templates::DEFAULT_REPO.to_string()];
    if let Some(list) = prefs.get("snippetRepos").and_then(|v| v.as_array()) {
        repos.extend(list.iter().filter_map(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()));
    }
    repos.sort();
    repos.dedup();
    repos
}

#[derive(serde::Serialize)]
struct SnippetCatalog {
    items: Vec<typhive_core::snippet_catalog::CatalogItem>,
    problems: Vec<String>,
}

/// Catalogue de snippets : copie locale, mise à jour depuis GitHub si `refresh` (sinon hors ligne = cache).
#[tauri::command]
async fn snippet_catalog(state: S<'_>, refresh: bool) -> Result<SnippetCatalog> {
    let dir = state.store.dir().to_path_buf();
    let (mut items, mut problems) = (vec![], vec![]);
    for repo in snippet_repos(&state.store) {
        let got = if refresh {
            match typhive_core::snippet_catalog::refresh(&dir, &repo).await {
                Ok(v) => v,
                Err(e) => {
                    problems.push(format!("{repo} : {e}"));
                    typhive_core::snippet_catalog::cached(&dir, &repo)
                }
            }
        } else {
            typhive_core::snippet_catalog::cached(&dir, &repo)
        };
        items.extend(got);
    }
    Ok(SnippetCatalog { items, problems })
}

#[tauri::command]
async fn template_refresh(state: S<'_>) -> Result<Vec<String>> {
    let dir = state.store.dir().to_path_buf();
    let token = load_token(&state.store);
    let mut problems = vec![];
    for repo in template_repos(&state.store) {
        if let Err(e) = typhive_core::templates::refresh_repo(&dir, &repo, token.as_deref()).await {
            problems.push(format!("{repo} : {e}"));
        }
    }
    Ok(problems)
}

#[tauri::command]
async fn template_create(state: S<'_>, id: String, parent: String, name: String) -> Result<String> {
    let st = state.inner().clone();
    let from_catalog = id.starts_with("uni:");
    let path = if let Some(r) = id.strip_prefix("uni:") {
        let (n, v) = r.rsplit_once(':').ok_or_else(|| typhive_core::error::Error::msg("Modèle inconnu."))?;
        typhive_core::universe::instantiate(st.store.dir(), typhive_core::universe::BASE, n, v, Path::new(&parent), &name).await?
    } else {
        let st2 = st.clone();
        let (id2, parent2, name2) = (id.clone(), parent.clone(), name.clone());
        blocking(move || typhive_core::templates::instantiate(st2.store.dir(), &id2, Path::new(&parent2), &name2)).await?
    };
    blocking(move || {
        if Git::available().is_some() {
            let _ = Git::new(&path).init();
        }
        let p = path.to_string_lossy().into_owned();
        st.store.add_recent(&p)?;
        if from_catalog {
            // Les modèles de Typst importent des paquets : on les télécharge maintenant, pour que le premier aperçu ne les attende pas.
            let dir = path.clone();
            std::thread::spawn(move || {
                let _ = typhive_core::world::prefetch_packages(Some(&dir), false);
            });
        }
        Ok(p)
    })
    .await
}

/// Catalogue des modèles de Typst : contenu du cache local (aucun accès réseau).
#[tauri::command]
async fn universe_list(state: S<'_>) -> Result<typhive_core::universe::Catalog> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || Ok(typhive_core::universe::load(&dir))).await
}

/// Télécharge le catalogue. Renvoie le nombre de modèles.
#[tauri::command]
async fn universe_refresh(state: S<'_>) -> Result<usize> {
    let dir = state.store.dir().to_path_buf();
    typhive_core::universe::refresh(&dir, typhive_core::universe::BASE).await
}

/// Vignette (première page) d'un modèle du catalogue, en data URL.
#[tauri::command]
async fn universe_thumb(state: S<'_>, name: String, version: String, large: Option<bool>) -> Result<String> {
    let dir = state.store.dir().to_path_buf();
    typhive_core::universe::thumb(&dir, typhive_core::universe::BASE, &name, &version, large.unwrap_or(false)).await
}

#[tauri::command]
async fn template_save(state: S<'_>, root_path: String, name: String, description: String) -> Result<String> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::templates::save_mine(&dir, &root(&root_path), &name, &description)).await
}

#[tauri::command]
async fn template_delete(state: S<'_>, id: String) -> Result<()> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::templates::delete_mine(&dir, &id)).await
}

#[tauri::command]
async fn template_rename(state: S<'_>, id: String, name: String, description: String) -> Result<String> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::templates::rename_mine(&dir, &id, &name, &description)).await
}

#[tauri::command]
async fn template_duplicate(state: S<'_>, id: String) -> Result<String> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::templates::duplicate_mine(&dir, &id)).await
}

#[tauri::command]
async fn template_preview(state: S<'_>, id: String) -> Result<String> {
    let st = state.inner().clone();
    blocking(move || typhive_core::templates::preview_of(st.store.dir(), &id, &st.engine)).await
}

/// Dossier d'un modèle personnel, pour l'ouvrir dans l'éditeur.
#[tauri::command]
async fn template_path(state: S<'_>, id: String) -> Result<String> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || Ok(typhive_core::templates::mine_dir(&dir, &id)?.to_string_lossy().into_owned())).await
}

#[tauri::command]
async fn template_touch(state: S<'_>, id: String) -> Result<()> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::templates::touch_mine(&dir, &id)).await
}

#[tauri::command]
fn open_project(state: S<'_>, root_path: String, remember: Option<bool>) -> Result<String> {
    if !Path::new(&root_path).is_dir() {
        return Err(Error::msg(format!("Le dossier « {root_path} » n'existe plus")));
    }
    if remember != Some(false) {
        state.store.add_recent(&root_path)?;
    }
    Ok(project::main_file(Path::new(&root_path)).unwrap_or_default())
}

#[tauri::command]
async fn list_tree(root_path: String) -> Result<Vec<Entry>> {
    blocking(move || project::list_tree(&root(&root_path))).await
}

#[tauri::command]
async fn read_text(root_path: String, rel: String) -> Result<String> {
    blocking(move || project::read_text(&root(&root_path), &rel)).await
}

#[derive(Serialize)]
struct Blob {
    mime: &'static str,
    data: String,
}

#[tauri::command]
async fn read_blob(root_path: String, rel: String) -> Result<Blob> {
    blocking(move || {
        let bytes = project::read_bytes(&root(&root_path), &rel)?;
        let ext = rel.rsplit('.').next().unwrap_or("").to_lowercase();
        let mime = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "svg" => "image/svg+xml",
            "webp" => "image/webp",
            "pdf" => "application/pdf",
            _ => "application/octet-stream",
        };
        Ok(Blob { mime, data: base64::engine::general_purpose::STANDARD.encode(bytes) })
    })
    .await
}

#[tauri::command]
async fn write_text(root_path: String, rel: String, content: String) -> Result<()> {
    blocking(move || project::write_text(&root(&root_path), &rel, &content)).await
}

#[tauri::command]
async fn create_file(root_path: String, rel: String, content: String) -> Result<()> {
    blocking(move || project::create_file(&root(&root_path), &rel, &content)).await
}

#[tauri::command]
async fn create_dir(root_path: String, rel: String) -> Result<()> {
    blocking(move || project::create_dir(&root(&root_path), &rel)).await
}

#[tauri::command]
async fn delete_entry(root_path: String, rel: String) -> Result<()> {
    blocking(move || project::delete(&root(&root_path), &rel)).await
}

#[tauri::command]
async fn rename_entry(root_path: String, old: String, new: String) -> Result<Vec<String>> {
    blocking(move || project::rename(&root(&root_path), &old, &new)).await
}

#[tauri::command]
async fn rename_label(root_path: String, old: String, new: String) -> Result<Vec<String>> {
    blocking(move || project::rename_label(&root(&root_path), &old, &new)).await
}

#[tauri::command]
async fn project_duplicate(root_path: String, parent: String, name: String, with_git: bool) -> Result<String> {
    blocking(move || project::duplicate(&root(&root_path), Path::new(&parent), &name, with_git).map(|p| p.to_string_lossy().into_owned())).await
}

#[tauri::command]
async fn project_template_get(root_path: String) -> Result<Option<String>> {
    blocking(move || Ok(project::template_flag(&root(&root_path)))).await
}

#[tauri::command]
async fn project_template_set(root_path: String, name: Option<String>) -> Result<()> {
    blocking(move || project::set_template_flag(&root(&root_path), name)).await
}

#[tauri::command]
async fn import_paths(root_path: String, dest: String, sources: Vec<String>) -> Result<Vec<String>> {
    blocking(move || {
        let src: Vec<PathBuf> = sources.into_iter().map(PathBuf::from).collect();
        project::import_paths(&root(&root_path), &dest, &src)
    })
    .await
}

#[tauri::command]
fn get_main_file(root_path: String) -> Option<String> {
    project::main_file(&root(&root_path))
}

#[tauri::command]
fn set_main_file(root_path: String, rel: String) -> Result<()> {
    project::set_main_file(&root(&root_path), &rel)
}

#[tauri::command]
async fn search_project(root_path: String, options: SearchOptions) -> Result<Vec<Hit>> {
    blocking(move || project::search(&root(&root_path), &options)).await
}

#[tauri::command]
async fn replace_project(root_path: String, options: SearchOptions, with: String) -> Result<Vec<(String, usize)>> {
    blocking(move || project::replace_all(&root(&root_path), &options, &with)).await
}

// ───────────── compilation, aperçu, PDF ─────────────

#[tauri::command]
async fn compile(state: S<'_>, request: CompileRequest) -> Result<CompileOutput> {
    let st = state.inner().clone();
    blocking(move || Ok(st.engine.compile(&request))).await
}

#[tauri::command]
async fn render_page(state: S<'_>, root_path: String, index: usize, hash: String, width_px: u32) -> Result<Option<RenderedPage>> {
    let state = state.inner().clone();
    blocking(move || {
        let h = u64::from_str_radix(&hash, 16).map_err(|_| Error::msg("Empreinte de page invalide"))?;
        Ok(state.engine.render_page(&root_path, index, h, width_px))
    })
    .await
}

#[tauri::command]
async fn export_pdf(state: S<'_>, request: CompileRequest, dest: String) -> Result<u64> {
    let st = state.inner().clone();
    blocking(move || st.engine.export_pdf(&request, Path::new(&dest))).await
}

#[tauri::command]
async fn export_pages(state: S<'_>, request: CompileRequest, dest: String, format: String, ppi: u32) -> Result<Vec<String>> {
    let st = state.inner().clone();
    blocking(move || st.engine.export(&request, Path::new(&dest), &format, ppi)).await
}

#[tauri::command]
async fn zip_export(root_path: String, dest: String, with_git: bool) -> Result<usize> {
    blocking(move || typhive_core::tools::zip_project(&root(&root_path), Path::new(&dest), with_git)).await
}

#[tauri::command]
async fn zip_import(zip_path: String, dest: String) -> Result<usize> {
    blocking(move || typhive_core::tools::unzip_project(Path::new(&zip_path), Path::new(&dest))).await
}

/// Dernières lignes du journal (jetons et mots de passe déjà masqués), pour le rapport de problème.
#[tauri::command]
fn log_tail(lines: usize) -> String {
    let Some(p) = typhive_core::journal::path() else { return String::new() };
    let text = std::fs::read_to_string(p).unwrap_or_default();
    let all: Vec<&str> = text.lines().collect();
    let from = all.len().saturating_sub(lines.min(300));
    typhive_core::journal::redact(&all[from..].join("\n"))
}

#[tauri::command]
async fn grammar_check(text: String, lang: String, url: Option<String>) -> Result<Vec<typhive_core::grammar::GrammarMatch>> {
    let url = url.filter(|u| !u.trim().is_empty()).unwrap_or_else(|| typhive_core::grammar::DEFAULT_URL.to_string());
    typhive_core::grammar::check(url.trim(), &text, &lang).await
}

#[tauri::command]
async fn backup_now(state: S<'_>, root_path: String) -> Result<Option<typhive_core::backup::Backup>> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::backup::create(&dir, &root(&root_path))).await
}

#[tauri::command]
async fn backup_list(state: S<'_>, root_path: String) -> Result<Vec<typhive_core::backup::Backup>> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || Ok(typhive_core::backup::list(&dir, &root(&root_path)))).await
}

#[tauri::command]
async fn backup_restore(state: S<'_>, root_path: String, id: String) -> Result<usize> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::backup::restore(&dir, &root(&root_path), &id)).await
}

#[tauri::command]
async fn prefetch_packages(root_path: Option<String>, popular: bool) -> Result<Vec<typhive_core::world::PackageFetch>> {
    blocking(move || Ok(typhive_core::world::prefetch_packages(root_path.as_deref().map(Path::new), popular))).await
}

#[tauri::command]
async fn list_fonts(root_path: String) -> Result<Vec<(String, bool)>> {
    blocking(move || Ok(typhive_core::world::font_families(&root(&root_path)))).await
}

#[tauri::command]
async fn check_files(root_path: String) -> Result<Vec<typhive_core::tools::FileIssue>> {
    blocking(move || {
        let r = root(&root_path);
        let main = typhive_core::project::main_file(&r);
        typhive_core::tools::check_files(&r, main.as_deref())
    })
    .await
}

#[tauri::command]
async fn reduce_images(root_path: String, min_kb: u64, max_px: u32, quality: u8) -> Result<typhive_core::tools::ReduceReport> {
    blocking(move || typhive_core::tools::reduce_images(&root(&root_path), min_kb * 1024, max_px, quality)).await
}

#[tauri::command]
fn save_pasted_image(root_path: String, rel: String, base64: String) -> Result<String> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64.as_bytes())
        .map_err(|e| Error::msg(format!("Image illisible : {e}")))?;
    typhive_core::project::save_new_bytes(&root(&root_path), &rel, &bytes)
}

#[tauri::command]
async fn scan_comments(root_path: String, overrides: Option<std::collections::HashMap<String, String>>) -> Result<Vec<typhive_core::tools::CommentItem>> {
    blocking(move || typhive_core::tools::scan_comments_with(&root(&root_path), &overrides.unwrap_or_default())).await
}

#[tauri::command]
async fn outline_document(root_path: String, main: String, overrides: Option<std::collections::HashMap<String, String>>) -> Result<Vec<project::DocHeading>> {
    blocking(move || Ok(project::outline_document(&root(&root_path), &main, &overrides.unwrap_or_default()))).await
}

#[tauri::command]
async fn clean_comments(root_path: String, items: Vec<typhive_core::tools::CommentItem>) -> Result<usize> {
    blocking(move || typhive_core::tools::clean_comments(&root(&root_path), &items)).await
}

#[tauri::command]
async fn export_clean_zip(root_path: String, dest: String, items: Vec<typhive_core::tools::CommentItem>) -> Result<usize> {
    blocking(move || typhive_core::tools::export_clean_zip(&root(&root_path), Path::new(&dest), &items)).await
}

#[tauri::command]
async fn bib_analyze(root_path: String) -> Result<typhive_core::bib::RefReport> {
    blocking(move || typhive_core::bib::analyze(&root(&root_path))).await
}

#[tauri::command]
async fn bib_add(root_path: String, file: String, entry: String) -> Result<String> {
    blocking(move || typhive_core::bib::append_bibtex(&root(&root_path), &file, &entry)).await
}

#[tauri::command]
async fn bib_doi(doi: String) -> Result<String> {
    typhive_core::bib::fetch_doi(&doi).await
}

/// Lit un fichier choisi par l'utilisateur dans une boîte de dialogue (hors projet) : texte seulement, taille limitée.
#[tauri::command]
fn read_external_text(path: String) -> Result<String> {
    let meta = std::fs::metadata(&path)?;
    if meta.len() > 5_000_000 {
        return Err(Error::msg("Ce fichier est trop gros pour être lu ici."));
    }
    Ok(std::fs::read_to_string(&path)?)
}

#[tauri::command]
fn write_external_text(dir: String, name: String, content: String) -> Result<()> {
    if name.contains(['/', '\\']) {
        return Err(Error::msg("Nom de fichier invalide."));
    }
    typhive_core::fsx::write_atomic(&Path::new(&dir).join(name), content.as_bytes())?;
    Ok(())
}

#[tauri::command]
async fn hover_info(state: S<'_>, root_path: String, file: String, line: usize, column: usize) -> Result<Option<(String, String)>> {
    let st = state.inner().clone();
    blocking(move || Ok(st.engine.hover(&root_path, &file, line, column))).await
}

#[tauri::command]
async fn definition_at(state: S<'_>, root_path: String, file: String, line: usize, column: usize) -> Result<Option<typhive_core::engine::JumpTarget>> {
    let st = state.inner().clone();
    blocking(move || Ok(st.engine.definition(&root_path, &file, line, column))).await
}

#[tauri::command]
async fn format_typst(text: String) -> Result<String> {
    blocking(move || typhive_core::tools::format_typst(&text)).await
}

#[tauri::command]
async fn spell_zones(text: String) -> Result<typhive_core::spell::SpellZones> {
    blocking(move || Ok(typhive_core::spell::zones(&text))).await
}

#[tauri::command]
async fn github_received_invitations(state: S<'_>) -> Result<Vec<typhive_core::github::ReceivedInvitation>> {
    let token = require_token(&state.store)?;
    GitHub::new(token).received_invitations().await
}

#[tauri::command]
async fn github_answer_invitation(state: S<'_>, id: u64, accept: bool) -> Result<()> {
    let gh = GitHub::new(require_token(&state.store)?);
    if accept { gh.accept_invitation(id).await } else { gh.decline_invitation(id).await }
}

/// Récupère l'état du dépôt distant (sans rien modifier ici) et renvoie les nouvelles versions des autres.
#[tauri::command]
async fn git_incoming(state: S<'_>, root_path: String) -> Result<Vec<Commit>> {
    let g = git_net(&state, &root_path);
    blocking(move || {
        g.fetch()?;
        g.incoming(30)
    })
    .await
}

/// Réservations « je travaille sur ce fichier » : relues en ligne (échec réseau ignoré : dernier état connu).
#[tauri::command]
async fn claims_load(state: S<'_>, root_path: String) -> Result<typhive_core::git::Claims> {
    let g = git_net(&state, &root_path);
    blocking(move || Ok(g.claims_load())).await
}

/// Pose (`claim` renseigné) ou retire (`null`) une réservation et la partage aussitôt, sans toucher au travail en cours.
#[tauri::command]
async fn claims_set(state: S<'_>, root_path: String, path: String, claim: Option<typhive_core::git::Claim>, author: String, keep_others: Option<bool>) -> Result<typhive_core::git::Claims> {
    let g = git_net(&state, &root_path);
    blocking(move || g.claims_set_with(&path, claim, &author, keep_others.unwrap_or(false))).await
}

#[tauri::command]
fn preview_click(state: S<'_>, root_path: String, page: usize, x: f64, y: f64) -> Option<JumpTarget> {
    state.engine.jump_from_click(&root_path, page, x, y)
}

#[tauri::command]
fn preview_locate(state: S<'_>, root_path: String, file: String, line: usize, column: usize) -> Option<JumpTarget> {
    state.engine.jump_to_preview(&root_path, &file, line, column)
}

#[tauri::command]
fn preview_search(state: S<'_>, root_path: String, query: String, case_sensitive: bool) -> Vec<PreviewHit> {
    state.engine.search_preview(&root_path, &query, case_sensitive)
}

// ───────────── Git ─────────────

#[tauri::command]
async fn git_status(root_path: String) -> Result<Status> {
    blocking(move || Git::new(root(&root_path)).status()).await
}

#[tauri::command]
async fn git_init(root_path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).init()).await
}

#[tauri::command]
async fn git_stage(root_path: String, paths: Vec<String>) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).stage(&paths)).await
}

#[tauri::command]
async fn git_stage_all(root_path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).stage_all()).await
}

#[tauri::command]
async fn git_unstage(root_path: String, paths: Vec<String>) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).unstage(&paths)).await
}

#[tauri::command]
async fn git_discard(root_path: String, path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).discard(&path)).await
}

#[tauri::command]
async fn git_commit(root_path: String, subject: String, body: String) -> Result<String> {
    blocking(move || Git::new(root(&root_path)).commit(&subject, &body)).await
}

#[tauri::command]
async fn git_log(root_path: String, limit: usize) -> Result<Vec<Commit>> {
    blocking(move || Git::new(root(&root_path)).log(limit)).await
}

#[tauri::command]
async fn git_diff(root_path: String, path: String, staged: bool) -> Result<String> {
    blocking(move || Git::new(root(&root_path)).diff(&path, staged)).await
}

#[tauri::command]
async fn git_create_tag(root_path: String, name: String, commit: String, message: Option<String>) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).create_tag(&name, &commit, message.as_deref())).await
}

#[tauri::command]
async fn git_delete_tag(root_path: String, name: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).delete_tag(&name)).await
}

/// Envoie (ou retire, `remove`) une étiquette sur GitHub tout de suite.
#[tauri::command]
async fn git_share_tag(state: S<'_>, root_path: String, name: String, remove: bool) -> Result<()> {
    let g = git_net(&state, &root_path);
    blocking(move || g.share_tag(&name, remove)).await
}

#[tauri::command]
async fn git_restore_version(root_path: String, commit: String, force: bool) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).restore_version(&commit, force)).await
}

#[tauri::command]
async fn git_changed_between(root_path: String, a: String, b: String) -> Result<Vec<typhive_core::git::Changed>> {
    blocking(move || Git::new(root(&root_path)).changed_between(&a, &b)).await
}

#[tauri::command]
async fn git_file_activity(root_path: String, limit: usize) -> Result<Vec<typhive_core::git::Activity>> {
    blocking(move || Git::new(root(&root_path)).file_activity(limit)).await
}

#[tauri::command]
async fn git_file_at(root_path: String, commit: String, path: String) -> Result<String> {
    blocking(move || Git::new(root(&root_path)).file_at(&commit, &path)).await
}

#[tauri::command]
async fn git_set_identity(root_path: String, name: String, email: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).set_identity(&name, &email)).await
}

#[tauri::command]
async fn git_pull(state: S<'_>, root_path: String) -> Result<PullOutcome> {
    let st = state.inner().clone();
    blocking(move || git_net(&st, &root_path).pull()).await
}

#[tauri::command]
async fn git_push(state: S<'_>, root_path: String) -> Result<String> {
    let st = state.inner().clone();
    blocking(move || git_net(&st, &root_path).push()).await
}

#[tauri::command]
async fn git_conflict_segments(root_path: String, path: String) -> Result<Vec<Segment>> {
    blocking(move || Git::new(root(&root_path)).conflict_segments(&path)).await
}

#[tauri::command]
async fn git_resolve_conflicts(root_path: String, path: String, choices: Vec<Choice>) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).resolve_conflicts(&path, &choices)).await
}

#[tauri::command]
async fn git_resolve_side(root_path: String, path: String, ours: bool) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).resolve_with_side(&path, ours)).await
}

#[tauri::command]
async fn git_finish_merge(root_path: String, message: Option<String>) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).finish_merge(message.as_deref())).await
}

#[tauri::command]
async fn git_abort_merge(root_path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).abort_merge()).await
}

// ───────────── GitHub : connexion ─────────────

#[derive(Serialize, serde::Deserialize, Clone)]
struct UserOut {
    login: String,
    id: u64,
    name: String,
    avatar_url: String,
    noreply_email: String,
}

impl From<GhUser> for UserOut {
    fn from(u: GhUser) -> Self {
        UserOut { name: u.display_name(), noreply_email: u.noreply_email(), login: u.login, id: u.id, avatar_url: u.avatar_url }
    }
}

#[derive(Serialize, Clone)]
struct LoginEvent {
    /// "done", "expired", "cancelled" ou "error"
    status: &'static str,
    user: Option<UserOut>,
    error: Option<String>,
}

#[tauri::command]
async fn github_login_start(app: AppHandle, state: S<'_>, delete_access: Option<bool>) -> Result<DeviceCode> {
    let cid = client_id(&state.store)?;
    let dc = github::device_start(&cid, github::WEB, delete_access.unwrap_or(false)).await?;
    let cancel = Arc::new(AtomicBool::new(false));
    if let Some(old) = state.login_cancel.lock().unwrap().replace(cancel.clone()) {
        old.store(true, Ordering::Relaxed);
    }
    let st = state.inner().clone();
    let waiting = dc.clone();
    tauri::async_runtime::spawn(async move {
        let outcome = github::device_wait(&cid, &waiting, github::WEB, cancel.clone()).await;
        let event = match outcome {
            Ok(PollResult::Done { token }) => match GitHub::new(token.clone()).user().await {
                Ok(user) => match register_account(&st.store, &user, &token) {
                    Ok(()) => LoginEvent { status: "done", user: Some(user.into()), error: None },
                    Err(e) => LoginEvent { status: "error", user: None, error: Some(e.to_string()) },
                },
                Err(e) => LoginEvent { status: "error", user: None, error: Some(e.to_string()) },
            },
            Ok(PollResult::Expired) => LoginEvent { status: "expired", user: None, error: None },
            Ok(_) if cancel.load(Ordering::Relaxed) => LoginEvent { status: "cancelled", user: None, error: None },
            Ok(_) => LoginEvent { status: "error", user: None, error: Some("Connexion refusée sur GitHub".into()) },
            Err(e) => LoginEvent { status: "error", user: None, error: Some(e.to_string()) },
        };
        let _ = app.emit("github-login", event);
    });
    Ok(dc)
}

#[tauri::command]
fn github_login_cancel(state: S<'_>) {
    if let Some(c) = state.login_cancel.lock().unwrap().take() {
        c.store(true, Ordering::Relaxed);
    }
}

/// Alternative sans OAuth App : jeton d'accès personnel (scope « repo »).
#[tauri::command]
async fn github_token_login(state: S<'_>, token: String) -> Result<UserOut> {
    let token = token.trim().to_string();
    let user = GitHub::new(token.clone()).user().await?;
    register_account(&state.store, &user, &token)?;
    Ok(user.into())
}

fn user_of(a: &Account) -> UserOut {
    UserOut { login: a.login.clone(), id: a.id, name: if a.name.is_empty() { a.login.clone() } else { a.name.clone() }, avatar_url: a.avatar_url.clone(), noreply_email: a.noreply_email.clone() }
}

/// Compte actif tel qu'il est enregistré sur cet ordinateur, sans aucun accès au réseau : sert à afficher « connecté »
/// tout de suite à l'ouverture. La validité du jeton est vérifiée ensuite, en arrière-plan, par `github_user`.
#[tauri::command]
async fn github_user_cached(state: S<'_>) -> Result<Option<UserOut>> {
    let st = state.inner().clone();
    blocking(move || {
        let book = st.store.accounts();
        let Some(active) = book.active.clone() else { return Ok(None) };
        let Some(acc) = book.accounts.iter().find(|a| a.login.eq_ignore_ascii_case(&active)) else { return Ok(None) };
        // Le jeton doit exister ici ; sinon il faudra se reconnecter, autant l'indiquer tout de suite.
        if account_token(&st.store, &acc.login).is_none() {
            typhive_core::journal::log("ERREUR", &format!("Jeton GitHub introuvable pour {} (trousseau et fichier privé)", acc.login));
            return Ok(None);
        }
        Ok(Some(user_of(acc)))
    })
    .await
}

/// Utilisateur connecté (compte actif), ou `None` (pas de jeton, ou jeton refusé par GitHub).
/// Une panne de réseau ou de GitHub ne déconnecte jamais : on garde le dernier profil connu.
#[tauri::command]
async fn github_user(state: S<'_>) -> Result<Option<UserOut>> {
    let book = state.store.accounts();
    // Première ouverture après la mise à jour : l'ancien jeton unique devient le premier compte.
    if book.accounts.is_empty() {
        let Some(token) = legacy_token(&state.store) else { return Ok(None) };
        return match GitHub::new(token.clone()).user().await {
            Ok(u) => {
                register_account(&state.store, &u, &token)?;
                Ok(Some(u.into()))
            }
            Err(e) if e.to_string().contains("reconnectez-vous") => Ok(None),
            Err(_) => Ok(state.store.load_user_cache().and_then(|j| serde_json::from_str(&j).ok())),
        };
    }
    let Some(active) = book.active.clone() else { return Ok(None) };
    let known = book.accounts.iter().find(|a| a.login.eq_ignore_ascii_case(&active)).cloned();
    let Some(token) = account_token(&state.store, &active) else { return Ok(None) };
    match GitHub::new(token).user().await {
        Ok(u) => {
            let _ = state.store.upsert_account(
                Account { login: u.login.clone(), name: u.display_name(), avatar_url: u.avatar_url.clone(), id: u.id, noreply_email: u.noreply_email() },
                true,
            );
            Ok(Some(u.into()))
        }
        // Jeton refusé : il faut se reconnecter.
        Err(e) if e.to_string().contains("reconnectez-vous") => {
            typhive_core::journal::log("ERREUR", &format!("GitHub a refusé le jeton de {active} (401) : reconnexion nécessaire"));
            Ok(None)
        }
        // Pas d'internet : on reste « connecté » avec le dernier profil connu de ce compte, le travail local continue.
        Err(_) => Ok(known.as_ref().map(user_of)),
    }
}

#[derive(Serialize)]
struct AccountsOut {
    active: Option<String>,
    accounts: Vec<UserOut>,
}

#[tauri::command]
fn github_accounts(state: S<'_>) -> AccountsOut {
    let b = state.store.accounts();
    AccountsOut { active: b.active, accounts: b.accounts.iter().map(user_of).collect() }
}

/// Passe à un autre compte déjà connecté.
#[tauri::command]
async fn github_switch(state: S<'_>, login: String) -> Result<Option<UserOut>> {
    state.store.set_active_account(&login)?;
    github_user(state).await
}

/// Déconnecte un compte (par défaut le compte actif) : son jeton est effacé de cet ordinateur.
#[tauri::command]
fn github_logout(state: S<'_>, login: Option<String>) -> AccountsOut {
    let target = login.or_else(|| state.store.active_login());
    if let Some(l) = target {
        clear_account_token(&state.store, &l);
        let _ = state.store.remove_account(&l);
    } else {
        clear_legacy_token(&state.store);
    }
    state.store.save_user_cache("");
    github_accounts(state)
}

// ───────────── GitHub : dépôts et partage ─────────────

#[derive(Serialize)]
struct Published {
    repo: Repo,
    pushed: bool,
    note: Option<String>,
}

/// Crée le dépôt sur GitHub (privé ou public), le relie au dossier et pousse le contenu.
#[tauri::command]
async fn github_publish(state: S<'_>, root_path: String, name: String, private: bool, description: String) -> Result<Published> {
    let token = require_token(&state.store)?;
    let gh = GitHub::new(token.clone());
    let user = gh.user().await?;
    let repo = gh.create_repo(&name, private, &description).await?;
    let (rp, clone_url, st) = (root_path, repo.clone_url.clone(), state.inner().clone());
    let note = blocking(move || {
        let g = git_net(&st, &rp);
        if !g.is_repo() {
            g.init()?;
        }
        if g.identity().is_none() {
            g.set_identity(&user.display_name(), &user.noreply_email())?;
        }
        g.set_remote(&clone_url)?;
        if !g.has_commits() {
            g.stage_all()?;
            if g.status()?.files.is_empty() {
                return Ok(Some("Dépôt créé et relié. Ajoutez des fichiers puis validez pour envoyer le premier commit.".to_string()));
            }
            g.commit("Premier commit", "")?;
        }
        g.push()?;
        Ok(None)
    })
    .await?;
    Ok(Published { pushed: note.is_none(), repo, note })
}

#[tauri::command]
async fn github_list_repos(state: S<'_>) -> Result<Vec<Repo>> {
    GitHub::new(require_token(&state.store)?).list_repos().await
}

/// La connexion GitHub actuelle peut-elle déjà supprimer des dépôts ? (sinon : une seule nouvelle connexion)
#[tauri::command]
async fn github_can_delete(state: S<'_>) -> Result<bool> {
    GitHub::new(require_token(&state.store)?).can_delete_repos().await
}

// ───────────── assistant IA (facultatif) : clés au trousseau, jamais renvoyées à l'interface ─────────────

fn ai_keyring(provider: &str) -> Option<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, &format!("ai:{provider}")).ok()
}

fn ai_key(store: &Store, provider: &str) -> Option<String> {
    ai_keyring(provider)
        .and_then(|e| e.get_password().ok())
        .filter(|k| !k.trim().is_empty())
        .or_else(|| typhive_core::ai::load_key_file(store.dir(), provider))
}

/// Enregistre (ou, si vide, efface) la clé d'un service d'IA.
#[tauri::command]
async fn ai_key_set(state: S<'_>, provider: String, key: String) -> Result<()> {
    if !typhive_core::ai::valid_provider(&provider) {
        return Err(Error::msg("Service d'IA inconnu."));
    }
    let key = key.trim().to_string();
    let entry = ai_keyring(&provider);
    if key.is_empty() {
        if let Some(e) = entry {
            let _ = e.delete_credential();
        }
        typhive_core::ai::delete_key_file(state.store.dir(), &provider);
        return Ok(());
    }
    let in_keyring = entry.map(|e| e.set_password(&key).is_ok() && e.get_password().map(|k| k == key).unwrap_or(false)).unwrap_or(false);
    if in_keyring {
        typhive_core::ai::delete_key_file(state.store.dir(), &provider);
        Ok(())
    } else {
        typhive_core::ai::save_key_file(state.store.dir(), &provider, &key)
    }
}

/// Une clé est-elle enregistrée pour ce service ? (la clé elle-même ne quitte jamais cette partie de l'application)
#[tauri::command]
async fn ai_key_status(state: S<'_>, provider: String) -> Result<bool> {
    Ok(typhive_core::ai::valid_provider(&provider) && ai_key(&state.store, &provider).is_some())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct AiRequest {
    provider: String,
    kind: typhive_core::ai::Kind,
    base: Option<String>,
    model: String,
    lang: String,
    scope: typhive_core::ai::Scope,
    root_path: Option<String>,
    main: Option<String>,
    active: Option<String>,
    line: Option<usize>,
    #[serde(default)]
    problems: Option<String>,
    #[serde(default)]
    unsaved: std::collections::HashMap<String, String>,
    messages: Vec<typhive_core::ai::ChatMsg>,
}

async fn ai_system(req: &AiRequest) -> Result<String> {
    let w = typhive_core::ai::Where { main: req.main.clone(), active: req.active.clone(), line: req.line, problems: req.problems.clone() };
    let (root_path, scope, unsaved, lang) = (req.root_path.clone(), req.scope, req.unsaved.clone(), req.lang.clone());
    blocking(move || Ok(typhive_core::ai::build_system(root_path.as_deref().map(std::path::Path::new), &lang, scope, &w, &unsaved))).await
}

/// Envoie une conversation au service choisi, avec le contexte du projet demandé.
#[tauri::command]
async fn ai_chat(state: S<'_>, req: AiRequest) -> Result<String> {
    let key = if typhive_core::ai::valid_provider(&req.provider) { ai_key(&state.store, &req.provider) } else { None };
    let system = ai_system(&req).await?;
    typhive_core::ai::chat(req.kind, req.base.as_deref(), &req.model, key.as_deref(), &system, &req.messages).await
}

/// Fonctions définies dans le projet (`#let nom(…)`) : bulle d'aide au survol et liste donnée à l'IA.
#[tauri::command]
async fn project_functions(root_path: String, unsaved: std::collections::HashMap<String, String>) -> Result<Vec<typhive_core::ai::FnDef>> {
    blocking(move || Ok(typhive_core::ai::project_functions(std::path::Path::new(&root_path), &unsaved))).await
}

/// La demande complète, en texte, à coller dans une IA sur le web.
#[tauri::command]
async fn ai_prompt(req: AiRequest) -> Result<String> {
    let system = ai_system(&req).await?;
    Ok(typhive_core::ai::web_prompt(&system, &req.messages))
}

#[tauri::command]
async fn ai_models(state: S<'_>, provider: String, kind: typhive_core::ai::Kind, base: Option<String>) -> Result<Vec<String>> {
    let key = if typhive_core::ai::valid_provider(&provider) { ai_key(&state.store, &provider) } else { None };
    typhive_core::ai::list_models(kind, base.as_deref(), key.as_deref()).await
}

#[tauri::command]
async fn github_delete_repo(state: S<'_>, full_name: String) -> Result<()> {
    let (owner, name) = full_name.split_once('/').ok_or_else(|| Error::msg("Nom de dépôt invalide."))?;
    GitHub::new(require_token(&state.store)?).delete_repo(owner, name).await
}

#[tauri::command]
async fn git_maintenance(root_path: String) -> Result<(u64, u64)> {
    blocking(move || Git::new(root(&root_path)).maintenance()).await
}

#[tauri::command]
async fn git_repo_size(root_path: String) -> Result<u64> {
    blocking(move || Ok(Git::new(root(&root_path)).repo_size())).await
}

#[tauri::command]
async fn git_clean_preview(root_path: String) -> Result<Vec<String>> {
    blocking(move || Git::new(root(&root_path)).clean_preview()).await
}

#[tauri::command]
async fn git_clean_untracked(root_path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).clean_untracked()).await
}

#[tauri::command]
async fn git_remove_remote(root_path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).remove_remote()).await
}

#[tauri::command]
async fn git_remove_repo(root_path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).remove_repo()).await
}

#[tauri::command]
async fn github_clone(state: S<'_>, clone_url: String, parent: String) -> Result<String> {
    let token = load_token(&state.store);
    let st = state.inner().clone();
    blocking(move || {
        let name = clone_url.trim_end_matches('/').rsplit('/').next().unwrap_or("projet").trim_end_matches(".git").to_string();
        let dest = Path::new(&parent).join(&name);
        if dest.exists() {
            return Err(Error::msg(format!("Le dossier « {name} » existe déjà dans {parent}")));
        }
        Git::clone_repo(&clone_url, &dest, token)?;
        let p = dest.to_string_lossy().into_owned();
        st.store.add_recent(&p)?;
        Ok(p)
    })
    .await
}

#[derive(Serialize)]
struct RepoInfo {
    owner: String,
    name: String,
    private: bool,
    html_url: String,
    /// Dépôt d'un compte personnel : un seul rôle possible pour les collaborateurs.
    personal: bool,
}

/// Dépôt GitHub lié au dossier (via `origin`), ou `None`.
#[tauri::command]
async fn github_repo_info(state: S<'_>, root_path: String) -> Result<Option<RepoInfo>> {
    let rp = root_path.clone();
    let url = blocking(move || Ok(Git::new(root(&rp)).remote_url())).await?;
    let Some((owner, name)) = url.as_deref().and_then(typhive_core::git::parse_github_slug) else {
        return Ok(None);
    };
    let token = require_token(&state.store)?;
    let repo = GitHub::new(token).get_repo(&owner, &name).await?;
    let personal = repo.is_personal();
    Ok(Some(RepoInfo { owner, name, private: repo.private, html_url: repo.html_url, personal }))
}

async fn slug(state: &AppState, root_path: &str) -> Result<(GitHub, String, String)> {
    let rp = root_path.to_string();
    let url = blocking(move || Ok(Git::new(root(&rp)).remote_url())).await?;
    let (owner, name) = url
        .as_deref()
        .and_then(typhive_core::git::parse_github_slug)
        .ok_or_else(|| Error::GitHub("Ce dossier n'est pas relié à un dépôt GitHub.".into()))?;
    Ok((GitHub::new(require_token(&state.store)?), owner, name))
}

#[tauri::command]
async fn github_set_visibility(state: S<'_>, root_path: String, private: bool) -> Result<bool> {
    let (gh, owner, name) = slug(&state, &root_path).await?;
    Ok(gh.set_visibility(&owner, &name, private).await?.private)
}

#[tauri::command]
async fn github_collaborators(state: S<'_>, root_path: String) -> Result<Vec<Collaborator>> {
    let (gh, owner, name) = slug(&state, &root_path).await?;
    gh.collaborators(&owner, &name).await
}

#[tauri::command]
async fn github_invite(state: S<'_>, root_path: String, username: String, role: String) -> Result<bool> {
    let (gh, owner, name) = slug(&state, &root_path).await?;
    gh.invite(&owner, &name, &username, &role).await
}

#[tauri::command]
async fn github_remove_collaborator(state: S<'_>, root_path: String, username: String) -> Result<()> {
    let (gh, owner, name) = slug(&state, &root_path).await?;
    gh.remove_collaborator(&owner, &name, &username).await
}

#[tauri::command]
async fn github_cancel_invitation(state: S<'_>, root_path: String, id: u64) -> Result<()> {
    let (gh, owner, name) = slug(&state, &root_path).await?;
    gh.cancel_invitation(&owner, &name, id).await
}

/// Utilise le Git fourni avec l'application (MinGit, Windows) s'il est présent, sinon celui du système.
fn use_bundled_git(app: &AppHandle) {
    let exe = if cfg!(windows) { "cmd/git.exe" } else { "bin/git" };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join("resources").join("mingit").join(exe));
        candidates.push(res.join("mingit").join(exe));
    }
    if cfg!(debug_assertions) {
        candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("resources").join("mingit").join(exe));
    }
    // Sans attendre : le démarrage ne doit pas patienter pour le lancement d'un programme (lent avec un antivirus).
    let used = candidates.into_iter().any(Git::use_bundled_lazy);
    typhive_core::journal::log("INFO", &format!("Git : {}", if used { "version incluse dans l'application" } else { "version du système" }));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_opener::init());
    if updater_on() {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().pubkey(UPDATER_PUBKEY.unwrap_or_default().trim()).build());
    }
    builder
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            typhive_core::journal::init(&dir);
            use_bundled_git(app.handle());
            app.manage(Arc::new(AppState { engine: Engine::new(), store: Store::new(dir), login_cancel: Mutex::new(None) }));
            Git::warm_up();
            // Charge les polices en arrière-plan, juste après l'affichage de la fenêtre : la première compilation est ainsi
            // instantanée, sans voler de processeur à l'ouverture de l'interface.
            std::thread::spawn(|| {
                std::thread::sleep(std::time::Duration::from_millis(700));
                typhive_core::world::warm_up();
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info, log_event, render_page, initial_project, default_projects_dir, check_typst_update, get_settings, save_settings, get_snippets, save_snippets,
            create_project, open_project, list_tree, read_text, read_blob, write_text, create_file, create_dir,
            delete_entry, open_in_system, rename_entry, import_paths, get_main_file, set_main_file, search_project, replace_project,
            outline_document, compile, export_pdf, export_pages, zip_export, zip_import, log_tail, grammar_check, updater_check, updater_install, template_list, template_refresh, universe_list, universe_refresh, universe_thumb, snippet_catalog, template_create, template_save, template_delete, template_rename, template_duplicate, template_preview, template_path, template_touch, prefetch_packages, backup_now, backup_list, backup_restore, github_received_invitations, github_answer_invitation, git_incoming, claims_load, claims_set, spell_zones, hover_info, definition_at, rename_label, project_duplicate, project_template_get, project_template_set, format_typst, read_external_text, write_external_text, bib_analyze, bib_add, bib_doi, scan_comments, clean_comments, export_clean_zip, save_pasted_image, list_fonts, check_files, reduce_images, preview_click, preview_locate, preview_search,
            git_status, git_init, git_stage, git_stage_all, git_unstage, git_discard, git_commit, git_log, git_diff,
            git_create_tag, git_delete_tag, git_share_tag, git_restore_version, git_file_at, git_changed_between, git_file_activity, git_set_identity, git_pull, git_push,
            git_conflict_segments, git_resolve_conflicts, git_resolve_side, git_finish_merge, git_abort_merge,
            github_login_start, github_login_cancel, github_token_login, github_user, github_user_cached, github_logout, github_accounts, github_switch,
            github_publish, github_list_repos, github_can_delete, github_delete_repo, ai_key_set, ai_key_status, ai_chat, ai_prompt, ai_models, project_functions, git_maintenance, git_repo_size, git_clean_preview, git_clean_untracked, git_remove_remote, git_remove_repo, github_clone, github_repo_info, github_set_visibility,
            github_collaborators, github_invite, github_remove_collaborator, github_cancel_invitation,
        ])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Typhive");
}
