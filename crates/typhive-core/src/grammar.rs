//! Correction grammaticale en ligne via LanguageTool (service public ou serveur personnel).
//! Le texte est envoyé au serveur : cette fonction n'est appelée que si l'utilisateur l'a activée.

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

pub const DEFAULT_URL: &str = "https://api.languagetool.org/v2/check";

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct GrammarMatch {
    /// position et longueur en unités UTF-16 (comme les chaînes JavaScript)
    pub offset: usize,
    pub length: usize,
    pub message: String,
    pub replacements: Vec<String>,
    pub rule: String,
}

#[derive(Deserialize)]
struct Resp {
    #[serde(default)]
    matches: Vec<RawMatch>,
}
#[derive(Deserialize)]
struct RawMatch {
    message: String,
    offset: usize,
    length: usize,
    #[serde(default)]
    replacements: Vec<Repl>,
    rule: Rule,
}
#[derive(Deserialize)]
struct Repl {
    value: String,
}
#[derive(Deserialize)]
struct Rule {
    id: String,
}

pub fn parse_response(body: &str) -> Result<Vec<GrammarMatch>> {
    let r: Resp = serde_json::from_str(body).map_err(|e| Error::msg(format!("Réponse du correcteur illisible : {e}")))?;
    Ok(r
        .matches
        .into_iter()
        .filter(|m| m.length > 0)
        .map(|m| GrammarMatch {
            offset: m.offset,
            length: m.length,
            message: m.message,
            replacements: m.replacements.into_iter().take(5).map(|r| r.value).collect(),
            rule: m.rule.id,
        })
        .collect())
}

/// L'adresse doit être http(s) ; les adresses locales sont permises (serveur LanguageTool personnel).
pub fn valid_url(u: &str) -> bool {
    u.starts_with("https://") || u.starts_with("http://")
}

pub async fn check(url: &str, text: &str, lang: &str) -> Result<Vec<GrammarMatch>> {
    if !valid_url(url) {
        return Err(Error::msg("Adresse du correcteur invalide."));
    }
    if text.chars().count() > 19_000 {
        return Err(Error::msg("Texte trop long pour une vérification."));
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!("typhive/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(25))
        .build()
        .map_err(|e| Error::msg(e.to_string()))?;
    let resp = client
        .post(url)
        .form(&[
            ("text", text),
            ("language", lang),
            ("disabledCategories", "TYPOS,TYPOGRAPHY,STYLE"),
            ("disabledRules", "WHITESPACE_RULE,FRENCH_WHITESPACE,UPPERCASE_SENTENCE_START"),
        ])
        .send()
        .await
        .map_err(|e| Error::msg(format!("Correcteur injoignable : {e}")))?;
    let status = resp.status();
    if status.as_u16() == 429 {
        return Err(Error::msg("Trop de demandes au correcteur : réessayez dans une minute."));
    }
    if !status.is_success() {
        return Err(Error::msg(format!("Le correcteur a répondu {}.", status.as_u16())));
    }
    parse_response(&resp.text().await.map_err(|e| Error::msg(e.to_string()))?)
}
