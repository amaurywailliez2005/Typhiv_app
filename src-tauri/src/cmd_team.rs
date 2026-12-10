//! Commandes de l'espace « Équipe » : projets d'une organisation GitHub et de ses sous-équipes, copie en un clic,
//! rappels et discussions internes. (La logique est dans typhive_core::team ; ici, seulement la plomberie.)
//! `sub` = une sous-équipe (son identifiant GitHub, ex. « redaction ») ; absent = toute l'équipe.
use super::*;
use typhive_core::github::{Message, Topic};
use typhive_core::team::{self, Reminder, ReminderOp, Team};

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
            Ok(teams) => {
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
