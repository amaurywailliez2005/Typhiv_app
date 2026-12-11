//! Outils de l'administrateur d'une équipe (organisation GitHub) : inviter et retirer des membres, créer, renommer,
//! déplacer et supprimer des sous-équipes, leur confier des projets, et renommer un projet sur GitHub.
//! GitHub vérifie lui-même les droits à chaque demande ; il faut en plus l'autorisation « admin:org », demandée une
//! seule fois (voir `scopes_allow_org_admin`).
use reqwest::Method;
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::github::{check, safe_name, GhTeam, GitHub, Repo};
use crate::team::{ensure_space, space_repo};

/// Un changement demandé par l'administrateur. `sub` = identifiant GitHub d'une sous-équipe.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OrgOp {
    /// Inviter quelqu'un (identifiant GitHub ou adresse e-mail), ou changer le rôle d'un membre.
    SetMember { who: String, admin: bool },
    RemoveMember { login: String },
    CancelInvitation { id: u64 },
    CreateTeam { name: String, description: String, parent: Option<String>, secret: bool },
    EditTeam { sub: String, name: String, description: String },
    /// `parent` absent : la sous-équipe revient au premier niveau.
    MoveTeam { sub: String, parent: Option<String> },
    DeleteTeam { sub: String },
    AddToTeam { sub: String, login: String },
    RemoveFromTeam { sub: String, login: String },
    /// Confier un projet (« proprietaire/depot ») à une sous-équipe ; `write` faux : lecture seule.
    GiveProject { sub: String, repo: String, write: bool },
    TakeProject { sub: String, repo: String },
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct OrgDone {
    /// Une invitation est partie : la personne doit encore l'accepter.
    pub pending: bool,
    /// Sous-équipe créée ou renommée : son (nouvel) identifiant.
    pub sub: Option<String>,
}

/// Invitation envoyée et pas encore acceptée.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PendingMember {
    pub id: u64,
    /// Identifiant GitHub, ou adresse e-mail quand l'invitation est partie par e-mail.
    pub name: String,
}

/// Droits d'un jeton (en-tête `X-OAuth-Scopes`) → peut-il gérer une organisation ? Sans cet en-tête, GitHub décidera.
pub fn scopes_allow_org_admin(header: Option<&str>) -> bool {
    header.is_none_or(|h| h.split(',').any(|s| s.trim() == "admin:org"))
}

fn org_name(org: &str) -> Result<()> {
    safe_name(org, "Équipe")
}
fn sub_name(sub: &str) -> Result<()> {
    safe_name(sub, "Sous-équipe")
}
fn person(login: &str) -> Result<&str> {
    let l = login.trim().trim_start_matches('@');
    safe_name(l, "Identifiant GitHub")?;
    Ok(l)
}
fn split_repo(full: &str) -> Result<(&str, &str)> {
    let (owner, name) = full.split_once('/').ok_or_else(|| Error::GitHub(format!("Nom de dépôt invalide : « {full} »")))?;
    safe_name(owner, "Propriétaire")?;
    safe_name(name, "Dépôt")?;
    Ok((owner, name))
}
fn team_title(name: &str) -> Result<&str> {
    let n = name.trim();
    if n.is_empty() || n.chars().count() > 100 || n.chars().any(char::is_control) {
        return Err(Error::msg("Donnez un nom à la sous-équipe (100 caractères au plus)."));
    }
    Ok(n)
}

impl GitHub {
    /// La connexion actuelle a-t-elle déjà l'autorisation de gérer une équipe ?
    pub async fn can_manage_orgs(&self) -> Result<bool> {
        Ok(scopes_allow_org_admin(self.scopes().await?.as_deref()))
    }

    async fn send(&self, m: Method, path: &str, body: Option<serde_json::Value>) -> Result<reqwest::Response> {
        let mut r = self.req(m, path);
        if let Some(b) = body {
            r = r.json(&b);
        }
        let r = r.send().await?;
        match r.status().as_u16() {
            403 => {
                let v: serde_json::Value = r.json().await.unwrap_or_default();
                let why = v["message"].as_str().unwrap_or("");
                Err(Error::GitHub(format!("GitHub refuse ce changement : il faut être administrateur de l'équipe, et avoir autorisé Typhive à la gérer. {why}").trim().to_string()))
            }
            404 => Err(Error::GitHub("GitHub ne trouve pas cette personne, cette sous-équipe ou ce projet (ou vous n'avez pas le droit de le gérer).".into())),
            _ => check(r).await,
        }
    }

    /// Administrateurs d'une organisation, et invitations en attente (visibles seulement par eux).
    pub async fn org_admins(&self, org: &str) -> Result<Vec<String>> {
        org_name(org)?;
        let v: Vec<serde_json::Value> = self.get_all(&format!("/orgs/{org}/members?role=admin")).await?;
        Ok(v.iter().filter_map(|p| p["login"].as_str().map(String::from)).collect())
    }

    pub async fn org_invitations(&self, org: &str) -> Result<Vec<PendingMember>> {
        org_name(org)?;
        let v: Vec<serde_json::Value> = self.get_all(&format!("/orgs/{org}/invitations")).await?;
        Ok(v.iter()
            .filter_map(|i| Some(PendingMember { id: i["id"].as_u64()?, name: i["login"].as_str().or_else(|| i["email"].as_str())?.to_string() }))
            .collect())
    }

    /// Renomme un dépôt. `None` : il n'existe pas (ou n'est pas visible). L'ancienne adresse continue de marcher (GitHub
    /// redirige) tant qu'aucun nouveau dépôt ne reprend l'ancien nom.
    pub async fn rename_repo(&self, owner: &str, repo: &str, name: &str) -> Result<Option<Repo>> {
        safe_name(owner, "Propriétaire")?;
        safe_name(repo, "Dépôt")?;
        safe_name(name, "Nom de dépôt")?;
        let r = self.req(Method::PATCH, &format!("/repos/{owner}/{repo}")).json(&serde_json::json!({ "name": name })).send().await?;
        match r.status().as_u16() {
            404 => Ok(None),
            403 => Err(Error::GitHub(format!("GitHub refuse de renommer « {owner}/{repo} » : il faut être administrateur de ce projet."))),
            422 => Err(Error::GitHub(format!("GitHub refuse le nom « {name} » : un autre projet le porte sûrement déjà."))),
            _ => Ok(Some(check(r).await?.json().await?)),
        }
    }

    async fn team_info(&self, org: &str, sub: &str) -> Result<GhTeam> {
        sub_name(sub)?;
        Ok(self.send(Method::GET, &format!("/orgs/{org}/teams/{sub}"), None).await?.json().await?)
    }

    async fn patch_team(&self, org: &str, sub: &str, body: serde_json::Value) -> Result<GhTeam> {
        sub_name(sub)?;
        Ok(self.send(Method::PATCH, &format!("/orgs/{org}/teams/{sub}"), Some(body)).await?.json().await?)
    }

    /// Applique un changement. `inside` = sous-équipes contenues dans celle qu'on supprime (GitHub les supprime aussi).
    pub async fn org_admin(&self, org: &str, op: &OrgOp, inside: &[String], now: chrono::DateTime<chrono::Utc>) -> Result<OrgDone> {
        org_name(org)?;
        let mut done = OrgDone::default();
        match op {
            OrgOp::SetMember { who, admin } => {
                let who = who.trim();
                if !who.starts_with('@') && who.contains('@') {
                    if who.contains(char::is_whitespace) || who.len() > 254 || !who.rsplit('@').next().unwrap_or("").contains('.') {
                        return Err(Error::msg("Cette adresse e-mail n'est pas valable."));
                    }
                    let body = serde_json::json!({ "email": who, "role": if *admin { "admin" } else { "direct_member" } });
                    self.send(Method::POST, &format!("/orgs/{org}/invitations"), Some(body)).await?;
                    done.pending = true;
                } else {
                    let body = serde_json::json!({ "role": if *admin { "admin" } else { "member" } });
                    done.pending = self.put_membership(&format!("/orgs/{org}/memberships/{}", person(who)?), body).await?;
                }
            }
            OrgOp::RemoveMember { login } => {
                self.send(Method::DELETE, &format!("/orgs/{org}/memberships/{}", person(login)?), None).await?;
            }
            OrgOp::CancelInvitation { id } => {
                self.send(Method::DELETE, &format!("/orgs/{org}/invitations/{id}"), None).await?;
            }
            OrgOp::CreateTeam { name, description, parent, secret } => {
                let mut body = serde_json::json!({
                    "name": team_title(name)?, "description": description.trim(),
                    // Une sous-équipe contenue dans une autre ne peut pas être secrète (règle de GitHub).
                    "privacy": if *secret && parent.is_none() { "secret" } else { "closed" },
                });
                if let Some(p) = parent {
                    body["parent_team_id"] = serde_json::json!(self.team_info(org, p).await?.id);
                }
                let t: GhTeam = self.send(Method::POST, &format!("/orgs/{org}/teams"), Some(body)).await?.json().await?;
                self.own_space(org, &t.slug).await;
                done.sub = Some(t.slug);
            }
            OrgOp::EditTeam { sub, name, description } => {
                let name = team_title(name)?;
                let before = self.team_info(org, sub).await?;
                let after = self.patch_team(org, sub, serde_json::json!({ "name": name, "description": description.trim() })).await?;
                if after.slug != *sub {
                    // Les rappels et les discussions sont dans un dépôt qui porte l'identifiant de la sous-équipe : il suit.
                    match self.rename_repo(org, &space_repo(Some(sub)), &space_repo(Some(&after.slug))).await {
                        Ok(Some(_)) => {}
                        Ok(None) => self.own_space(org, &after.slug).await, // ni rappel ni discussion pour le moment
                        Err(e) => {
                            let back = serde_json::json!({ "name": before.name, "description": before.description.unwrap_or_default() });
                            self.patch_team(org, &after.slug, back).await?;
                            return Err(Error::GitHub(format!("La sous-équipe garde son nom : ses rappels et discussions n'ont pas pu suivre. {e}")));
                        }
                    }
                }
                done.sub = Some(after.slug);
            }
            OrgOp::MoveTeam { sub, parent } => {
                let body = match parent {
                    Some(p) if p == sub || inside.contains(p) => return Err(Error::msg("Une sous-équipe ne peut pas être placée dans elle-même.")),
                    Some(p) => serde_json::json!({ "parent_team_id": self.team_info(org, p).await?.id, "privacy": "closed" }),
                    None => serde_json::json!({ "parent_team_id": null }),
                };
                done.sub = Some(self.patch_team(org, sub, body).await?.slug);
            }
            OrgOp::DeleteTeam { sub } => {
                sub_name(sub)?;
                self.send(Method::DELETE, &format!("/orgs/{org}/teams/{sub}"), None).await?;
                // Rien n'est effacé : les rappels et discussions sont mis de côté, et une future sous-équipe du même nom
                // repart de zéro au lieu de les retrouver. Sans importance si cela échoue.
                let day = now.format("%Y%m%d%H%M");
                for s in std::iter::once(sub).chain(inside) {
                    let _ = self.rename_repo(org, &space_repo(Some(s)), &space_repo(Some(&format!("ancien-{day}-{s}")))).await;
                }
            }
            OrgOp::AddToTeam { sub, login } => {
                sub_name(sub)?;
                let path = format!("/orgs/{org}/teams/{sub}/memberships/{}", person(login)?);
                done.pending = self.put_membership(&path, serde_json::json!({ "role": "member" })).await?;
            }
            OrgOp::RemoveFromTeam { sub, login } => {
                sub_name(sub)?;
                self.send(Method::DELETE, &format!("/orgs/{org}/teams/{sub}/memberships/{}", person(login)?), None).await?;
            }
            OrgOp::GiveProject { sub, repo, write } => {
                sub_name(sub)?;
                let (owner, name) = split_repo(repo)?;
                let body = serde_json::json!({ "permission": if *write { "push" } else { "pull" } });
                self.send(Method::PUT, &format!("/orgs/{org}/teams/{sub}/repos/{owner}/{name}"), Some(body)).await?;
            }
            OrgOp::TakeProject { sub, repo } => {
                sub_name(sub)?;
                let (owner, name) = split_repo(repo)?;
                self.send(Method::DELETE, &format!("/orgs/{org}/teams/{sub}/repos/{owner}/{name}"), None).await?;
            }
        }
        Ok(done)
    }

    /// Après un renommage, GitHub redirige l'ancien nom d'un dépôt vers le nouveau. Une sous-équipe qui reprend un nom déjà
    /// porté verrait donc les rappels d'une autre : on lui crée tout de suite son propre dépôt, ce qui coupe la redirection.
    async fn own_space(&self, org: &str, slug: &str) {
        let name = space_repo(Some(slug));
        if self.get_repo(org, &name).await.is_ok_and(|r| !r.name.eq_ignore_ascii_case(&name)) {
            let _ = ensure_space(self, org, Some(slug)).await;
        }
    }

    /// `true` : la personne doit encore accepter l'invitation.
    async fn put_membership(&self, path: &str, body: serde_json::Value) -> Result<bool> {
        let v: serde_json::Value = self.send(Method::PUT, path, Some(body)).await?.json().await?;
        Ok(v["state"].as_str() == Some("pending"))
    }
}
