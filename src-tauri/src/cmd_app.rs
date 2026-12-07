//! Commandes de l'application : informations, mises à jour, réglages, snippets, journal, fichiers hors projet.
use super::*;
use typhive_core::update;

#[derive(Serialize)]
pub(crate) struct AppInfo {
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
pub(crate) const UPDATER_PUBKEY: Option<&str> = option_env!("TYPHIVE_UPDATER_PUBKEY");

pub(crate) const UPDATE_REPO: Option<&str> = option_env!("TYPHIVE_UPDATE_REPO");

pub(crate) fn updater_on() -> bool {
    UPDATER_PUBKEY.is_some_and(|k| !k.trim().is_empty()) && UPDATE_REPO.is_some_and(|r| r.contains('/'))
}

#[derive(Serialize)]
pub(crate) struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

pub(crate) async fn find_update(app: &AppHandle) -> Result<Option<tauri_plugin_updater::Update>> {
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
    // Le réseau flanche parfois (wifi, réseau d'école…) : jusqu'à 3 essais avant d'abandonner.
    let mut attempt = 0;
    loop {
        match updater.check().await {
            Ok(u) => {
                *LAST_UPDATE.lock().unwrap_or_else(|e| e.into_inner()) = u.clone();
                return Ok(u);
            }
            Err(e) => {
                let raw = e.to_string();
                if attempt < update::RETRY_DELAYS_MS.len() && update::is_network_error(&raw) {
                    tokio::time::sleep(std::time::Duration::from_millis(update::RETRY_DELAYS_MS[attempt])).await;
                    attempt += 1;
                    continue;
                }
                typhive_core::journal::log("MISE-A-JOUR", &format!("recherche : {raw}"));
                return Err(Error::msg(update::friendly_error(update::Stage::Check, &raw)));
            }
        }
    }
}

/// Dernière mise à jour trouvée : « Mettre à jour » la télécharge directement, sans redemander à GitHub.
static LAST_UPDATE: std::sync::Mutex<Option<tauri_plugin_updater::Update>> = std::sync::Mutex::new(None);

#[tauri::command]
pub async fn updater_check(app: AppHandle) -> Result<Option<UpdateInfo>> {
    Ok(find_update(&app).await?.map(|u| UpdateInfo { version: u.version.clone(), notes: u.body.clone() }))
}

/// Avancement du téléchargement, envoyé à l'interface (événement « update-progress », en pourcents).
#[derive(Clone, Serialize)]
struct UpdateProgress {
    percent: Option<u8>,
}

#[tauri::command]
pub async fn updater_install(app: AppHandle) -> Result<()> {
    use tauri::Emitter;
    let known = LAST_UPDATE.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let update = match known {
        Some(u) => u,
        None => match find_update(&app).await? {
            Some(u) => u,
            None => return Ok(()),
        },
    };
    let mut attempt = 0;
    loop {
        let mut done: u64 = 0;
        let mut last: Option<u8> = None;
        let progress = app.clone();
        let result = update
            .download_and_install(
                move |chunk, total| {
                    done += chunk as u64;
                    let percent = total.filter(|t| *t > 0).map(|t| (done.saturating_mul(100) / t).min(100) as u8);
                    if percent != last {
                        last = percent;
                        let _ = progress.emit("update-progress", UpdateProgress { percent });
                    }
                },
                || {},
            )
            .await;
        match result {
            Ok(()) => break,
            Err(e) => {
                let raw = e.to_string();
                if attempt < update::RETRY_DELAYS_MS.len() && update::is_network_error(&raw) {
                    tokio::time::sleep(std::time::Duration::from_millis(update::RETRY_DELAYS_MS[attempt])).await;
                    attempt += 1;
                    continue;
                }
                typhive_core::journal::log("MISE-A-JOUR", &format!("installation : {raw}"));
                return Err(Error::msg(update::friendly_error(update::Stage::Install, &raw)));
            }
        }
    }
    app.restart();
}

#[tauri::command]
pub async fn app_info(app: AppHandle) -> Result<AppInfo> {
    // Numéro de l'application installée (tauri.conf.json, réglé par l'étiquette de publication).
    let version = app.package_info().version.to_string();
    blocking(move || Ok(app_info_now(version))).await
}

pub(crate) fn app_info_now(version: String) -> AppInfo {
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
pub fn log_event(level: String, message: String) {
    let level = if level.len() > 24 { "INFO".to_string() } else { level };
    typhive_core::journal::log(&level, &message.chars().take(4000).collect::<String>());
}

/// Dossier passé en argument (`typhive /chemin/du/projet`), pour ouvrir un projet directement.
#[tauri::command]
pub fn initial_project() -> Option<String> {
    std::env::args().skip(1).find(|a| Path::new(a).is_dir())
}

#[tauri::command]
pub fn default_projects_dir(app: AppHandle) -> String {
    app.path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map(|d| d.join("Typhive").to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn check_typst_update() -> Result<TypstUpdate> {
    github::check_typst_update(github::API).await
}

#[tauri::command]
pub fn get_settings(state: S<'_>) -> Settings {
    state.store.settings()
}

#[tauri::command]
pub fn save_settings(state: S<'_>, settings: Settings) -> Result<()> {
    // La liste des projets récents appartient au moteur : l'interface en a une copie qui peut être en retard
    // (un projet ouvert pendant l'enregistrement d'un réglage ne doit pas disparaître de la liste).
    state.store.update_settings(|s| {
        let recent = std::mem::take(&mut s.recent_projects);
        *s = settings;
        s.recent_projects = recent;
    })?;
    Ok(())
}

#[tauri::command]
pub fn get_snippets(state: S<'_>) -> Vec<Snippet> {
    state.store.snippets()
}

#[tauri::command]
pub fn save_snippets(state: S<'_>, snippets: Vec<Snippet>) -> Result<()> {
    state.store.save_snippets(&snippets)
}

/// Met à jour les copies locales des dépôts de modèles. Renvoie les messages d'échec (jamais bloquant : hors ligne, on garde la copie).
pub(crate) fn snippet_repos(store: &Store) -> Vec<String> {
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
pub(crate) struct SnippetCatalog {
    items: Vec<typhive_core::snippet_catalog::CatalogItem>,
    problems: Vec<String>,
}

/// Catalogue de snippets : copie locale, mise à jour depuis GitHub si `refresh` (sinon hors ligne = cache).
#[tauri::command]
pub async fn snippet_catalog(state: S<'_>, refresh: bool) -> Result<SnippetCatalog> {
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

/// Dernières lignes du journal (jetons et mots de passe déjà masqués), pour le rapport de problème.
#[tauri::command]
pub fn log_tail(lines: usize) -> String {
    let Some(p) = typhive_core::journal::path() else { return String::new() };
    let text = std::fs::read_to_string(p).unwrap_or_default();
    let all: Vec<&str> = text.lines().collect();
    let from = all.len().saturating_sub(lines.min(300));
    typhive_core::journal::redact(&all[from..].join("\n"))
}

/// Lit un fichier choisi par l'utilisateur dans une boîte de dialogue (hors projet) : texte seulement, taille limitée.
#[tauri::command]
pub fn read_external_text(path: String) -> Result<String> {
    let meta = std::fs::metadata(&path)?;
    if meta.len() > 5_000_000 {
        return Err(Error::msg("Ce fichier est trop gros pour être lu ici."));
    }
    Ok(std::fs::read_to_string(&path)?)
}

#[tauri::command]
pub fn write_external_text(dir: String, name: String, content: String) -> Result<()> {
    if name.contains(['/', '\\']) {
        return Err(Error::msg("Nom de fichier invalide."));
    }
    typhive_core::fsx::write_atomic(&Path::new(&dir).join(name), content.as_bytes())?;
    Ok(())
}
