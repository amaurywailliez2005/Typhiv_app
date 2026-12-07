//! Mise à jour de l'application : messages clairs et nouveaux essais seulement pour les coupures réseau.
use typhive_core::update::{friendly_error, is_network_error, Stage, RETRY_DELAYS_MS};

/// L'erreur exacte vue par l'utilisateur (capture d'écran du 6 décembre 2026).
const SEEN: &str = "error sending request for url (https://github.com/amaurywailliez2005/Typhiv_app/releases/latest/download/latest.json)";

#[test]
fn l_erreur_vue_par_l_utilisateur_est_reconnue_comme_reseau() {
    assert!(is_network_error(SEEN));
    for e in ["operation timed out", "Connection reset by peer (os error 10054)", "dns error: failed to lookup address", "unexpected EOF during handshake", "Download request failed with status code 503"] {
        assert!(is_network_error(e), "{e}");
    }
}

#[test]
fn les_erreurs_qui_ne_s_arrangent_pas_en_reessayant_ne_sont_pas_reseau() {
    for e in ["the signature verification failed", "the platform `windows-x86_64` was not found on the response `platforms` object", "Invalid version number"] {
        assert!(!is_network_error(e), "{e}");
    }
}

#[test]
fn message_clair_d_abord_detail_technique_ensuite() {
    let m = friendly_error(Stage::Check, SEEN);
    let (clair, detail) = m.split_once("\n--\n").expect("séparateur « -- »");
    assert!(clair.starts_with("Impossible de joindre GitHub pour la mise à jour."), "{clair}");
    assert!(!clair.contains("http"), "pas d'adresse dans la phrase visible : {clair}");
    assert_eq!(detail, SEEN, "le détail garde l'erreur complète");
    let m = friendly_error(Stage::Install, SEEN);
    assert!(m.starts_with("Le téléchargement de la mise à jour a échoué."), "{m}");
}

#[test]
fn signature_refusee_et_autres_erreurs() {
    assert!(friendly_error(Stage::Install, "the signature verification failed").starts_with("La mise à jour téléchargée n'a pas pu être vérifiée"));
    assert!(friendly_error(Stage::Check, "Invalid version number").starts_with("La recherche de mise à jour a échoué."));
    assert!(friendly_error(Stage::Install, "Invalid version number").starts_with("La mise à jour n'a pas pu être installée."));
}

#[test]
fn trois_essais_au_plus_avec_des_pauses_raisonnables() {
    assert_eq!(RETRY_DELAYS_MS.len(), 2, "2 nouveaux essais après le premier");
    assert!(RETRY_DELAYS_MS.iter().all(|d| (500..=10_000).contains(d)));
    assert!(RETRY_DELAYS_MS.windows(2).all(|w| w[0] < w[1]), "pauses croissantes");
}
