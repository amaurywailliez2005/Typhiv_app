//! Connexion GitHub qui dure : renouvellement automatique.
//!
//! Selon le réglage de l'application OAuth sur github.com, GitHub donne un jeton qui expire au bout de 8 heures, avec
//! une « clé de renouvellement » (refresh token, valable 6 mois sans utilisation). Avant chaque action GitHub, l'application
//! demande le jeton ici : s'il arrive à sa fin, il est échangé contre un neuf, sans rien demander à l'utilisateur.
//!
//! Points délicats, tous testés dans `tests/session.rs` :
//! - une clé ne sert qu'**une fois** : deux actions en même temps (ou deux fenêtres de Typhive) ne doivent pas l'utiliser
//!   deux fois, d'où le verrou dans le programme, le verrou de fichier entre programmes, et la relecture après attente ;
//! - sans internet, on ne perd rien : la clé est gardée et on réessaiera ;
//! - un jeton sans date de fin (ancienne connexion, jeton personnel) marche comme avant.

use std::path::Path;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::journal::log;

/// On renouvelle un peu avant la fin, pour qu'une action commencée ne soit pas coupée.
const MARGIN_SECS: i64 = 5 * 60;
/// Après un échec, on attend un peu avant de redemander à GitHub (plusieurs actions échouent souvent ensemble).
const COOLDOWN: Duration = Duration::from_secs(20);

/// De quoi renouveler un jeton d'accès. Secret : rangé au même endroit que le jeton.
#[derive(Clone, Serialize, Deserialize, PartialEq)]
pub struct Renewal {
    pub refresh_token: String,
    /// Application OAuth qui a donné le jeton (elle seule peut le renouveler).
    pub client_id: String,
    /// Fin du jeton d'accès (secondes Unix, horloge de cet ordinateur).
    pub expires_at: i64,
    /// Derniers caractères du jeton d'accès auquel cette clé correspond : si une ancienne version de Typhive a enregistré un autre jeton
    /// entre-temps, la clé ne le concerne pas.
    pub access_tail: String,
}

/// Les secrets ne s'affichent jamais (journal, messages d'erreur, tests).
impl std::fmt::Debug for Renewal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Renewal {{ expires_at: {}, secrets masqués }}", self.expires_at)
    }
}

fn tail(access: &str) -> String {
    let n = access.chars().count();
    access.chars().skip(n.saturating_sub(12)).collect()
}

impl Renewal {
    pub fn matches(&self, access: &str) -> bool {
        self.access_tail == tail(access)
    }
}

/// Lit une réponse de GitHub contenant un jeton. Sans clé de renouvellement, le jeton est utilisé tel quel, comme avant.
pub fn read_grant(v: &serde_json::Value, client_id: &str, now: i64) -> Option<(String, Option<Renewal>)> {
    let access = v["access_token"].as_str().filter(|t| !t.is_empty())?.to_string();
    let seconds = v["expires_in"].as_i64().or_else(|| v["expires_in"].as_str().and_then(|s| s.parse().ok()));
    let renewal = match (v["refresh_token"].as_str().filter(|t| !t.is_empty()), seconds) {
        (Some(r), Some(s)) if s > 0 => {
            Some(Renewal { refresh_token: r.to_string(), client_id: client_id.to_string(), expires_at: now + s, access_tail: tail(&access) })
        }
        _ => None,
    };
    Some((access, renewal))
}

/// Endroit où sont rangés les secrets (trousseau du système dans l'application, mémoire dans les tests).
pub trait Vault: Send + Sync {
    fn access(&self, login: &str) -> Option<String>;
    fn renewal(&self, login: &str) -> Option<Renewal>;
    /// `renewal` absent : efface la clé de renouvellement éventuelle.
    fn save(&self, login: &str, access: &str, renewal: Option<&Renewal>) -> Result<()>;
}

enum Exchange {
    Done(String, Option<Renewal>),
    /// La clé ne vaut plus rien (déjà utilisée, périmée, autorisation retirée) : il faudra se reconnecter.
    Dead,
}

async fn exchange(web: &str, r: &Renewal, now: i64) -> Result<Exchange> {
    // Connexion rapide ou rien ; mais une fois la demande partie, on laisse le temps de répondre : la clé est peut-être
    // déjà consommée, et la réponse contient la suivante.
    let http = reqwest::Client::builder()
        .user_agent(concat!("typhive/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(30))
        .build()?;
    let resp = http
        .post(format!("{web}/login/oauth/access_token"))
        .header("Accept", "application/json")
        .form(&[("client_id", r.client_id.as_str()), ("grant_type", "refresh_token"), ("refresh_token", r.refresh_token.as_str())])
        .send()
        .await?;
    let status = resp.status();
    let v: serde_json::Value = serde_json::from_str(&resp.text().await?).unwrap_or_default();
    if let Some((access, renewal)) = read_grant(&v, &r.client_id, now) {
        return Ok(Exchange::Done(access, renewal));
    }
    // Un refus clair de GitHub (« bad_refresh_token »…) est définitif. Une panne ou une page étrangère (portail d'un Wi-Fi
    // public, proxy) ne l'est pas : la clé est gardée.
    match v["error"].as_str() {
        Some(code) if !status.is_server_error() && status.as_u16() != 429 => {
            log("ERREUR", &format!("Renouvellement refusé par GitHub : {code}"));
            Ok(Exchange::Dead)
        }
        _ => Err(Error::Msg(format!("Erreur réseau : GitHub n'a pas pu renouveler la connexion pour l'instant (HTTP {}).", status.as_u16()))),
    }
}

/// Verrou entre plusieurs Typhive ouverts. Impossible à poser (disque, droits) : on continue sans.
async fn file_lock(dir: &Path) -> Option<std::fs::File> {
    let _ = std::fs::create_dir_all(dir);
    let f = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(dir.join("github-refresh.lock")).ok()?;
    for _ in 0..400 {
        match f.try_lock() {
            Ok(()) => return Some(f), // rendu à la fermeture du fichier, même si le programme plante
            Err(std::fs::TryLockError::WouldBlock) => tokio::time::sleep(Duration::from_millis(100)).await,
            Err(std::fs::TryLockError::Error(_)) => return None,
        }
    }
    None
}

struct Failure {
    login: String,
    at: Instant,
    message: String,
}

/// Donne un jeton utilisable, renouvelé si besoin. Un seul par application.
pub struct Renewer {
    web: String,
    gate: tokio::sync::Mutex<Option<Failure>>,
}

impl Renewer {
    pub fn new(web: impl Into<String>) -> Self {
        Self { web: web.into(), gate: tokio::sync::Mutex::new(None) }
    }

    /// Jeton du compte `login`, prêt à servir (`None` : pas connecté). `refused` : un jeton que GitHub vient de refuser,
    /// à remplacer même s'il ne semblait pas terminé (horloge déréglée…).
    ///
    /// Erreur seulement si le jeton est terminé **et** que GitHub est injoignable : rien n'est perdu, on réessaiera.
    pub async fn token(&self, vault: &dyn Vault, dir: &Path, login: &str, refused: Option<&str>) -> Result<Option<String>> {
        let now = || chrono::Utc::now().timestamp();
        // Ce qui est rangé : (jeton, clé à utiliser maintenant s'il faut le renouveler).
        let read = || {
            let access = vault.access(login)?;
            let due = vault
                .renewal(login)
                .filter(|r| r.matches(&access) && (r.expires_at - MARGIN_SECS <= now() || refused == Some(access.as_str())));
            Some((access, due))
        };
        match read() {
            None => return Ok(None),
            Some((access, None)) => return Ok(Some(access)),
            Some(_) => {}
        }
        // Une seule demande à la fois ; après l'attente on relit : quelqu'un d'autre a peut-être déjà renouvelé.
        let mut last = self.gate.lock().await;
        let _between_apps = file_lock(dir).await;
        let (access, due) = match read() {
            None => return Ok(None),
            Some((access, None)) => return Ok(Some(access)),
            Some((access, Some(due))) => (access, due),
        };
        let usable = due.expires_at > now() && refused != Some(access.as_str());
        let failed = last.as_ref().filter(|f| f.login.eq_ignore_ascii_case(login) && f.at.elapsed() < COOLDOWN).map(|f| f.message.clone());
        let outcome = match failed {
            Some(m) => Err(Error::Msg(m)),
            None => exchange(&self.web, &due, now()).await,
        };
        // Pendant la demande, l'utilisateur a pu se déconnecter ou se reconnecter : son choix passe avant.
        let current = vault.access(login);
        if current.as_deref() != Some(access.as_str()) {
            return Ok(current);
        }
        match outcome {
            Ok(Exchange::Done(fresh, renewal)) => {
                *last = None;
                // L'ancien jeton ne vaut déjà plus rien : même si le rangement échoue, le neuf sert au moins à cette action.
                if let Err(e) = vault.save(login, &fresh, renewal.as_ref()) {
                    log("ERREUR", &format!("Connexion renouvelée de {login} impossible à ranger : {e}"));
                }
                log("INFO", &format!("Connexion GitHub de {login} renouvelée automatiquement"));
                Ok(Some(fresh))
            }
            Ok(Exchange::Dead) => {
                log("ERREUR", &format!("GitHub refuse de renouveler la connexion de {login} : une reconnexion sera nécessaire"));
                vault.save(login, &access, None)?;
                Ok(Some(access))
            }
            Err(e) => {
                let message = e.to_string();
                if last.as_ref().is_none_or(|f| f.at.elapsed() >= COOLDOWN || !f.login.eq_ignore_ascii_case(login)) {
                    log("ERREUR", &format!("Renouvellement de la connexion GitHub de {login} impossible pour l'instant : {message}"));
                    *last = Some(Failure { login: login.to_string(), at: Instant::now(), message: message.clone() });
                }
                if usable { Ok(Some(access)) } else { Err(Error::Msg(message)) }
            }
        }
    }
}
