//! Assistant IA (facultatif, désactivé par défaut) : clés au trousseau, jamais renvoyées à l'interface.
use super::*;

pub(crate) fn ai_keyring(provider: &str) -> Option<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, &format!("ai:{provider}")).ok()
}

pub(crate) fn ai_key(store: &Store, provider: &str) -> Option<String> {
    ai_keyring(provider)
        .and_then(|e| e.get_password().ok())
        .filter(|k| !k.trim().is_empty())
        .or_else(|| typhive_core::ai::load_key_file(store.dir(), provider))
}

/// Enregistre (ou, si vide, efface) la clé d'un service d'IA.
#[tauri::command]
pub async fn ai_key_set(state: S<'_>, provider: String, key: String) -> Result<()> {
    if !typhive_core::ai::valid_provider(&provider) {
        return Err(Error::msg("Service d'IA inconnu."));
    }
    let key = key.trim().to_string();
    let entry = ai_keyring(&provider);
    if key.is_empty() {
        if let Some(e) = entry {
            let _ = e.delete_credential();
        }
        typhive_core::ai::delete_key_file(state.store.dir(), &provider);
        return Ok(());
    }
    let in_keyring = entry.map(|e| e.set_password(&key).is_ok() && e.get_password().map(|k| k == key).unwrap_or(false)).unwrap_or(false);
    if in_keyring {
        typhive_core::ai::delete_key_file(state.store.dir(), &provider);
        Ok(())
    } else {
        typhive_core::ai::save_key_file(state.store.dir(), &provider, &key)
    }
}

/// Une clé est-elle enregistrée pour ce service ? (la clé elle-même ne quitte jamais cette partie de l'application)
#[tauri::command]
pub async fn ai_key_status(state: S<'_>, provider: String) -> Result<bool> {
    Ok(typhive_core::ai::valid_provider(&provider) && ai_key(&state.store, &provider).is_some())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AiRequest {
    provider: String,
    kind: typhive_core::ai::Kind,
    base: Option<String>,
    model: String,
    lang: String,
    scope: typhive_core::ai::Scope,
    root_path: Option<String>,
    main: Option<String>,
    active: Option<String>,
    line: Option<usize>,
    #[serde(default)]
    problems: Option<String>,
    #[serde(default)]
    unsaved: std::collections::HashMap<String, String>,
    messages: Vec<typhive_core::ai::ChatMsg>,
}

pub(crate) async fn ai_system(req: &AiRequest) -> Result<String> {
    let w = typhive_core::ai::Where { main: req.main.clone(), active: req.active.clone(), line: req.line, problems: req.problems.clone() };
    let (root_path, scope, unsaved, lang) = (req.root_path.clone(), req.scope, req.unsaved.clone(), req.lang.clone());
    blocking(move || Ok(typhive_core::ai::build_system(root_path.as_deref().map(std::path::Path::new), &lang, scope, &w, &unsaved))).await
}

/// Envoie une conversation au service choisi, avec le contexte du projet demandé.
#[tauri::command]
pub async fn ai_chat(state: S<'_>, req: AiRequest) -> Result<String> {
    let key = if typhive_core::ai::valid_provider(&req.provider) { ai_key(&state.store, &req.provider) } else { None };
    let system = ai_system(&req).await?;
    typhive_core::ai::chat(req.kind, req.base.as_deref(), &req.model, key.as_deref(), &system, &req.messages).await
}

/// Fonctions définies dans le projet (`#let nom(…)`) : bulle d'aide au survol et liste donnée à l'IA.
#[tauri::command]
pub async fn project_functions(root_path: String, unsaved: std::collections::HashMap<String, String>) -> Result<Vec<typhive_core::ai::FnDef>> {
    blocking(move || Ok(typhive_core::ai::project_functions(std::path::Path::new(&root_path), &unsaved))).await
}

/// La demande complète, en texte, à coller dans une IA sur le web.
#[tauri::command]
pub async fn ai_prompt(req: AiRequest) -> Result<String> {
    let system = ai_system(&req).await?;
    Ok(typhive_core::ai::web_prompt(&system, &req.messages))
}

#[tauri::command]
pub async fn ai_models(state: S<'_>, provider: String, kind: typhive_core::ai::Kind, base: Option<String>) -> Result<Vec<String>> {
    let key = if typhive_core::ai::valid_provider(&provider) { ai_key(&state.store, &provider) } else { None };
    typhive_core::ai::list_models(kind, base.as_deref(), key.as_deref()).await
}
