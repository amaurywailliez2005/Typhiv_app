//! Commandes GitHub : connexion par code, comptes, dépôts, partage, collaborateurs et invitations.
use super::*;

#[tauri::command]
pub async fn github_received_invitations(state: S<'_>) -> Result<Vec<typhive_core::github::ReceivedInvitation>> {
    let token = require_token(&state).await?;
    GitHub::new(token).received_invitations().await
}

#[tauri::command]
pub async fn github_answer_invitation(state: S<'_>, id: u64, accept: bool) -> Result<()> {
    let gh = GitHub::new(require_token(&state).await?);
    if accept { gh.accept_invitation(id).await } else { gh.decline_invitation(id).await }
}

#[derive(Serialize, serde::Deserialize, Clone)]
pub(crate) struct UserOut {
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
pub(crate) struct LoginEvent {
    /// "done", "expired", "cancelled" ou "error"
    status: &'static str,
    user: Option<UserOut>,
    error: Option<String>,
}

#[tauri::command]
pub async fn github_login_start(app: AppHandle, state: S<'_>, extra: Option<String>) -> Result<DeviceCode> {
    let cid = client_id(&state.store)?;
    // `extra` : une autorisation de plus (supprimer un dépôt, gérer une équipe). Celles déjà accordées sont redemandées
    // avec elle : sinon, la nouvelle connexion les ferait perdre.
    let mut scopes = vec![];
    if let Some(x) = extra.as_deref().and_then(|x| github::EXTRA_SCOPES.into_iter().find(|s| *s == x)) {
        if let Ok(token) = require_token(&state).await {
            scopes = GitHub::new(token).granted_extras().await.unwrap_or_default();
        }
        if !scopes.contains(&x) {
            scopes.push(x);
        }
    }
    let dc = github::device_start(&cid, github::WEB, &scopes).await?;
    let cancel = Arc::new(AtomicBool::new(false));
    if let Some(old) = state.login_cancel.lock().unwrap().replace(cancel.clone()) {
        old.store(true, Ordering::Relaxed);
    }
    let st = state.inner().clone();
    let waiting = dc.clone();
    tauri::async_runtime::spawn(async move {
        let outcome = github::device_wait(&cid, &waiting, github::WEB, cancel.clone()).await;
        let event = match outcome {
            Ok(PollResult::Done { token, renewal }) => match GitHub::new(token.clone()).user().await {
                Ok(user) => match register_account(&st.store, &user, &token, renewal.as_ref()) {
                    Ok(()) => {
                        typhive_core::journal::log("INFO", match &renewal {
                            Some(_) => "Connexion GitHub à durée limitée : elle sera renouvelée automatiquement",
                            None => "Connexion GitHub sans renouvellement (GitHub n'a pas donné de durée)",
                        });
                        LoginEvent { status: "done", user: Some(user.into()), error: None }
                    }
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
pub fn github_login_cancel(state: S<'_>) {
    if let Some(c) = state.login_cancel.lock().unwrap().take() {
        c.store(true, Ordering::Relaxed);
    }
}

/// Alternative sans OAuth App : jeton d'accès personnel (scope « repo »).
#[tauri::command]
pub async fn github_token_login(state: S<'_>, token: String) -> Result<UserOut> {
    let token = token.trim().to_string();
    let user = GitHub::new(token.clone()).user().await?;
    register_account(&state.store, &user, &token, None)?; // sa durée se choisit sur GitHub
    Ok(user.into())
}

pub(crate) fn user_of(a: &Account) -> UserOut {
    UserOut { login: a.login.clone(), id: a.id, name: if a.name.is_empty() { a.login.clone() } else { a.name.clone() }, avatar_url: a.avatar_url.clone(), noreply_email: a.noreply_email.clone() }
}

/// Compte actif tel qu'il est enregistré sur cet ordinateur, sans aucun accès au réseau : sert à afficher « connecté »
/// tout de suite à l'ouverture. La validité du jeton est vérifiée ensuite, en arrière-plan, par `github_user`.
#[tauri::command]
pub async fn github_user_cached(state: S<'_>) -> Result<Option<UserOut>> {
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
pub async fn github_user(state: S<'_>) -> Result<Option<UserOut>> {
    let book = state.store.accounts();
    // Première ouverture après la mise à jour : l'ancien jeton unique devient le premier compte.
    if book.accounts.is_empty() {
        let Some(token) = legacy_token(&state.store) else { return Ok(None) };
        return match GitHub::new(token.clone()).user().await {
            Ok(u) => {
                register_account(&state.store, &u, &token, None)?;
                Ok(Some(u.into()))
            }
            Err(e) if e.to_string().contains("reconnectez-vous") => Ok(None),
            Err(_) => Ok(state.store.load_user_cache().and_then(|j| serde_json::from_str(&j).ok())),
        };
    }
    let Some(active) = book.active.clone() else { return Ok(None) };
    let known = book.accounts.iter().find(|a| a.login.eq_ignore_ascii_case(&active)).cloned();
    let offline = || Ok(known.as_ref().map(user_of));
    // Durée maximale choisie dans les Réglages : on ne déconnecte que si GitHub répond. Hors ligne, se reconnecter serait
    // impossible, et le travail en cours doit continuer.
    if connection_over(&state.store, &active) {
        let Some(token) = account_token(&state.store, &active) else { return Ok(None) };
        if matches!(GitHub::new(token).user().await, Err(e) if github::is_transient(&e)) {
            return offline();
        }
        clear_account_token(&state.store, &active);
        typhive_core::journal::log("INFO", &format!("Durée maximale de connexion atteinte pour {active} : reconnexion demandée"));
        return Ok(None);
    }
    let token = match fresh_token(&state, &active, None).await {
        Ok(Some(t)) => t,
        Ok(None) => return Ok(None),
        Err(_) => return offline(),
    };
    let mut answer = GitHub::new(token.clone()).user().await;
    // Refusé alors qu'il semblait encore bon (horloge déréglée, renouvelé entre-temps par une autre action) : un essai avec
    // un jeton neuf avant de demander une reconnexion.
    if matches!(&answer, Err(e) if e.to_string().contains("reconnectez-vous")) {
        match fresh_token(&state, &active, Some(&token)).await {
            Ok(Some(t)) if t != token => answer = GitHub::new(t).user().await,
            Ok(_) => {}
            Err(_) => return offline(),
        }
    }
    match answer {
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
        Err(_) => offline(),
    }
}

#[derive(Serialize)]
pub(crate) struct AccountsOut {
    active: Option<String>,
    accounts: Vec<UserOut>,
    /// Comptes déconnectés parce que la durée maximale choisie dans les Réglages est atteinte.
    over: Vec<String>,
}

#[tauri::command]
pub fn github_accounts(state: S<'_>) -> AccountsOut {
    let b = state.store.accounts();
    let over = b.accounts.iter().filter(|a| connection_over(&state.store, &a.login)).map(|a| a.login.clone()).collect();
    AccountsOut { active: b.active, accounts: b.accounts.iter().map(user_of).collect(), over }
}

/// Passe à un autre compte déjà connecté.
#[tauri::command]
pub async fn github_switch(state: S<'_>, login: String) -> Result<Option<UserOut>> {
    state.store.set_active_account(&login)?;
    github_user(state).await
}

/// Plusieurs comptes connectés : celui qui peut modifier ce projet (`prefer` = celui déjà associé, essayé en premier).
/// `None` : pas de dépôt GitHub, ou aucun compte n'y a accès.
#[tauri::command]
pub async fn github_best_account(state: S<'_>, root_path: String, prefer: Option<String>) -> Result<Option<String>> {
    let url = blocking(move || Ok(Git::new(root(&root_path)).remote_url())).await?;
    let Some((owner, name)) = url.as_deref().and_then(typhive_core::git::parse_github_slug) else { return Ok(None) };
    github::best_account(all_accounts(&state, prefer.as_deref(), &owner).await, &owner, &name).await
}

/// Les comptes connectés, dans l'ordre où les essayer pour un dépôt de `owner`.
pub(crate) async fn all_accounts(state: &AppState, prefer: Option<&str>, owner: &str) -> Vec<(String, GitHub)> {
    let book = state.store.accounts();
    let known: Vec<String> = book.accounts.iter().map(|a| a.login.clone()).collect();
    let mut out = vec![];
    for login in github::account_order(&known, prefer, owner, book.active.as_deref()) {
        if let Ok(Some(token)) = fresh_token(state, &login, None).await {
            out.push((login, GitHub::new(token)));
        }
    }
    out
}

/// Déconnecte un compte (par défaut le compte actif) : son jeton est effacé de cet ordinateur.
#[tauri::command]
pub fn github_logout(state: S<'_>, login: Option<String>) -> AccountsOut {
    let target = login.or_else(|| state.store.active_login());
    if let Some(l) = target {
        clear_account_token(&state.store, &l);
        let _ = state.store.remove_account(&l);
        let _ = state.store.note_sign_in(&l, None);
    } else {
        clear_legacy_token(&state.store);
    }
    state.store.save_user_cache("");
    github_accounts(state)
}

#[derive(Serialize)]
pub(crate) struct Published {
    repo: Repo,
    pushed: bool,
    note: Option<String>,
}

/// Crée le dépôt sur GitHub (privé ou public), le relie au dossier et pousse le contenu.
#[tauri::command]
pub async fn github_publish(state: S<'_>, root_path: String, name: String, private: bool, description: String, owner: Option<String>, team: Option<String>) -> Result<Published> {
    let token = require_token(&state).await?;
    let gh = GitHub::new(token.clone());
    let user = gh.user().await?;
    // `owner` = une équipe (organisation GitHub) : le projet lui appartient et tous ses membres le voient.
    let mut grant_note: Option<String> = None;
    let repo = match owner.as_deref().map(str::trim).filter(|o| !o.is_empty() && !o.eq_ignore_ascii_case(&user.login)) {
        Some(org) => {
            let repo = gh.create_org_repo(org, &name, private, &description, false).await?;
            // `team` = une sous-équipe : elle reçoit le droit d'écrire dans ce nouveau projet.
            // Un échec ici n'empêche pas d'envoyer le projet : on le signale seulement.
            if let Some(slug) = team.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                if let Err(e) = gh.grant_team(org, slug, org, &repo.name, "push").await {
                    grant_note = Some(format!("Projet publié dans l'équipe, mais la sous-équipe « {slug} » n'a pas reçu l'accès (un administrateur peut le donner sur GitHub). {e}"));
                }
            }
            repo
        }
        None => gh.create_repo(&name, private, &description).await?,
    };
    let clone_url = repo.clone_url.clone();
    let g = git_net(&state, &root_path).await;
    let note = blocking(move || {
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
    Ok(Published { pushed: note.is_none(), repo, note: note.or(grant_note) })
}

#[tauri::command]
pub async fn github_list_repos(state: S<'_>) -> Result<Vec<Repo>> {
    GitHub::new(require_token(&state).await?).list_repos().await
}

/// La connexion GitHub actuelle peut-elle déjà supprimer des dépôts ? (sinon : une seule nouvelle connexion)
#[tauri::command]
pub async fn github_can_delete(state: S<'_>) -> Result<bool> {
    GitHub::new(require_token(&state).await?).can_delete_repos().await
}

#[tauri::command]
pub async fn github_delete_repo(state: S<'_>, full_name: String) -> Result<()> {
    let (owner, name) = full_name.split_once('/').ok_or_else(|| Error::msg("Nom de dépôt invalide."))?;
    GitHub::new(require_token(&state).await?).delete_repo(owner, name).await
}

#[tauri::command]
pub async fn github_clone(state: S<'_>, clone_url: String, parent: String) -> Result<String> {
    let token = load_token(&state).await?;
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
pub(crate) struct RepoInfo {
    owner: String,
    name: String,
    private: bool,
    html_url: String,
    /// Dépôt d'un compte personnel : un seul rôle possible pour les collaborateurs.
    personal: bool,
    /// Le compte connecté peut-il envoyer des versions ? (`true` si GitHub ne le dit pas : on ne verrouille jamais par erreur.)
    can_write: bool,
    /// Est-il administrateur du projet (il peut alors le renommer sur GitHub) ?
    can_admin: bool,
}

/// Dépôt GitHub lié au dossier (via `origin`), ou `None`.
#[tauri::command]
pub async fn github_repo_info(state: S<'_>, root_path: String) -> Result<Option<RepoInfo>> {
    let rp = root_path.clone();
    let url = blocking(move || Ok(Git::new(root(&rp)).remote_url())).await?;
    let Some((owner, name)) = url.as_deref().and_then(typhive_core::git::parse_github_slug) else {
        return Ok(None);
    };
    let token = require_token(&state).await?;
    let repo = GitHub::new(token).get_repo(&owner, &name).await?;
    let personal = repo.is_personal();
    let can_write = repo.can_write().unwrap_or(true);
    let can_admin = repo.permissions.as_ref().is_some_and(|p| p.admin);
    // Quelqu'un a renommé le projet sur GitHub : GitHub redirige l'ancienne adresse, on note la nouvelle dans cette copie.
    let (owner, name) = match repo.full_name.split_once('/') {
        Some((o, n)) if !(o.eq_ignore_ascii_case(&owner) && n.eq_ignore_ascii_case(&name)) && repo.clone_url.starts_with("https://github.com/") => {
            let (rp, to) = (root_path.clone(), repo.clone_url.clone());
            let _ = blocking(move || Git::new(root(&rp)).set_remote(&to)).await;
            (o.to_string(), n.to_string())
        }
        _ => (owner, name),
    };
    Ok(Some(RepoInfo { owner, name, can_admin, private: repo.private, html_url: repo.html_url, personal, can_write }))
}

/// Renomme un projet sur GitHub seulement (il n'est pas sur cet ordinateur).
#[tauri::command]
pub async fn github_rename_repo(state: S<'_>, full_name: String, name: String) -> Result<String> {
    let gh = GitHub::new(require_token(&state).await?);
    let (owner, repo) = full_name.split_once('/').ok_or_else(|| Error::msg("Nom de dépôt invalide."))?;
    let r = gh.rename_repo(owner, repo, &name).await?.ok_or_else(|| Error::msg("Ce projet est introuvable sur GitHub."))?;
    Ok(r.full_name)
}

#[tauri::command]
pub async fn github_set_visibility(state: S<'_>, root_path: String, private: bool) -> Result<bool> {
    let (gh, owner, name) = slug(&state, &root_path).await?;
    Ok(gh.set_visibility(&owner, &name, private).await?.private)
}

#[tauri::command]
pub async fn github_collaborators(state: S<'_>, root_path: String) -> Result<Vec<Collaborator>> {
    let (gh, owner, name) = slug(&state, &root_path).await?;
    gh.collaborators(&owner, &name).await
}

#[tauri::command]
pub async fn github_invite(state: S<'_>, root_path: String, username: String, role: String) -> Result<bool> {
    let (gh, owner, name) = slug(&state, &root_path).await?;
    gh.invite(&owner, &name, &username, &role).await
}

#[tauri::command]
pub async fn github_remove_collaborator(state: S<'_>, root_path: String, username: String) -> Result<()> {
    let (gh, owner, name) = slug(&state, &root_path).await?;
    gh.remove_collaborator(&owner, &name, &username).await
}

#[tauri::command]
pub async fn github_cancel_invitation(state: S<'_>, root_path: String, id: u64) -> Result<()> {
    let (gh, owner, name) = slug(&state, &root_path).await?;
    gh.cancel_invitation(&owner, &name, id).await
}
