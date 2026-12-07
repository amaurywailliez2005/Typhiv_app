//! Mise à jour de l'application : messages clairs et nouvelles tentatives quand le réseau flanche.
//! (Le téléchargement lui-même est fait par le module de mise à jour de Tauri, dans src-tauri/src/cmd_app.rs.)

/// Étape de la mise à jour qui a échoué.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    /// Recherche d'une nouvelle version (fichier latest.json sur GitHub)
    Check,
    /// Téléchargement et installation
    Install,
}

/// Délais avant chaque nouvel essai (en millisecondes) : 3 essais en tout.
pub const RETRY_DELAYS_MS: [u64; 2] = [1500, 4000];

/// L'erreur vient-elle du réseau (coupure, délai dépassé, serveur injoignable) ? Seules celles-là méritent un nouvel essai :
/// une signature refusée ou un fichier invalide ne s'arrangeront pas en réessayant.
pub fn is_network_error(raw: &str) -> bool {
    let r = raw.to_lowercase();
    [
        "error sending request",
        "timed out",
        "timeout",
        "connection",
        "connect",
        "dns",
        "network",
        "tcp",
        "tls",
        "certificate",
        "reset",
        "broken pipe",
        "eof",
        "unreachable",
        "decoding response body",
        "request or response body error",
        "status code 5",
    ]
    .iter()
    .any(|w| r.contains(w))
}

/// Message pour l'utilisateur : une phrase claire, puis le détail technique après la ligne « -- »
/// (l'interface ne montre le détail que si on le demande).
pub fn friendly_error(stage: Stage, raw: &str) -> String {
    let r = raw.to_lowercase();
    let msg = if r.contains("signature") {
        "La mise à jour téléchargée n'a pas pu être vérifiée : elle n'a pas été installée. Réessayez plus tard."
    } else if is_network_error(raw) {
        match stage {
            Stage::Check => "Impossible de joindre GitHub pour la mise à jour. Vérifiez votre connexion à Internet (un réseau d'école ou d'entreprise peut la bloquer), puis réessayez.",
            Stage::Install => "Le téléchargement de la mise à jour a échoué. Vérifiez votre connexion à Internet (un réseau d'école ou d'entreprise peut la bloquer), puis réessayez.",
        }
    } else {
        match stage {
            Stage::Check => "La recherche de mise à jour a échoué. Réessayez plus tard.",
            Stage::Install => "La mise à jour n'a pas pu être installée. Réessayez plus tard.",
        }
    };
    format!("{msg}\n--\n{raw}")
}
