// Outils de l'administrateur d'une équipe, et renommage / déplacement d'un projet.
// GitHub est un petit serveur imité (jamais le vrai) ; les dossiers, eux, sont de vrais dossiers.
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use chrono::{DateTime, TimeZone, Utc};
use typhive_core::git::Git;
use typhive_core::github::{account_order, best_account, rename_account, GitHub};
use typhive_core::org_admin::*;
use typhive_core::project::{move_by_copy, relocate};
use typhive_core::team::{inside, SubTeam};

type Log = Arc<Mutex<Vec<String>>>;

/// Répond selon « MÉTHODE chemin » (404 sinon) et note « MÉTHODE chemin corps ». Un statut 301 redirige vers `corps`.
fn github(rules: Vec<(&'static str, u16, &'static str)>) -> (GitHub, Log) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let (log, base) = (Log::default(), url.clone());
    let l2 = log.clone();
    std::thread::spawn(move || {
        for s in listener.incoming() {
            let Ok(mut s) = s else { return };
            let (mut buf, mut tmp) = (vec![], [0u8; 8192]);
            let head_end = loop {
                let n = s.read(&mut tmp).unwrap_or(0);
                if n == 0 { break buf.len(); }
                buf.extend_from_slice(&tmp[..n]);
                if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") { break p + 4; }
            };
            let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
            let len: usize = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap())).unwrap_or(0);
            while buf.len() < head_end + len {
                let n = s.read(&mut tmp).unwrap_or(0);
                if n == 0 { break; }
                buf.extend_from_slice(&tmp[..n]);
            }
            let first = head.lines().next().unwrap_or("").rsplit_once(' ').map(|x| x.0.to_string()).unwrap_or_default();
            l2.lock().unwrap().push(format!("{first} {}", String::from_utf8_lossy(&buf[head_end..])).trim().to_string());
            let (status, body) = rules.iter().find(|r| first == r.0 || first.starts_with(&format!("{}?", r.0))).map(|r| (r.1, r.2)).unwrap_or((404, "{}"));
            let resp = if status == 301 {
                format!("HTTP/1.1 301 X\r\nLocation: {base}{body}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            } else {
                format!("HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
            };
            let _ = s.write_all(resp.as_bytes());
        }
    });
    (GitHub::new("t").with_api(url), log)
}

fn now() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 12, 11, 10, 30, 0).unwrap()
}
fn log_of(l: &Log) -> Vec<String> {
    l.lock().unwrap().clone()
}
fn op(json: &str) -> OrgOp {
    serde_json::from_str(json).unwrap()
}

const REPO_B: &str = r#"{"name":"typhive-equipe-b","full_name":"labo/typhive-equipe-b","private":true,"html_url":"h","clone_url":"c"}"#;

#[test]
fn the_permission_is_read_from_the_granted_scopes() {
    assert!(scopes_allow_org_admin(Some("repo, admin:org, user")));
    assert!(!scopes_allow_org_admin(Some("repo, read:org, admin:org_hook")));
    assert!(!scopes_allow_org_admin(Some("")));
    assert!(scopes_allow_org_admin(None), "GitHub ne le dit pas : il décidera");
}

#[tokio::test]
async fn members_are_invited_by_login_or_email_and_removed() {
    let (gh, log) = github(vec![
        ("PUT /orgs/labo/memberships/malik", 200, r#"{"state":"pending","role":"member"}"#),
        ("PUT /orgs/labo/memberships/lea", 200, r#"{"state":"active","role":"admin"}"#),
        ("POST /orgs/labo/invitations", 201, "{}"),
        ("DELETE /orgs/labo/memberships/lea", 204, ""),
        ("DELETE /orgs/labo/invitations/7", 204, ""),
    ]);
    let run = |o: &'static str| { let gh = &gh; async move { gh.org_admin("labo", &op(o), &[], now()).await } };
    assert!(run(r#"{"kind":"set_member","who":" @malik ","admin":false}"#).await.unwrap().pending);
    assert!(!run(r#"{"kind":"set_member","who":"lea","admin":true}"#).await.unwrap().pending, "déjà membre : rôle changé tout de suite");
    assert!(run(r#"{"kind":"set_member","who":"zoe@labo.ch","admin":false}"#).await.unwrap().pending);
    run(r#"{"kind":"remove_member","login":"lea"}"#).await.unwrap();
    run(r#"{"kind":"cancel_invitation","id":7}"#).await.unwrap();
    assert_eq!(log_of(&log), vec![
        r#"PUT /orgs/labo/memberships/malik {"role":"member"}"#,
        r#"PUT /orgs/labo/memberships/lea {"role":"admin"}"#,
        r#"POST /orgs/labo/invitations {"email":"zoe@labo.ch","role":"direct_member"}"#,
        "DELETE /orgs/labo/memberships/lea",
        "DELETE /orgs/labo/invitations/7",
    ]);
    // Ce qui ne peut pas être un nom n'est jamais envoyé.
    for who in ["a/b", "", "x y", "zoe@", "a b@c.d", "../orgs"] {
        assert!(gh.org_admin("labo", &OrgOp::SetMember { who: who.into(), admin: false }, &[], now()).await.is_err(), "{who}");
    }
    assert!(gh.org_admin("la/bo", &op(r#"{"kind":"cancel_invitation","id":7}"#), &[], now()).await.is_err());
    assert_eq!(log_of(&log).len(), 5);
}

#[tokio::test]
async fn refusals_are_explained() {
    let (gh, _) = github(vec![("PUT /orgs/labo/memberships/lea", 403, r#"{"message":"You must be an admin"}"#)]);
    let e = gh.org_admin("labo", &op(r#"{"kind":"set_member","who":"lea","admin":true}"#), &[], now()).await.unwrap_err().to_string();
    assert!(e.contains("administrateur") && e.contains("You must be an admin"), "{e}");
    let e = gh.org_admin("labo", &op(r#"{"kind":"set_member","who":"personne","admin":true}"#), &[], now()).await.unwrap_err().to_string();
    assert!(e.contains("ne trouve pas"), "{e}");
}

#[tokio::test]
async fn subteams_are_created_and_moved() {
    let (gh, log) = github(vec![
        ("GET /orgs/labo/teams/redaction", 200, r#"{"id":42,"name":"Rédaction","slug":"redaction"}"#),
        ("POST /orgs/labo/teams", 201, r#"{"id":43,"name":"Relecture","slug":"relecture"}"#),
        ("PATCH /orgs/labo/teams/relecture", 200, r#"{"id":43,"name":"Relecture","slug":"relecture"}"#),
    ]);
    let d = gh.org_admin("labo", &op(r#"{"kind":"create_team","name":" Relecture ","description":"","parent":"redaction","secret":true}"#), &[], now()).await.unwrap();
    assert_eq!(d.sub.as_deref(), Some("relecture"));
    gh.org_admin("labo", &op(r#"{"kind":"move_team","sub":"relecture","parent":"redaction"}"#), &[], now()).await.unwrap();
    gh.org_admin("labo", &op(r#"{"kind":"move_team","sub":"relecture","parent":null}"#), &[], now()).await.unwrap();
    let l = log_of(&log);
    let body = |i: usize| -> serde_json::Value { serde_json::from_str(&l[i][l[i].find('{').unwrap()..]).unwrap() };
    assert_eq!(body(1), serde_json::json!({ "name": "Relecture", "description": "", "privacy": "closed", "parent_team_id": 42 }), "contenue : jamais secrète");
    assert_eq!(body(4), serde_json::json!({ "parent_team_id": 42, "privacy": "closed" }));
    assert_eq!(body(5), serde_json::json!({ "parent_team_id": null }));
    // Dans elle-même, ou dans une sous-équipe qu'elle contient : refusé sans rien demander à GitHub.
    for p in ["relecture", "figures"] {
        let o = OrgOp::MoveTeam { sub: "relecture".into(), parent: Some(p.into()) };
        assert!(gh.org_admin("labo", &o, &["figures".into()], now()).await.is_err());
    }
    assert_eq!(log_of(&log).len(), 6);
    assert!(gh.org_admin("labo", &op(r#"{"kind":"create_team","name":"  ","description":"","parent":null,"secret":false}"#), &[], now()).await.is_err());
}

#[tokio::test]
async fn renaming_a_subteam_takes_its_reminders_along() {
    let (gh, log) = github(vec![
        ("GET /orgs/labo/teams/a", 200, r#"{"id":1,"name":"A","slug":"a"}"#),
        ("PATCH /orgs/labo/teams/a", 200, r#"{"id":1,"name":"B","slug":"b"}"#),
        ("PATCH /repos/labo/typhive-equipe-a", 200, REPO_B),
    ]);
    let d = gh.org_admin("labo", &op(r#"{"kind":"edit_team","sub":"a","name":"B","description":"d"}"#), &[], now()).await.unwrap();
    assert_eq!(d.sub.as_deref(), Some("b"));
    assert_eq!(log_of(&log)[1..], [r#"PATCH /orgs/labo/teams/a {"description":"d","name":"B"}"#, r#"PATCH /repos/labo/typhive-equipe-a {"name":"typhive-equipe-b"}"#]);
}

#[tokio::test]
async fn a_subteam_keeps_its_name_if_its_reminders_cannot_follow() {
    let (gh, log) = github(vec![
        ("GET /orgs/labo/teams/a", 200, r#"{"id":1,"name":"A","slug":"a","description":"avant"}"#),
        ("PATCH /orgs/labo/teams/a", 200, r#"{"id":1,"name":"B","slug":"b"}"#),
        ("PATCH /orgs/labo/teams/b", 200, r#"{"id":1,"name":"A","slug":"a"}"#),
        ("PATCH /repos/labo/typhive-equipe-a", 422, r#"{"message":"name already exists"}"#),
    ]);
    let e = gh.org_admin("labo", &op(r#"{"kind":"edit_team","sub":"a","name":"B","description":""}"#), &[], now()).await.unwrap_err().to_string();
    assert!(e.contains("garde son nom"), "{e}");
    assert_eq!(log_of(&log).last().unwrap(), r#"PATCH /orgs/labo/teams/b {"description":"avant","name":"A"}"#);
}

#[tokio::test]
async fn a_new_subteam_never_shows_the_reminders_of_an_older_one() {
    // « a » a été renommée « b » : GitHub redirige encore l'ancien dépôt vers celui de « b ».
    let (gh, log) = github(vec![
        ("POST /orgs/labo/teams", 201, r#"{"id":9,"name":"A","slug":"a"}"#),
        ("GET /repos/labo/typhive-equipe-a", 301, "/repos/labo/typhive-equipe-b"),
        ("GET /repos/labo/typhive-equipe-b", 200, REPO_B),
        ("GET /orgs/labo/teams/a", 200, r#"{"id":9,"name":"A","slug":"a"}"#),
        ("POST /orgs/labo/repos", 201, REPO_B),
        ("PUT /orgs/labo/teams/a/repos/labo/typhive-equipe-a", 204, ""),
    ]);
    gh.org_admin("labo", &op(r#"{"kind":"create_team","name":"A","description":"","parent":null,"secret":false}"#), &[], now()).await.unwrap();
    let l = log_of(&log);
    assert!(l.iter().any(|x| x.starts_with("POST /orgs/labo/repos") && x.contains(r#""name":"typhive-equipe-a""#) && x.contains(r#""private":true"#)), "{l:?}");
    assert!(l.last().unwrap().starts_with("PUT /orgs/labo/teams/a/repos/labo/typhive-equipe-a"));
}

#[tokio::test]
async fn deleting_a_subteam_sets_its_reminders_aside() {
    let (gh, log) = github(vec![("DELETE /orgs/labo/teams/a", 204, ""), ("PATCH /repos/labo/typhive-equipe-a", 200, REPO_B)]);
    gh.org_admin("labo", &op(r#"{"kind":"delete_team","sub":"a"}"#), &["a1".into()], now()).await.unwrap();
    assert_eq!(log_of(&log), vec![
        "DELETE /orgs/labo/teams/a",
        r#"PATCH /repos/labo/typhive-equipe-a {"name":"typhive-equipe-ancien-202612111030-a"}"#,
        r#"PATCH /repos/labo/typhive-equipe-a1 {"name":"typhive-equipe-ancien-202612111030-a1"}"#,
    ]);
    // Refusée : aucun dépôt n'est touché.
    let (gh, log) = github(vec![("DELETE /orgs/labo/teams/a", 403, "{}")]);
    assert!(gh.org_admin("labo", &op(r#"{"kind":"delete_team","sub":"a"}"#), &[], now()).await.is_err());
    assert_eq!(log_of(&log).len(), 1);
}

#[tokio::test]
async fn projects_and_people_of_a_subteam() {
    let (gh, log) = github(vec![
        ("PUT /orgs/labo/teams/a/memberships/lea", 200, r#"{"state":"active"}"#),
        ("DELETE /orgs/labo/teams/a/memberships/lea", 204, ""),
        ("PUT /orgs/labo/teams/a/repos/labo/these", 204, ""),
        ("DELETE /orgs/labo/teams/a/repos/labo/these", 204, ""),
        ("GET /orgs/labo/members", 200, r#"[{"login":"lea"}]"#),
        ("GET /orgs/labo/invitations", 200, r#"[{"id":7,"login":null,"email":"zoe@labo.ch"},{"id":8,"login":"malik"},{"id":9}]"#),
    ]);
    for o in [
        r#"{"kind":"add_to_team","sub":"a","login":"lea"}"#,
        r#"{"kind":"remove_from_team","sub":"a","login":"lea"}"#,
        r#"{"kind":"give_project","sub":"a","repo":"labo/these","write":true}"#,
        r#"{"kind":"give_project","sub":"a","repo":"labo/these","write":false}"#,
        r#"{"kind":"take_project","sub":"a","repo":"labo/these"}"#,
    ] {
        gh.org_admin("labo", &op(o), &[], now()).await.unwrap();
    }
    let l = log_of(&log);
    assert!(l[2].ends_with(r#"{"permission":"push"}"#) && l[3].ends_with(r#"{"permission":"pull"}"#), "{l:?}");
    assert!(gh.org_admin("labo", &op(r#"{"kind":"take_project","sub":"a","repo":"these"}"#), &[], now()).await.is_err());
    assert_eq!(gh.org_admins("labo").await.unwrap(), vec!["lea"]);
    let inv = gh.org_invitations("labo").await.unwrap();
    assert_eq!(inv.iter().map(|i| i.name.as_str()).collect::<Vec<_>>(), vec!["zoe@labo.ch", "malik"]);
}

#[tokio::test]
async fn renaming_a_repository() {
    let (gh, _) = github(vec![("PATCH /repos/labo/a", 200, REPO_B), ("PATCH /repos/labo/pris", 422, "{}"), ("PATCH /repos/labo/autre", 403, "{}")]);
    assert_eq!(gh.rename_repo("labo", "a", "typhive-equipe-b").await.unwrap().unwrap().name, "typhive-equipe-b");
    assert!(gh.rename_repo("labo", "absent", "x").await.unwrap().is_none());
    assert!(gh.rename_repo("labo", "pris", "x").await.unwrap_err().to_string().contains("un autre projet"));
    assert!(gh.rename_repo("labo", "autre", "x").await.unwrap_err().to_string().contains("administrateur"));
    assert!(gh.rename_repo("labo", "a", "un nom").await.is_err(), "nom impossible : jamais envoyé");
}

#[test]
fn subteams_contained_at_every_level() {
    let s = |slug: &str, parent: Option<&str>| SubTeam { parent_slug: parent.map(String::from), ..serde_json::from_value(serde_json::json!({ "slug": slug, "name": slug })).unwrap() };
    let list = [s("a", None), s("b", Some("a")), s("c", Some("b")), s("d", None), s("x", Some("y")), s("y", Some("x"))];
    assert_eq!(inside(&list, "a"), vec!["b", "c"]);
    assert!(inside(&list, "d").is_empty());
    assert_eq!(inside(&list, "x"), vec!["y"], "données en boucle : pas de blocage");
}

// ───────────── renommer et déplacer le dossier d'un projet ─────────────

fn project(dir: &Path) -> PathBuf {
    let root = dir.join("these");
    std::fs::create_dir_all(root.join("chapitres/vide")).unwrap();
    std::fs::write(root.join("main.typ"), "= Thèse").unwrap();
    std::fs::write(root.join("chapitres/é un.typ"), "texte").unwrap();
    if Git::available().is_some() {
        let g = Git::new(&root);
        g.init().unwrap();
        g.set_identity("Cam", "cam@x.y").unwrap();
        g.stage_all().unwrap();
        g.commit("un", "").unwrap();
    }
    root
}
fn intact(root: &Path) {
    assert_eq!(std::fs::read_to_string(root.join("main.typ")).unwrap(), "= Thèse");
    assert_eq!(std::fs::read_to_string(root.join("chapitres/é un.typ")).unwrap(), "texte");
    assert!(root.join("chapitres/vide").is_dir());
    if Git::available().is_some() {
        assert_eq!(Git::new(root).log(5).unwrap().len(), 1);
        assert!(Git::new(root).status().unwrap().files.is_empty(), "rien ne paraît modifié");
    }
}

#[test]
fn a_project_is_renamed_and_moved_with_its_history() {
    let tmp = tempfile::tempdir().unwrap();
    let root = project(tmp.path());
    let r = relocate(&root, tmp.path(), "Mémoire : version 2").unwrap();
    assert_eq!(r.path, tmp.path().join("Mémoire - version 2"));
    assert!(!root.exists() && !r.left_behind);
    intact(&r.path);
    let m = relocate(&r.path, &tmp.path().join("Cours/2026"), "Mémoire - version 2").unwrap();
    assert_eq!(m.path, tmp.path().join("Cours/2026").join("Mémoire - version 2"));
    intact(&m.path);
    // Seule la casse change.
    let c = relocate(&m.path, m.path.parent().unwrap(), "mémoire - VERSION 2").unwrap();
    let names: Vec<_> = std::fs::read_dir(c.path.parent().unwrap()).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(names, vec!["mémoire - VERSION 2"]);
    intact(&c.path);
}

#[test]
fn a_project_is_never_lost_when_the_change_is_impossible() {
    let tmp = tempfile::tempdir().unwrap();
    let root = project(tmp.path());
    std::fs::create_dir(tmp.path().join("pris")).unwrap();
    for (parent, name) in [(tmp.path().to_path_buf(), "pris"), (tmp.path().to_path_buf(), "a/b"), (tmp.path().to_path_buf(), " . "), (root.clone(), "dedans"), (root.join("chapitres"), "x")] {
        assert!(relocate(&root, &parent, name).is_err(), "{name}");
        intact(&root);
    }
    assert!(relocate(&tmp.path().join("absent"), tmp.path(), "x").is_err());
    assert_eq!(relocate(&root, tmp.path(), "these").unwrap().path, root, "même nom : rien à faire");
}

#[cfg(windows)]
#[test]
fn a_folder_in_use_is_left_as_it_was_with_a_clear_message() {
    use std::os::windows::fs::OpenOptionsExt;
    let tmp = tempfile::tempdir().unwrap();
    let root = project(tmp.path());
    let busy = std::fs::OpenOptions::new().read(true).share_mode(0).open(root.join("main.typ")).unwrap();
    let e = relocate(&root, tmp.path(), "autre").unwrap_err().to_string();
    assert!(e.contains("ouvert dans un autre programme"), "{e}");
    assert!(!tmp.path().join("autre").exists());
    drop(busy);
    intact(&root);
    intact(&relocate(&root, tmp.path(), "autre").unwrap().path);
}

#[test]
fn another_disk_everything_is_copied_then_the_original_removed() {
    let tmp = tempfile::tempdir().unwrap();
    let root = project(tmp.path());
    let dest = tmp.path().join("cle-usb");
    let r = move_by_copy(&root, &dest).unwrap();
    assert!(!r.left_behind && !root.exists(), "les fichiers protégés de Git sont supprimés aussi");
    intact(&dest);
}

#[test]
fn backups_follow_the_project() {
    let (data, tmp) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let root = project(tmp.path());
    typhive_core::backup::create(data.path(), &root).unwrap().unwrap();
    let to = relocate(&root, tmp.path(), "nouveau").unwrap().path;
    typhive_core::backup::follow(data.path(), &root, &to);
    assert_eq!(typhive_core::backup::list(data.path(), &to).len(), 1);
    assert!(typhive_core::backup::list(data.path(), &root).is_empty());
}

// ---------- plusieurs comptes GitHub : lequel pour ce projet ? ----------

const WRITE: &str = r#"{"name":"these","full_name":"labo/these","private":true,"html_url":"h","clone_url":"c","permissions":{"push":true,"admin":false}}"#;
const READ: &str = r#"{"name":"these","full_name":"labo/these","private":false,"html_url":"h","clone_url":"c","permissions":{"push":false,"admin":false}}"#;
const THESE: &str = "GET /repos/labo/these";

#[tokio::test]
async fn the_account_that_can_write_is_chosen() {
    let gh = |status, body| github(vec![(THESE, status, body)]).0;
    let best = |list: Vec<(&str, GitHub)>| {
        let list: Vec<_> = list.into_iter().map(|(l, g)| (l.to_string(), g)).collect();
        async move { best_account(list, "labo", "these").await }
    };
    assert_eq!(best(vec![("perso", gh(404, "{}")), ("ecole", gh(200, WRITE))]).await.unwrap().as_deref(), Some("ecole"));
    assert_eq!(best(vec![("perso", gh(200, READ)), ("ecole", gh(200, WRITE))]).await.unwrap().as_deref(), Some("ecole"), "lire ne suffit pas");
    assert_eq!(best(vec![("perso", gh(404, "{}")), ("ecole", gh(200, READ))]).await.unwrap().as_deref(), Some("ecole"), "à défaut, celui qui peut lire");
    assert_eq!(best(vec![("expire", gh(401, "{}")), ("perso", gh(404, "{}"))]).await.unwrap(), None, "aucun : on ne change rien");
    assert!(best(vec![("perso", gh(500, "{}")), ("ecole", gh(200, WRITE))]).await.is_err(), "GitHub en panne : on ne tranche pas au hasard");
    // Le premier qui peut écrire suffit : les suivants ne sont pas interrogés.
    let (second, log) = github(vec![(THESE, 200, WRITE)]);
    assert_eq!(best(vec![("a", gh(200, WRITE)), ("b", second)]).await.unwrap().as_deref(), Some("a"));
    assert!(log_of(&log).is_empty());
}

#[test]
fn accounts_are_tried_in_a_sensible_order() {
    let known: Vec<String> = ["perso", "Ecole", "labo"].map(String::from).into();
    assert_eq!(account_order(&known, Some("ecole"), "Labo", Some("perso")), ["Ecole", "labo", "perso"]);
    assert_eq!(account_order(&known, Some("parti"), "autre", Some("Ecole")), ["Ecole", "perso", "labo"], "un compte déconnecté est ignoré");
    assert_eq!(account_order(&[], None, "x", None), Vec::<String>::new());
}

// ---------- renommer un projet : réservé à son administrateur ----------

const ADMIN: &str = r#"{"name":"these","full_name":"labo/these","private":true,"html_url":"h","clone_url":"c","permissions":{"push":true,"admin":true}}"#;

#[tokio::test]
async fn only_an_administrator_may_rename_a_project() {
    let gh = |status, body| github(vec![(THESE, status, body)]).0;
    let right = |list: Vec<(&str, GitHub)>, owner: &'static str| {
        let known: Vec<String> = list.iter().map(|(l, _)| l.to_string()).collect();
        let list: Vec<_> = list.into_iter().map(|(l, g)| (l.to_string(), g)).collect();
        async move { rename_account(&known, list, owner, "these").await.map_err(|e| e.to_string()) }
    };
    // Écrire ou lire ne suffit pas, ne rien voir non plus.
    for (status, body) in [(200, WRITE), (200, READ), (404, "{}"), (401, "{}")] {
        assert!(right(vec![("cam", gh(status, body))], "labo").await.unwrap_err().contains("Seul un administrateur du projet « labo/these »"), "{status}");
    }
    assert_eq!(right(vec![("cam", gh(200, ADMIN))], "labo").await.unwrap(), ("cam".into(), "labo/these".into()));
    assert_eq!(right(vec![("perso", gh(200, WRITE)), ("ecole", gh(200, ADMIN))], "labo").await.unwrap().0, "ecole", "un autre de mes comptes l'est");
    // Sans réponse de GitHub, on ne sait pas : refusé, avec la raison.
    assert!(right(vec![("cam", gh(500, "{}"))], "labo").await.unwrap_err().contains("Impossible de vérifier"));
    assert!(right(vec![], "labo").await.unwrap_err().contains("Connectez-vous"));
    assert!(rename_account(&["cam".into()], vec![], "labo", "these").await.unwrap_err().to_string().contains("Impossible de vérifier"));
    // Mon propre dépôt : toujours permis, sans même interroger GitHub (hors ligne compris).
    assert_eq!(rename_account(&["Cam".into()], vec![], "cam", "these").await.unwrap(), ("Cam".into(), "cam/these".into()));
}
