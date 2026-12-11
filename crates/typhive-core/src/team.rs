//! Espace « Équipe » : une équipe Typhive est une organisation GitHub (gratuite). On y retrouve tous les projets de
//! l'équipe, et des rappels internes (« rendre le chapitre 2 vendredi ») que seuls les membres voient.
//!
//! Les rappels sont rangés dans un fichier `rappels.json` d'un petit dépôt privé de l'équipe, `typhive-equipe`, créé
//! automatiquement au premier rappel. Une copie est gardée sur l'ordinateur : hors ligne, on les voit toujours.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::org_admin::PendingMember;
use crate::github::{GhTeam, GitHub, Message, Org, Person, PutOutcome, Repo, Topic};

/// Dépôt technique de l'équipe qui contient les rappels (jamais montré comme un projet).
pub const TEAM_REPO: &str = "typhive-equipe";
pub const REMINDERS_FILE: &str = "rappels.json";
/// Longueur maximale d'un rappel (en caractères).
pub const MAX_TEXT: usize = 500;
/// Nombre maximal de rappels non faits dans une équipe (garde-fou contre un fichier démesuré).
pub const MAX_OPEN: usize = 300;
/// Les rappels faits disparaissent tout seuls après ce nombre de jours.
pub const KEEP_DONE_DAYS: i64 = 90;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Reminder {
    pub id: String,
    pub text: String,
    /// Échéance « AAAA-MM-JJ », facultative.
    #[serde(default)]
    pub due: Option<String>,
    /// Projet de l'équipe concerné (nom du dépôt), facultatif.
    #[serde(default)]
    pub project: Option<String>,
    /// Identifiant GitHub de la personne qui l'a écrit.
    #[serde(default)]
    pub author: String,
    /// Date de création (ISO 8601).
    #[serde(default)]
    pub created: String,
    #[serde(default)]
    pub done_by: Option<String>,
    #[serde(default)]
    pub done_at: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct RemindersFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    reminders: Vec<Reminder>,
}

/// Changement demandé sur les rappels. Il est ré-appliqué sur la dernière version du fichier si quelqu'un d'autre
/// l'a modifié en même temps : deux personnes qui ajoutent chacune un rappel gardent toutes les deux le leur.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ReminderOp {
    Add {
        text: String,
        #[serde(default)]
        due: Option<String>,
        #[serde(default)]
        project: Option<String>,
    },
    SetDone {
        id: String,
        done: bool,
    },
    Delete {
        id: String,
    },
}

/// Lit le fichier des rappels. Vide = aucun rappel ; illisible = erreur (on n'écrira alors jamais par-dessus).
pub fn parse_reminders(text: &str) -> Result<Vec<Reminder>> {
    if text.trim().is_empty() {
        return Ok(vec![]);
    }
    let f: RemindersFile = serde_json::from_str(text).map_err(|_| {
        Error::msg(format!("Le fichier des rappels de l'équipe ({TEAM_REPO}/{REMINDERS_FILE}) est abîmé : il n'a pas été modifié. Corrigez-le ou supprimez-le sur GitHub."))
    })?;
    Ok(f.reminders)
}

pub fn render_reminders(list: &[Reminder]) -> String {
    let f = RemindersFile { version: 1, reminders: list.to_vec() };
    serde_json::to_string_pretty(&f).unwrap_or_default() + "\n"
}

fn valid_due(d: &str) -> bool {
    d.len() == 10 && NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok()
}

fn valid_project(p: &str) -> bool {
    !p.is_empty() && p.len() <= 100 && p.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// Ordre d'affichage : d'abord les rappels à faire (échéance la plus proche en premier, sans échéance à la fin),
/// puis ceux qui sont faits (le plus récent en premier).
pub fn sort_reminders(list: &mut [Reminder]) {
    list.sort_by(|a, b| {
        let (da, db) = (a.done_by.is_some(), b.done_by.is_some());
        da.cmp(&db).then_with(|| {
            if da {
                b.done_at.cmp(&a.done_at)
            } else {
                let key = |r: &Reminder| (r.due.is_none(), r.due.clone().unwrap_or_default(), r.created.clone());
                key(a).cmp(&key(b))
            }
        })
    });
}

/// Applique un changement sur la liste. `who` = la personne connectée, `now` = l'heure actuelle, `new_id` = identifiant
/// du rappel ajouté. Un rappel introuvable (déjà supprimé par un collègue) : rien ne change, sans erreur.
pub fn apply(mut list: Vec<Reminder>, op: &ReminderOp, who: &str, now: DateTime<Utc>, new_id: &str) -> Result<Vec<Reminder>> {
    let stamp = now.to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    match op {
        ReminderOp::Add { text, due, project } => {
            let text = text.trim();
            if text.is_empty() {
                return Err(Error::msg("Le rappel est vide."));
            }
            if text.chars().count() > MAX_TEXT {
                return Err(Error::msg(format!("Rappel trop long ({MAX_TEXT} caractères au plus).")));
            }
            let due = due.as_deref().map(str::trim).filter(|d| !d.is_empty());
            if let Some(d) = due {
                if !valid_due(d) {
                    return Err(Error::msg(format!("Date invalide : « {d} » (attendu : AAAA-MM-JJ).")));
                }
            }
            let project = project.as_deref().map(str::trim).filter(|p| !p.is_empty());
            if let Some(p) = project {
                if !valid_project(p) {
                    return Err(Error::msg(format!("Projet invalide : « {p} ».")));
                }
            }
            if list.iter().filter(|r| r.done_by.is_none()).count() >= MAX_OPEN {
                return Err(Error::msg(format!("Déjà {MAX_OPEN} rappels à faire dans cette équipe : cochez ou supprimez-en avant d'en ajouter.")));
            }
            list.push(Reminder {
                id: new_id.to_string(),
                text: text.to_string(),
                due: due.map(String::from),
                project: project.map(String::from),
                author: who.to_string(),
                created: stamp,
                done_by: None,
                done_at: None,
            });
        }
        ReminderOp::SetDone { id, done } => {
            if let Some(r) = list.iter_mut().find(|r| &r.id == id) {
                if *done {
                    if r.done_by.is_none() {
                        r.done_by = Some(who.to_string());
                        r.done_at = Some(stamp);
                    }
                } else {
                    r.done_by = None;
                    r.done_at = None;
                }
            }
        }
        ReminderOp::Delete { id } => list.retain(|r| &r.id != id),
    }
    // Les rappels faits depuis longtemps disparaissent.
    let limit = now - chrono::Duration::days(KEEP_DONE_DAYS);
    list.retain(|r| match r.done_at.as_deref().map(DateTime::parse_from_rfc3339) {
        Some(Ok(at)) => at.with_timezone(&Utc) >= limit,
        _ => true,
    });
    sort_reminders(&mut list);
    Ok(list)
}

/// Message de la version enregistrée sur GitHub pour un changement.
pub fn commit_message(op: &ReminderOp) -> String {
    match op {
        ReminderOp::Add { text, .. } => {
            let short: String = text.trim().chars().take(60).collect();
            format!("Rappel ajouté : {short}")
        }
        ReminderOp::SetDone { done: true, .. } => "Rappel fait".into(),
        ReminderOp::SetDone { done: false, .. } => "Rappel rouvert".into(),
        ReminderOp::Delete { .. } => "Rappel supprimé".into(),
    }
}

/// Identifiant d'un nouveau rappel : unique en pratique (personne + instant à la milliseconde près).
pub fn new_id(who: &str, now: DateTime<Utc>) -> String {
    format!("{}-{:x}", who.to_lowercase(), now.timestamp_millis())
}

// ───────────────────────── projets de l'équipe ─────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TeamRepo {
    pub name: String,
    pub full_name: String,
    pub private: bool,
    pub html_url: String,
    pub clone_url: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub pushed_at: Option<String>,
    /// La personne connectée peut-elle envoyer des versions (sinon : lecture seule) ?
    #[serde(default)]
    pub can_write: bool,
    /// Est-elle administratrice du projet (elle peut alors le renommer ou le confier à une sous-équipe) ?
    #[serde(default)]
    pub can_admin: bool,
    /// Copie déjà présente sur cet ordinateur (calculée à chaque affichage, jamais lue dans le cache).
    #[serde(default)]
    pub local_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Team {
    pub login: String,
    #[serde(default)]
    pub avatar_url: String,
    #[serde(default)]
    pub repos: Vec<TeamRepo>,
    #[serde(default)]
    pub reminders: Vec<Reminder>,
    /// Les rappels n'ont pas pu être lus (le reste de l'équipe s'affiche quand même).
    #[serde(default)]
    pub reminders_error: Option<String>,
    /// Sujets de discussion de toute l'équipe.
    #[serde(default)]
    pub topics: Vec<Topic>,
    #[serde(default)]
    pub topics_error: Option<String>,
    /// Toutes les sous-équipes que GitHub montre à la personne connectée, y compris celles où elle ne peut pas entrer
    /// (voir `SubTeam::access`).
    #[serde(default)]
    pub subteams: Vec<SubTeam>,
    /// La liste ci-dessus est-elle complète ? `false` : GitHub n'a donné que les sous-équipes de la personne.
    #[serde(default)]
    pub all_subteams: bool,
    /// La personne connectée est-elle propriétaire de l'organisation (elle peut alors tout voir) ?
    #[serde(default)]
    pub owner: bool,
    /// Tous les membres voient-ils tous les projets (réglage « Base permissions » autre que « No permission ») ?
    /// `None` : GitHub ne le dit pas à ce compte.
    #[serde(default)]
    pub everyone_sees_all: Option<bool>,
}

/// Pourquoi (ou si) la personne connectée peut entrer dans une sous-équipe.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum Access {
    /// Elle en est membre.
    #[default]
    Member,
    /// Elle est membre d'une sous-équipe contenue dans celle-ci : GitHub lui donne les mêmes accès.
    Inherited,
    /// Elle n'en est pas membre, mais elle est propriétaire de l'organisation.
    Owner,
    /// Elle voit que la sous-équipe existe, sans pouvoir y entrer.
    None,
}

impl Access {
    /// La sous-équipe la concerne : contenu lu à chaque vérification, rappels et messages annoncés.
    pub fn involved(self) -> bool {
        matches!(self, Access::Member | Access::Inherited)
    }
}

/// Sous-équipe (« team » GitHub) : ses projets, ses rappels et ses discussions, rangés dans son propre dépôt privé
/// `typhive-equipe-<nom>`, auquel seule la sous-équipe a accès.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SubTeam {
    pub slug: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    /// Nom de la sous-équipe qui la contient, s'il y en a une.
    #[serde(default)]
    pub parent: Option<String>,
    /// Identifiant GitHub de cette sous-équipe contenante (pour dessiner l'arbre).
    #[serde(default)]
    pub parent_slug: Option<String>,
    #[serde(default)]
    pub access: Access,
    /// Sous-équipe secrète : seuls ses membres et les propriétaires savent qu'elle existe.
    #[serde(default)]
    pub secret: bool,
    /// Page de la sous-équipe sur GitHub (pour demander à la rejoindre).
    #[serde(default)]
    pub html_url: Option<String>,
    /// Projets de la sous-équipe (« proprietaire/depot »).
    #[serde(default)]
    pub repos: Vec<String>,
    #[serde(default)]
    pub reminders: Vec<Reminder>,
    #[serde(default)]
    pub reminders_error: Option<String>,
    #[serde(default)]
    pub topics: Vec<Topic>,
    #[serde(default)]
    pub topics_error: Option<String>,
}

/// Dépôt technique d'un espace : toute l'équipe (`None`) ou une sous-équipe.
pub fn space_repo(sub: Option<&str>) -> String {
    match sub {
        None => TEAM_REPO.to_string(),
        Some(slug) => {
            let mut s = format!("{TEAM_REPO}-{slug}");
            s.truncate(100);
            s.trim_end_matches(['-', '.']).to_string()
        }
    }
}

/// Dépôt technique de Typhive (rappels, discussions) : jamais présenté comme un projet.
pub fn is_space_repo(name: &str) -> bool {
    let n = name.to_lowercase();
    n == TEAM_REPO || n.starts_with(&format!("{TEAM_REPO}-"))
}

fn team_repo(r: &Repo) -> TeamRepo {
    TeamRepo {
        name: r.name.clone(),
        full_name: r.full_name.clone(),
        private: r.private,
        html_url: r.html_url.clone(),
        clone_url: r.clone_url.clone(),
        description: r.description.clone().filter(|d| !d.trim().is_empty()),
        pushed_at: r.pushed_at.clone(),
        can_write: r.can_write().unwrap_or(false),
        can_admin: r.permissions.as_ref().is_some_and(|p| p.admin),
        local_path: None,
    }
}

fn empty_team(login: &str, avatar: &str) -> Team {
    Team {
        login: login.to_string(),
        avatar_url: avatar.to_string(),
        repos: vec![],
        reminders: vec![],
        reminders_error: None,
        topics: vec![],
        topics_error: None,
        subteams: vec![],
        all_subteams: false,
        owner: false,
        everyone_sees_all: None,
    }
}

/// Regroupe par équipe : organisations connues + propriétaires (organisations) des dépôts accessibles comme membre.
/// Le dépôt technique des rappels n'est jamais présenté comme un projet. Projets les plus récents en premier.
pub fn group_teams(orgs: &[Org], repos: &[Repo]) -> Vec<Team> {
    let mut teams: Vec<Team> = vec![];
    let find = |teams: &mut Vec<Team>, login: &str, avatar: &str| -> usize {
        if let Some(i) = teams.iter().position(|t| t.login.eq_ignore_ascii_case(login)) {
            return i;
        }
        teams.push(empty_team(login, avatar));
        teams.len() - 1
    };
    for o in orgs {
        find(&mut teams, &o.login, &o.avatar_url);
    }
    for r in repos {
        let Some(owner) = r.owner.as_ref().filter(|o| o.kind == "Organization") else { continue };
        let i = find(&mut teams, &owner.login, "");
        if is_space_repo(&r.name) {
            continue;
        }
        if !teams[i].repos.iter().any(|x| x.full_name == r.full_name) {
            teams[i].repos.push(team_repo(r));
        }
    }
    for t in &mut teams {
        t.repos.sort_by(|a, b| b.pushed_at.cmp(&a.pushed_at).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    }
    teams.sort_by_key(|t| t.login.to_lowercase());
    teams
}

/// Fabrique une sous-équipe (encore vide) à partir de la description GitHub.
pub fn subteam_from(t: &GhTeam, access: Access) -> SubTeam {
    SubTeam {
        slug: t.slug.clone(),
        name: t.name.clone(),
        description: t.description.clone().filter(|d| !d.trim().is_empty()),
        parent: t.parent.as_ref().map(|p| if p.name.trim().is_empty() { p.slug.clone() } else { p.name.clone() }),
        parent_slug: t.parent.as_ref().map(|p| p.slug.clone()),
        access,
        secret: t.privacy.as_deref() == Some("secret"),
        html_url: t.html_url.clone().filter(|u| u.starts_with("https://")),
        repos: vec![],
        reminders: vec![],
        reminders_error: None,
        topics: vec![],
        topics_error: None,
    }
}

/// Sous-équipes d'une organisation, rangées comme un arbre lu de haut en bas : chaque sous-équipe juste après celle qui
/// la contient, par ordre alphabétique à chaque niveau. `visible` = toutes celles que GitHub montre, `mine` = celles dont
/// la personne est membre (une sous-équipe peut n'être que dans l'une des deux listes).
pub fn build_subteams(visible: &[GhTeam], mine: &[GhTeam], owner: bool) -> Vec<SubTeam> {
    let mut all: Vec<&GhTeam> = vec![];
    for t in visible.iter().chain(mine) {
        if !all.iter().any(|x| x.slug == t.slug) {
            all.push(t);
        }
    }
    let parent_of = |slug: &str| all.iter().find(|t| t.slug == slug).and_then(|t| t.parent.as_ref()).map(|p| p.slug.clone());
    // Les accès remontent : membre d'une sous-équipe = mêmes accès que la sous-équipe qui la contient, et ainsi de suite.
    let mut inherited: Vec<String> = vec![];
    for m in mine {
        let mut up = parent_of(&m.slug);
        for _ in 0..all.len() {
            let Some(p) = up else { break };
            up = parent_of(&p);
            inherited.push(p);
        }
    }
    let access = |t: &GhTeam| {
        if mine.iter().any(|m| m.slug == t.slug) {
            Access::Member
        } else if inherited.contains(&t.slug) {
            Access::Inherited
        } else if owner {
            Access::Owner
        } else {
            Access::None
        }
    };
    all.sort_by_key(|t| t.name.to_lowercase());
    let mut out: Vec<SubTeam> = vec![];
    // Parcours en profondeur ; une sous-équipe dont on ne voit pas la contenante est mise au premier niveau.
    let mut todo: Vec<&GhTeam> = all.iter().rev().filter(|t| t.parent.as_ref().is_none_or(|p| !all.iter().any(|x| x.slug == p.slug))).copied().collect();
    while let Some(t) = todo.pop() {
        if out.iter().any(|x| x.slug == t.slug) {
            continue;
        }
        out.push(subteam_from(t, access(t)));
        todo.extend(all.iter().rev().filter(|x| x.parent.as_ref().is_some_and(|p| p.slug == t.slug)));
    }
    out
}

/// Sous-équipes contenues dans `slug`, à tous les niveaux.
pub fn inside(list: &[SubTeam], slug: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![slug.to_string()];
    let mut i = 0;
    while i < out.len() {
        let up = out[i].clone();
        out.extend(list.iter().filter(|s| s.parent_slug.as_deref() == Some(&up)).map(|s| s.slug.clone()).filter(|s| !out.contains(s)).collect::<Vec<_>>());
        i += 1;
    }
    out.remove(0);
    out
}

async fn read_reminders(gh: &GitHub, org: &str, sub: Option<&str>) -> (Vec<Reminder>, Option<String>) {
    match gh.get_file(org, &space_repo(sub), REMINDERS_FILE).await.and_then(|f| f.map(|(text, _)| parse_reminders(&text)).unwrap_or(Ok(vec![]))) {
        Ok(mut list) => {
            sort_reminders(&mut list);
            (list, None)
        }
        Err(e) => (vec![], Some(e.to_string())),
    }
}

async fn read_topics(gh: &GitHub, org: &str, sub: Option<&str>) -> (Vec<Topic>, Option<String>) {
    match gh.list_topics(org, &space_repo(sub)).await {
        Ok(list) => (list.unwrap_or_default(), None),
        Err(e) => (vec![], Some(e.to_string())),
    }
}

/// Remplit une sous-équipe : ses projets, ses rappels et ses discussions. Une lecture refusée laisse la case vide
/// (ou son message d'erreur), sans empêcher le reste.
async fn fill_subteam(gh: &GitHub, org: &str, s: &mut SubTeam) {
    s.repos = gh
        .team_repos(org, &s.slug)
        .await
        .map(|v| v.into_iter().filter(|r| !is_space_repo(&r.name)).map(|r| r.full_name).collect())
        .unwrap_or_default();
    (s.reminders, s.reminders_error) = read_reminders(gh, org, Some(&s.slug)).await;
    (s.topics, s.topics_error) = read_topics(gh, org, Some(&s.slug)).await;
}

/// Lit les équipes, leurs sous-équipes, leurs projets, leurs rappels et leurs sujets de discussion sur GitHub.
/// Les sous-équipes où la personne ne peut pas entrer sont seulement nommées ; celles qu'elle ne voit que parce qu'elle
/// est propriétaire sont lues à la demande (`read_subteam`), pour ne pas multiplier les échanges avec GitHub.
pub async fn fetch_teams(gh: &GitHub) -> Result<Vec<Team>> {
    // Une ancienne connexion (sans le droit « read:org ») peut se voir refuser la liste des organisations et des
    // sous-équipes : on retrouve alors les équipes par leurs projets. Une vraie panne (réseau, session expirée) fera
    // échouer la lecture suivante.
    let orgs = gh.list_orgs().await.unwrap_or_default();
    let repos = gh.org_member_repos().await?;
    let mut teams = group_teams(&orgs, &repos);
    let mine: Vec<(String, GhTeam)> =
        gh.user_teams().await.unwrap_or_default().into_iter().filter_map(|g| g.organization.clone().map(|o| (o.login, g))).collect();
    for (org, _) in &mine {
        if !teams.iter().any(|t| t.login.eq_ignore_ascii_case(org)) {
            teams.push(empty_team(org, ""));
        }
    }
    teams.sort_by_key(|t| t.login.to_lowercase());
    let places = if teams.is_empty() { vec![] } else { gh.org_memberships().await.unwrap_or_default() };
    for t in &mut teams {
        t.owner = places.iter().any(|m| m.organization.login.eq_ignore_ascii_case(&t.login) && m.role == "admin" && m.state != "pending");
        let visible = gh.org_teams(&t.login).await;
        t.all_subteams = visible.is_ok();
        let own: Vec<GhTeam> = mine.iter().filter(|(o, _)| o.eq_ignore_ascii_case(&t.login)).map(|(_, g)| g.clone()).collect();
        t.subteams = build_subteams(&visible.unwrap_or_default(), &own, t.owner);
        t.everyone_sees_all = gh.org_base_permission(&t.login).await.ok().flatten().map(|p| p != "none");
        (t.reminders, t.reminders_error) = read_reminders(gh, &t.login, None).await;
        (t.topics, t.topics_error) = read_topics(gh, &t.login, None).await;
        for s in t.subteams.iter_mut().filter(|s| s.access.involved()) {
            fill_subteam(gh, &t.login, s).await;
        }
    }
    Ok(teams)
}

/// Contenu d'une sous-équipe que le propriétaire de l'organisation vient d'ouvrir (il n'en est pas membre).
/// `known` = la sous-équipe telle qu'elle est dans la dernière liste.
pub async fn read_subteam(gh: &GitHub, org: &str, known: &SubTeam) -> Result<SubTeam> {
    if known.access == Access::None {
        return Err(Error::msg(format!("Vous n'êtes pas membre de la sous-équipe « {} » : GitHub n'en montre que le nom.", known.name)));
    }
    let mut s = known.clone();
    fill_subteam(gh, org, &mut s).await;
    Ok(s)
}

/// Nouvelle liste : les sous-équipes lues seulement à la demande gardent le contenu déjà connu.
pub fn keep_on_demand(old: &[Team], new: &mut [Team]) {
    for t in new {
        let Some(o) = old.iter().find(|o| o.login.eq_ignore_ascii_case(&t.login)) else { continue };
        for s in t.subteams.iter_mut().filter(|s| s.access == Access::Owner) {
            let Some(p) = o.subteams.iter().find(|p| p.slug == s.slug && p.access != Access::None) else { continue };
            s.repos = p.repos.clone();
            s.reminders = p.reminders.clone();
            s.reminders_error = p.reminders_error.clone();
            s.topics = p.topics.clone();
            s.topics_error = p.topics_error.clone();
        }
    }
}

// ───────────────────────── membres (portraits de l'organigramme) ─────────────────────────

/// Sous-équipes dont on lit les membres, au plus (un échange avec GitHub par sous-équipe).
pub const MAX_PEOPLE_TEAMS: usize = 40;

/// Membres d'une équipe : tout le monde, et par sous-équipe (absente = GitHub ne l'a pas dit).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct People {
    #[serde(default)]
    pub everyone: Vec<Person>,
    #[serde(default)]
    pub subteams: HashMap<String, Vec<Person>>,
    /// Administrateurs de l'équipe (lus seulement pour un administrateur, comme la suite).
    #[serde(default)]
    pub admins: Vec<String>,
    /// Invitations envoyées, pas encore acceptées.
    #[serde(default)]
    pub invited: Vec<PendingMember>,
}

/// Lit les membres d'une équipe et de ses sous-équipes. Seule la liste générale est indispensable : une sous-équipe
/// refusée est simplement absente.
pub async fn fetch_people(gh: &GitHub, org: &str, slugs: &[String], owner: bool) -> Result<People> {
    let mut out = People { everyone: gh.org_people(org, None).await?, ..People::default() };
    for slug in slugs.iter().take(MAX_PEOPLE_TEAMS) {
        if let Ok(v) = gh.org_people(org, Some(slug)).await {
            out.subteams.insert(slug.clone(), v);
        }
    }
    if owner {
        out.admins = gh.org_admins(org).await.unwrap_or_default();
        out.invited = gh.org_invitations(org).await.unwrap_or_default();
    }
    Ok(out)
}

/// Crée le dépôt technique privé d'un espace (toute l'équipe, ou une sous-équipe à qui on donne le droit d'écrire).
/// Un autre membre peut le créer au même moment : « existe déjà » n'est pas un échec.
pub async fn ensure_space(gh: &GitHub, org: &str, sub: Option<&str>) -> Result<()> {
    let repo = space_repo(sub);
    let (desc, team_id) = match sub {
        None => ("Rappels et discussions de l'équipe (Typhive)".to_string(), None),
        Some(slug) => (format!("Rappels et discussions de la sous-équipe {slug} (Typhive)"), Some(gh.team_id(org, slug).await?)),
    };
    match gh.create_team_repo(org, &repo, true, &desc, true, team_id).await {
        Ok(_) => {
            if let Some(slug) = sub {
                gh.grant_team(org, slug, org, &repo, "push").await?;
            }
        }
        Err(e) if e.to_string().to_lowercase().contains("already exists") => {}
        Err(e) => return Err(e),
    }
    // GitHub met parfois un instant à rendre un nouveau dépôt disponible.
    tokio::time::sleep(std::time::Duration::from_millis(800)).await;
    Ok(())
}

/// Applique un changement aux rappels d'un espace sur GitHub : lit la dernière version, applique, écrit. Si un collègue
/// a écrit entre-temps, on relit et on recommence (5 essais). Le dépôt de l'espace est créé au premier rappel.
pub async fn change_reminders(gh: &GitHub, org: &str, sub: Option<&str>, who: &str, op: &ReminderOp, now: DateTime<Utc>) -> Result<Vec<Reminder>> {
    let id = new_id(who, now);
    let repo = space_repo(sub);
    let mut created_repo = false;
    for _ in 0..5 {
        let (list, sha) = match gh.get_file(org, &repo, REMINDERS_FILE).await? {
            Some((text, sha)) => (parse_reminders(&text)?, Some(sha)),
            None => (vec![], None),
        };
        let next = apply(list, op, who, now, &id)?;
        match gh.put_file(org, &repo, REMINDERS_FILE, &render_reminders(&next), sha.as_deref(), &commit_message(op)).await? {
            PutOutcome::Written => return Ok(next),
            PutOutcome::Conflict => continue,
            PutOutcome::NoRepo if !created_repo => {
                created_repo = true;
                ensure_space(gh, org, sub).await?;
            }
            PutOutcome::NoRepo => {
                return Err(Error::msg(format!("Impossible d'enregistrer les rappels : le dépôt « {org}/{repo} » est introuvable ou vous n'y avez pas accès.")))
            }
        }
    }
    Err(Error::msg("Les rappels de l'équipe changent beaucoup en ce moment : réessayez dans un instant."))
}

// ───────────────────────── discussions ─────────────────────────

/// Longueur maximale du titre d'un sujet et d'un message (en caractères).
pub const MAX_TITLE: usize = 200;
pub const MAX_BODY: usize = 20_000;

fn check_title(title: &str) -> Result<String> {
    let t = title.trim();
    if t.is_empty() {
        return Err(Error::msg("Donnez un titre à la discussion."));
    }
    if t.chars().count() > MAX_TITLE {
        return Err(Error::msg(format!("Titre trop long ({MAX_TITLE} caractères au plus).")));
    }
    Ok(t.to_string())
}

fn check_body(body: &str, allow_empty: bool) -> Result<String> {
    let b = body.trim();
    if b.is_empty() && !allow_empty {
        return Err(Error::msg("Le message est vide."));
    }
    if b.chars().count() > MAX_BODY {
        return Err(Error::msg(format!("Message trop long ({MAX_BODY} caractères au plus).")));
    }
    Ok(b.to_string())
}

/// Ouvre un sujet de discussion dans un espace (le dépôt de l'espace est créé au premier sujet).
pub async fn start_topic(gh: &GitHub, org: &str, sub: Option<&str>, title: &str, body: &str) -> Result<Topic> {
    let (title, body) = (check_title(title)?, check_body(body, true)?);
    let repo = space_repo(sub);
    if let Some(t) = gh.create_topic(org, &repo, &title, &body).await? {
        return Ok(t);
    }
    ensure_space(gh, org, sub).await?;
    gh.create_topic(org, &repo, &title, &body)
        .await?
        .ok_or_else(|| Error::msg(format!("Impossible d'ouvrir la discussion : le dépôt « {org}/{repo} » est introuvable ou vous n'y avez pas accès.")))
}

/// Répond dans un sujet. Renvoie le message et le sujet à jour (sa date de dernière activité).
pub async fn post_reply(gh: &GitHub, org: &str, sub: Option<&str>, number: u64, body: &str) -> Result<(Message, Topic)> {
    let body = check_body(body, false)?;
    let repo = space_repo(sub);
    let m = gh.reply_topic(org, &repo, number, &body).await?;
    let t = gh.get_topic(org, &repo, number).await?;
    Ok((m, t))
}

/// Réponses d'un sujet.
pub async fn read_replies(gh: &GitHub, org: &str, sub: Option<&str>, number: u64) -> Result<Vec<Message>> {
    gh.topic_replies(org, &space_repo(sub), number).await
}

/// Clé d'un sujet dans la copie locale et pour « déjà lu » : « equipe/depot#numero » en minuscules.
pub fn topic_key(org: &str, sub: Option<&str>, number: u64) -> String {
    format!("{}/{}#{number}", org.to_lowercase(), space_repo(sub))
}

// ───────────────────────── copie gardée sur l'ordinateur ─────────────────────────

/// Nombre maximal de sujets dont les messages sont gardés hors ligne.
pub const MAX_CACHED_TOPICS: usize = 200;

#[derive(Serialize, Deserialize, Default)]
pub struct TeamCache {
    #[serde(default)]
    pub fetched_at: Option<String>,
    #[serde(default)]
    pub teams: Vec<Team>,
    /// Messages des sujets déjà ouverts (clé : `topic_key`), pour les relire hors ligne.
    #[serde(default)]
    pub messages: HashMap<String, Vec<Message>>,
    /// Membres de chaque équipe (clé : son nom en minuscules).
    #[serde(default)]
    pub people: HashMap<String, People>,
}

fn cache_file(dir: &Path, login: &str) -> PathBuf {
    let safe: String = login.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    dir.join("teams").join(format!("{}.json", safe.to_lowercase()))
}

/// Dernière liste connue des équipes de ce compte (vide si jamais lue ou illisible).
pub fn load_cache(dir: &Path, login: &str) -> TeamCache {
    std::fs::read_to_string(cache_file(dir, login)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn save_cache(dir: &Path, login: &str, cache: &TeamCache) -> Result<()> {
    let f = cache_file(dir, login);
    if let Some(p) = f.parent() {
        std::fs::create_dir_all(p)?;
    }
    let mut c = TeamCache { fetched_at: cache.fetched_at.clone(), teams: cache.teams.clone(), messages: cache.messages.clone(), people: cache.people.clone() };
    for t in &mut c.teams {
        for r in &mut t.repos {
            r.local_path = None;
        }
    }
    crate::fsx::write_atomic(&f, serde_json::to_string_pretty(&c).unwrap_or_default().as_bytes())?;
    Ok(())
}

/// Nouvelle liste lue sur GitHub : remplace les équipes, garde les messages déjà connus.
pub fn cache_set_teams(dir: &Path, login: &str, teams: &[Team], fetched_at: &str) -> Result<()> {
    let mut c = load_cache(dir, login);
    c.teams = teams.to_vec();
    c.fetched_at = Some(fetched_at.to_string());
    save_cache(dir, login, &c)
}

/// Remplace une sous-équipe lue à la demande dans la copie locale.
pub fn cache_set_subteam(dir: &Path, login: &str, org: &str, sub: &SubTeam) -> Result<()> {
    let mut c = load_cache(dir, login);
    if let Some(s) = c.teams.iter_mut().find(|t| t.login.eq_ignore_ascii_case(org)).and_then(|t| t.subteams.iter_mut().find(|s| s.slug == sub.slug)) {
        *s = sub.clone();
        save_cache(dir, login, &c)?;
    }
    Ok(())
}

/// Garde les membres d'une équipe pour les revoir hors ligne.
pub fn cache_set_people(dir: &Path, login: &str, org: &str, people: &People) -> Result<()> {
    let mut c = load_cache(dir, login);
    c.people.insert(org.to_lowercase(), people.clone());
    save_cache(dir, login, &c)
}

fn space_mut<'a>(c: &'a mut TeamCache, org: &str, sub: Option<&str>) -> Option<(&'a mut Vec<Reminder>, &'a mut Option<String>, &'a mut Vec<Topic>)> {
    let t = c.teams.iter_mut().find(|t| t.login.eq_ignore_ascii_case(org))?;
    match sub {
        None => Some((&mut t.reminders, &mut t.reminders_error, &mut t.topics)),
        Some(slug) => {
            let s = t.subteams.iter_mut().find(|s| s.slug == slug)?;
            Some((&mut s.reminders, &mut s.reminders_error, &mut s.topics))
        }
    }
}

/// Remplace les rappels d'un espace dans la copie locale (après un changement réussi).
pub fn cache_set_reminders(dir: &Path, login: &str, org: &str, sub: Option<&str>, list: &[Reminder]) -> Result<()> {
    let mut c = load_cache(dir, login);
    if let Some((reminders, error, _)) = space_mut(&mut c, org, sub) {
        *reminders = list.to_vec();
        *error = None;
        save_cache(dir, login, &c)?;
    }
    Ok(())
}

/// Ajoute ou met à jour un sujet dans la copie locale (le plus récemment actif en premier).
pub fn cache_set_topic(dir: &Path, login: &str, org: &str, sub: Option<&str>, topic: &Topic) -> Result<()> {
    let mut c = load_cache(dir, login);
    if let Some((_, _, topics)) = space_mut(&mut c, org, sub) {
        upsert_topic(topics, topic);
        save_cache(dir, login, &c)?;
    }
    Ok(())
}

/// Ajoute ou remplace un sujet dans une liste, le plus récemment actif en premier.
pub fn upsert_topic(topics: &mut Vec<Topic>, topic: &Topic) {
    topics.retain(|t| t.number != topic.number);
    topics.push(topic.clone());
    topics.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| b.number.cmp(&a.number)));
}

/// Messages d'un sujet gardés sur l'ordinateur (vide si jamais ouvert).
pub fn cache_messages(dir: &Path, login: &str, key: &str) -> Vec<Message> {
    load_cache(dir, login).messages.get(key).cloned().unwrap_or_default()
}

/// Garde les messages d'un sujet pour les relire hors ligne (au plus `MAX_CACHED_TOPICS` sujets).
pub fn cache_set_messages(dir: &Path, login: &str, key: &str, list: &[Message]) -> Result<()> {
    let mut c = load_cache(dir, login);
    if !c.messages.contains_key(key) && c.messages.len() >= MAX_CACHED_TOPICS {
        // On oublie le sujet dont le dernier message est le plus ancien.
        let oldest = c.messages.iter().min_by_key(|(_, m)| m.last().map(|x| x.created.clone()).unwrap_or_default()).map(|(k, _)| k.clone());
        if let Some(k) = oldest {
            c.messages.remove(&k);
        }
    }
    c.messages.insert(key.to_string(), list.to_vec());
    save_cache(dir, login, &c)
}

// ───────────────────────── copies présentes sur l'ordinateur ─────────────────────────

/// Adresse du dépôt `origin` lue dans un fichier `.git/config` (sans lancer Git, pour aller vite).
pub fn origin_from_git_config(text: &str) -> Option<String> {
    let mut in_origin = false;
    for line in text.lines() {
        let l = line.trim();
        if l.starts_with('[') {
            in_origin = l.replace(char::is_whitespace, "") == "[remote\"origin\"]";
            continue;
        }
        if in_origin {
            if let Some((k, v)) = l.split_once('=') {
                if k.trim() == "url" {
                    return Some(v.trim().to_string());
                }
            }
        }
    }
    None
}

/// Pour chaque dossier proposé qui est une copie d'un dépôt GitHub : « proprietaire/depot » (en minuscules) → dossier.
/// Le premier dossier trouvé l'emporte (on passe les projets récents en premier).
pub fn local_copies(candidates: &[PathBuf]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for dir in candidates {
        let Ok(text) = std::fs::read_to_string(dir.join(".git").join("config")) else { continue };
        let Some((owner, repo)) = origin_from_git_config(&text).as_deref().and_then(crate::git::parse_github_slug) else { continue };
        out.entry(format!("{owner}/{repo}").to_lowercase()).or_insert_with(|| dir.to_string_lossy().into_owned());
    }
    out
}

/// Dossiers où chercher les copies : projets récents, puis chaque sous-dossier du dossier des projets.
pub fn candidate_dirs(recent: &[String], projects_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = recent.iter().map(PathBuf::from).collect();
    if let Some(Ok(rd)) = projects_dir.map(std::fs::read_dir) {
        let mut kids: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
        kids.sort();
        v.extend(kids);
    }
    v
}

/// Note sur chaque projet le dossier où il se trouve déjà sur cet ordinateur.
pub fn mark_local(teams: &mut [Team], copies: &HashMap<String, String>) {
    for t in teams {
        for r in &mut t.repos {
            r.local_path = copies.get(&r.full_name.to_lowercase()).cloned();
        }
    }
}

/// Dossier libre pour copier un projet : `parent/nom`, sinon `parent/nom-2`, `nom-3`…
pub fn free_dest(parent: &Path, name: &str) -> Result<PathBuf> {
    let base: String = name.chars().filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')).collect();
    let base = base.trim().trim_matches('.');
    if base.is_empty() {
        return Err(Error::msg("Nom de projet invalide."));
    }
    for i in 1..=99 {
        let p = if i == 1 { parent.join(base) } else { parent.join(format!("{base}-{i}")) };
        if !p.exists() {
            return Ok(p);
        }
    }
    Err(Error::msg(format!("Trop de dossiers « {base} » existent déjà dans {}", parent.display())))
}

/// Heure actuelle (ISO 8601), pour dater la copie locale.
pub fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

/// `change_reminders` à l'heure actuelle.
pub async fn change_reminders_now(gh: &GitHub, org: &str, sub: Option<&str>, who: &str, op: &ReminderOp) -> Result<Vec<Reminder>> {
    change_reminders(gh, org, sub, who, op, Utc::now()).await
}
