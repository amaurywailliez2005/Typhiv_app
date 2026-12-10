//! API GitHub : connexion (device flow), dépôts, collaborateurs, et vérification de la
//! dernière version de Typst.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::session::{read_grant, Renewal};

pub const API: &str = "https://api.github.com";
pub const WEB: &str = "https://github.com";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GhUser {
    pub login: String,
    pub id: u64,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub avatar_url: String,
}

impl GhUser {
    /// Adresse « noreply » GitHub : permet de signer ses commits sans publier son e-mail.
    pub fn noreply_email(&self) -> String {
        format!("{}+{}@users.noreply.github.com", self.id, self.login)
    }
    pub fn display_name(&self) -> String {
        self.name.clone().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| self.login.clone())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Repo {
    pub name: String,
    pub full_name: String,
    pub private: bool,
    pub html_url: String,
    pub clone_url: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub default_branch: Option<String>,
    /// Propriétaire (personne ou organisation), tel que GitHub le décrit.
    #[serde(default)]
    pub owner: Option<RepoOwner>,
    /// Dernier envoi de versions (date ISO), pour trier les projets d'une équipe.
    #[serde(default)]
    pub pushed_at: Option<String>,
    /// Droits de la personne connectée sur ce dépôt.
    #[serde(default)]
    pub permissions: Option<RepoPermissions>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct RepoPermissions {
    #[serde(default)]
    pub admin: bool,
    #[serde(default)]
    pub push: bool,
    #[serde(default)]
    pub pull: bool,
}

/// Organisation GitHub (une « équipe » dans Typhive).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Org {
    pub login: String,
    #[serde(default)]
    pub avatar_url: String,
}

/// Sous-équipe GitHub (« team » d'une organisation), telle que GitHub la décrit.
#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct GhTeam {
    pub id: u64,
    pub name: String,
    pub slug: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub parent: Option<GhTeamParent>,
    #[serde(default)]
    pub organization: Option<Org>,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct GhTeamParent {
    pub slug: String,
    #[serde(default)]
    pub name: String,
}

/// Sujet de discussion (une « issue » GitHub).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Topic {
    pub number: u64,
    pub title: String,
    /// Premier message du sujet.
    #[serde(default)]
    pub body: String,
    pub author: String,
    pub created: String,
    /// Dernière activité (nouvelle réponse, clôture…).
    pub updated: String,
    /// Nombre de réponses.
    #[serde(default)]
    pub replies: u64,
    pub open: bool,
}

/// Réponse dans un sujet de discussion.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Message {
    pub id: u64,
    pub author: String,
    pub body: String,
    pub created: String,
}

fn topic_from(i: &serde_json::Value) -> Option<Topic> {
    Some(Topic {
        number: i["number"].as_u64()?,
        title: i["title"].as_str()?.to_string(),
        body: i["body"].as_str().unwrap_or_default().to_string(),
        author: i["user"]["login"].as_str().unwrap_or("?").to_string(),
        created: i["created_at"].as_str().unwrap_or_default().to_string(),
        updated: i["updated_at"].as_str().unwrap_or_default().to_string(),
        replies: i["comments"].as_u64().unwrap_or(0),
        open: i["state"].as_str() != Some("closed"),
    })
}

fn message_from(c: &serde_json::Value) -> Option<Message> {
    Some(Message {
        id: c["id"].as_u64()?,
        author: c["user"]["login"].as_str().unwrap_or("?").to_string(),
        body: c["body"].as_str().unwrap_or_default().to_string(),
        created: c["created_at"].as_str().unwrap_or_default().to_string(),
    })
}

/// Résultat d'une écriture de fichier par l'API GitHub.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PutOutcome {
    Written,
    /// Quelqu'un a modifié le fichier entre la lecture et l'écriture : relire puis recommencer.
    Conflict,
    /// Le dépôt n'existe pas (encore).
    NoRepo,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RepoOwner {
    #[serde(default)]
    pub login: String,
    /// « User » (compte personnel) ou « Organization ».
    #[serde(rename = "type", default)]
    pub kind: String,
}

impl Repo {
    /// Dépôt d'un compte personnel : GitHub n'y connaît qu'un seul rôle pour les collaborateurs
    /// (lecture + écriture) ; « lecture seule » et « admin » n'existent que dans les organisations.
    pub fn is_personal(&self) -> bool {
        self.owner.as_ref().is_some_and(|o| o.kind == "User")
    }
}

/// Message affiché quand GitHub refuse un rôle sur un dépôt personnel.
pub const PERSONAL_ROLES: &str = "Ce dépôt appartient à un compte personnel : GitHub n'y permet qu'un seul rôle pour les collaborateurs (lecture et écriture). Les rôles « Lecture » et « Admin » n'existent que pour les dépôts d'une organisation GitHub.";

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Collaborator {
    pub login: String,
    pub avatar_url: String,
    /// "read", "write" ou "admin"
    pub role: String,
    /// Invitation envoyée mais pas encore acceptée
    pub pending: bool,
    pub invitation_id: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceCode {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum PollResult {
    Pending,
    SlowDown,
    /// `renewal` : de quoi renouveler le jeton quand GitHub en limite la durée (voir session.rs).
    Done { token: String, #[serde(skip)] renewal: Option<Renewal> },
    Expired,
    Denied,
}

#[derive(Debug, Clone, Serialize)]
pub struct TypstUpdate {
    pub current: String,
    pub latest: String,
    pub update_available: bool,
    pub url: String,
}

/// Les noms GitHub ne contiennent que des lettres, chiffres, `-`, `_` et `.` : on refuse tout le
/// reste avant de construire une URL.
fn safe_name(s: &str, what: &str) -> Result<()> {
    let ok = !s.is_empty()
        && s.len() <= 100
        && s != "."
        && s != ".."
        && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    if ok {
        Ok(())
    } else {
        Err(Error::GitHub(format!("{what} invalide : « {s} » (lettres, chiffres, - _ . uniquement)")))
    }
}

/// Droits d'un jeton (`X-OAuth-Scopes`, ex. « repo, delete_repo, read:user ») → la suppression de dépôts est-elle permise ?
/// Sans cet en-tête (jeton « fine-grained »), GitHub ne dit rien : on laisse GitHub décider au moment de supprimer.
pub fn scopes_allow_delete(header: Option<&str>) -> bool {
    match header {
        None => true,
        Some(h) => h.split(',').any(|s| s.trim() == "delete_repo"),
    }
}

pub struct GitHub {
    token: String,
    api: String,
    http: reqwest::Client,
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(concat!("typhive/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(30))
        .build()
        .expect("client HTTP")
}

async fn check(resp: reqwest::Response) -> Result<reqwest::Response> {
    let status = resp.status();
    if status.is_success() {
        return Ok(resp);
    }
    let body = resp.text().await.unwrap_or_default();
    let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
    let detail = v["message"].as_str().unwrap_or("").to_string();
    let extra = v["errors"]
        .as_array()
        .and_then(|a| a.first())
        .and_then(|e| e["message"].as_str().map(String::from).or_else(|| e.as_str().map(String::from)))
        .unwrap_or_default();
    let msg = match status.as_u16() {
        401 => "Session GitHub expirée ou invalide : reconnectez-vous.".to_string(),
        403 => format!("Action refusée par GitHub (droits insuffisants ou limite atteinte). {detail}"),
        404 => "Introuvable, ou vous n'avez pas accès à ce dépôt.".to_string(),
        422 => format!("{detail} {extra}").trim().to_string(),
        c => format!("HTTP {c} {detail}"),
    };
    Err(Error::GitHub(msg))
}

impl GitHub {
    pub fn new(token: impl Into<String>) -> Self {
        Self { token: token.into(), api: API.into(), http: client() }
    }

    pub fn with_api(mut self, api: impl Into<String>) -> Self {
        self.api = api.into();
        self
    }

    fn req(&self, m: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.http
            .request(m, format!("{}{}", self.api, path))
            .bearer_auth(&self.token)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
    }

    pub async fn user(&self) -> Result<GhUser> {
        Ok(check(self.req(reqwest::Method::GET, "/user").send().await?).await?.json().await?)
    }

    pub async fn create_repo(&self, name: &str, private: bool, description: &str) -> Result<Repo> {
        safe_name(name, "Nom de dépôt")?;
        let body = serde_json::json!({ "name": name, "private": private, "description": description, "auto_init": false });
        let r = self.req(reqwest::Method::POST, "/user/repos").json(&body).send().await?;
        Ok(check(r).await?.json().await?)
    }

    /// Lit toutes les pages d'une liste GitHub (100 éléments par page, 30 pages au plus).
    async fn get_all<T: serde::de::DeserializeOwned>(&self, path: &str) -> Result<Vec<T>> {
        let sep = if path.contains('?') { '&' } else { '?' };
        let mut all: Vec<T> = vec![];
        for page in 1..=30 {
            let r = self.req(reqwest::Method::GET, &format!("{path}{sep}per_page=100&page={page}")).send().await?;
            let items: Vec<T> = check(r).await?.json().await?;
            let n = items.len();
            all.extend(items);
            if n < 100 {
                break;
            }
        }
        Ok(all)
    }

    pub async fn list_repos(&self) -> Result<Vec<Repo>> {
        self.get_all("/user/repos?sort=updated&affiliation=owner,collaborator,organization_member").await
    }

    /// Organisations dont la personne connectée est membre.
    pub async fn list_orgs(&self) -> Result<Vec<Org>> {
        self.get_all("/user/orgs").await
    }

    /// Dépôts accessibles parce qu'on est membre d'une organisation (avec nos droits sur chacun).
    pub async fn org_member_repos(&self) -> Result<Vec<Repo>> {
        self.get_all("/user/repos?sort=pushed&affiliation=organization_member").await
    }

    /// Crée un dépôt appartenant à une organisation (une équipe).
    pub async fn create_org_repo(&self, org: &str, name: &str, private: bool, description: &str, auto_init: bool) -> Result<Repo> {
        self.create_team_repo(org, name, private, description, auto_init, None).await
    }

    /// Comme `create_org_repo`, en donnant tout de suite accès à une sous-équipe (`team_id`, en lecture : voir `grant_team`
    /// pour l'écriture).
    pub async fn create_team_repo(&self, org: &str, name: &str, private: bool, description: &str, auto_init: bool, team_id: Option<u64>) -> Result<Repo> {
        safe_name(org, "Équipe")?;
        safe_name(name, "Nom de dépôt")?;
        let mut body = serde_json::json!({ "name": name, "private": private, "description": description, "auto_init": auto_init, "has_issues": true });
        if let Some(id) = team_id {
            body["team_id"] = serde_json::json!(id);
        }
        let r = self.req(reqwest::Method::POST, &format!("/orgs/{org}/repos")).json(&body).send().await?;
        if r.status().as_u16() == 403 {
            return Err(Error::GitHub(format!(
                "GitHub refuse de créer un projet dans l'équipe « {org} » : un administrateur de l'équipe doit autoriser les membres à créer des dépôts, ou Typhive doit être autorisé pour cette équipe."
            )));
        }
        Ok(check(r).await?.json().await?)
    }

    /// Lit un fichier texte d'un dépôt : `None` si le fichier (ou le dépôt) n'existe pas. Renvoie aussi son empreinte (`sha`),
    /// nécessaire pour le réécrire sans écraser une modification faite entre-temps par quelqu'un d'autre.
    pub async fn get_file(&self, owner: &str, repo: &str, path: &str) -> Result<Option<(String, String)>> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        safe_name(path, "Fichier")?;
        let r = self.req(reqwest::Method::GET, &format!("/repos/{owner}/{repo}/contents/{path}")).send().await?;
        if r.status().as_u16() == 404 {
            return Ok(None);
        }
        let v: serde_json::Value = check(r).await?.json().await?;
        let sha = v["sha"].as_str().unwrap_or_default().to_string();
        let b64: String = v["content"].as_str().unwrap_or_default().chars().filter(|c| !c.is_whitespace()).collect();
        use base64::Engine;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|_| Error::GitHub(format!("Fichier « {path} » illisible (réponse GitHub inattendue).")))?;
        let text = String::from_utf8(bytes).map_err(|_| Error::GitHub(format!("Fichier « {path} » : ce n'est pas du texte.")))?;
        Ok(Some((text, sha)))
    }

    /// Écrit (crée ou remplace) un fichier texte d'un dépôt, en une version. `sha` = empreinte lue juste avant
    /// (`None` pour un nouveau fichier) : si le fichier a changé depuis, rien n'est écrit et on obtient `Conflict`.
    pub async fn put_file(&self, owner: &str, repo: &str, path: &str, text: &str, sha: Option<&str>, message: &str) -> Result<PutOutcome> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        safe_name(path, "Fichier")?;
        use base64::Engine;
        let mut body = serde_json::json!({ "message": message, "content": base64::engine::general_purpose::STANDARD.encode(text) });
        if let Some(s) = sha {
            body["sha"] = serde_json::Value::String(s.to_string());
        }
        let r = self.req(reqwest::Method::PUT, &format!("/repos/{owner}/{repo}/contents/{path}")).json(&body).send().await?;
        match r.status().as_u16() {
            404 => return Ok(PutOutcome::NoRepo),
            409 => return Ok(PutOutcome::Conflict),
            422 => {
                // « sha wasn't supplied » / « does not match » : le fichier a été créé ou modifié entre-temps.
                let body = r.text().await.unwrap_or_default();
                if body.to_lowercase().contains("sha") {
                    return Ok(PutOutcome::Conflict);
                }
                let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
                return Err(Error::GitHub(v["message"].as_str().unwrap_or("Écriture refusée par GitHub.").to_string()));
            }
            _ => {}
        }
        check(r).await?;
        Ok(PutOutcome::Written)
    }

    // ───────────── sous-équipes (« teams » GitHub d'une organisation) ─────────────

    /// Sous-équipes dont la personne connectée est membre, toutes organisations confondues (droit « read:org »).
    pub async fn user_teams(&self) -> Result<Vec<GhTeam>> {
        self.get_all("/user/teams").await
    }

    /// Projets auxquels une sous-équipe a accès.
    pub async fn team_repos(&self, org: &str, slug: &str) -> Result<Vec<Repo>> {
        safe_name(org, "Équipe")?;
        safe_name(slug, "Sous-équipe")?;
        self.get_all(&format!("/orgs/{org}/teams/{slug}/repos")).await
    }

    /// Identifiant d'une sous-équipe (nécessaire pour lui donner accès à un nouveau dépôt).
    pub async fn team_id(&self, org: &str, slug: &str) -> Result<u64> {
        safe_name(org, "Équipe")?;
        safe_name(slug, "Sous-équipe")?;
        let r = self.req(reqwest::Method::GET, &format!("/orgs/{org}/teams/{slug}")).send().await?;
        let v: serde_json::Value = check(r).await?.json().await?;
        v["id"].as_u64().ok_or_else(|| Error::GitHub(format!("Sous-équipe « {slug} » introuvable.")))
    }

    /// Donne à une sous-équipe un droit sur un dépôt (`permission` : "pull", "push"…). Il faut être administrateur du dépôt
    /// (c'est le cas de qui vient de le créer).
    pub async fn grant_team(&self, org: &str, slug: &str, owner: &str, repo: &str, permission: &str) -> Result<()> {
        safe_name(org, "Équipe")?;
        safe_name(slug, "Sous-équipe")?;
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        let r = self
            .req(reqwest::Method::PUT, &format!("/orgs/{org}/teams/{slug}/repos/{owner}/{repo}"))
            .json(&serde_json::json!({ "permission": permission }))
            .send()
            .await?;
        check(r).await.map(|_| ())
    }

    /// Droit de base des membres sur tous les dépôts de l'organisation (« read », « write », « admin » ou « none »).
    /// GitHub ne le montre qu'à certains comptes : `None` = inconnu.
    pub async fn org_base_permission(&self, org: &str) -> Result<Option<String>> {
        safe_name(org, "Équipe")?;
        let r = self.req(reqwest::Method::GET, &format!("/orgs/{org}")).send().await?;
        let v: serde_json::Value = check(r).await?.json().await?;
        Ok(v["default_repository_permission"].as_str().map(String::from))
    }

    // ───────────── discussions (« issues » GitHub d'un dépôt privé de l'équipe) ─────────────

    /// Sujets de discussion d'un dépôt, les plus récemment actifs en premier (ouverts et clos, 100 au plus).
    /// `None` : le dépôt n'existe pas encore (aucun sujet).
    pub async fn list_topics(&self, owner: &str, repo: &str) -> Result<Option<Vec<Topic>>> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        let r = self
            .req(reqwest::Method::GET, &format!("/repos/{owner}/{repo}/issues?state=all&sort=updated&direction=desc&per_page=100"))
            .send()
            .await?;
        if r.status().as_u16() == 404 {
            return Ok(None);
        }
        let v: Vec<serde_json::Value> = check(r).await?.json().await?;
        Ok(Some(v.iter().filter(|i| i.get("pull_request").is_none()).filter_map(topic_from).collect()))
    }

    /// Un sujet (pour connaître sa date de dernière activité après une réponse).
    pub async fn get_topic(&self, owner: &str, repo: &str, number: u64) -> Result<Topic> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        let r = self.req(reqwest::Method::GET, &format!("/repos/{owner}/{repo}/issues/{number}")).send().await?;
        let v: serde_json::Value = check(r).await?.json().await?;
        topic_from(&v).ok_or_else(|| Error::GitHub("Réponse GitHub inattendue.".into()))
    }

    /// Réponses d'un sujet, dans l'ordre.
    pub async fn topic_replies(&self, owner: &str, repo: &str, number: u64) -> Result<Vec<Message>> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        let v: Vec<serde_json::Value> = self.get_all(&format!("/repos/{owner}/{repo}/issues/{number}/comments")).await?;
        Ok(v.iter().filter_map(message_from).collect())
    }

    /// Ouvre un sujet. `None` : le dépôt n'existe pas encore.
    pub async fn create_topic(&self, owner: &str, repo: &str, title: &str, body: &str) -> Result<Option<Topic>> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        let r = self
            .req(reqwest::Method::POST, &format!("/repos/{owner}/{repo}/issues"))
            .json(&serde_json::json!({ "title": title, "body": body }))
            .send()
            .await?;
        if r.status().as_u16() == 404 {
            return Ok(None);
        }
        let v: serde_json::Value = check(r).await?.json().await?;
        Ok(topic_from(&v))
    }

    pub async fn reply_topic(&self, owner: &str, repo: &str, number: u64, body: &str) -> Result<Message> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        let r = self
            .req(reqwest::Method::POST, &format!("/repos/{owner}/{repo}/issues/{number}/comments"))
            .json(&serde_json::json!({ "body": body }))
            .send()
            .await?;
        let v: serde_json::Value = check(r).await?.json().await?;
        message_from(&v).ok_or_else(|| Error::GitHub("Réponse GitHub inattendue.".into()))
    }

    /// Clôt (ou rouvre) un sujet.
    pub async fn set_topic_open(&self, owner: &str, repo: &str, number: u64, open: bool) -> Result<Topic> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        let r = self
            .req(reqwest::Method::PATCH, &format!("/repos/{owner}/{repo}/issues/{number}"))
            .json(&serde_json::json!({ "state": if open { "open" } else { "closed" } }))
            .send()
            .await?;
        let v: serde_json::Value = check(r).await?.json().await?;
        topic_from(&v).ok_or_else(|| Error::GitHub("Réponse GitHub inattendue.".into()))
    }

    pub async fn get_repo(&self, owner: &str, repo: &str) -> Result<Repo> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        let r = self.req(reqwest::Method::GET, &format!("/repos/{owner}/{repo}")).send().await?;
        Ok(check(r).await?.json().await?)
    }

    /// La connexion actuelle a-t-elle déjà le droit de supprimer des dépôts ? Lu dans l'en-tête `X-OAuth-Scopes`
    /// que GitHub renvoie avec chaque réponse : ainsi on ne redemande la connexion que si ce droit manque vraiment.
    pub async fn can_delete_repos(&self) -> Result<bool> {
        let r = check(self.req(reqwest::Method::GET, "/user").send().await?).await?;
        let scopes = r.headers().get("x-oauth-scopes").and_then(|v| v.to_str().ok()).map(str::to_string);
        Ok(scopes_allow_delete(scopes.as_deref()))
    }

    /// Supprime définitivement un dépôt sur GitHub (demande le droit « delete_repo »).
    pub async fn delete_repo(&self, owner: &str, repo: &str) -> Result<()> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        // Garde-fou côté moteur (et pas seulement dans l'interface) : seuls les dépôts du compte connecté peuvent être supprimés.
        let me = self.user().await?;
        if !me.login.eq_ignore_ascii_case(owner) {
            return Err(Error::GitHub(format!("Seuls vos propres dépôts peuvent être supprimés depuis Typhive : « {owner}/{repo} » appartient à un autre compte.")));
        }
        let r = self.req(reqwest::Method::DELETE, &format!("/repos/{owner}/{repo}")).send().await?;
        if r.status().as_u16() == 403 {
            return Err(Error::GitHub("GitHub refuse la suppression : autorisez-la d'abord (bouton « Autoriser la suppression ») ou vérifiez que vous êtes propriétaire du dépôt.".into()));
        }
        check(r).await.map(|_| ())
    }

    pub async fn set_visibility(&self, owner: &str, repo: &str, private: bool) -> Result<Repo> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        let r = self
            .req(reqwest::Method::PATCH, &format!("/repos/{owner}/{repo}"))
            .json(&serde_json::json!({ "private": private }))
            .send()
            .await?;
        Ok(check(r).await?.json().await?)
    }

    /// Collaborateurs actifs, puis invitations en attente.
    pub async fn collaborators(&self, owner: &str, repo: &str) -> Result<Vec<Collaborator>> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        let list: Vec<serde_json::Value> = self.get_all(&format!("/repos/{owner}/{repo}/collaborators")).await?;
        let mut out: Vec<Collaborator> = list
            .iter()
            .map(|c| Collaborator {
                login: c["login"].as_str().unwrap_or("").into(),
                avatar_url: c["avatar_url"].as_str().unwrap_or("").into(),
                role: role_from(c["role_name"].as_str(), &c["permissions"]),
                pending: false,
                invitation_id: None,
            })
            .collect();
        // Les invitations en attente sont visibles seulement par les administrateurs.
        // Les invitations ne sont visibles que des administrateurs : une réponse d'erreur n'est pas un échec ici.
        if let Ok(inv) = self.get_all::<serde_json::Value>(&format!("/repos/{owner}/{repo}/invitations")).await {
            out.extend(inv.iter().map(|i| Collaborator {
                login: i["invitee"]["login"].as_str().unwrap_or("").into(),
                avatar_url: i["invitee"]["avatar_url"].as_str().unwrap_or("").into(),
                role: role_from(i["permissions"].as_str(), &serde_json::Value::Null),
                pending: true,
                invitation_id: i["id"].as_u64(),
            }));
        }
        Ok(out)
    }

    /// `role` : "read", "write" ou "admin". Fonctionne aussi pour changer le rôle d'un collaborateur.
    pub async fn invite(&self, owner: &str, repo: &str, username: &str, role: &str) -> Result<bool> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        let username = username.trim().trim_start_matches('@');
        safe_name(username, "Identifiant GitHub")?;
        let permission = match role {
            "read" => "pull",
            "write" => "push",
            "admin" => "admin",
            other => return Err(Error::GitHub(format!("Rôle inconnu : {other}"))),
        };
        let r = self
            .req(reqwest::Method::PUT, &format!("/repos/{owner}/{repo}/collaborators/{username}"))
            .json(&serde_json::json!({ "permission": permission }))
            .send()
            .await?;
        let status = r.status();
        if status.as_u16() == 422 && role != "write" {
            // Dépôt d'un compte personnel : GitHub refuse tout autre rôle que « écriture » par un simple « Validation Failed »,
            // sans autre précision. S'il donne une raison précise (personne déjà invitée…), c'est elle qu'on affiche.
            let body = r.text().await.unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let reason = v["errors"]
                .as_array()
                .and_then(|a| a.first())
                .and_then(|e| e["message"].as_str().map(String::from).or_else(|| e.as_str().map(String::from)))
                .unwrap_or_default();
            if reason.trim().is_empty() {
                return Err(Error::GitHub(PERSONAL_ROLES.into()));
            }
            let detail = v["message"].as_str().unwrap_or("");
            return Err(Error::GitHub(format!("{detail} {reason}").trim().to_string()));
        }
        check(r).await?;
        // 201 = invitation envoyée ; 204 = déjà collaborateur (rôle mis à jour)
        Ok(status.as_u16() == 201)
    }

    pub async fn remove_collaborator(&self, owner: &str, repo: &str, username: &str) -> Result<()> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        safe_name(username, "Identifiant GitHub")?;
        let r = self
            .req(reqwest::Method::DELETE, &format!("/repos/{owner}/{repo}/collaborators/{username}"))
            .send()
            .await?;
        check(r).await?;
        Ok(())
    }

    /// Invitations à collaborer reçues par l'utilisateur connecté.
    pub async fn received_invitations(&self) -> Result<Vec<ReceivedInvitation>> {
        let v: Vec<serde_json::Value> = self.get_all("/user/repository_invitations").await?;
        Ok(v.iter()
            .filter_map(|i| {
                Some(ReceivedInvitation {
                    id: i["id"].as_u64()?,
                    repo: i["repository"]["full_name"].as_str()?.to_string(),
                    html_url: i["repository"]["html_url"].as_str().unwrap_or_default().to_string(),
                    clone_url: i["repository"]["clone_url"].as_str().unwrap_or_default().to_string(),
                    inviter: i["inviter"]["login"].as_str().unwrap_or("?").to_string(),
                    inviter_avatar: i["inviter"]["avatar_url"].as_str().unwrap_or_default().to_string(),
                    role: role_from(i["permissions"].as_str(), &serde_json::Value::Null),
                    created_at: i["created_at"].as_str().unwrap_or_default().to_string(),
                })
            })
            .collect())
    }

    pub async fn accept_invitation(&self, id: u64) -> Result<()> {
        let r = self.req(reqwest::Method::PATCH, &format!("/user/repository_invitations/{id}")).send().await?;
        check(r).await?;
        Ok(())
    }

    pub async fn decline_invitation(&self, id: u64) -> Result<()> {
        let r = self.req(reqwest::Method::DELETE, &format!("/user/repository_invitations/{id}")).send().await?;
        check(r).await?;
        Ok(())
    }

    pub async fn cancel_invitation(&self, owner: &str, repo: &str, id: u64) -> Result<()> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        let r = self.req(reqwest::Method::DELETE, &format!("/repos/{owner}/{repo}/invitations/{id}")).send().await?;
        check(r).await?;
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ReceivedInvitation {
    pub id: u64,
    /// « proprietaire/depot »
    pub repo: String,
    pub html_url: String,
    pub clone_url: String,
    pub inviter: String,
    pub inviter_avatar: String,
    pub role: String,
    pub created_at: String,
}

fn role_from(name: Option<&str>, perms: &serde_json::Value) -> String {
    match name {
        Some("admin") => "admin".into(),
        Some("write") | Some("push") | Some("maintain") => "write".into(),
        Some("read") | Some("pull") | Some("triage") => "read".into(),
        _ => {
            if perms["admin"].as_bool() == Some(true) {
                "admin".into()
            } else if perms["push"].as_bool() == Some(true) {
                "write".into()
            } else {
                "read".into()
            }
        }
    }
}

// ───────────── Connexion par code (device flow) ─────────────
// Pas de secret embarqué dans l'application : seul le `client_id` (public) d'une « OAuth App »
// avec le « Device Flow » activé est nécessaire.

pub async fn device_start(client_id: &str, web: &str, delete_access: bool) -> Result<DeviceCode> {
    if client_id.trim().is_empty() {
        return Err(Error::GitHub("Aucun Client ID GitHub configuré (voir Réglages).".into()));
    }
    let r = client()
        .post(format!("{web}/login/device/code"))
        .header("Accept", "application/json")
        .form(&[("client_id", client_id), ("scope", if delete_access { "repo delete_repo read:org read:user user:email" } else { "repo read:org read:user user:email" })])
        .send()
        .await?;
    let v: serde_json::Value = check(r).await?.json().await?;
    if let Some(e) = v["error"].as_str() {
        let hint = match e {
            "device_flow_disabled" => " : activez « Device Flow » dans les réglages de votre OAuth App.",
            "incorrect_client_credentials" => " : Client ID incorrect.",
            _ => "",
        };
        return Err(Error::GitHub(format!("{e}{hint}")));
    }
    Ok(serde_json::from_value(v)?)
}

pub async fn device_poll(client_id: &str, device_code: &str, web: &str) -> Result<PollResult> {
    let r = client()
        .post(format!("{web}/login/oauth/access_token"))
        .header("Accept", "application/json")
        .form(&[
            ("client_id", client_id),
            ("device_code", device_code),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ])
        .send()
        .await?;
    let v: serde_json::Value = check(r).await?.json().await?;
    if let Some((token, renewal)) = read_grant(&v, client_id, chrono::Utc::now().timestamp()) {
        return Ok(PollResult::Done { token, renewal });
    }
    Ok(match v["error"].as_str() {
        Some("authorization_pending") => PollResult::Pending,
        Some("slow_down") => PollResult::SlowDown,
        Some("expired_token") => PollResult::Expired,
        Some("access_denied") => PollResult::Denied,
        Some(other) => return Err(Error::GitHub(format!("Connexion refusée : {other}"))),
        None => return Err(Error::GitHub("Réponse GitHub inattendue".into())),
    })
}

/// Erreur qui a toutes les chances de passer toute seule : réseau, délai dépassé, panne de GitHub (5xx), limite temporaire.
pub fn is_transient(e: &Error) -> bool {
    match e {
        Error::Http(_) => true,
        Error::GitHub(m) => m.starts_with("HTTP 5") || m.starts_with("HTTP 429") || m.contains("limite atteinte"),
        _ => false,
    }
}

/// Attend que l'utilisateur ait saisi le code sur github.com. S'arrête si `cancel` passe à vrai.
pub async fn device_wait(
    client_id: &str,
    dc: &DeviceCode,
    web: &str,
    cancel: Arc<AtomicBool>,
) -> Result<PollResult> {
    let mut interval = dc.interval.max(1);
    let deadline = std::time::Instant::now() + Duration::from_secs(dc.expires_in);
    loop {
        tokio::time::sleep(Duration::from_secs(interval)).await;
        if cancel.load(Ordering::Relaxed) {
            return Ok(PollResult::Denied);
        }
        if std::time::Instant::now() > deadline {
            return Ok(PollResult::Expired);
        }
        match device_poll(client_id, &dc.device_code, web).await {
            Ok(PollResult::Pending) => {}
            Ok(PollResult::SlowDown) => interval += 5,
            Ok(other) => return Ok(other),
            // Coupure de réseau ou panne passagère de GitHub pendant l'attente : on réessaie jusqu'à l'échéance du code
            // (l'utilisateur est peut-être en train de saisir le code sur son téléphone).
            Err(e) if is_transient(&e) => {}
            Err(e) => return Err(e),
        }
    }
}

// ───────────── Version de Typst ─────────────

fn parse_ver(v: &str) -> Vec<u64> {
    v.trim_start_matches('v').split('.').filter_map(|p| p.parse().ok()).collect()
}

pub async fn check_typst_update(api: &str) -> Result<TypstUpdate> {
    let r = client()
        .get(format!("{api}/repos/typst/typst/releases/latest"))
        .header("Accept", "application/vnd.github+json")
        .send()
        .await?;
    let v: serde_json::Value = check(r).await?.json().await?;
    let latest = v["tag_name"].as_str().unwrap_or("").trim_start_matches('v').to_string();
    Ok(TypstUpdate {
        update_available: !latest.is_empty() && parse_ver(&latest) > parse_ver(crate::TYPST_VERSION),
        current: crate::TYPST_VERSION.into(),
        url: v["html_url"].as_str().unwrap_or("https://github.com/typst/typst/releases").into(),
        latest,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_ordering() {
        assert!(parse_ver("v0.15.10") > parse_ver("0.15.2"));
        assert!(parse_ver("0.16.0") > parse_ver("0.15.9"));
        assert!(parse_ver("0.15.1") == parse_ver("v0.15.1"));
    }

    #[test]
    fn names_are_validated_before_building_urls() {
        assert!(safe_name("camroux", "x").is_ok());
        assert!(safe_name("mon-depot_1.2", "x").is_ok());
        assert!(safe_name("a/b", "x").is_err());
        assert!(safe_name("../etc", "x").is_err());
        assert!(safe_name("a?b=1", "x").is_err());
        assert!(safe_name("", "x").is_err());
    }

    #[test]
    fn noreply_email() {
        let u = GhUser { login: "cam".into(), id: 42, name: None, email: None, avatar_url: "".into() };
        assert_eq!(u.noreply_email(), "42+cam@users.noreply.github.com");
        assert_eq!(u.display_name(), "cam");
    }
}
