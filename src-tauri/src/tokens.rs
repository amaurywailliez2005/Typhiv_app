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

/// Clé de renouvellement d'un compte : dans le trousseau, à part du jeton (une ancienne version de Typhive, qui ne la
/// connaît pas, continue ainsi de lire le jeton).
fn renewal_entry(login: &str) -> Option<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, &format!("{KEYRING_USER}-renewal:{}", login.to_ascii_lowercase())).ok()
}

/// Les secrets de cet ordinateur, vus par le renouvellement automatique (typhive_core::session).
pub(crate) struct SystemVault<'a>(pub(crate) &'a Store);

impl Vault for SystemVault<'_> {
    fn access(&self, login: &str) -> Option<String> {
        account_token(self.0, login)
    }

    fn renewal(&self, login: &str) -> Option<Renewal> {
        let json = renewal_entry(login).and_then(|e| e.get_password().ok()).filter(|s| !s.is_empty()).or_else(|| self.0.load_renewal_file(login))?;
        serde_json::from_str(&json).ok()
    }

    fn save(&self, login: &str, access: &str, renewal: Option<&Renewal>) -> Result<()> {
        save_account_token(self.0, login, access)?;
        let Some(r) = renewal else {
            clear_renewal(self.0, login);
            return Ok(());
        };
        let json = serde_json::to_string(r)?;
        let in_keyring = renewal_entry(login)
            .map(|e| e.set_password(&json).is_ok() && e.get_password().map(|s| s == json).unwrap_or(false))
            .unwrap_or(false);
        if in_keyring {
            self.0.delete_renewal_file(login);
            Ok(())
        } else {
            // Une clé périmée laissée dans le trousseau passerait avant le fichier : on l'efface.
            if let Some(e) = renewal_entry(login) {
                let _ = e.delete_credential();
            }
            self.0.save_renewal_file(login, &json)
        }
    }
}

fn clear_renewal(store: &Store, login: &str) {
    if let Some(e) = renewal_entry(login) {
        let _ = e.delete_credential();
    }
    store.delete_renewal_file(login);
}

/// Jeton du compte actif (ou, tant que rien n'a été migré, de l'ancien emplacement), renouvelé s'il arrive à sa fin.
/// Erreur seulement si le jeton est terminé et que GitHub est injoignable.
pub(crate) async fn load_token(state: &AppState) -> Result<Option<String>> {
    match state.store.active_login() {
        Some(login) => fresh_token(state, &login, None).await,
        None => Ok(legacy_token(&state.store)),
    }
}

/// La durée maximale de connexion choisie dans les Réglages est-elle dépassée pour ce compte ?
pub(crate) fn connection_over(store: &Store, login: &str) -> bool {
    store.connection_over(login, chrono::Utc::now().timestamp())
}

/// Jeton d'un compte précis. `refused` : celui que GitHub vient de refuser.
pub(crate) async fn fresh_token(state: &AppState, login: &str, refused: Option<&str>) -> Result<Option<String>> {
    if connection_over(&state.store, login) {
        return Err(Error::msg("La durée maximale de connexion choisie dans les Réglages est atteinte : reconnectez-vous à GitHub."));
    }
    state.renewer.token(&SystemVault(&state.store), state.store.dir(), login, refused).await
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

pub(crate) fn clear_account_token(store: &Store, login: &str) {
    if let Some(e) = keyring_entry(Some(login)) {
        let _ = e.delete_credential();
    }
    store.delete_account_token_file(login);
    clear_renewal(store, login);
}

/// Enregistre le compte qui vient de se connecter (jeton + fiche) et le rend actif.
pub(crate) fn register_account(store: &Store, user: &GhUser, token: &str, renewal: Option<&Renewal>) -> Result<()> {
    SystemVault(store).save(&user.login, token, renewal)?;
    store.upsert_account(
        Account { login: user.login.clone(), name: user.display_name(), avatar_url: user.avatar_url.clone(), id: user.id, noreply_email: user.noreply_email() },
        true,
    )?;
    store.note_sign_in(&user.login, Some(chrono::Utc::now().timestamp()))?;
    clear_legacy_token(store);
    Ok(())
}

pub(crate) async fn require_token(state: &AppState) -> Result<String> {
    load_token(state).await?.ok_or_else(|| Error::GitHub("Connectez-vous à GitHub d'abord (panneau Partage).".into()))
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

/// Git avec l'accès GitHub. GitHub injoignable pour renouveler : on garde le jeton tel quel, Git dira lui-même ce qui ne va
/// pas (et un dépôt qui n'est pas sur GitHub n'en a pas besoin).
pub(crate) async fn git_net(state: &AppState, root_path: &str) -> Git {
    let token = match load_token(state).await {
        Ok(t) => t,
        Err(_) => state.store.active_login().filter(|l| !connection_over(&state.store, l)).and_then(|l| account_token(&state.store, &l)),
    };
    Git::new(root(root_path)).with_token(token)
}

pub(crate) async fn slug(state: &AppState, root_path: &str) -> Result<(GitHub, String, String)> {
    let rp = root_path.to_string();
    let url = blocking(move || Ok(Git::new(root(&rp)).remote_url())).await?;
    let (owner, name) = url
        .as_deref()
        .and_then(typhive_core::git::parse_github_slug)
        .ok_or_else(|| Error::GitHub("Ce dossier n'est pas relié à un dépôt GitHub.".into()))?;
    Ok((GitHub::new(require_token(state).await?), owner, name))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Aller-retour dans le vrai trousseau du système (ou, s'il n'y en a pas, dans les fichiers privés), avec un faux compte.
    #[test]
    fn key_survives_a_restart_and_disappears_on_sign_out() {
        let d = std::env::temp_dir().join(format!("typhive-test-{}", std::process::id()));
        let login = format!("typhive-essai-{}", std::process::id());
        let answer = serde_json::json!({ "access_token": format!("gho_{}", "a".repeat(36)), "expires_in": 28800, "refresh_token": format!("ghr_{}", "b".repeat(76)) });
        let (access, renewal) = typhive_core::session::read_grant(&answer, "Ov23liEssai", 1_000).unwrap();
        let store = Store::new(d.clone());
        SystemVault(&store).save(&login, &access, renewal.as_ref()).unwrap();
        // « Redémarrage » : tout est relu depuis l'ordinateur.
        let store = Store::new(d.clone());
        let v = SystemVault(&store);
        let (read_access, read_renewal) = (v.access(&login), v.renewal(&login));
        // Une connexion sans clé (jeton personnel) efface l'ancienne clé.
        v.save(&login, "ghp_personnel", None).unwrap();
        let after_personal = (v.access(&login), v.renewal(&login));
        v.save(&login, &access, renewal.as_ref()).unwrap();
        clear_account_token(&store, &login);
        let after_sign_out = (v.access(&login), v.renewal(&login));
        let _ = std::fs::remove_dir_all(&d);

        assert_eq!(read_access.as_deref(), Some(access.as_str()));
        assert_eq!(read_renewal, renewal);
        assert_eq!(after_personal, (Some("ghp_personnel".to_string()), None));
        assert_eq!(after_sign_out, (None, None));
    }
}
