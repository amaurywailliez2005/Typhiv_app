//! Commandes des projets et des fichiers : créer, ouvrir, lire, écrire, renommer, chercher, modèles, archives zip.
use super::*;

/// Ouvre un fichier du projet avec l'application du système (PDF, image…). Le chemin est vérifié côté Rust :
/// seul un fichier du projet peut être ouvert, sans dépendre d'une permission de fichiers très large.
#[tauri::command]
pub async fn open_in_system(app: AppHandle, root_path: String, rel: String) -> Result<()> {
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
pub async fn create_project(state: S<'_>, parent: String, name: String) -> Result<String> {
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
pub(crate) fn template_repos(store: &Store) -> Vec<String> {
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
pub async fn template_list(state: S<'_>) -> Result<Vec<typhive_core::templates::TemplateInfo>> {
    let dir = state.store.dir().to_path_buf();
    let repos = template_repos(&state.store);
    let st = state.inner().clone();
    blocking(move || {
        let mut v = crate::cmd_team::known_templates(&st.store); // ceux des équipes d'abord
        v.extend(typhive_core::templates::list(&dir, &repos));
        Ok(v)
    })
    .await
}

#[tauri::command]
pub async fn template_refresh(state: S<'_>) -> Result<Vec<String>> {
    let dir = state.store.dir().to_path_buf();
    // Les modèles publics se lisent aussi sans connexion : un renouvellement impossible n'empêche pas d'essayer.
    let token = load_token(&state).await.unwrap_or(None);
    let mut problems = vec![];
    for repo in template_repos(&state.store) {
        if let Err(e) = typhive_core::templates::refresh_repo(&dir, &repo, token.as_deref()).await {
            problems.push(format!("{repo} : {e}"));
        }
    }
    Ok(problems)
}

#[tauri::command]
pub async fn template_create(state: S<'_>, id: String, parent: String, name: String) -> Result<String> {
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
pub async fn universe_list(state: S<'_>) -> Result<typhive_core::universe::Catalog> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || Ok(typhive_core::universe::load(&dir))).await
}

/// Télécharge le catalogue. Renvoie le nombre de modèles.
#[tauri::command]
pub async fn universe_refresh(state: S<'_>) -> Result<usize> {
    let dir = state.store.dir().to_path_buf();
    typhive_core::universe::refresh(&dir, typhive_core::universe::BASE).await
}

/// Vignette (première page) d'un modèle du catalogue, en data URL.
#[tauri::command]
pub async fn universe_thumb(state: S<'_>, name: String, version: String, large: Option<bool>) -> Result<String> {
    let dir = state.store.dir().to_path_buf();
    typhive_core::universe::thumb(&dir, typhive_core::universe::BASE, &name, &version, large.unwrap_or(false)).await
}

#[tauri::command]
pub async fn template_save(state: S<'_>, root_path: String, name: String, description: String) -> Result<String> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::templates::save_mine(&dir, &root(&root_path), &name, &description)).await
}

#[tauri::command]
pub async fn template_delete(state: S<'_>, id: String) -> Result<()> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::templates::delete_mine(&dir, &id)).await
}

#[tauri::command]
pub async fn template_rename(state: S<'_>, id: String, name: String, description: String) -> Result<String> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::templates::rename_mine(&dir, &id, &name, &description)).await
}

#[tauri::command]
pub async fn template_duplicate(state: S<'_>, id: String) -> Result<String> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::templates::duplicate_mine(&dir, &id)).await
}

#[tauri::command]
pub async fn template_preview(state: S<'_>, id: String) -> Result<String> {
    let st = state.inner().clone();
    blocking(move || typhive_core::templates::preview_of(st.store.dir(), &id, &st.engine)).await
}

/// Dossier d'un modèle personnel, pour l'ouvrir dans l'éditeur.
#[tauri::command]
pub async fn template_path(state: S<'_>, id: String) -> Result<String> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || Ok(typhive_core::templates::mine_dir(&dir, &id)?.to_string_lossy().into_owned())).await
}

#[tauri::command]
pub async fn template_touch(state: S<'_>, id: String) -> Result<()> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::templates::touch_mine(&dir, &id)).await
}

#[tauri::command]
pub fn open_project(state: S<'_>, root_path: String, remember: Option<bool>) -> Result<String> {
    if !Path::new(&root_path).is_dir() {
        return Err(Error::msg(format!("Le dossier « {root_path} » n'existe plus")));
    }
    if remember != Some(false) {
        state.store.add_recent(&root_path)?;
    }
    Ok(project::main_file(Path::new(&root_path)).unwrap_or_default())
}

#[tauri::command]
pub async fn list_tree(root_path: String) -> Result<Vec<Entry>> {
    blocking(move || project::list_tree(&root(&root_path))).await
}

#[tauri::command]
pub async fn read_text(root_path: String, rel: String) -> Result<String> {
    blocking(move || project::read_text(&root(&root_path), &rel)).await
}

#[derive(Serialize)]
pub(crate) struct Blob {
    mime: &'static str,
    data: String,
}

#[tauri::command]
pub async fn read_blob(root_path: String, rel: String) -> Result<Blob> {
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
pub async fn write_text(root_path: String, rel: String, content: String) -> Result<()> {
    blocking(move || project::write_text(&root(&root_path), &rel, &content)).await
}

#[tauri::command]
pub async fn create_file(root_path: String, rel: String, content: String) -> Result<()> {
    blocking(move || project::create_file(&root(&root_path), &rel, &content)).await
}

#[tauri::command]
pub async fn create_dir(root_path: String, rel: String) -> Result<()> {
    blocking(move || project::create_dir(&root(&root_path), &rel)).await
}

#[tauri::command]
pub async fn delete_entry(root_path: String, rel: String) -> Result<()> {
    blocking(move || project::delete(&root(&root_path), &rel)).await
}

#[tauri::command]
pub async fn rename_entry(root_path: String, old: String, new: String) -> Result<Vec<String>> {
    blocking(move || project::rename(&root(&root_path), &old, &new)).await
}

#[tauri::command]
pub async fn project_duplicate(root_path: String, parent: String, name: String, with_git: bool) -> Result<String> {
    blocking(move || project::duplicate(&root(&root_path), Path::new(&parent), &name, with_git).map(|p| p.to_string_lossy().into_owned())).await
}

#[derive(Serialize)]
pub(crate) struct RelocateOut {
    path: String,
    /// L'ancien dossier n'a pas pu être entièrement supprimé (déplacement vers un autre disque).
    left_behind: bool,
    /// Nouveau nom sur GitHub, s'il a changé.
    repo: Option<String>,
}

/// Le compte administrateur du projet et son nom sur GitHub ; `None` : le dossier n'est pas relié à GitHub, il est donc
/// à la personne. Une erreur explique pourquoi le renommage est refusé.
async fn rename_right(state: &AppState, root_path: &str) -> Result<Option<(String, String)>> {
    let dir = root(root_path);
    let url = blocking(move || Ok(Git::new(dir).remote_url())).await?;
    let Some((owner, name)) = url.as_deref().and_then(typhive_core::git::parse_github_slug) else { return Ok(None) };
    let accounts = crate::cmd_github::all_accounts(state, None, &owner).await;
    let known: Vec<String> = state.store.accounts().accounts.iter().map(|a| a.login.clone()).collect();
    typhive_core::github::rename_account(&known, accounts, &owner, &name).await.map(Some)
}

/// A-t-on le droit de renommer ce projet ? Renvoie son nom sur GitHub (« propriétaire/nom »), ou `None` s'il n'y est pas.
#[tauri::command]
pub async fn project_rename_right(state: S<'_>, root_path: String) -> Result<Option<String>> {
    Ok(rename_right(&state, &root_path).await?.map(|(_, full)| full))
}

/// Renomme (`name`) ou déplace (`parent`) le dossier d'un projet et, si `repo_name` est donné, le renomme aussi sur
/// GitHub. Renommer est réservé à l'administrateur du projet ; déplacer sa copie est toujours permis.
/// Si GitHub refuse, le dossier reprend son ancien nom : jamais un changement à moitié fait.
#[tauri::command]
pub async fn project_relocate(state: S<'_>, root_path: String, parent: Option<String>, name: Option<String>, repo_name: Option<String>) -> Result<RelocateOut> {
    let from = root(&root_path);
    let (old_parent, old_name) = match (from.parent(), from.file_name()) {
        (Some(p), Some(n)) => (p.to_path_buf(), n.to_string_lossy().into_owned()),
        _ => return Err(Error::msg("Ce dossier ne peut pas être renommé.")),
    };
    let right = if name.is_some() || repo_name.is_some() { rename_right(&state, &root_path).await? } else { None };
    let gh = match (&repo_name, right) {
        (Some(_), Some((login, full))) => {
            let token = fresh_token(&state, &login, None).await?.ok_or_else(|| Error::msg("Non connecté à GitHub."))?;
            let (owner, repo) = full.split_once('/').ok_or_else(|| Error::msg("Nom de dépôt invalide."))?;
            Some((GitHub::new(token), owner.to_string(), repo.to_string()))
        }
        (Some(_), None) => return Err(Error::GitHub("Ce dossier n'est pas relié à un dépôt GitHub.".into())),
        _ => None,
    };
    let (a, to) = (from.clone(), parent.map(PathBuf::from).unwrap_or_else(|| old_parent.clone()));
    let moved = {
        let name = name.unwrap_or_else(|| old_name.clone());
        blocking(move || project::relocate(&a, &to, &name)).await?
    };
    let mut repo = None;
    if let (Some((gh, owner, old)), Some(new)) = (gh, &repo_name) {
        let renamed = match gh.rename_repo(&owner, &old, new).await {
            Ok(Some(r)) => Ok(r),
            Ok(None) => Err(Error::msg("Ce projet est introuvable sur GitHub.")),
            Err(e) => Err(e),
        };
        match renamed {
            Ok(r) => {
                let (dir, url) = (moved.path.clone(), r.clone_url.clone());
                // Sans gravité si cela échoue : GitHub redirige l'ancienne adresse, et elle est corrigée à l'ouverture.
                let _ = blocking(move || Git::new(dir).set_remote(&url)).await;
                repo = Some(r.full_name);
            }
            Err(e) => {
                let (now, back) = (moved.path.clone(), old_parent.clone());
                return Err(match blocking(move || project::relocate(&now, &back, &old_name)).await {
                    Ok(_) => Error::msg(format!("Rien n'a changé. {e}")),
                    Err(_) => Error::msg(format!("Le dossier est renommé sur l'ordinateur ({}), mais pas sur GitHub. {e}", moved.path.display())),
                });
            }
        }
    }
    let path = moved.path.to_string_lossy().into_owned();
    // Les réglages liés au dossier (récents, épinglés…) suivent côté interface : voir src/lib/relocate.ts.
    typhive_core::backup::follow(state.store.dir(), &from, &moved.path);
    Ok(RelocateOut { path, left_behind: moved.left_behind, repo })
}

#[tauri::command]
pub async fn project_template_get(root_path: String) -> Result<Option<String>> {
    blocking(move || Ok(project::template_flag(&root(&root_path)))).await
}

#[tauri::command]
pub async fn project_template_set(root_path: String, name: Option<String>) -> Result<()> {
    blocking(move || project::set_template_flag(&root(&root_path), name)).await
}

#[tauri::command]
pub async fn import_paths(root_path: String, dest: String, sources: Vec<String>) -> Result<Vec<String>> {
    blocking(move || {
        let src: Vec<PathBuf> = sources.into_iter().map(PathBuf::from).collect();
        project::import_paths(&root(&root_path), &dest, &src)
    })
    .await
}

#[tauri::command]
pub fn get_main_file(root_path: String) -> Option<String> {
    project::main_file(&root(&root_path))
}

#[tauri::command]
pub fn set_main_file(root_path: String, rel: String) -> Result<()> {
    project::set_main_file(&root(&root_path), &rel)
}

#[tauri::command]
pub async fn search_project(root_path: String, options: SearchOptions) -> Result<Vec<Hit>> {
    blocking(move || project::search(&root(&root_path), &options)).await
}

#[tauri::command]
pub async fn replace_project(root_path: String, options: SearchOptions, with: String) -> Result<Vec<(String, usize)>> {
    blocking(move || project::replace_all(&root(&root_path), &options, &with)).await
}

#[tauri::command]
pub async fn zip_export(root_path: String, dest: String, with_git: bool) -> Result<usize> {
    blocking(move || typhive_core::tools::zip_project(&root(&root_path), Path::new(&dest), with_git)).await
}

#[tauri::command]
pub async fn zip_import(zip_path: String, dest: String) -> Result<usize> {
    blocking(move || typhive_core::tools::unzip_project(Path::new(&zip_path), Path::new(&dest))).await
}
