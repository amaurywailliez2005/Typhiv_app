//! Commandes de l'espace « Équipe » : projets d'une organisation GitHub et de ses sous-équipes, copie en un clic,
//! rappels et discussions internes. (La logique est dans typhive_core::team ; ici, seulement la plomberie.)
//! `sub` = une sous-équipe (son identifiant GitHub, ex. « redaction ») ; absent = toute l'équipe.
use super::*;
use typhive_core::github::{Message, Topic};
use typhive_core::org_admin::{OrgDone, OrgOp};
use typhive_core::team::{self, People, Reminder, ReminderOp, SubTeam, Team};

#[derive(Serialize, Default)]
pub(crate) struct TeamsOut {
    teams: Vec<Team>,
    /// Date de la dernière lecture réussie sur GitHub (ISO), `None` si jamais lue.
    fetched_at: Option<String>,
    /// La lecture sur GitHub a échoué (hors ligne…) : `teams` est alors la dernière liste connue.
    error: Option<String>,
}

/// Nom de la copie locale : un fichier par compte GitHub.
fn cache_key(store: &Store) -> String {
    store.active_login().unwrap_or_else(|| "compte".into())
}

/// Une écriture de la copie locale qui échoue n'empêche rien : elle est seulement notée dans le journal.
fn log_cache(r: Result<()>) {
    if let Err(e) = r {
        typhive_core::journal::log("EQUIPE", &format!("copie locale : {e}"));
    }
}

/// Équipes du compte connecté. `refresh` = relire sur GitHub (sinon : la dernière liste connue, instantané et hors ligne).
#[tauri::command]
pub async fn team_list(app: AppHandle, state: S<'_>, refresh: bool) -> Result<TeamsOut> {
    if state.store.active_login().map(|l| account_token(&state.store, &l)).unwrap_or_else(|| legacy_token(&state.store)).is_none() {
        return Ok(TeamsOut::default()); // pas connecté
    }
    let (dir, key) = (state.store.dir().to_path_buf(), cache_key(&state.store));
    let mut out = TeamsOut::default();
    if refresh {
        let read = match require_token(&state).await {
            Ok(token) => team::fetch_teams(&GitHub::new(token)).await,
            Err(e) => Err(e),
        };
        match read {
            Ok(mut teams) => {
                team::keep_on_demand(&team::load_cache(&dir, &key).teams, &mut teams);
                let at = team::now_iso();
                log_cache(team::cache_set_teams(&dir, &key, &teams, &at));
                out.teams = teams;
                out.fetched_at = Some(at);
            }
            Err(e) => out.error = Some(e.to_string()),
        }
    }
    if out.fetched_at.is_none() {
        let c = team::load_cache(&dir, &key);
        out.teams = c.teams;
        out.fetched_at = c.fetched_at;
    }
    let recent = state.store.settings().recent_projects;
    let projects_dir = cmd_app::default_projects_dir(app);
    let mut teams = std::mem::take(&mut out.teams);
    out.teams = blocking(move || {
        let pd = (!projects_dir.is_empty()).then(|| PathBuf::from(&projects_dir));
        let copies = team::local_copies(&team::candidate_dirs(&recent, pd.as_deref()));
        team::mark_local(&mut teams, &copies);
        Ok(teams)
    })
    .await?;
    Ok(out)
}

/// Contenu d'une sous-équipe ouverte par le propriétaire de l'organisation (il n'en est pas membre : elle n'est pas
/// relue à chaque vérification). Aussi gardé hors ligne.
#[tauri::command]
pub async fn team_subteam(state: S<'_>, org: String, sub: String) -> Result<SubTeam> {
    let (dir, login) = (state.store.dir().to_path_buf(), cache_key(&state.store));
    let known = team::load_cache(&dir, &login)
        .teams
        .into_iter()
        .find(|t| t.login.eq_ignore_ascii_case(&org))
        .and_then(|t| t.subteams.into_iter().find(|s| s.slug == sub))
        .ok_or_else(|| Error::msg("Cette sous-équipe n'existe plus : actualisez la liste."))?;
    let gh = GitHub::new(require_token(&state).await?);
    let fresh = team::read_subteam(&gh, &org, &known).await?;
    log_cache(team::cache_set_subteam(&dir, &login, &org, &fresh));
    Ok(fresh)
}

/// Membres d'une équipe et de ses sous-équipes : relus sur GitHub si `refresh`, sinon (ou si GitHub ne répond pas) ceux
/// gardés sur l'ordinateur.
#[tauri::command]
pub async fn team_people(state: S<'_>, org: String, refresh: bool) -> Result<People> {
    let (dir, login) = (state.store.dir().to_path_buf(), cache_key(&state.store));
    let cache = team::load_cache(&dir, &login);
    let known = cache.people.get(&org.to_lowercase()).cloned();
    if !refresh {
        return Ok(known.unwrap_or_default());
    }
    let here = cache.teams.iter().find(|t| t.login.eq_ignore_ascii_case(&org));
    let slugs: Vec<String> = here.map(|t| t.subteams.iter().map(|s| s.slug.clone()).collect()).unwrap_or_default();
    let owner = here.is_some_and(|t| t.owner);
    let read = match require_token(&state).await {
        Ok(token) => team::fetch_people(&GitHub::new(token), &org, &slugs, owner).await,
        Err(e) => Err(e),
    };
    match (read, known) {
        (Ok(p), _) => {
            log_cache(team::cache_set_people(&dir, &login, &org, &p));
            Ok(p)
        }
        (Err(_), Some(k)) => Ok(k),
        (Err(e), None) => Err(e),
    }
}

/// La connexion a-t-elle déjà l'autorisation de gérer une équipe (membres, sous-équipes) ?
#[tauri::command]
pub async fn team_can_manage(state: S<'_>) -> Result<bool> {
    GitHub::new(require_token(&state).await?).can_manage_orgs().await
}

/// Applique un changement demandé par l'administrateur d'une équipe (membres, sous-équipes, projets confiés).
#[tauri::command]
pub async fn team_admin(state: S<'_>, org: String, op: OrgOp) -> Result<OrgDone> {
    let gh = GitHub::new(require_token(&state).await?);
    let inside = match &op {
        OrgOp::DeleteTeam { sub } | OrgOp::MoveTeam { sub, .. } => {
            let cache = team::load_cache(state.store.dir(), &cache_key(&state.store));
            cache.teams.iter().find(|t| t.login.eq_ignore_ascii_case(&org)).map(|t| team::inside(&t.subteams, sub)).unwrap_or_default()
        }
        _ => vec![],
    };
    let done = gh.org_admin(&org, &op, &inside, chrono::Utc::now()).await?;
    typhive_core::journal::log("EQUIPE", &format!("{org} : {op:?}"));
    Ok(done)
}

/// Copie un projet de l'équipe sur cet ordinateur, en un clic : dans le dossier des projets (Documents\Typhive),
/// sous un nom libre (« memoire », sinon « memoire-2 »…). Renvoie le dossier créé.
#[tauri::command]
pub async fn team_clone(app: AppHandle, state: S<'_>, clone_url: String, name: String) -> Result<String> {
    if !clone_url.starts_with("https://github.com/") {
        return Err(Error::msg("Adresse de projet invalide."));
    }
    let token = require_token(&state).await?;
    let parent = cmd_app::default_projects_dir(app);
    if parent.is_empty() {
        return Err(Error::msg("Dossier des projets introuvable sur cet ordinateur."));
    }
    let st = state.inner().clone();
    blocking(move || {
        let parent = PathBuf::from(parent);
        std::fs::create_dir_all(&parent)?;
        let dest = team::free_dest(&parent, &name)?;
        Git::clone_repo(&clone_url, &dest, Some(token))?;
        let p = dest.to_string_lossy().into_owned();
        st.store.add_recent(&p)?;
        Ok(p)
    })
    .await
}

/// Ajoute, coche, décoche ou supprime un rappel. Renvoie la nouvelle liste (aussi gardée hors ligne).
#[tauri::command]
pub async fn team_reminder(state: S<'_>, org: String, sub: Option<String>, op: ReminderOp) -> Result<Vec<Reminder>> {
    let gh = GitHub::new(require_token(&state).await?);
    let who = gh.user().await?.login;
    let list = team::change_reminders_now(&gh, &org, sub.as_deref(), &who, &op).await?;
    log_cache(team::cache_set_reminders(state.store.dir(), &cache_key(&state.store), &org, sub.as_deref(), &list));
    Ok(list)
}

/// Ouvre un sujet de discussion.
#[tauri::command]
pub async fn team_topic_new(state: S<'_>, org: String, sub: Option<String>, title: String, body: String) -> Result<Topic> {
    let gh = GitHub::new(require_token(&state).await?);
    let topic = team::start_topic(&gh, &org, sub.as_deref(), &title, &body).await?;
    log_cache(team::cache_set_topic(state.store.dir(), &cache_key(&state.store), &org, sub.as_deref(), &topic));
    Ok(topic)
}

/// Réponses d'un sujet : relues sur GitHub si `refresh` (sinon, ou hors ligne : celles gardées sur l'ordinateur).
#[tauri::command]
pub async fn team_messages(state: S<'_>, org: String, sub: Option<String>, number: u64, refresh: bool) -> Result<Vec<Message>> {
    let (dir, login) = (state.store.dir().to_path_buf(), cache_key(&state.store));
    let key = team::topic_key(&org, sub.as_deref(), number);
    let cached = team::cache_messages(&dir, &login, &key);
    if !refresh {
        return Ok(cached);
    }
    let gh = GitHub::new(require_token(&state).await?);
    match team::read_replies(&gh, &org, sub.as_deref(), number).await {
        Ok(list) => {
            log_cache(team::cache_set_messages(&dir, &login, &key, &list));
            Ok(list)
        }
        Err(_) if !cached.is_empty() => Ok(cached),
        Err(e) => Err(e),
    }
}

#[derive(Serialize)]
pub(crate) struct ReplyOut {
    message: Message,
    /// Le sujet avec sa nouvelle date d'activité (pour ne pas annoncer sa propre réponse comme nouvelle).
    topic: Topic,
}

/// Répond dans un sujet.
#[tauri::command]
pub async fn team_reply(state: S<'_>, org: String, sub: Option<String>, number: u64, body: String) -> Result<ReplyOut> {
    let gh = GitHub::new(require_token(&state).await?);
    let (message, topic) = team::post_reply(&gh, &org, sub.as_deref(), number, &body).await?;
    let (dir, login) = (state.store.dir().to_path_buf(), cache_key(&state.store));
    let key = team::topic_key(&org, sub.as_deref(), number);
    let mut list = team::cache_messages(&dir, &login, &key);
    if !list.iter().any(|m| m.id == message.id) {
        list.push(message.clone());
    }
    log_cache(team::cache_set_messages(&dir, &login, &key, &list));
    log_cache(team::cache_set_topic(&dir, &login, &org, sub.as_deref(), &topic));
    Ok(ReplyOut { message, topic })
}

/// Clôt (`open` = false) ou rouvre un sujet.
#[tauri::command]
pub async fn team_topic_open(state: S<'_>, org: String, sub: Option<String>, number: u64, open: bool) -> Result<Topic> {
    let gh = GitHub::new(require_token(&state).await?);
    let topic = gh.set_topic_open(&org, &team::space_repo(sub.as_deref()), number, open).await?;
    log_cache(team::cache_set_topic(state.store.dir(), &cache_key(&state.store), &org, sub.as_deref(), &topic));
    Ok(topic)
}

// ───────────── modèles de l'équipe ou d'une sous-équipe (typhive_core::team_templates) ─────────────

use typhive_core::team_templates::{self, Content, Place};
use typhive_core::templates::{self, TemplateInfo};

/// Nom montré comme origine : « equipe », ou « equipe › Sous-équipe ».
fn space_label(team: &Team, sub: Option<&SubTeam>) -> String {
    match sub {
        None => team.login.clone(),
        Some(s) => format!("{} › {}", team.login, s.name),
    }
}

/// Tous les modèles d'équipe connus du compte connecté (sans internet), pour la fenêtre « Nouveau projet ».
pub(crate) fn known_templates(store: &Store) -> Vec<TemplateInfo> {
    if store.active_login().is_none() {
        return vec![];
    }
    let dir = store.dir();
    let mut out = vec![];
    for t in &team::load_cache(dir, &cache_key(store)).teams {
        out.extend(team_templates::list(dir, &t.login, None, &space_label(t, None)));
        for s in t.subteams.iter().filter(|s| s.access != team::Access::None) {
            out.extend(team_templates::list(dir, &t.login, Some(&s.slug), &space_label(t, Some(s))));
        }
    }
    out
}

/// Relit les modèles de toutes les équipes dont on est membre, pour la fenêtre « Nouveau projet ». Un espace illisible
/// n'empêche pas les autres : sa dernière copie reste.
#[tauri::command]
pub async fn team_templates_refresh(state: S<'_>) -> Result<()> {
    let gh = GitHub::new(require_token(&state).await?);
    let dir = state.store.dir();
    for t in &team::load_cache(dir, &cache_key(&state.store)).teams {
        let subs = t.subteams.iter().filter(|s| matches!(s.access, team::Access::Member | team::Access::Inherited)).map(|s| Some(s.slug.as_str()));
        for sub in std::iter::once(None).chain(subs) {
            let _ = team_templates::refresh(&gh, dir, &t.login, sub, None).await;
        }
    }
    Ok(())
}

async fn templates_of(state: &S<'_>, org: String, sub: Option<String>) -> Result<Vec<TemplateInfo>> {
    let (dir, login) = (state.store.dir().to_path_buf(), cache_key(&state.store));
    blocking(move || {
        let label = team::load_cache(&dir, &login)
            .teams
            .iter()
            .find(|t| t.login.eq_ignore_ascii_case(&org))
            .map(|t| space_label(t, t.subteams.iter().find(|s| Some(&s.slug) == sub.as_ref())))
            .unwrap_or_else(|| org.clone());
        Ok(team_templates::list(&dir, &org, sub.as_deref(), &label))
    })
    .await
}

/// Modèles d'un espace. `refresh` : les relire sur GitHub (sinon la copie de l'ordinateur, instantanée et hors ligne).
#[tauri::command]
pub async fn team_templates(state: S<'_>, org: String, sub: Option<String>, refresh: bool) -> Result<Vec<TemplateInfo>> {
    if refresh {
        let gh = GitHub::new(require_token(&state).await?);
        team_templates::refresh(&gh, state.store.dir(), &org, sub.as_deref(), None).await?;
    }
    templates_of(&state, org, sub).await
}

/// Ajoute un modèle (`id` absent) ou change celui qui existe. `source` : d'où viennent les fichiers, `mine:x` (un de mes
/// modèles) ou le dossier d'un projet ; absent : les fichiers ne changent pas.
#[tauri::command]
pub async fn team_template_save(state: S<'_>, org: String, sub: Option<String>, id: Option<String>, name: String, description: String, source: Option<String>) -> Result<Vec<TemplateInfo>> {
    let content = match source {
        None => None,
        Some(from) => {
            let st = state.inner().clone();
            Some(
                blocking(move || {
                    let files = if from.starts_with("mine:") { templates::mine_files(st.store.dir(), &from)? } else { templates::project_files(&root(&from))? };
                    // Sans aperçu (le modèle ne compile pas seul…), il est partagé quand même.
                    let preview = templates::first_page(&files, &st.engine).ok();
                    Ok(Content { files, preview })
                })
                .await?,
            )
        }
    };
    let gh = GitHub::new(require_token(&state).await?);
    let who = gh.user().await?.login;
    let at = Place { org: &org, sub: sub.as_deref(), who: &who };
    team_templates::save(&gh, state.store.dir(), &at, id.as_deref(), &name, &description, content).await?;
    templates_of(&state, org, sub).await
}

/// Retire un modèle de l'équipe.
#[tauri::command]
pub async fn team_template_remove(state: S<'_>, org: String, sub: Option<String>, id: String) -> Result<Vec<TemplateInfo>> {
    let gh = GitHub::new(require_token(&state).await?);
    let who = gh.user().await?.login;
    team_templates::remove(&gh, state.store.dir(), &Place { org: &org, sub: sub.as_deref(), who: &who }, &id).await?;
    templates_of(&state, org, sub).await
}

/// Copie un modèle de l'équipe dans « Mes modèles » (pour en changer le contenu). Renvoie son identifiant.
#[tauri::command]
pub async fn team_template_copy(state: S<'_>, id: String) -> Result<String> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || team_templates::copy_to_mine(&dir, &id)).await
}
