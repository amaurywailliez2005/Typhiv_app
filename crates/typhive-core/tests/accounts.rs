use typhive_core::accounts::{valid_login, Account};
use typhive_core::store::Store;

fn acc(l: &str) -> Account {
    Account { login: l.into(), name: l.to_uppercase(), avatar_url: String::new(), id: 1, noreply_email: String::new() }
}

#[test]
fn first_account_becomes_active_and_second_can_take_over() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::new(d.path());
    assert!(s.accounts().accounts.is_empty());
    s.upsert_account(acc("perso"), false).unwrap();
    assert_eq!(s.active_login().as_deref(), Some("perso"));
    s.upsert_account(acc("ecole"), false).unwrap(); // ajouté sans prendre la place
    assert_eq!(s.active_login().as_deref(), Some("perso"));
    s.upsert_account(acc("pro"), true).unwrap(); // connexion : devient actif
    assert_eq!(s.active_login().as_deref(), Some("pro"));
    assert_eq!(s.accounts().accounts.len(), 3);
}

#[test]
fn same_login_is_the_same_account_whatever_the_case() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::new(d.path());
    s.upsert_account(acc("Amaury"), true).unwrap();
    s.upsert_account(Account { login: "amaury".into(), name: "Nouveau nom".into(), avatar_url: "x".into(), id: 2, noreply_email: String::new() }, true).unwrap();
    let b = s.accounts();
    assert_eq!(b.accounts.len(), 1);
    assert_eq!(b.accounts[0].name, "Nouveau nom");
}

#[test]
fn switching_requires_a_known_account() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::new(d.path());
    s.upsert_account(acc("a"), true).unwrap();
    s.upsert_account(acc("b"), false).unwrap();
    assert_eq!(s.set_active_account("B").unwrap().login, "b");
    assert_eq!(s.active_login().as_deref(), Some("b"));
    let e = s.set_active_account("inconnu").unwrap_err().to_string();
    assert!(e.contains("inconnu"), "{e}");
    assert_eq!(s.active_login().as_deref(), Some("b"), "l'échec ne change rien");
}

#[test]
fn removing_the_active_account_hands_over_to_another() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::new(d.path());
    s.upsert_account(acc("a"), true).unwrap();
    s.upsert_account(acc("b"), false).unwrap();
    let book = s.remove_account("a").unwrap();
    assert_eq!(book.active.as_deref(), Some("b"));
    let book = s.remove_account("b").unwrap();
    assert_eq!(book.active, None);
    assert!(book.accounts.is_empty());
    // retirer un compte absent n'est pas une erreur
    s.remove_account("zzz").unwrap();
}

#[test]
fn a_corrupted_book_is_ignored_and_a_dangling_active_is_repaired() {
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("accounts.json"), "pas du json").unwrap();
    let s = Store::new(d.path());
    assert!(s.accounts().accounts.is_empty());
    std::fs::write(d.path().join("accounts.json"), r#"{"active":"fantome","accounts":[{"login":"reel"}]}"#).unwrap();
    assert_eq!(s.active_login().as_deref(), Some("reel"));
}

#[test]
fn tokens_are_kept_per_account_in_private_files() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::new(d.path());
    s.save_account_token_file("perso", "gho_perso").unwrap();
    s.save_account_token_file("ecole", "gho_ecole").unwrap();
    assert_eq!(s.load_account_token_file("PERSO").as_deref(), Some("gho_perso"));
    assert_eq!(s.load_account_token_file("ecole").as_deref(), Some("gho_ecole"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let m = std::fs::metadata(d.path().join("tokens").join("perso.token")).unwrap().permissions().mode();
        assert_eq!(m & 0o077, 0, "fichier illisible par les autres");
    }
    s.delete_account_token_file("perso");
    assert!(s.load_account_token_file("perso").is_none());
    assert!(s.load_account_token_file("ecole").is_some(), "l'autre compte n'est pas touché");
}

#[test]
fn unsafe_logins_are_refused() {
    for bad in ["", "../x", "a/b", "a b", "a\\b", &"x".repeat(40)] {
        assert!(!valid_login(bad), "{bad}");
    }
    assert!(valid_login("amaurywailliez2005"));
    let d = tempfile::tempdir().unwrap();
    let s = Store::new(d.path());
    assert!(s.save_account_token_file("../evil", "t").is_err());
    assert!(s.upsert_account(acc("../evil"), true).is_err());
    assert!(!d.path().join("evil.token").exists());
}

const DAY: i64 = 86_400;
const T0: i64 = 1_800_000_000;

fn choose(s: &Store, days: serde_json::Value) {
    s.update_settings(|x| {
        x.prefs.insert("githubMaxDays".into(), days);
    })
    .unwrap();
}

#[test]
fn a_connection_lasts_six_months_by_default() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::new(d.path());
    s.note_sign_in("Camille", Some(T0)).unwrap();
    assert!(!s.connection_over("camille", T0 + 182 * DAY));
    assert!(s.connection_over("CAMILLE", T0 + 183 * DAY));
    s.note_sign_in("camille", Some(T0 + 183 * DAY)).unwrap(); // reconnexion : on repart pour 6 mois
    assert!(!s.connection_over("camille", T0 + 184 * DAY));
}

#[test]
fn the_chosen_duration_applies_and_bad_values_mean_six_months() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::new(d.path());
    s.note_sign_in("camille", Some(T0)).unwrap();
    choose(&s, 1.into());
    assert!(!s.connection_over("camille", T0 + DAY - 1));
    assert!(s.connection_over("camille", T0 + DAY));
    choose(&s, 0.into());
    assert!(!s.connection_over("camille", T0 + 3000 * DAY), "sans limite");
    for bad in [serde_json::json!("7"), serde_json::json!(-3), serde_json::json!(null), serde_json::json!(999_999_999)] {
        choose(&s, bad.clone());
        assert_eq!(s.max_connection_days(), Some(183), "{bad}");
    }
}

/// Compte connecté avant l'arrivée du réglage, ou horloge reculée : jamais déconnecté par surprise.
#[test]
fn unknown_or_future_sign_in_dates_start_counting_now() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::new(d.path());
    assert!(!s.connection_over("camille", T0));
    assert!(!s.connection_over("camille", T0 + 182 * DAY));
    assert!(s.connection_over("camille", T0 + 183 * DAY), "compté depuis la première fois");
    s.note_sign_in("zoe", Some(T0 + 500 * DAY)).unwrap();
    assert!(!s.connection_over("zoe", T0));
    assert!(s.connection_over("zoe", T0 + 183 * DAY));
    // Déconnexion : date oubliée, sans toucher aux autres comptes ; fichier abîmé : pas d'erreur.
    s.note_sign_in("zoe", None).unwrap();
    assert!(s.connection_over("camille", T0 + 183 * DAY));
    std::fs::write(d.path().join("github-sign-ins.json"), "abîmé").unwrap();
    assert!(!s.connection_over("camille", T0 + 183 * DAY));
}
