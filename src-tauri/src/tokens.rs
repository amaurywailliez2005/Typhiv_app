//! Jeton GitHub (trousseau du système, sinon ancien fichier privé), comptes enregistrés et accès réseau de Git.
//! (Partie de la coque Tauri : voir lib.rs pour la liste des commandes.)
use super::*;

pub(crate) fn keyring_entry(login: Option<&str>) -> Option<keyring::Entry> {
    let user = match login {
        Some(l) => format!("{KEYRING_USER}:{}", l.to_ascii_lowercase()),
        None => KEYRING_USER.to_string(), // ancien emplacement, avant les comptes multiples
    };
    keyring::Entry::new(KEYRING_SERVICE, &user).ok()
}

/// Jeton de l'ancienne version (un seul compte) : repris puis rangé sous l'identifiant du compte à la première connexion.
pub(crate) fn legacy_token(store: &Store) -> Option<String> {
    keyring_entry(None).and_then(|e| e.get_password().ok()).filter(|t| !t.is_empty()).or_else(|| store.load_token_file())
}

pub(crate) fn clear_legacy_token(store: &Store) {
    if let Some(e) = keyring_entry(None) {
        let _ = e.delete_credential();
    }
    store.delete_token_file();
}

/// Lit le jeton dans le trousseau. Une erreur passagère (trousseau verrouillé, occupé au démarrage de la session)
/// est retentée deux fois ; « aucune entrée » ne l'est pas.
pub(crate) fn keyring_token(login: &str) -> Option<String> {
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

pub(crate) fn account_token(store: &Store, login: &str) -> Option<String> {
    keyring_token(login).or_else(|| store.load_account_token_file(login))
}

/// Jeton du compte actif (ou, tant que rien n'a été migré, de l'ancien emplacement).
pub(crate) fn load_token(store: &Store) -> Option<String> {
    match store.active_login() {
        Some(login) => account_token(store, &login),
        None => legacy_token(store),
    }
}

pub(crate) fn save_account_token(store: &Store, login: &str, token: &str) -> Result<()> {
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

pub(crate) fn clear_account_token(store: &Store, login: &str) {
    if let Some(e) = keyring_entry(Some(login)) {
        let _ = e.delete_credential();
    }
    store.delete_account_token_file(login);
}

/// Enregistre le compte qui vient de se connecter (jeton + fiche) et le rend actif.
pub(crate) fn register_account(store: &Store, user: &GhUser, token: &str) -> Result<()> {
    save_account_token(store, &user.login, token)?;
    store.upsert_account(
        Account { login: user.login.clone(), name: user.display_name(), avatar_url: user.avatar_url.clone(), id: user.id, noreply_email: user.noreply_email() },
        true,
    )?;
    clear_legacy_token(store);
    Ok(())
}

pub(crate) fn require_token(store: &Store) -> Result<String> {
    load_token(store).ok_or_else(|| Error::GitHub("Connectez-vous à GitHub d'abord (panneau Partage).".into()))
}

/// Client ID intégré à l'application : variable d'environnement à la compilation, sinon `github-client-id.txt`.
pub(crate) fn builtin_client_id() -> Option<String> {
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

pub(crate) fn client_id(store: &Store) -> Result<String> {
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

pub(crate) fn git_net(state: &AppState, root_path: &str) -> Git {
    Git::new(root(root_path)).with_token(load_token(&state.store))
}

pub(crate) async fn slug(state: &AppState, root_path: &str) -> Result<(GitHub, String, String)> {
    let rp = root_path.to_string();
    let url = blocking(move || Ok(Git::new(root(&rp)).remote_url())).await?;
    let (owner, name) = url
        .as_deref()
        .and_then(typhive_core::git::parse_github_slug)
        .ok_or_else(|| Error::GitHub("Ce dossier n'est pas relié à un dépôt GitHub.".into()))?;
    Ok((GitHub::new(require_token(&state.store)?), owner, name))
}
