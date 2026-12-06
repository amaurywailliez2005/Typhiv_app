//! Commandes Git : état, versions, étiquettes, envoi et récupération, conflits, entretien, réservations.
use super::*;

/// Récupère l'état du dépôt distant (sans rien modifier ici) et renvoie les nouvelles versions des autres.
#[tauri::command]
pub async fn git_incoming(state: S<'_>, root_path: String) -> Result<Vec<Commit>> {
    let g = git_net(&state, &root_path);
    blocking(move || {
        g.fetch()?;
        g.incoming(30)
    })
    .await
}

/// Réservations « je travaille sur ce fichier » : relues en ligne (échec réseau ignoré : dernier état connu).
#[tauri::command]
pub async fn claims_load(state: S<'_>, root_path: String) -> Result<typhive_core::git::Claims> {
    let g = git_net(&state, &root_path);
    blocking(move || Ok(g.claims_load())).await
}

/// Pose (`claim` renseigné) ou retire (`null`) une réservation et la partage aussitôt, sans toucher au travail en cours.
#[tauri::command]
pub async fn claims_set(state: S<'_>, root_path: String, path: String, claim: Option<typhive_core::git::Claim>, author: String, keep_others: Option<bool>) -> Result<typhive_core::git::Claims> {
    let g = git_net(&state, &root_path);
    blocking(move || g.claims_set_with(&path, claim, &author, keep_others.unwrap_or(false))).await
}

#[tauri::command]
pub async fn git_status(root_path: String) -> Result<Status> {
    blocking(move || Git::new(root(&root_path)).status()).await
}

#[tauri::command]
pub async fn git_init(root_path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).init()).await
}

#[tauri::command]
pub async fn git_stage(root_path: String, paths: Vec<String>) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).stage(&paths)).await
}

#[tauri::command]
pub async fn git_stage_all(root_path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).stage_all()).await
}

#[tauri::command]
pub async fn git_unstage(root_path: String, paths: Vec<String>) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).unstage(&paths)).await
}

#[tauri::command]
pub async fn git_discard(root_path: String, path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).discard(&path)).await
}

#[tauri::command]
pub async fn git_commit(root_path: String, subject: String, body: String) -> Result<String> {
    blocking(move || Git::new(root(&root_path)).commit(&subject, &body)).await
}

#[tauri::command]
pub async fn git_log(root_path: String, limit: usize) -> Result<Vec<Commit>> {
    blocking(move || Git::new(root(&root_path)).log(limit)).await
}

#[tauri::command]
pub async fn git_diff(root_path: String, path: String, staged: bool) -> Result<String> {
    blocking(move || Git::new(root(&root_path)).diff(&path, staged)).await
}

#[tauri::command]
pub async fn git_create_tag(root_path: String, name: String, commit: String, message: Option<String>) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).create_tag(&name, &commit, message.as_deref())).await
}

#[tauri::command]
pub async fn git_delete_tag(root_path: String, name: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).delete_tag(&name)).await
}

/// Envoie (ou retire, `remove`) une étiquette sur GitHub tout de suite.
#[tauri::command]
pub async fn git_share_tag(state: S<'_>, root_path: String, name: String, remove: bool) -> Result<()> {
    let g = git_net(&state, &root_path);
    blocking(move || g.share_tag(&name, remove)).await
}

#[tauri::command]
pub async fn git_restore_version(root_path: String, commit: String, force: bool) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).restore_version(&commit, force)).await
}

#[tauri::command]
pub async fn git_changed_between(root_path: String, a: String, b: String) -> Result<Vec<typhive_core::git::Changed>> {
    blocking(move || Git::new(root(&root_path)).changed_between(&a, &b)).await
}

#[tauri::command]
pub async fn git_file_activity(root_path: String, limit: usize) -> Result<Vec<typhive_core::git::Activity>> {
    blocking(move || Git::new(root(&root_path)).file_activity(limit)).await
}

#[tauri::command]
pub async fn git_file_at(root_path: String, commit: String, path: String) -> Result<String> {
    blocking(move || Git::new(root(&root_path)).file_at(&commit, &path)).await
}

#[tauri::command]
pub async fn git_set_identity(root_path: String, name: String, email: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).set_identity(&name, &email)).await
}

#[tauri::command]
pub async fn git_pull(state: S<'_>, root_path: String) -> Result<PullOutcome> {
    let st = state.inner().clone();
    blocking(move || git_net(&st, &root_path).pull()).await
}

#[tauri::command]
pub async fn git_push(state: S<'_>, root_path: String) -> Result<String> {
    let st = state.inner().clone();
    blocking(move || git_net(&st, &root_path).push()).await
}

#[tauri::command]
pub async fn git_conflict_segments(root_path: String, path: String) -> Result<Vec<Segment>> {
    blocking(move || Git::new(root(&root_path)).conflict_segments(&path)).await
}

#[tauri::command]
pub async fn git_resolve_conflicts(root_path: String, path: String, choices: Vec<Choice>) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).resolve_conflicts(&path, &choices)).await
}

#[tauri::command]
pub async fn git_resolve_side(root_path: String, path: String, ours: bool) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).resolve_with_side(&path, ours)).await
}

#[tauri::command]
pub async fn git_finish_merge(root_path: String, message: Option<String>) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).finish_merge(message.as_deref())).await
}

#[tauri::command]
pub async fn git_abort_merge(root_path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).abort_merge()).await
}

#[tauri::command]
pub async fn git_maintenance(root_path: String) -> Result<(u64, u64)> {
    blocking(move || Git::new(root(&root_path)).maintenance()).await
}

#[tauri::command]
pub async fn git_repo_size(root_path: String) -> Result<u64> {
    blocking(move || Ok(Git::new(root(&root_path)).repo_size())).await
}

#[tauri::command]
pub async fn git_clean_preview(root_path: String) -> Result<Vec<String>> {
    blocking(move || Git::new(root(&root_path)).clean_preview()).await
}

#[tauri::command]
pub async fn git_clean_untracked(root_path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).clean_untracked()).await
}

#[tauri::command]
pub async fn git_remove_remote(root_path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).remove_remote()).await
}

#[tauri::command]
pub async fn git_remove_repo(root_path: String) -> Result<()> {
    blocking(move || Git::new(root(&root_path)).remove_repo()).await
}
