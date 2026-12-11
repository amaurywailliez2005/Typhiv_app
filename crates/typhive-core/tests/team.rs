// Espace « Équipe » : rappels internes, regroupement des projets par équipe, copies locales, et échanges avec GitHub
// (contre un petit serveur imité, jamais contre le vrai GitHub).
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use base64::Engine;
use chrono::{TimeZone, Utc};
use typhive_core::github::{GitHub, Org, PutOutcome, Repo};
use typhive_core::team::*;

#[derive(Debug, Clone)]
struct Req {
    method: String,
    path: String,
    body: String,
}

/// Mini serveur HTTP : répond dans l'ordre aux requêtes et les enregistre.
fn serve(responses: Vec<(u16, String)>) -> (String, Arc<Mutex<Vec<Req>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let log = Arc::new(Mutex::new(vec![]));
    let l2 = log.clone();
    std::thread::spawn(move || {
        for (status, body) in responses {
            let Ok((mut s, _)) = listener.accept() else { return };
            let mut buf = vec![];
            let mut tmp = [0u8; 8192];
            let head_end = loop {
                let n = s.read(&mut tmp).unwrap();
                if n == 0 { break buf.len(); }
                buf.extend_from_slice(&tmp[..n]);
                if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") { break p + 4; }
            };
            let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
            let clen: usize = head
                .lines()
                .find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap()))
                .unwrap_or(0);
            while buf.len() < head_end + clen {
                let n = s.read(&mut tmp).unwrap();
                if n == 0 { break; }
                buf.extend_from_slice(&tmp[..n]);
            }
            let first = head.lines().next().unwrap().to_string();
            let mut it = first.split(' ');
            l2.lock().unwrap().push(Req {
                method: it.next().unwrap().into(),
                path: it.next().unwrap().into(),
                body: String::from_utf8_lossy(&buf[head_end..head_end + clen]).into(),
            });
            let resp = format!(
                "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            s.write_all(resp.as_bytes()).unwrap();
        }
    });
    (url, log)
}

fn now() -> chrono::DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 12, 7, 10, 0, 0).unwrap()
}

fn add(text: &str, due: Option<&str>, project: Option<&str>) -> ReminderOp {
    ReminderOp::Add { text: text.into(), due: due.map(String::from), project: project.map(String::from) }
}

/// Réponse GitHub « contenu d'un fichier » (texte encodé en base64, découpé en lignes comme le fait GitHub).
fn content_json(text: &str, sha: &str) -> String {
    let b64 = base64::engine::general_purpose::STANDARD.encode(text);
    let wrapped: Vec<String> = b64.as_bytes().chunks(60).map(|c| String::from_utf8_lossy(c).into_owned()).collect();
    serde_json::json!({ "sha": sha, "content": wrapped.join("\n"), "encoding": "base64" }).to_string()
}

fn put_body(r: &Req) -> (serde_json::Value, Vec<Reminder>) {
    let v: serde_json::Value = serde_json::from_str(&r.body).unwrap();
    let text = String::from_utf8(base64::engine::general_purpose::STANDARD.decode(v["content"].as_str().unwrap()).unwrap()).unwrap();
    (v, parse_reminders(&text).unwrap())
}

// ───────────── rappels : règles ─────────────

#[test]
fn an_empty_file_means_no_reminder_and_a_broken_file_is_refused() {
    assert!(parse_reminders("").unwrap().is_empty());
    assert!(parse_reminders("  \n").unwrap().is_empty());
    let e = parse_reminders("{ pas du json").unwrap_err().to_string();
    assert!(e.contains("abîmé") && e.contains("n'a pas été modifié"), "{e}");
}

#[test]
fn reminders_survive_a_round_trip_through_the_file() {
    let list = apply(vec![], &add("Rendre le chapitre 2", Some("2026-12-12"), Some("memoire")), "alice", now(), "id1").unwrap();
    let text = render_reminders(&list);
    assert!(text.contains("\"version\": 1"));
    assert_eq!(parse_reminders(&text).unwrap(), list);
    // Champs inconnus (version future de Typhive) : ignorés sans erreur.
    let future = r#"{"version":2,"reminders":[{"id":"x","text":"t","author":"bob","created":"2026-01-01T00:00:00Z","color":"red"}]}"#;
    assert_eq!(parse_reminders(future).unwrap()[0].text, "t");
}

#[test]
fn adding_a_reminder_records_who_and_when() {
    let list = apply(vec![], &add("  Relire l'introduction  ", None, None), "alice", now(), "alice-1").unwrap();
    let r = &list[0];
    assert_eq!((r.id.as_str(), r.text.as_str(), r.author.as_str()), ("alice-1", "Relire l'introduction", "alice"));
    assert_eq!(r.created, "2026-12-07T10:00:00Z");
    assert_eq!((r.due.clone(), r.project.clone(), r.done_by.clone()), (None, None, None));
    // Date et projet vides = aucun.
    let list = apply(vec![], &add("x", Some(" "), Some("")), "a", now(), "i").unwrap();
    assert_eq!((list[0].due.clone(), list[0].project.clone()), (None, None));
}

#[test]
fn invalid_reminders_are_refused_with_a_clear_message() {
    let e = |op: ReminderOp| apply(vec![], &op, "a", now(), "i").unwrap_err().to_string();
    assert!(e(add("   ", None, None)).contains("vide"));
    assert!(e(add(&"x".repeat(MAX_TEXT + 1), None, None)).contains("trop long"));
    assert!(apply(vec![], &add(&"é".repeat(MAX_TEXT), None, None), "a", now(), "i").is_ok(), "on compte des caractères, pas des octets");
    for bad in ["12/12/2026", "2026-13-01", "2026-02-30", "demain", "2026-1-5"] {
        assert!(e(add("x", Some(bad), None)).contains("Date invalide"), "{bad}");
    }
    assert!(e(add("x", None, Some("../autre"))).contains("Projet invalide"));
}

#[test]
fn marking_done_keeps_the_first_person_and_can_be_undone() {
    let list = apply(vec![], &add("Imprimer", None, None), "alice", now(), "r1").unwrap();
    let later = now() + chrono::Duration::hours(1);
    let list = apply(list, &ReminderOp::SetDone { id: "r1".into(), done: true }, "bob", later, "_").unwrap();
    assert_eq!(list[0].done_by.as_deref(), Some("bob"));
    assert_eq!(list[0].done_at.as_deref(), Some("2026-12-07T11:00:00Z"));
    // Une 2e personne qui coche aussi (en même temps) ne remplace pas la première.
    let again = apply(list.clone(), &ReminderOp::SetDone { id: "r1".into(), done: true }, "carol", later, "_").unwrap();
    assert_eq!(again[0].done_by.as_deref(), Some("bob"));
    let undone = apply(again, &ReminderOp::SetDone { id: "r1".into(), done: false }, "carol", later, "_").unwrap();
    assert_eq!((undone[0].done_by.clone(), undone[0].done_at.clone()), (None, None));
}

#[test]
fn a_reminder_already_deleted_by_a_colleague_changes_nothing() {
    let list = apply(vec![], &add("A", None, None), "a", now(), "r1").unwrap();
    assert_eq!(apply(list.clone(), &ReminderOp::SetDone { id: "zzz".into(), done: true }, "b", now(), "_").unwrap(), list);
    assert_eq!(apply(list.clone(), &ReminderOp::Delete { id: "zzz".into() }, "b", now(), "_").unwrap(), list);
    assert!(apply(list, &ReminderOp::Delete { id: "r1".into() }, "b", now(), "_").unwrap().is_empty());
}

#[test]
fn old_done_reminders_disappear_but_old_open_ones_stay() {
    let old = Reminder {
        id: "old".into(), text: "fait il y a longtemps".into(), due: None, project: None, author: "a".into(),
        created: "2026-01-01T00:00:00Z".into(), done_by: Some("a".into()), done_at: Some("2026-08-01T00:00:00Z".into()),
    };
    let recent = Reminder { id: "recent".into(), done_at: Some("2026-11-30T00:00:00Z".into()), ..old.clone() };
    let open = Reminder { id: "open".into(), done_by: None, done_at: None, ..old.clone() };
    let list = apply(vec![old, recent, open], &add("nouveau", None, None), "a", now(), "new").unwrap();
    let ids: Vec<&str> = list.iter().map(|r| r.id.as_str()).collect();
    assert!(!ids.contains(&"old") && ids.contains(&"recent") && ids.contains(&"open") && ids.contains(&"new"), "{ids:?}");
}

#[test]
fn reminders_are_sorted_by_due_date_then_done_ones_last() {
    let mut list = vec![];
    for (id, due) in [("sans", None), ("tard", Some("2027-01-10")), ("tot", Some("2026-12-08"))] {
        list = apply(list, &add(id, due, None), "a", now(), id).unwrap();
    }
    list = apply(list, &ReminderOp::SetDone { id: "tot".into(), done: true }, "a", now(), "_").unwrap();
    let ids: Vec<&str> = list.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["tard", "sans", "tot"]);
}

#[test]
fn too_many_open_reminders_are_refused() {
    let mut list = vec![];
    for i in 0..MAX_OPEN {
        list.push(Reminder { id: format!("r{i}"), text: "x".into(), due: None, project: None, author: "a".into(), created: String::new(), done_by: None, done_at: None });
    }
    let e = apply(list.clone(), &add("encore", None, None), "a", now(), "n").unwrap_err().to_string();
    assert!(e.contains(&MAX_OPEN.to_string()), "{e}");
    // Une fois un rappel coché, on peut de nouveau en ajouter.
    let list = apply(list, &ReminderOp::SetDone { id: "r0".into(), done: true }, "a", now(), "_").unwrap();
    assert!(apply(list, &add("encore", None, None), "a", now(), "n").is_ok());
}

#[test]
fn commit_messages_and_ids_are_readable() {
    assert_eq!(commit_message(&add("Rendre le rapport", None, None)), "Rappel ajouté : Rendre le rapport");
    assert_eq!(commit_message(&add(&"a".repeat(100), None, None)).chars().count(), "Rappel ajouté : ".chars().count() + 60);
    assert_eq!(commit_message(&ReminderOp::Delete { id: "x".into() }), "Rappel supprimé");
    let id = new_id("Alice", now());
    assert!(id.starts_with("alice-"));
    assert_ne!(id, new_id("Alice", now() + chrono::Duration::milliseconds(1)));
}

#[test]
fn the_interface_sends_changes_in_this_exact_shape() {
    let op: ReminderOp = serde_json::from_str(r#"{"kind":"add","text":"t","due":"2026-12-24","project":null}"#).unwrap();
    assert_eq!(op, add("t", Some("2026-12-24"), None));
    let op: ReminderOp = serde_json::from_str(r#"{"kind":"set_done","id":"x","done":true}"#).unwrap();
    assert_eq!(op, ReminderOp::SetDone { id: "x".into(), done: true });
    let op: ReminderOp = serde_json::from_str(r#"{"kind":"delete","id":"x"}"#).unwrap();
    assert_eq!(op, ReminderOp::Delete { id: "x".into() });
}

// ───────────── projets regroupés par équipe ─────────────

fn repo(owner: &str, kind: &str, name: &str, pushed: &str, push: bool) -> Repo {
    serde_json::from_value(serde_json::json!({
        "name": name, "full_name": format!("{owner}/{name}"), "private": true,
        "html_url": format!("https://github.com/{owner}/{name}"), "clone_url": format!("https://github.com/{owner}/{name}.git"),
        "description": "", "owner": { "login": owner, "type": kind }, "pushed_at": pushed,
        "permissions": { "admin": false, "push": push, "pull": true }
    }))
    .unwrap()
}

#[test]
fn the_right_to_write_is_read_from_github() {
    assert_eq!(repo("labo", "Organization", "r", "", true).can_write(), Some(true));
    assert_eq!(repo("labo", "Organization", "r", "", false).can_write(), Some(false));
    let mut admin = repo("labo", "Organization", "r", "", false);
    admin.permissions.as_mut().unwrap().admin = true;
    assert_eq!(admin.can_write(), Some(true));
    admin.archived = true;
    assert_eq!(admin.can_write(), Some(false), "dépôt archivé : plus personne ne peut y écrire");
    let mut unknown = repo("labo", "Organization", "r", "", true);
    unknown.permissions = None;
    assert_eq!(unknown.can_write(), None);
}

#[test]
fn projects_are_grouped_by_team_most_recent_first() {
    let orgs = vec![Org { login: "Labo-B".into(), avatar_url: "a.png".into() }, Org { login: "vide".into(), avatar_url: String::new() }];
    let repos = vec![
        repo("labo-b", "Organization", "ancien", "2026-01-01T00:00:00Z", true),
        repo("labo-b", "Organization", "recent", "2026-12-01T00:00:00Z", false),
        repo("labo-b", "Organization", "typhive-equipe", "2026-12-06T00:00:00Z", true),
        repo("alice", "User", "perso", "2026-12-05T00:00:00Z", true),
        repo("asso", "Organization", "statuts", "2026-11-01T00:00:00Z", true),
    ];
    let teams = group_teams(&orgs, &repos);
    let names: Vec<&str> = teams.iter().map(|t| t.login.as_str()).collect();
    assert_eq!(names, ["asso", "Labo-B", "vide"], "triées par nom, sans tenir compte des majuscules ; les dépôts personnels n'en font pas partie");
    let labo = &teams[1];
    assert_eq!(labo.avatar_url, "a.png");
    let repos: Vec<(&str, bool)> = labo.repos.iter().map(|r| (r.name.as_str(), r.can_write)).collect();
    assert_eq!(repos, [("recent", false), ("ancien", true)], "le dépôt des rappels n'est pas un projet");
    assert!(labo.repos[0].description.is_none(), "description vide = aucune");
    assert!(teams[2].repos.is_empty(), "une équipe sans projet s'affiche quand même");
}

#[test]
fn admins_can_write_even_without_the_push_flag() {
    let mut r = repo("eq", "Organization", "p", "", false);
    r.permissions = Some(typhive_core::github::RepoPermissions { admin: true, push: false, pull: true });
    assert!(group_teams(&[], &[r.clone()])[0].repos[0].can_write);
    r.permissions = None;
    assert!(!group_teams(&[], &[r])[0].repos[0].can_write, "droits inconnus : lecture seule par prudence");
}

// ───────────── copies sur l'ordinateur ─────────────

#[test]
fn the_origin_address_is_read_from_the_git_config() {
    let cfg = "[core]\n\trepositoryformatversion = 0\n[remote \"upstream\"]\n\turl = https://github.com/autre/x.git\n[remote \"origin\"]\n\turl = https://github.com/Labo/memoire.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch \"main\"]\n\tremote = origin\n";
    assert_eq!(origin_from_git_config(cfg).as_deref(), Some("https://github.com/Labo/memoire.git"));
    assert_eq!(origin_from_git_config("[core]\n\tbare = false\n"), None);
    assert_eq!(origin_from_git_config("[remote \"origin\"]\n\tfetch = x\n[branch \"main\"]\n\turl = faux\n"), None, "une clé « url » d'une autre section ne compte pas");
}

#[test]
fn local_copies_are_found_and_marked_on_the_team_projects() {
    let tmp = tempfile::tempdir().unwrap();
    let mk = |name: &str, url: Option<&str>| -> PathBuf {
        let d = tmp.path().join(name);
        std::fs::create_dir_all(d.join(".git")).unwrap();
        if let Some(u) = url {
            std::fs::write(d.join(".git").join("config"), format!("[remote \"origin\"]\n\turl = {u}\n")).unwrap();
        }
        d
    };
    let a = mk("memoire", Some("https://github.com/Labo/memoire.git"));
    let a2 = mk("memoire-2", Some("git@github.com:labo/memoire.git"));
    mk("local", None);
    std::fs::create_dir_all(tmp.path().join("pas-git")).unwrap();
    let cands = candidate_dirs(&[a2.to_string_lossy().into_owned()], Some(tmp.path()));
    assert_eq!(cands[0], a2, "les projets récents passent en premier");
    let copies = local_copies(&cands);
    assert_eq!(copies.len(), 1);
    assert_eq!(copies["labo/memoire"], a2.to_string_lossy(), "le projet récent l'emporte");
    let mut teams = group_teams(&[], &[repo("labo", "Organization", "memoire", "", true), repo("labo", "Organization", "autre", "", true)]);
    mark_local(&mut teams, &copies);
    let marked: Vec<Option<String>> = teams[0].repos.iter().map(|r| r.local_path.clone()).collect();
    assert!(marked.contains(&Some(a2.to_string_lossy().into_owned())) && marked.contains(&None));
    let _ = a;
    // Dossier des projets inexistant : seulement les récents, sans erreur.
    assert_eq!(candidate_dirs(&["x".into()], Some(&tmp.path().join("nulle-part"))).len(), 1);
}

#[test]
fn a_free_folder_is_chosen_for_a_new_copy() {
    let tmp = tempfile::tempdir().unwrap();
    assert_eq!(free_dest(tmp.path(), "memoire").unwrap(), tmp.path().join("memoire"));
    std::fs::create_dir(tmp.path().join("memoire")).unwrap();
    std::fs::create_dir(tmp.path().join("memoire-2")).unwrap();
    assert_eq!(free_dest(tmp.path(), "memoire").unwrap(), tmp.path().join("memoire-3"));
    assert_eq!(free_dest(tmp.path(), "a/b:c").unwrap(), tmp.path().join("abc"));
    assert!(free_dest(tmp.path(), "..").is_err());
}

#[test]
fn the_cache_keeps_teams_per_account_without_local_folders() {
    let tmp = tempfile::tempdir().unwrap();
    assert!(load_cache(tmp.path(), "alice").teams.is_empty(), "jamais lu : vide, sans erreur");
    let mut teams = group_teams(&[], &[repo("labo", "Organization", "memoire", "", true)]);
    teams[0].repos[0].local_path = Some("C:/x".into());
    save_cache(tmp.path(), "Alice", &TeamCache { fetched_at: Some("2026-12-07T10:00:00Z".into()), teams, ..Default::default() }).unwrap();
    let c = load_cache(tmp.path(), "alice");
    assert_eq!(c.fetched_at.as_deref(), Some("2026-12-07T10:00:00Z"));
    assert_eq!(c.teams[0].repos[0].local_path, None, "le dossier local est recalculé à chaque affichage");
    assert!(load_cache(tmp.path(), "bob").teams.is_empty(), "chaque compte a sa liste");
    let list = apply(vec![], &add("Rappel", None, None), "alice", now(), "r1").unwrap();
    cache_set_reminders(tmp.path(), "alice", "LABO", None, &list).unwrap();
    assert_eq!(load_cache(tmp.path(), "alice").teams[0].reminders, list);
    // Une copie abîmée ne bloque rien.
    std::fs::write(tmp.path().join("teams").join("alice.json"), "{ abîmé").unwrap();
    assert!(load_cache(tmp.path(), "alice").teams.is_empty());
}

// ───────────── échanges avec GitHub (serveur imité) ─────────────

const TOPIC: &str = r#"{"number":3,"title":"Plan du chapitre 2","body":"On en parle ?","user":{"login":"malik"},"created_at":"2026-12-05T10:00:00Z","updated_at":"2026-12-06T10:00:00Z","comments":2,"state":"open"}"#;
const PULL: &str = r#"{"number":4,"title":"Une demande de fusion","user":{"login":"x"},"created_at":"","updated_at":"","comments":0,"state":"open","pull_request":{"url":"u"}}"#;

#[tokio::test]
async fn teams_projects_reminders_and_discussions_are_read_from_github() {
    let rappels = render_reminders(&apply(vec![], &add("Réunion lundi", Some("2026-12-14"), None), "bob", now(), "r1").unwrap());
    let (api, log) = serve(vec![
        (200, r#"[{"login":"labo","avatar_url":"l.png"},{"login":"asso","avatar_url":""}]"#.into()),
        (200, serde_json::to_string(&vec![repo("labo", "Organization", "memoire", "2026-12-01T00:00:00Z", true)]).unwrap()),
        (200, "[]".into()),
        (200, r#"[{"role":"admin","state":"active","organization":{"login":"Asso"}},{"role":"member","state":"active","organization":{"login":"labo"}}]"#.into()),
        (200, "[]".into()),
        (200, r#"{"login":"asso","default_repository_permission":"read"}"#.into()),
        (404, r#"{"message":"Not Found"}"#.into()),
        (404, r#"{"message":"Not Found"}"#.into()),
        (403, r#"{"message":"Forbidden"}"#.into()),
        (200, r#"{"login":"labo"}"#.into()),
        (200, content_json(&rappels, "sha1")),
        (200, format!("[{TOPIC},{PULL}]")),
    ]);
    let teams = fetch_teams(&GitHub::new("t").with_api(api)).await.unwrap();
    let paths: Vec<String> = log.lock().unwrap().iter().map(|r| r.path.clone()).collect();
    assert!(paths[0].starts_with("/user/orgs"));
    assert!(paths[1].starts_with("/user/repos?sort=pushed&affiliation=organization_member"));
    assert!(paths[2].starts_with("/user/teams"));
    assert!(paths[3].starts_with("/user/memberships/orgs?state=active"));
    assert_eq!(
        &paths[4..],
        [
            "/orgs/asso/teams?per_page=100&page=1",
            "/orgs/asso",
            "/repos/asso/typhive-equipe/contents/rappels.json",
            "/repos/asso/typhive-equipe/issues?state=all&sort=updated&direction=desc&per_page=100",
            "/orgs/labo/teams?per_page=100&page=1",
            "/orgs/labo",
            "/repos/labo/typhive-equipe/contents/rappels.json",
            "/repos/labo/typhive-equipe/issues?state=all&sort=updated&direction=desc&per_page=100",
        ]
    );
    let (asso, labo) = (&teams[0], &teams[1]);
    assert!(asso.reminders.is_empty() && asso.reminders_error.is_none(), "pas encore de rappels : aucune erreur");
    assert!(asso.topics.is_empty() && asso.topics_error.is_none(), "pas encore de discussion : aucune erreur");
    assert_eq!((asso.owner, asso.all_subteams), (true, true));
    assert_eq!((labo.owner, labo.all_subteams), (false, false), "liste des sous-équipes refusée : on le sait, sans bloquer");
    assert_eq!(asso.everyone_sees_all, Some(true));
    assert_eq!(labo.everyone_sees_all, None, "réglage non communiqué : inconnu");
    assert_eq!(labo.reminders[0].text, "Réunion lundi");
    assert_eq!(labo.repos[0].name, "memoire");
    assert_eq!(labo.topics.len(), 1, "les demandes de fusion ne sont pas des discussions");
    let t = &labo.topics[0];
    assert_eq!((t.number, t.title.as_str(), t.body.as_str(), t.author.as_str(), t.replies, t.open), (3, "Plan du chapitre 2", "On en parle ?", "malik", 2, true));
    assert_eq!(t.updated, "2026-12-06T10:00:00Z");
}

#[tokio::test]
async fn subteams_get_their_own_projects_reminders_and_discussions() {
    let rappels = render_reminders(&apply(vec![], &add("Relire la partie 3", None, None), "malik", now(), "r1").unwrap());
    let (api, log) = serve(vec![
        (200, r#"[{"login":"labo","avatar_url":""}]"#.into()),
        (200, serde_json::to_string(&vec![
            repo("labo", "Organization", "memoire", "2026-12-01T00:00:00Z", true),
            repo("labo", "Organization", "figures", "2026-11-01T00:00:00Z", true),
            repo("labo", "Organization", "typhive-equipe-redaction", "2026-12-06T00:00:00Z", true),
        ]).unwrap()),
        (200, r#"[
            {"id":8,"name":"Figures","slug":"figures","parent":{"slug":"redaction","name":"Rédaction"},"organization":{"login":"Labo"}},
            {"id":7,"name":"Rédaction","slug":"redaction","description":"","parent":null,"organization":{"login":"labo"}},
            {"id":9,"name":"Sans organisation","slug":"x"}
        ]"#.into()),
        (403, r#"{"message":"Forbidden"}"#.into()),
        (403, r#"{"message":"Forbidden"}"#.into()),
        (200, r#"{"login":"labo","default_repository_permission":"none"}"#.into()),
        (404, "{}".into()),
        (200, "[]".into()),
        (200, serde_json::to_string(&vec![repo("labo", "Organization", "memoire", "", true), repo("labo", "Organization", "typhive-equipe-redaction", "", true)]).unwrap()),
        (200, content_json(&rappels, "s")),
        (200, format!("[{TOPIC}]")),
        (403, r#"{"message":"Forbidden"}"#.into()),
        (404, "{}".into()),
        (404, "{}".into()),
    ]);
    let teams = fetch_teams(&GitHub::new("t").with_api(api)).await.unwrap();
    let paths: Vec<String> = log.lock().unwrap().iter().map(|r| r.path.clone()).collect();
    assert!(paths[8].starts_with("/orgs/labo/teams/redaction/repos"));
    assert!(paths[11].starts_with("/orgs/labo/teams/figures/repos"));
    assert_eq!(teams.len(), 1, "« Labo » et « labo » sont la même équipe ; une sous-équipe sans organisation est ignorée");
    let labo = &teams[0];
    assert_eq!(labo.everyone_sees_all, Some(false));
    assert_eq!(labo.repos.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["memoire", "figures"], "les dépôts techniques ne sont pas des projets");
    let names: Vec<&str> = labo.subteams.iter().map(|s| s.slug.as_str()).collect();
    assert_eq!(names, ["redaction", "figures"], "une sous-équipe juste après celle qui la contient");
    let (red, fig) = (&labo.subteams[0], &labo.subteams[1]);
    assert_eq!((red.name.as_str(), red.description.clone(), red.parent.clone()), ("Rédaction", None, None));
    assert_eq!(red.repos, ["labo/memoire"]);
    assert_eq!(red.reminders[0].text, "Relire la partie 3");
    assert_eq!(red.topics[0].title, "Plan du chapitre 2");
    assert_eq!((fig.parent.as_deref(), fig.parent_slug.as_deref()), (Some("Rédaction"), Some("redaction")));
    assert!(labo.subteams.iter().all(|s| s.access == Access::Member), "liste complète refusée : seules ses sous-équipes sont montrées");
    assert!(!labo.all_subteams);
    assert!(fig.repos.is_empty(), "projets illisibles : liste vide, sans bloquer le reste");
    assert!(fig.topics.is_empty() && fig.topics_error.is_none());
    assert!(paths.contains(&"/repos/labo/typhive-equipe-redaction/contents/rappels.json".to_string()));
    assert!(paths.contains(&"/repos/labo/typhive-equipe-figures/issues?state=all&sort=updated&direction=desc&per_page=100".to_string()));
}

#[tokio::test]
async fn an_old_connection_without_the_organizations_right_still_finds_teams_through_their_projects() {
    let (api, _) = serve(vec![
        (403, r#"{"message":"You need at least read:org scope"}"#.into()),
        (200, serde_json::to_string(&vec![repo("labo", "Organization", "memoire", "", true)]).unwrap()),
        (403, r#"{"message":"You need at least read:org scope"}"#.into()),
        (403, r#"{"message":"You need at least read:org scope"}"#.into()),
        (403, r#"{"message":"You need at least read:org scope"}"#.into()),
        (404, "{}".into()),
        (404, "{}".into()),
        (404, "{}".into()),
    ]);
    let teams = fetch_teams(&GitHub::new("t").with_api(api)).await.unwrap();
    assert_eq!(teams.iter().map(|t| t.login.as_str()).collect::<Vec<_>>(), ["labo"]);
    assert!(teams[0].subteams.is_empty());
    assert_eq!(teams[0].everyone_sees_all, None);
}

#[tokio::test]
async fn an_expired_session_is_reported_instead_of_an_empty_list() {
    let (api, _) = serve(vec![(401, "{}".into()), (401, "{}".into())]);
    let e = fetch_teams(&GitHub::new("t").with_api(api)).await.unwrap_err();
    assert!(e.to_string().contains("reconnectez-vous"), "{e}");
}

#[tokio::test]
async fn a_broken_reminders_file_or_unreadable_discussions_do_not_hide_the_team() {
    let (api, _) = serve(vec![
        (200, r#"[{"login":"labo","avatar_url":""}]"#.into()),
        (200, "[]".into()),
        (200, "[]".into()),
        (200, "[]".into()),
        (200, "[]".into()),
        (200, "{}".into()),
        (200, content_json("{ abîmé", "s")),
        (403, r#"{"message":"Issues are disabled"}"#.into()),
    ]);
    let teams = fetch_teams(&GitHub::new("t").with_api(api)).await.unwrap();
    assert_eq!(teams.len(), 1);
    assert!(teams[0].reminders_error.as_deref().unwrap_or("").contains("abîmé"));
    assert!(teams[0].topics_error.as_deref().unwrap_or("").contains("refusée"), "{:?}", teams[0].topics_error);
}

// ───────────── espaces des sous-équipes ─────────────

#[test]
fn each_space_has_its_own_technical_repository() {
    assert_eq!(space_repo(None), "typhive-equipe");
    assert_eq!(space_repo(Some("redaction")), "typhive-equipe-redaction");
    assert_eq!(space_repo(Some(&"a".repeat(120))).len(), 100);
    assert_eq!(space_repo(Some(&format!("{}-b", "a".repeat(84)))), format!("typhive-equipe-{}", "a".repeat(84)), "jamais terminé par un tiret");
    for (name, technical) in [("typhive-equipe", true), ("Typhive-Equipe-Redaction", true), ("typhive-equipement", false), ("memoire", false)] {
        assert_eq!(is_space_repo(name), technical, "{name}");
    }
    assert_eq!(topic_key("Labo", Some("redaction"), 3), "labo/typhive-equipe-redaction#3");
    assert_eq!(topic_key("Labo", None, 3), "labo/typhive-equipe#3");
}

fn gh_team(slug: &str, name: &str, parent: Option<&str>) -> typhive_core::github::GhTeam {
    serde_json::from_value(serde_json::json!({ "id": 1, "name": name, "slug": slug, "parent": parent.map(|p| serde_json::json!({ "slug": p.to_lowercase(), "name": p })) })).unwrap()
}

fn slugs(v: &[SubTeam]) -> Vec<&str> {
    v.iter().map(|s| s.slug.as_str()).collect()
}

#[test]
fn every_visible_subteam_is_named_and_the_right_ones_can_be_entered() {
    // redaction ⊃ chapitre ⊃ figures ; compta et bureau à part. La personne n'est membre que de « figures ».
    let visible = vec![
        gh_team("figures", "Figures", Some("chapitre")), gh_team("compta", "Compta", None), gh_team("chapitre", "Chapitre", Some("redaction")),
        gh_team("redaction", "Rédaction", None), gh_team("bureau", "Bureau", None),
    ];
    let mine = vec![gh_team("figures", "Figures", Some("chapitre"))];
    let list = build_subteams(&visible, &mine, false);
    assert_eq!(slugs(&list), ["bureau", "compta", "redaction", "chapitre", "figures"], "chaque sous-équipe juste après celle qui la contient");
    let access: Vec<Access> = list.iter().map(|s| s.access).collect();
    assert_eq!(access, [Access::None, Access::None, Access::Inherited, Access::Inherited, Access::Member], "les accès remontent sur tous les niveaux");
    // Propriétaire de l'organisation : plus rien n'est fermé, mais on distingue ce qui le concerne vraiment.
    let owner: Vec<Access> = build_subteams(&visible, &mine, true).iter().map(|s| s.access).collect();
    assert_eq!(owner, [Access::Owner, Access::Owner, Access::Inherited, Access::Inherited, Access::Member]);
    // Membre de la contenante seulement : la contenue reste fermée (GitHub ne donne pas les accès vers le bas).
    let top = build_subteams(&visible, &[gh_team("redaction", "Rédaction", None)], false);
    assert_eq!(top.iter().find(|s| s.slug == "chapitre").unwrap().access, Access::None);
}

#[test]
fn subteams_without_a_visible_parent_or_listed_twice_are_still_shown_once() {
    // Une sous-équipe secrète n'est que dans « mes équipes » ; une contenante invisible ne fait pas disparaître la contenue.
    let mut secret = gh_team("secrete", "Secrète", None);
    secret.privacy = Some("secret".into());
    secret.html_url = Some("javascript:alert(1)".into());
    let list = build_subteams(&[gh_team("orpheline", "Orpheline", Some("cachee"))], &[secret, gh_team("orpheline", "Orpheline", Some("cachee"))], false);
    assert_eq!(slugs(&list), ["orpheline", "secrete"]);
    assert!(list[1].secret && !list[0].secret);
    assert_eq!(list[1].html_url, None, "seule une adresse https est gardée");
    assert_eq!(list[0].parent_slug.as_deref(), Some("cachee"));
    assert!(build_subteams(&[], &[], true).is_empty());
}

#[test]
fn an_endless_chain_of_parents_does_not_block_the_application() {
    let loopy = vec![gh_team("a", "A", Some("b")), gh_team("b", "B", Some("a")), gh_team("c", "C", None)];
    let list = build_subteams(&loopy, &loopy[..1], false);
    assert!(slugs(&list).contains(&"c"));
}

#[test]
fn a_list_saved_by_an_older_typhive_is_still_readable() {
    let old = r#"{"slug":"redaction","name":"Rédaction","parent":null,"repos":["labo/memoire"]}"#;
    let s: SubTeam = serde_json::from_str(old).unwrap();
    assert_eq!((s.access, s.secret, s.parent_slug), (Access::Member, false, None), "avant, seules ses propres sous-équipes étaient gardées");
    let t: Team = serde_json::from_str(r#"{"login":"labo"}"#).unwrap();
    assert!(!t.owner && !t.all_subteams);
}

/// Serveur imité qui répond selon l'adresse demandée (l'ordre n'a pas d'importance). Le reste : 404.
fn serve_paths(n: usize, routes: Vec<(&'static str, u16, String)>) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let log = Arc::new(Mutex::new(vec![]));
    let l2 = log.clone();
    std::thread::spawn(move || {
        for _ in 0..n {
            let Ok((mut s, _)) = listener.accept() else { return };
            let mut buf = vec![];
            let mut tmp = [0u8; 8192];
            while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = s.read(&mut tmp).unwrap();
                if n == 0 { break; }
                buf.extend_from_slice(&tmp[..n]);
            }
            let head = String::from_utf8_lossy(&buf).to_string();
            let path = head.split(' ').nth(1).unwrap_or("").split('?').next().unwrap().to_string();
            let (status, body) = routes.iter().find(|(p, ..)| *p == path).map(|(_, c, b)| (*c, b.clone())).unwrap_or((404, "{}".into()));
            l2.lock().unwrap().push(path);
            let _ = s.write_all(format!("HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes());
        }
    });
    (url, log)
}

const ALL_TEAMS: &str = r#"[
    {"id":1,"name":"Compta","slug":"compta","description":"Les comptes","privacy":"closed","html_url":"https://github.com/orgs/labo/teams/compta","parent":null},
    {"id":7,"name":"Rédaction","slug":"redaction","privacy":"closed","parent":null}
]"#;
const MY_TEAMS: &str = r#"[{"id":7,"name":"Rédaction","slug":"redaction","parent":null,"organization":{"login":"labo"}}]"#;

#[tokio::test]
async fn a_closed_subteam_is_only_named_nothing_else_is_asked() {
    let (api, log) = serve_paths(99, vec![
        ("/user/orgs", 200, r#"[{"login":"labo"}]"#.into()),
        ("/user/repos", 200, "[]".into()),
        ("/user/teams", 200, MY_TEAMS.into()),
        ("/user/memberships/orgs", 200, r#"[{"role":"member","state":"active","organization":{"login":"labo"}}]"#.into()),
        ("/orgs/labo/teams", 200, ALL_TEAMS.into()),
    ]);
    let teams = fetch_teams(&GitHub::new("t").with_api(api.clone())).await.unwrap();
    let labo = &teams[0];
    assert!(labo.all_subteams && !labo.owner);
    let compta = &labo.subteams[0];
    assert_eq!((compta.name.as_str(), compta.access, compta.description.as_deref()), ("Compta", Access::None, Some("Les comptes")));
    assert_eq!(compta.html_url.as_deref(), Some("https://github.com/orgs/labo/teams/compta"));
    assert_eq!(labo.subteams[1].access, Access::Member);
    assert!(!log.lock().unwrap().iter().any(|p| p.contains("compta")), "rien n'est lu dans une sous-équipe fermée : {:?}", log.lock().unwrap());
    let before = log.lock().unwrap().len();
    let e = read_subteam(&GitHub::new("t").with_api(api), "labo", compta).await.unwrap_err().to_string();
    assert!(e.contains("pas membre") && e.contains("Compta"), "{e}");
    assert_eq!(log.lock().unwrap().len(), before, "refusé sans même demander à GitHub");
}

#[tokio::test]
async fn the_owner_reads_other_subteams_on_demand_and_keeps_what_was_read() {
    let rappels = render_reminders(&apply(vec![], &add("Clôture", None, None), "malik", now(), "r1").unwrap());
    let (api, log) = serve_paths(99, vec![
        ("/user/orgs", 200, r#"[{"login":"labo"}]"#.into()),
        ("/user/repos", 200, "[]".into()),
        ("/user/teams", 200, MY_TEAMS.into()),
        ("/user/memberships/orgs", 200, r#"[{"role":"admin","state":"active","organization":{"login":"Labo"}}]"#.into()),
        ("/orgs/labo/teams", 200, ALL_TEAMS.into()),
        ("/orgs/labo/teams/compta/repos", 200, serde_json::to_string(&vec![repo("labo", "Organization", "budget", "", true), repo("labo", "Organization", "typhive-equipe-compta", "", true)]).unwrap()),
        ("/repos/labo/typhive-equipe-compta/contents/rappels.json", 200, content_json(&rappels, "s")),
        ("/repos/labo/typhive-equipe-compta/issues", 200, format!("[{TOPIC}]")),
    ]);
    let gh = GitHub::new("t").with_api(api);
    let teams = fetch_teams(&gh).await.unwrap();
    assert!(teams[0].owner);
    assert_eq!(teams[0].subteams[0].access, Access::Owner);
    assert!(!log.lock().unwrap().iter().any(|p| p.contains("compta")), "pas relue à chaque vérification");

    let compta = read_subteam(&gh, "labo", &teams[0].subteams[0]).await.unwrap();
    assert_eq!(compta.repos, ["labo/budget"], "le dépôt technique n'est pas un projet");
    assert_eq!((compta.reminders[0].text.as_str(), compta.topics.len()), ("Clôture", 1));

    let tmp = tempfile::tempdir().unwrap();
    cache_set_teams(tmp.path(), "alice", &teams, "2026-12-10T10:00:00Z").unwrap();
    cache_set_subteam(tmp.path(), "alice", "LABO", &compta).unwrap();
    assert_eq!(load_cache(tmp.path(), "alice").teams[0].subteams[0], compta);
    // La vérification suivante ne vide pas ce qui avait été lu…
    let mut again = teams.clone();
    keep_on_demand(&load_cache(tmp.path(), "alice").teams, &mut again);
    assert_eq!(again[0].subteams[0].reminders, compta.reminders);
    // …mais ne redonne jamais le contenu d'une sous-équipe devenue fermée.
    let mut closed = teams.clone();
    closed[0].subteams[0].access = Access::None;
    keep_on_demand(&load_cache(tmp.path(), "alice").teams, &mut closed);
    assert!(closed[0].subteams[0].reminders.is_empty() && closed[0].subteams[0].repos.is_empty());
}

#[tokio::test]
async fn members_are_read_per_subteam_and_kept_offline() {
    let (api, log) = serve_paths(99, vec![
        ("/orgs/labo/members", 200, r#"[{"login":"alice","avatar_url":"a.png"},{"login":"malik"}]"#.into()),
        ("/orgs/labo/teams/redaction/members", 200, r#"[{"login":"malik","avatar_url":"m.png","inherited":true}]"#.into()),
        ("/orgs/labo/teams/compta/members", 403, "{}".into()),
    ]);
    let many: Vec<String> = ["redaction", "compta"].iter().map(|s| s.to_string()).chain((0..60).map(|i| format!("t{i}"))).collect();
    let p = fetch_people(&GitHub::new("t").with_api(api), "labo", &many, false).await.unwrap();
    assert_eq!(p.everyone.len(), 2);
    assert_eq!(p.subteams["redaction"][0].login, "malik");
    assert!(!p.subteams.contains_key("compta"), "refusé : inconnu, et non « personne »");
    assert_eq!(log.lock().unwrap().len(), 1 + MAX_PEOPLE_TEAMS, "nombre d'échanges limité");
    let tmp = tempfile::tempdir().unwrap();
    cache_set_people(tmp.path(), "alice", "Labo", &p).unwrap();
    cache_set_teams(tmp.path(), "alice", &[], "2026-12-10T10:00:00Z").unwrap();
    assert_eq!(load_cache(tmp.path(), "alice").people["labo"], p, "une nouvelle liste d'équipes garde les membres connus");
}

#[tokio::test]
async fn members_that_cannot_be_read_are_reported() {
    let (api, _) = serve_paths(1, vec![("/orgs/labo/members", 401, "{}".into())]);
    assert!(fetch_people(&GitHub::new("t").with_api(api), "labo", &[], true).await.unwrap_err().to_string().contains("reconnectez-vous"));
}

#[tokio::test]
async fn the_first_reminder_of_a_subteam_creates_a_repository_only_it_can_see() {
    let (api, log) = serve(vec![
        (404, "{}".into()),
        (404, "{}".into()),
        (200, r#"{"id":77,"slug":"redaction"}"#.into()),
        (201, r#"{"name":"typhive-equipe-redaction","full_name":"labo/typhive-equipe-redaction","private":true,"html_url":"h","clone_url":"c"}"#.into()),
        (204, String::new()),
        (404, "{}".into()),
        (201, "{}".into()),
    ]);
    let list = change_reminders(&GitHub::new("t").with_api(api), "labo", Some("redaction"), "alice", &add("Premier", None, None), now()).await.unwrap();
    assert_eq!(list.len(), 1);
    let l = log.lock().unwrap();
    let steps: Vec<(String, String)> = l.iter().map(|r| (r.method.clone(), r.path.clone())).collect();
    assert_eq!(steps[0], ("GET".into(), "/repos/labo/typhive-equipe-redaction/contents/rappels.json".into()));
    assert_eq!(steps[2], ("GET".into(), "/orgs/labo/teams/redaction".into()));
    assert_eq!(steps[3], ("POST".into(), "/orgs/labo/repos".into()));
    assert_eq!(steps[4], ("PUT".into(), "/orgs/labo/teams/redaction/repos/labo/typhive-equipe-redaction".into()));
    assert_eq!(steps[6], ("PUT".into(), "/repos/labo/typhive-equipe-redaction/contents/rappels.json".into()));
    let created: serde_json::Value = serde_json::from_str(&l[3].body).unwrap();
    assert_eq!((created["name"].as_str(), created["private"].as_bool(), created["team_id"].as_u64()), (Some("typhive-equipe-redaction"), Some(true), Some(77)));
    let grant: serde_json::Value = serde_json::from_str(&l[4].body).unwrap();
    assert_eq!(grant["permission"], "push", "la sous-équipe peut écrire (pas seulement lire)");
}

// ───────────── discussions ─────────────

#[tokio::test]
async fn opening_a_topic_in_the_whole_team() {
    let (api, log) = serve(vec![(201, TOPIC.into())]);
    let t = start_topic(&GitHub::new("t").with_api(api), "labo", None, "  Plan du chapitre 2 ", "On en parle ?\n").await.unwrap();
    assert_eq!(t.number, 3);
    let l = log.lock().unwrap();
    assert_eq!((l[0].method.as_str(), l[0].path.as_str()), ("POST", "/repos/labo/typhive-equipe/issues"));
    let b: serde_json::Value = serde_json::from_str(&l[0].body).unwrap();
    assert_eq!((b["title"].as_str(), b["body"].as_str()), (Some("Plan du chapitre 2"), Some("On en parle ?")));
}

#[tokio::test]
async fn the_first_topic_of_a_subteam_creates_its_repository() {
    let (api, log) = serve(vec![
        (404, "{}".into()),
        (200, r#"{"id":77}"#.into()),
        (201, r#"{"name":"typhive-equipe-redaction","full_name":"labo/typhive-equipe-redaction","private":true,"html_url":"h","clone_url":"c"}"#.into()),
        (204, String::new()),
        (201, TOPIC.into()),
    ]);
    let t = start_topic(&GitHub::new("t").with_api(api), "labo", Some("redaction"), "Plan", "").await.unwrap();
    assert_eq!(t.title, "Plan du chapitre 2");
    let l = log.lock().unwrap();
    assert_eq!(l.len(), 5);
    assert_eq!(l[4].path, "/repos/labo/typhive-equipe-redaction/issues");
}

#[tokio::test]
async fn a_topic_that_still_cannot_be_opened_gives_a_clear_message() {
    let (api, _) = serve(vec![
        (404, "{}".into()),
        (422, r#"{"message":"Repository creation failed.","errors":[{"message":"name already exists on this account"}]}"#.into()),
        (404, "{}".into()),
    ]);
    let e = start_topic(&GitHub::new("t").with_api(api), "labo", None, "Plan", "").await.unwrap_err().to_string();
    assert!(e.contains("Impossible d'ouvrir la discussion") && e.contains("labo/typhive-equipe"), "{e}");
}

#[tokio::test]
async fn invalid_topics_and_messages_never_reach_the_network() {
    let (api, log) = serve(vec![]);
    let gh = GitHub::new("t").with_api(api);
    assert!(start_topic(&gh, "labo", None, "   ", "x").await.unwrap_err().to_string().contains("titre"));
    assert!(start_topic(&gh, "labo", None, &"t".repeat(MAX_TITLE + 1), "").await.unwrap_err().to_string().contains("Titre trop long"));
    assert!(start_topic(&gh, "labo", None, "ok", &"m".repeat(MAX_BODY + 1)).await.unwrap_err().to_string().contains("Message trop long"));
    assert!(post_reply(&gh, "labo", None, 3, " \n ").await.unwrap_err().to_string().contains("vide"));
    assert!(log.lock().unwrap().is_empty());
}

#[tokio::test]
async fn replying_returns_the_message_and_the_topic_with_its_new_activity_date() {
    let (api, log) = serve(vec![
        (201, r#"{"id":11,"user":{"login":"camille"},"body":"D'accord","created_at":"2026-12-07T10:00:05Z"}"#.into()),
        (200, TOPIC.replace("2026-12-06T10:00:00Z", "2026-12-07T10:00:05Z").replace("\"comments\":2", "\"comments\":3")),
    ]);
    let (m, t) = post_reply(&GitHub::new("t").with_api(api), "labo", Some("redaction"), 3, " D'accord ").await.unwrap();
    assert_eq!((m.id, m.author.as_str(), m.body.as_str()), (11, "camille", "D'accord"));
    assert_eq!((t.updated.as_str(), t.replies), ("2026-12-07T10:00:05Z", 3));
    let l = log.lock().unwrap();
    assert_eq!((l[0].method.as_str(), l[0].path.as_str()), ("POST", "/repos/labo/typhive-equipe-redaction/issues/3/comments"));
    assert_eq!(serde_json::from_str::<serde_json::Value>(&l[0].body).unwrap()["body"], "D'accord");
    assert_eq!(l[1].path, "/repos/labo/typhive-equipe-redaction/issues/3");
}

#[tokio::test]
async fn replies_are_read_in_order_and_topics_can_be_closed() {
    let (api, log) = serve(vec![
        (200, r#"[{"id":1,"user":{"login":"a"},"body":"un","created_at":"1"},{"id":2,"user":{"login":"b"},"body":"deux","created_at":"2"},{"user":{"login":"?"}}]"#.into()),
        (200, TOPIC.replace("\"open\"", "\"closed\"")),
    ]);
    let gh = GitHub::new("t").with_api(api);
    let r = read_replies(&gh, "labo", None, 3).await.unwrap();
    assert_eq!(r.iter().map(|m| m.body.as_str()).collect::<Vec<_>>(), ["un", "deux"], "une réponse incomplète est ignorée");
    let t = gh.set_topic_open("labo", "typhive-equipe", 3, false).await.unwrap();
    assert!(!t.open);
    let l = log.lock().unwrap();
    assert!(l[0].path.starts_with("/repos/labo/typhive-equipe/issues/3/comments"));
    assert_eq!((l[1].method.as_str(), l[1].path.as_str()), ("PATCH", "/repos/labo/typhive-equipe/issues/3"));
    assert_eq!(serde_json::from_str::<serde_json::Value>(&l[1].body).unwrap()["state"], "closed");
}

// ───────────── copie locale des discussions ─────────────

fn topic(n: u64, updated: &str) -> typhive_core::github::Topic {
    typhive_core::github::Topic { number: n, title: format!("Sujet {n}"), body: String::new(), author: "a".into(), created: String::new(), updated: updated.into(), replies: 0, open: true }
}

#[test]
fn topics_stay_sorted_by_latest_activity() {
    let mut list = vec![topic(1, "2026-12-01"), topic(2, "2026-12-03")];
    upsert_topic(&mut list, &topic(1, "2026-12-05"));
    upsert_topic(&mut list, &topic(3, "2026-12-02"));
    assert_eq!(list.iter().map(|t| t.number).collect::<Vec<_>>(), [1, 2, 3]);
    assert_eq!(list.len(), 3, "un sujet mis à jour n'est pas ajouté en double");
}

#[test]
fn the_local_copy_keeps_subteam_spaces_and_opened_discussions() {
    let tmp = tempfile::tempdir().unwrap();
    let mut teams = group_teams(&[Org { login: "labo".into(), avatar_url: String::new() }], &[]);
    teams[0].subteams = build_subteams(&[], &[gh_team("redaction", "Rédaction", None)], false);
    cache_set_teams(tmp.path(), "alice", &teams, "2026-12-07T10:00:00Z").unwrap();
    let list = apply(vec![], &add("Rappel de sous-équipe", None, None), "alice", now(), "r1").unwrap();
    cache_set_reminders(tmp.path(), "alice", "labo", Some("redaction"), &list).unwrap();
    cache_set_topic(tmp.path(), "alice", "labo", Some("redaction"), &topic(3, "2026-12-06")).unwrap();
    cache_set_topic(tmp.path(), "alice", "labo", None, &topic(1, "2026-12-01")).unwrap();
    cache_set_reminders(tmp.path(), "alice", "labo", Some("inconnue"), &list).unwrap();
    let key = topic_key("labo", Some("redaction"), 3);
    let msgs = vec![typhive_core::github::Message { id: 1, author: "a".into(), body: "salut".into(), created: "2026-12-06".into() }];
    cache_set_messages(tmp.path(), "alice", &key, &msgs).unwrap();
    // Une nouvelle liste lue sur GitHub garde les messages déjà connus.
    cache_set_teams(tmp.path(), "alice", &load_cache(tmp.path(), "alice").teams, "2026-12-07T11:00:00Z").unwrap();
    let c = load_cache(tmp.path(), "alice");
    let red = &c.teams[0].subteams[0];
    assert_eq!(red.reminders, list);
    assert_eq!(red.topics[0].number, 3);
    assert_eq!(c.teams[0].reminders.len(), 0, "le rappel de la sous-équipe ne va pas dans toute l'équipe");
    assert_eq!(c.teams[0].topics[0].number, 1);
    assert_eq!(c.fetched_at.as_deref(), Some("2026-12-07T11:00:00Z"));
    assert_eq!(cache_messages(tmp.path(), "alice", &key), msgs);
    assert!(cache_messages(tmp.path(), "alice", "labo/typhive-equipe#99").is_empty());
}

#[test]
fn only_the_most_recent_discussions_are_kept_offline() {
    let tmp = tempfile::tempdir().unwrap();
    let msg = |d: &str| vec![typhive_core::github::Message { id: 1, author: "a".into(), body: "m".into(), created: d.into() }];
    let mut full = TeamCache::default();
    for i in 0..MAX_CACHED_TOPICS {
        full.messages.insert(format!("k{i}"), msg(&format!("2026-12-{:02}T{:02}", 1 + i % 28, i % 24)));
    }
    save_cache(tmp.path(), "a", &full).unwrap();
    cache_set_messages(tmp.path(), "a", "k0", &msg("2027-01-01")).unwrap(); // mise à jour : rien n'est oublié
    assert_eq!(load_cache(tmp.path(), "a").messages.len(), MAX_CACHED_TOPICS);
    cache_set_messages(tmp.path(), "a", "nouveau", &msg("2027-01-02")).unwrap();
    let c = load_cache(tmp.path(), "a");
    assert_eq!(c.messages.len(), MAX_CACHED_TOPICS);
    assert!(c.messages.contains_key("nouveau") && c.messages.contains_key("k0"));
    assert!(!c.messages.contains_key("k168"), "le sujet le plus ancien est oublié");
}

#[tokio::test]
async fn a_reminder_written_at_the_same_time_by_a_colleague_is_kept() {
    let mine_before = render_reminders(&[]);
    let theirs = render_reminders(&apply(vec![], &add("Le leur", None, None), "bob", now(), "bob-1").unwrap());
    let (api, log) = serve(vec![
        (200, content_json(&mine_before, "sha-a")),
        (409, r#"{"message":"conflict"}"#.into()),
        (200, content_json(&theirs, "sha-b")),
        (201, r#"{"content":{}}"#.into()),
    ]);
    let list = change_reminders(&GitHub::new("t").with_api(api), "labo", None, "alice", &add("Le mien", None, None), now()).await.unwrap();
    let texts: Vec<&str> = list.iter().map(|r| r.text.as_str()).collect();
    assert_eq!(texts.len(), 2);
    assert!(texts.contains(&"Le mien") && texts.contains(&"Le leur"));
    let l = log.lock().unwrap();
    assert_eq!(l.len(), 4);
    let (first, _) = put_body(&l[1]);
    assert_eq!(first["sha"], "sha-a");
    let (second, written) = put_body(&l[3]);
    assert_eq!((l[3].method.as_str(), l[3].path.as_str()), ("PUT", "/repos/labo/typhive-equipe/contents/rappels.json"));
    assert_eq!(second["sha"], "sha-b", "on réécrit par-dessus la version du collègue, pas l'ancienne");
    assert_eq!(second["message"], "Rappel ajouté : Le mien");
    assert_eq!(written, list);
}

#[tokio::test]
async fn the_reminders_repository_is_created_with_the_first_reminder() {
    let (api, log) = serve(vec![
        (404, r#"{"message":"Not Found"}"#.into()),
        (404, r#"{"message":"Not Found"}"#.into()),
        (201, r#"{"name":"typhive-equipe","full_name":"labo/typhive-equipe","private":true,"html_url":"h","clone_url":"c"}"#.into()),
        (404, r#"{"message":"Not Found"}"#.into()),
        (201, r#"{"content":{}}"#.into()),
    ]);
    let list = change_reminders(&GitHub::new("t").with_api(api), "labo", None, "alice", &add("Premier", None, None), now()).await.unwrap();
    assert_eq!(list.len(), 1);
    let l = log.lock().unwrap();
    assert_eq!((l[2].method.as_str(), l[2].path.as_str()), ("POST", "/orgs/labo/repos"));
    let b: serde_json::Value = serde_json::from_str(&l[2].body).unwrap();
    assert_eq!((b["name"].as_str(), b["private"].as_bool(), b["auto_init"].as_bool()), (Some("typhive-equipe"), Some(true), Some(true)), "privé : seuls les membres voient les rappels");
    let (put, _) = put_body(&l[4]);
    assert!(put.get("sha").is_none(), "nouveau fichier : sans empreinte");
}

#[tokio::test]
async fn a_repository_created_meanwhile_by_a_colleague_is_not_an_error() {
    let (api, _) = serve(vec![
        (404, "{}".into()),
        (404, "{}".into()),
        (422, r#"{"message":"Repository creation failed.","errors":[{"message":"name already exists on this account"}]}"#.into()),
        (404, "{}".into()),
        (201, "{}".into()),
    ]);
    assert!(change_reminders(&GitHub::new("t").with_api(api), "labo", None, "a", &add("x", None, None), now()).await.is_ok());
}

#[tokio::test]
async fn a_broken_remote_file_is_never_overwritten() {
    let (api, log) = serve(vec![(200, content_json("pas du json", "s"))]);
    let e = change_reminders(&GitHub::new("t").with_api(api), "labo", None, "a", &add("x", None, None), now()).await.unwrap_err();
    assert!(e.to_string().contains("abîmé"));
    assert_eq!(log.lock().unwrap().len(), 1, "aucune écriture");
}

#[tokio::test]
async fn an_invalid_reminder_never_reaches_the_network_for_writing() {
    let (api, log) = serve(vec![(404, "{}".into())]);
    let e = change_reminders(&GitHub::new("t").with_api(api), "labo", None, "a", &add("x", Some("31/12"), None), now()).await.unwrap_err();
    assert!(e.to_string().contains("Date invalide"));
    assert!(log.lock().unwrap().iter().all(|r| r.method == "GET"));
}

#[tokio::test]
async fn endless_conflicts_end_with_a_clear_message() {
    let mut resp = vec![];
    for i in 0..5 {
        resp.push((200, content_json(&render_reminders(&[]), &format!("s{i}"))));
        resp.push((409, "{}".into()));
    }
    let (api, _) = serve(resp);
    let e = change_reminders(&GitHub::new("t").with_api(api), "labo", None, "a", &add("x", None, None), now()).await.unwrap_err();
    assert!(e.to_string().contains("réessayez"), "{e}");
}

#[tokio::test]
async fn file_writes_report_conflicts_and_missing_repositories() {
    let (api, _) = serve(vec![
        (422, r#"{"message":"Invalid request.\n\n\"sha\" wasn't supplied."}"#.into()),
        (404, "{}".into()),
        (201, "{}".into()),
        (422, r#"{"message":"Contenu refusé"}"#.into()),
    ]);
    let gh = GitHub::new("t").with_api(api);
    assert_eq!(gh.put_file("o", "r", "f.json", "x", None, "m").await.unwrap(), PutOutcome::Conflict);
    assert_eq!(gh.put_file("o", "r", "f.json", "x", None, "m").await.unwrap(), PutOutcome::NoRepo);
    assert_eq!(gh.put_file("o", "r", "f.json", "x", Some("s"), "m").await.unwrap(), PutOutcome::Written);
    assert!(gh.put_file("o", "r", "f.json", "x", None, "m").await.unwrap_err().to_string().contains("Contenu refusé"));
    assert!(gh.get_file("o", "../r", "f").await.is_err(), "noms invalides refusés avant le réseau");
}

#[tokio::test]
async fn creating_a_team_project_goes_to_the_organization() {
    let (api, log) = serve(vec![
        (201, r#"{"name":"memoire","full_name":"labo/memoire","private":true,"html_url":"h","clone_url":"c"}"#.into()),
        (403, r#"{"message":"Must have admin rights"}"#.into()),
    ]);
    let gh = GitHub::new("t").with_api(api);
    assert_eq!(gh.create_org_repo("labo", "memoire", true, "d", false).await.unwrap().full_name, "labo/memoire");
    let e = gh.create_org_repo("labo", "autre", true, "", false).await.unwrap_err().to_string();
    assert!(e.contains("administrateur de l'équipe"), "{e}");
    let l = log.lock().unwrap();
    assert_eq!((l[0].method.as_str(), l[0].path.as_str()), ("POST", "/orgs/labo/repos"));
    assert_eq!(serde_json::from_str::<serde_json::Value>(&l[0].body).unwrap()["auto_init"], false);
}
