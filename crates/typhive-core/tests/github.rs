use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use typhive_core::github::*;

#[derive(Debug, Clone)]
struct Req {
    method: String,
    path: String,
    headers: String,
    body: String,
}

/// Mini serveur HTTP : répond dans l'ordre aux requêtes et les enregistre.
fn serve(responses: Vec<(u16, &'static str)>) -> (String, Arc<Mutex<Vec<Req>>>) {
    serve_h(responses.into_iter().map(|(s, b)| (s, b, "")).collect())
}

/// Comme `serve`, avec des en-têtes en plus dans chaque réponse (ex. « X-OAuth-Scopes: repo\r\n »).
fn serve_h(responses: Vec<(u16, &'static str, &'static str)>) -> (String, Arc<Mutex<Vec<Req>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let log = Arc::new(Mutex::new(vec![]));
    let l2 = log.clone();
    std::thread::spawn(move || {
        for (status, body, extra) in responses {
            let Ok((mut s, _)) = listener.accept() else { return };
            let mut buf = vec![];
            let mut tmp = [0u8; 4096];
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
                headers: head.to_lowercase(),
                body: String::from_utf8_lossy(&buf[head_end..head_end + clen]).into(),
            });
            let resp = format!(
                "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            s.write_all(resp.as_bytes()).unwrap();
        }
    });
    (url, log)
}

const REPO: &str = r#"{"name":"rapport","full_name":"cam/rapport","private":true,"html_url":"https://github.com/cam/rapport","clone_url":"https://github.com/cam/rapport.git","default_branch":"main"}"#;

#[tokio::test]
async fn create_private_repo() {
    let (api, log) = serve(vec![(201, REPO)]);
    let gh = GitHub::new("tok123").with_api(api);
    let r = gh.create_repo("rapport", true, "Mon rapport").await.unwrap();
    assert_eq!(r.clone_url, "https://github.com/cam/rapport.git");
    assert!(r.private);
    let q = log.lock().unwrap()[0].clone();
    assert_eq!((q.method.as_str(), q.path.as_str()), ("POST", "/user/repos"));
    assert!(q.headers.contains("authorization: bearer tok123"));
    assert!(q.headers.contains("x-github-api-version"));
    let b: serde_json::Value = serde_json::from_str(&q.body).unwrap();
    assert_eq!(b["private"], true);
    assert_eq!(b["name"], "rapport");
}

#[tokio::test]
async fn visibility_change() {
    let (api, log) = serve(vec![(200, REPO)]);
    GitHub::new("t").with_api(api).set_visibility("cam", "rapport", false).await.unwrap();
    let q = log.lock().unwrap()[0].clone();
    assert_eq!((q.method.as_str(), q.path.as_str()), ("PATCH", "/repos/cam/rapport"));
    assert_eq!(q.body.replace(' ', ""), r#"{"private":false}"#);
}

#[tokio::test]
async fn lists_collaborators_and_pending_invitations() {
    let collabs = r#"[{"login":"cam","avatar_url":"a","role_name":"admin"},{"login":"malik","avatar_url":"b","role_name":"write"},{"login":"sofia","avatar_url":"c","role_name":"read"}]"#;
    let invs = r#"[{"id":77,"invitee":{"login":"nora","avatar_url":"d"},"permissions":"write"}]"#;
    let (api, log) = serve(vec![(200, collabs), (200, invs)]);
    let list = GitHub::new("t").with_api(api).collaborators("cam", "rapport").await.unwrap();
    assert_eq!(list.len(), 4);
    assert_eq!(list[0].role, "admin");
    assert_eq!(list[1].role, "write");
    assert_eq!(list[2].role, "read");
    assert!(list[3].pending && list[3].invitation_id == Some(77) && list[3].login == "nora");
    assert_eq!(log.lock().unwrap()[1].path, "/repos/cam/rapport/invitations?per_page=100&page=1");
}

#[tokio::test]
async fn invitations_are_optional_for_non_admins() {
    let (api, _) = serve(vec![(200, r#"[{"login":"cam","avatar_url":"a","role_name":"write"}]"#), (403, r#"{"message":"Must have admin rights"}"#)]);
    let list = GitHub::new("t").with_api(api).collaborators("cam", "rapport").await.unwrap();
    assert_eq!(list.len(), 1);
}

#[tokio::test]
async fn invite_maps_roles_and_reports_pending() {
    let (api, log) = serve(vec![(201, "{}"), (204, ""), (204, "")]);
    let gh = GitHub::new("t").with_api(api);
    assert!(gh.invite("cam", "rapport", "@malik", "write").await.unwrap());
    assert!(!gh.invite("cam", "rapport", "sofia", "read").await.unwrap());
    gh.invite("cam", "rapport", "nora", "admin").await.unwrap();
    let l = log.lock().unwrap();
    assert_eq!((l[0].method.as_str(), l[0].path.as_str()), ("PUT", "/repos/cam/rapport/collaborators/malik"));
    assert!(l[0].body.contains(r#""permission":"push""#));
    assert!(l[1].body.contains(r#""permission":"pull""#));
    assert!(l[2].body.contains(r#""permission":"admin""#));
}

#[tokio::test]
async fn personal_repos_get_a_clear_message_instead_of_validation_failed() {
    // Réponse réelle de GitHub (vue dans le journal de l'utilisateur) : 422 « Validation Failed ».
    let (api, log) = serve(vec![(422, r#"{"message":"Validation Failed"}"#), (422, r#"{"message":"Validation Failed","errors":[]}"#),
        (422, r#"{"message":"Validation Failed","errors":[{"message":"invitee is already invited"}]}"#),
        (422, r#"{"message":"Validation Failed","errors":[{"message":"invitee is already invited"}]}"#)]);
    let gh = GitHub::new("t").with_api(api);
    let e = gh.invite("amaury", "essai", "sofia", "read").await.unwrap_err().to_string();
    assert!(e.contains("compte personnel") && !e.contains("Validation Failed"), "{e}");
    assert!(gh.invite("amaury", "essai", "sofia", "admin").await.unwrap_err().to_string().contains("organisation"));
    // Pour le rôle « écriture », toujours possible : on garde l'explication de GitHub.
    // Une raison précise donnée par GitHub n'est jamais cachée derrière l'explication « dépôt personnel ».
    let e = gh.invite("labo", "essai", "sofia", "read").await.unwrap_err().to_string();
    assert!(e.contains("already invited") && !e.contains("compte personnel"), "{e}");
    let e = gh.invite("amaury", "essai", "sofia", "write").await.unwrap_err().to_string();
    assert!(e.contains("already invited"), "{e}");
    assert_eq!(log.lock().unwrap().len(), 4);
}

#[tokio::test]
async fn repo_tells_whether_it_belongs_to_a_person_or_an_organization() {
    let (api, _) = serve(vec![
        (200, r#"{"name":"r","full_name":"amaury/r","private":true,"html_url":"h","clone_url":"c","owner":{"login":"amaury","type":"User"}}"#),
        (200, r#"{"name":"r","full_name":"labo/r","private":true,"html_url":"h","clone_url":"c","owner":{"login":"labo","type":"Organization"}}"#),
        (200, r#"{"name":"r","full_name":"x/r","private":true,"html_url":"h","clone_url":"c"}"#),
    ]);
    let gh = GitHub::new("t").with_api(api);
    assert!(gh.get_repo("amaury", "r").await.unwrap().is_personal());
    assert!(!gh.get_repo("labo", "r").await.unwrap().is_personal());
    assert!(!gh.get_repo("x", "r").await.unwrap().is_personal());
}

#[tokio::test]
async fn remove_and_cancel() {
    let (api, log) = serve(vec![(204, ""), (204, "")]);
    let gh = GitHub::new("t").with_api(api);
    gh.remove_collaborator("cam", "rapport", "malik").await.unwrap();
    gh.cancel_invitation("cam", "rapport", 77).await.unwrap();
    let l = log.lock().unwrap();
    assert_eq!((l[0].method.as_str(), l[0].path.as_str()), ("DELETE", "/repos/cam/rapport/collaborators/malik"));
    assert_eq!(l[1].path, "/repos/cam/rapport/invitations/77");
}

#[tokio::test]
async fn friendly_errors() {
    let (api, _) = serve(vec![(401, r#"{"message":"Bad credentials"}"#), (404, r#"{"message":"Not Found"}"#),
        (422, r#"{"message":"Repository creation failed.","errors":[{"message":"name already exists on this account"}]}"#)]);
    let gh = GitHub::new("t").with_api(api);
    assert!(gh.user().await.unwrap_err().to_string().contains("reconnectez-vous"));
    assert!(gh.get_repo("a", "b").await.unwrap_err().to_string().contains("pas accès"));
    let e = gh.create_repo("rapport", true, "").await.unwrap_err().to_string();
    assert!(e.contains("name already exists"), "{e}");
}

#[tokio::test]
async fn invalid_names_never_reach_the_network() {
    let gh = GitHub::new("t").with_api("http://127.0.0.1:1");
    assert!(gh.invite("cam", "rapport", "../admin", "read").await.is_err());
    assert!(gh.invite("cam", "rapport", "bob", "root").await.is_err());
    assert!(gh.get_repo("cam/../x", "r").await.is_err());
    assert!(gh.create_repo("a b", true, "").await.is_err());
}

#[tokio::test]
async fn device_flow_pending_then_done() {
    let (web, log) = serve(vec![
        (200, r#"{"device_code":"DC","user_code":"ABCD-1234","verification_uri":"https://github.com/login/device","expires_in":900,"interval":5}"#),
        (200, r#"{"error":"authorization_pending"}"#),
        (200, r#"{"error":"slow_down","interval":10}"#),
        (200, r#"{"access_token":"gho_xyz","token_type":"bearer","scope":"repo"}"#),
    ]);
    let dc = device_start("CID", &web, false).await.unwrap();
    assert_eq!(dc.user_code, "ABCD-1234");
    assert_eq!(device_poll("CID", &dc.device_code, &web).await.unwrap(), PollResult::Pending);
    assert_eq!(device_poll("CID", &dc.device_code, &web).await.unwrap(), PollResult::SlowDown);
    assert_eq!(device_poll("CID", &dc.device_code, &web).await.unwrap(), PollResult::Done { token: "gho_xyz".into(), renewal: None });
    let l = log.lock().unwrap();
    assert_eq!(l[0].path, "/login/device/code");
    assert!(l[0].body.contains("client_id=CID") && l[0].body.contains("scope=repo"));
    assert!(l[1].body.contains("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code"));
}

#[tokio::test]
async fn device_flow_errors() {
    assert!(device_start("", "http://127.0.0.1:1", false).await.unwrap_err().to_string().contains("Client ID"));
    let (web, _) = serve(vec![(200, r#"{"error":"device_flow_disabled"}"#), (200, r#"{"error":"expired_token"}"#), (200, r#"{"error":"access_denied"}"#)]);
    assert!(device_start("C", &web, false).await.unwrap_err().to_string().contains("Device Flow"));
    assert_eq!(device_poll("C", "d", &web).await.unwrap(), PollResult::Expired);
    assert_eq!(device_poll("C", "d", &web).await.unwrap(), PollResult::Denied);
}

#[tokio::test]
async fn typst_update_check() {
    let (api, _) = serve(vec![(200, r#"{"tag_name":"v99.0.0","html_url":"https://github.com/typst/typst/releases/tag/v99.0.0"}"#)]);
    let u = check_typst_update(&api).await.unwrap();
    assert!(u.update_available);
    assert_eq!(u.latest, "99.0.0");
    assert_eq!(u.current, typhive_core::TYPST_VERSION);
    let (api, _) = serve(vec![(200, r#"{"tag_name":"v0.1.0"}"#)]);
    assert!(!check_typst_update(&api).await.unwrap().update_available);
}

#[tokio::test]
async fn received_invitations_can_be_accepted_or_declined() {
    let body = r#"[{"id":5,"permissions":"write","created_at":"2026-11-30T10:00:00Z","inviter":{"login":"sofia","avatar_url":"a"},"repository":{"full_name":"sofia/these","html_url":"https://github.com/sofia/these","clone_url":"https://github.com/sofia/these.git"}}]"#;
    let (api, log) = serve(vec![(200, body), (204, ""), (204, "")]);
    let gh = GitHub::new("t").with_api(api);
    let list = gh.received_invitations().await.unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!((list[0].id, list[0].repo.as_str(), list[0].inviter.as_str(), list[0].role.as_str()), (5, "sofia/these", "sofia", "write"));
    gh.accept_invitation(5).await.unwrap();
    gh.decline_invitation(5).await.unwrap();
    let l = log.lock().unwrap();
    assert_eq!((l[1].method.as_str(), l[1].path.as_str()), ("PATCH", "/user/repository_invitations/5"));
    assert_eq!((l[2].method.as_str(), l[2].path.as_str()), ("DELETE", "/user/repository_invitations/5"));
}

// ───────────────────────── revue du 3 décembre 2026 ─────────────────────────

fn repos_json(from: usize, n: usize) -> &'static str {
    let items: Vec<String> = (from..from + n)
        .map(|i| format!(r#"{{"name":"r{i}","full_name":"cam/r{i}","private":false,"html_url":"h","clone_url":"c","default_branch":"main"}}"#))
        .collect();
    Box::leak(format!("[{}]", items.join(",")).into_boxed_str())
}

/// 3.11 : plus de 100 dépôts → toutes les pages sont lues.
#[tokio::test]
async fn lists_every_page_of_repositories() {
    let (api, log) = serve(vec![(200, repos_json(0, 100)), (200, repos_json(100, 100)), (200, repos_json(200, 7))]);
    let all = GitHub::new("t").with_api(api).list_repos().await.unwrap();
    assert_eq!(all.len(), 207, "avant la correction : 100");
    assert_eq!(all[206].name, "r206");
    let l = log.lock().unwrap();
    assert_eq!(l.len(), 3);
    assert!(l[0].path.contains("page=1") && l[1].path.contains("page=2") && l[2].path.contains("page=3"), "{:?}", l.iter().map(|r| &r.path).collect::<Vec<_>>());
    assert!(l.iter().all(|r| r.path.contains("per_page=100") && r.path.contains("affiliation=")));
}

#[tokio::test]
async fn a_short_first_page_is_the_only_request() {
    let (api, log) = serve(vec![(200, repos_json(0, 3))]);
    assert_eq!(GitHub::new("t").with_api(api).list_repos().await.unwrap().len(), 3);
    assert_eq!(log.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn collaborators_and_received_invitations_are_paginated_too() {
    let many: &'static str = Box::leak(
        format!("[{}]", (0..100).map(|i| format!(r#"{{"login":"u{i}","avatar_url":"a","role_name":"read"}}"#)).collect::<Vec<_>>().join(",")).into_boxed_str(),
    );
    let (api, _) = serve(vec![(200, many), (200, r#"[{"login":"dernier","avatar_url":"a","role_name":"write"}]"#), (200, "[]")]);
    let list = GitHub::new("t").with_api(api).collaborators("cam", "r").await.unwrap();
    assert_eq!(list.len(), 101);
    let inv: &'static str = Box::leak(
        format!(
            "[{}]",
            (0..100)
                .map(|i| format!(r#"{{"id":{i},"repository":{{"full_name":"a/r{i}"}},"inviter":{{"login":"x"}},"permissions":"write"}}"#))
                .collect::<Vec<_>>()
                .join(",")
        )
        .into_boxed_str(),
    );
    let (api, log) = serve(vec![(200, inv), (200, r#"[{"id":999,"repository":{"full_name":"a/derniere"},"inviter":{"login":"x"},"permissions":"read"}]"#)]);
    let got = GitHub::new("t").with_api(api).received_invitations().await.unwrap();
    assert_eq!(got.len(), 101);
    assert!(log.lock().unwrap()[1].path.contains("page=2"));
}

/// §4 : la suppression d'un dépôt est vérifiée côté moteur (pas seulement dans l'interface).
#[tokio::test]
async fn deleting_someone_elses_repository_is_refused_before_any_delete_request() {
    let (api, log) = serve(vec![(200, r#"{"login":"cam","id":1,"avatar_url":"a"}"#)]);
    let e = GitHub::new("t").with_api(api).delete_repo("autre-compte", "projet").await.unwrap_err().to_string();
    assert!(e.contains("propres dépôts"), "{e}");
    let l = log.lock().unwrap();
    assert_eq!(l.len(), 1, "seule la lecture du profil a eu lieu");
    assert_eq!((l[0].method.as_str(), l[0].path.as_str()), ("GET", "/user"));
}

/// Une seule connexion pour supprimer : Typhive lit les droits déjà accordés au lieu de redemander à chaque fois.
#[tokio::test]
async fn delete_permission_is_read_from_the_granted_scopes() {
    const ME: &str = r#"{"login":"cam","id":1,"avatar_url":"a"}"#;
    let (api, log) = serve_h(vec![
        (200, ME, "X-OAuth-Scopes: repo, delete_repo, read:user\r\n"),
        (200, ME, "X-OAuth-Scopes: repo, read:user, user:email\r\n"),
        (200, ME, ""),
    ]);
    let gh = GitHub::new("t").with_api(api);
    assert!(gh.can_delete_repos().await.unwrap(), "droit déjà accordé : pas de nouvelle connexion");
    assert!(!gh.can_delete_repos().await.unwrap(), "connexion simple : il faudra autoriser une fois");
    assert!(gh.can_delete_repos().await.unwrap(), "jeton sans en-tête (fine-grained) : GitHub décidera");
    let l = log.lock().unwrap();
    assert!(l.iter().all(|r| r.method == "GET" && r.path == "/user"), "rien n'est modifié sur GitHub");
}

#[test]
fn delete_scope_must_match_exactly() {
    assert!(scopes_allow_delete(Some("delete_repo")));
    assert!(scopes_allow_delete(Some("repo,delete_repo")));
    assert!(!scopes_allow_delete(Some("")));
    assert!(!scopes_allow_delete(Some("repo, admin:repo_hook")));
    assert!(!scopes_allow_delete(Some("repo, delete_repo_x")));
}

#[tokio::test]
async fn deleting_your_own_repository_works_and_ignores_case() {
    let (api, log) = serve(vec![(200, r#"{"login":"Cam","id":1,"avatar_url":"a"}"#), (204, "")]);
    GitHub::new("t").with_api(api).delete_repo("cam", "projet").await.unwrap();
    let l = log.lock().unwrap();
    assert_eq!((l[1].method.as_str(), l[1].path.as_str()), ("DELETE", "/repos/cam/projet"));
}

/// 3.12 : une coupure passagère pendant l'attente du code ne fait plus échouer la connexion.
#[tokio::test]
async fn device_wait_survives_a_transient_github_outage() {
    use std::sync::atomic::AtomicBool;
    let (web, log) = serve(vec![
        (502, r#"{"message":"Bad gateway"}"#),
        (503, "oups"),
        (200, r#"{"error":"authorization_pending"}"#),
        (200, r#"{"access_token":"gho_ok","token_type":"bearer","scope":"repo"}"#),
    ]);
    let dc = DeviceCode { device_code: "DC".into(), user_code: "A-B".into(), verification_uri: "u".into(), expires_in: 60, interval: 1 };
    let r = device_wait("CID", &dc, &web, std::sync::Arc::new(AtomicBool::new(false))).await.unwrap();
    assert_eq!(r, PollResult::Done { token: "gho_ok".into(), renewal: None }, "avant la correction : erreur dès la première coupure");
    assert_eq!(log.lock().unwrap().len(), 4);
}

#[tokio::test]
async fn device_wait_still_stops_on_a_real_refusal() {
    use std::sync::atomic::AtomicBool;
    let (web, _) = serve(vec![(200, r#"{"error":"incorrect_device_code"}"#)]);
    let dc = DeviceCode { device_code: "DC".into(), user_code: "A-B".into(), verification_uri: "u".into(), expires_in: 60, interval: 1 };
    let e = device_wait("CID", &dc, &web, std::sync::Arc::new(AtomicBool::new(false))).await.unwrap_err().to_string();
    assert!(e.contains("incorrect_device_code"), "{e}");
}

#[test]
fn transient_errors_are_recognized() {
    use typhive_core::Error;
    assert!(is_transient(&Error::GitHub("HTTP 502 Bad gateway".into())));
    assert!(is_transient(&Error::GitHub("HTTP 429 slow".into())));
    assert!(!is_transient(&Error::GitHub("Connexion refusée : incorrect_device_code".into())));
    assert!(!is_transient(&Error::GitHub("Session GitHub expirée ou invalide : reconnectez-vous.".into())));
}
