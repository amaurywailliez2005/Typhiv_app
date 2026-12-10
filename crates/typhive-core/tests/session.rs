//! Renouvellement automatique de la connexion GitHub, contre un faux GitHub qui se comporte comme le vrai :
//! chaque clé de renouvellement ne sert qu'une fois, et l'ancien jeton meurt dès qu'elle est utilisée.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use typhive_core::github::{device_poll, PollResult};
use typhive_core::session::{read_grant, Renewal, Renewer, Vault};
use typhive_core::store::Store;
use typhive_core::{Error, Result};

const H8: i64 = 28_800;

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

// ───────────── faux GitHub ─────────────

#[derive(Clone, Copy, PartialEq, Debug)]
enum Mode {
    Ok,
    /// Panne de GitHub (503)
    Down,
    /// Page d'un Wi-Fi public à la place de GitHub
    Portal,
    /// Trop de demandes, avec un message d'erreur JSON
    Limited,
}

struct Gh {
    /// Seule clé valable en ce moment, et jeton qui va avec.
    refresh: String,
    access: String,
    n: u32,
    mode: Mode,
    /// Lenteur de la réponse (pour faire se croiser les demandes)
    delay_ms: u64,
    requests: Vec<String>,
}

fn github() -> (String, Arc<Mutex<Gh>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let gh = Arc::new(Mutex::new(Gh { refresh: "ghr_0".into(), access: "gho_access_number_0".into(), n: 0, mode: Mode::Ok, delay_ms: 0, requests: vec![] }));
    let shared = gh.clone();
    std::thread::spawn(move || {
        for s in listener.incoming() {
            let (mut s, gh) = (s.unwrap(), shared.clone());
            std::thread::spawn(move || {
                let mut buf = vec![];
                let mut tmp = [0u8; 4096];
                let body = loop {
                    let n = s.read(&mut tmp).unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&tmp[..n]);
                    let text = String::from_utf8_lossy(&buf).to_string();
                    if let Some((head, body)) = text.split_once("\r\n\r\n") {
                        let len: usize = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap())).unwrap_or(0);
                        if body.len() >= len {
                            break body.to_string();
                        }
                    }
                };
                let delay = gh.lock().unwrap().delay_ms;
                std::thread::sleep(std::time::Duration::from_millis(delay));
                let (status, kind, answer) = {
                    let mut g = gh.lock().unwrap();
                    g.requests.push(body.clone());
                    match g.mode {
                        Mode::Down => (503, "text/html", "<html>Unicorn!</html>".to_string()),
                        Mode::Portal => (200, "text/html", "<html>Bienvenue sur le Wi-Fi de la gare</html>".to_string()),
                        Mode::Limited => (429, "application/json", r#"{"error":"slow_down"}"#.to_string()),
                        Mode::Ok if body.contains(&format!("refresh_token={}", g.refresh)) && body.contains("grant_type=refresh_token") && body.contains("client_id=CID") => {
                            g.n += 1;
                            g.refresh = format!("ghr_{}", g.n);
                            g.access = format!("gho_access_number_{}", g.n);
                            (200, "application/json", format!(r#"{{"access_token":"{}","expires_in":{H8},"refresh_token":"{}","refresh_token_expires_in":15897600,"scope":"repo","token_type":"bearer"}}"#, g.access, g.refresh))
                        }
                        Mode::Ok => (200, "application/json", r#"{"error":"bad_refresh_token","error_description":"The refresh token passed is incorrect or expired."}"#.to_string()),
                    }
                };
                let _ = s.write_all(format!("HTTP/1.1 {status} X\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}", answer.len()).as_bytes());
            });
        }
    });
    (url, gh)
}

// ───────────── faux coffre-fort ─────────────

#[derive(Default)]
struct Mem {
    map: Mutex<HashMap<String, (String, Option<Renewal>)>>,
    /// Le rangement échoue (disque plein…)
    broken: bool,
}

impl Vault for Mem {
    fn access(&self, login: &str) -> Option<String> {
        self.map.lock().unwrap().get(login).map(|x| x.0.clone())
    }
    fn renewal(&self, login: &str) -> Option<Renewal> {
        self.map.lock().unwrap().get(login).and_then(|x| x.1.clone())
    }
    fn save(&self, login: &str, access: &str, renewal: Option<&Renewal>) -> Result<()> {
        if self.broken {
            return Err(Error::msg("disque plein"));
        }
        self.map.lock().unwrap().insert(login.into(), (access.into(), renewal.cloned()));
        Ok(())
    }
}

/// Connexion faite il y a `hours` heures, telle que la page de connexion la range.
fn signed_in(hours: i64) -> Mem {
    let v = Mem::default();
    sign_in(&v, "camille", hours);
    v
}

fn sign_in(v: &Mem, login: &str, hours: i64) {
    let answer = serde_json::json!({ "access_token": "gho_access_number_0", "expires_in": H8, "refresh_token": "ghr_0", "refresh_token_expires_in": 15_897_600 });
    let (access, renewal) = read_grant(&answer, "CID", now() - hours * 3600).unwrap();
    v.save(login, &access, renewal.as_ref()).unwrap();
}

fn count(gh: &Arc<Mutex<Gh>>) -> usize {
    gh.lock().unwrap().requests.len()
}

// ───────────── tests ─────────────

#[tokio::test]
async fn a_recent_connection_is_used_as_is() {
    let (web, gh) = github();
    let (d, v, r) = (tempfile::tempdir().unwrap(), signed_in(3), Renewer::new(web));
    assert_eq!(r.token(&v, d.path(), "camille", None).await.unwrap().as_deref(), Some("gho_access_number_0"));
    assert_eq!(count(&gh), 0, "rien n'est demandé à GitHub tant que la connexion est bonne");
}

/// Le cas de tous les matins : PC éteint la nuit, la connexion de 8 h est terminée au démarrage.
#[tokio::test]
async fn every_morning_for_a_month_without_signing_in_again() {
    let (web, gh) = github();
    let (d, v) = (tempfile::tempdir().unwrap(), signed_in(12));
    for day in 1..=30 {
        let r = Renewer::new(web.clone()); // Typhive redémarre : seul le coffre-fort est conservé
        let t = r.token(&v, d.path(), "camille", None).await.unwrap().unwrap();
        assert_eq!(t, gh.lock().unwrap().access, "jour {day} : le jeton donné est celui que GitHub accepte");
        assert_eq!(r.token(&v, d.path(), "camille", None).await.unwrap().unwrap(), t);
        assert_eq!(count(&gh), day, "jour {day} : un seul renouvellement");
        // La nuit passe.
        let mut night = v.renewal("camille").unwrap();
        assert!(night.expires_at > now() + H8 - 60, "la nouvelle connexion repart pour 8 h");
        night.expires_at = now() - 4 * 3600;
        v.save("camille", &t, Some(&night)).unwrap();
    }
}

#[tokio::test]
async fn renewed_just_before_the_end_so_that_an_action_is_not_cut() {
    let (web, gh) = github();
    let (d, v, r) = (tempfile::tempdir().unwrap(), signed_in(0), Renewer::new(web));
    let mut x = v.renewal("camille").unwrap();
    x.expires_at = now() + 60;
    v.save("camille", "gho_access_number_0", Some(&x)).unwrap();
    assert_eq!(r.token(&v, d.path(), "camille", None).await.unwrap().as_deref(), Some("gho_access_number_1"));
    assert_eq!(count(&gh), 1);
}

/// Au démarrage, plusieurs actions partent ensemble (équipes, invitations, réservations…) : la clé ne sert qu'une fois.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn many_actions_at_once_renew_only_once() {
    let (web, gh) = github();
    gh.lock().unwrap().delay_ms = 80;
    let (d, v, r) = (Arc::new(tempfile::tempdir().unwrap()), Arc::new(signed_in(12)), Arc::new(Renewer::new(web)));
    let mut tasks = vec![];
    for _ in 0..25 {
        let (d, v, r) = (d.clone(), v.clone(), r.clone());
        tasks.push(tokio::spawn(async move { r.token(&*v, d.path(), "camille", None).await.unwrap().unwrap() }));
    }
    for t in tasks {
        assert_eq!(t.await.unwrap(), "gho_access_number_1");
    }
    assert_eq!(count(&gh), 1);
}

/// Deux fenêtres de Typhive : deux programmes, un seul coffre-fort (verrou de fichier).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_typhive_windows_do_not_burn_the_key_twice() {
    let (web, gh) = github();
    gh.lock().unwrap().delay_ms = 80;
    let (d, v) = (Arc::new(tempfile::tempdir().unwrap()), Arc::new(signed_in(12)));
    let mut tasks = vec![];
    for _ in 0..6 {
        let (d, v, r) = (d.clone(), v.clone(), Renewer::new(web.clone()));
        tasks.push(tokio::spawn(async move { r.token(&*v, d.path(), "camille", None).await.unwrap().unwrap() }));
    }
    for t in tasks {
        assert_eq!(t.await.unwrap(), "gho_access_number_1");
    }
    assert_eq!(count(&gh), 1);
}

#[tokio::test]
async fn offline_or_github_down_loses_nothing() {
    let (web, gh) = github();
    let (d, v) = (tempfile::tempdir().unwrap(), signed_in(12));
    // Pas d'internet du tout
    let e = Renewer::new("http://127.0.0.1:1").token(&v, d.path(), "camille", None).await.unwrap_err().to_string();
    assert!(e.starts_with("Erreur réseau"), "{e} (la boîte d'envoi d'équipe reconnaît ce début et garde l'envoi)");
    for mode in [Mode::Down, Mode::Portal, Mode::Limited] {
        gh.lock().unwrap().mode = mode;
        let e = Renewer::new(web.clone()).token(&v, d.path(), "camille", None).await.unwrap_err().to_string();
        assert!(e.starts_with("Erreur réseau"), "{mode:?} : {e}");
        assert!(!e.contains("reconnectez-vous"), "{mode:?} : une panne ne déconnecte pas");
        assert!(v.renewal("camille").is_some(), "{mode:?} : la clé est gardée");
    }
    // Retour à la normale : ça repart sans reconnexion.
    gh.lock().unwrap().mode = Mode::Ok;
    assert_eq!(Renewer::new(web).token(&v, d.path(), "camille", None).await.unwrap().as_deref(), Some("gho_access_number_1"));
}

#[tokio::test]
async fn github_down_but_connection_still_good_for_a_minute() {
    let (web, gh) = github();
    gh.lock().unwrap().mode = Mode::Down;
    let (d, v, r) = (tempfile::tempdir().unwrap(), signed_in(0), Renewer::new(web));
    let mut x = v.renewal("camille").unwrap();
    x.expires_at = now() + 60;
    v.save("camille", "gho_access_number_0", Some(&x)).unwrap();
    for _ in 0..5 {
        assert_eq!(r.token(&v, d.path(), "camille", None).await.unwrap().as_deref(), Some("gho_access_number_0"));
    }
    assert_eq!(count(&gh), 1, "après un échec, on ne harcèle pas GitHub");
}

/// Clé périmée (plus de 6 mois) ou accès retiré sur GitHub : le jeton est rendu tel quel, GitHub le refusera et Typhive
/// proposera de se reconnecter ; la clé morte n'est plus essayée.
#[tokio::test]
async fn a_dead_key_is_tried_once_then_forgotten() {
    let (web, gh) = github();
    gh.lock().unwrap().refresh = "autre".into();
    let (d, v, r) = (tempfile::tempdir().unwrap(), signed_in(12), Renewer::new(web));
    for _ in 0..3 {
        assert_eq!(r.token(&v, d.path(), "camille", None).await.unwrap().as_deref(), Some("gho_access_number_0"));
    }
    assert_eq!(count(&gh), 1);
    assert!(v.renewal("camille").is_none());
}

/// Horloge déréglée : le jeton semble bon mais GitHub le refuse. On le remplace une fois, sans boucler.
#[tokio::test]
async fn a_refused_token_is_replaced_even_if_it_looked_fine() {
    let (web, gh) = github();
    let (d, v, r) = (tempfile::tempdir().unwrap(), signed_in(1), Renewer::new(web));
    let t = r.token(&v, d.path(), "camille", Some("gho_access_number_0")).await.unwrap().unwrap();
    assert_eq!(t, "gho_access_number_1");
    // Une autre action, refusée avec l'ANCIEN jeton, reçoit simplement le nouveau.
    assert_eq!(r.token(&v, d.path(), "camille", Some("gho_access_number_0")).await.unwrap().unwrap(), t);
    assert_eq!(count(&gh), 1);
}

#[tokio::test]
async fn tokens_without_an_end_date_work_as_before() {
    let (web, gh) = github();
    let (d, v, r) = (tempfile::tempdir().unwrap(), Mem::default(), Renewer::new(web));
    assert_eq!(r.token(&v, d.path(), "camille", None).await.unwrap(), None, "pas connecté");
    v.save("camille", "ghp_personnel", None).unwrap();
    assert_eq!(r.token(&v, d.path(), "camille", None).await.unwrap().as_deref(), Some("ghp_personnel"));
    assert_eq!(r.token(&v, d.path(), "camille", Some("ghp_personnel")).await.unwrap().as_deref(), Some("ghp_personnel"));
    assert_eq!(count(&gh), 0);
}

/// Une ancienne version de Typhive a rangé un autre jeton sans toucher à la clé : elle ne le concerne pas.
#[tokio::test]
async fn a_key_is_never_used_for_another_token() {
    let (web, gh) = github();
    let (d, v, r) = (tempfile::tempdir().unwrap(), signed_in(12), Renewer::new(web));
    let old = v.renewal("camille").unwrap();
    v.save("camille", "gho_pose_par_une_ancienne_version", Some(&old)).unwrap();
    assert_eq!(r.token(&v, d.path(), "camille", None).await.unwrap().as_deref(), Some("gho_pose_par_une_ancienne_version"));
    assert_eq!(count(&gh), 0);
}

/// Se déconnecter (ou se reconnecter) pendant un renouvellement : le choix de l'utilisateur gagne.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn signing_out_during_a_renewal_stays_signed_out() {
    let (web, gh) = github();
    gh.lock().unwrap().delay_ms = 300;
    let (d, v, r) = (Arc::new(tempfile::tempdir().unwrap()), Arc::new(signed_in(12)), Arc::new(Renewer::new(web)));
    let job = { let (d, v, r) = (d.clone(), v.clone(), r.clone()); tokio::spawn(async move { r.token(&*v, d.path(), "camille", None).await }) };
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    v.map.lock().unwrap().clear();
    assert_eq!(job.await.unwrap().unwrap(), None);
    assert!(v.access("camille").is_none(), "le compte ne réapparaît pas");
}

#[tokio::test]
async fn each_account_has_its_own_key() {
    let (web, gh) = github();
    let (d, v, r) = (tempfile::tempdir().unwrap(), signed_in(12), Renewer::new(web));
    v.save("ecole", "ghp_ecole", None).unwrap();
    assert_eq!(r.token(&v, d.path(), "ecole", None).await.unwrap().as_deref(), Some("ghp_ecole"));
    assert_eq!(count(&gh), 0);
    assert_eq!(r.token(&v, d.path(), "camille", None).await.unwrap().as_deref(), Some("gho_access_number_1"));
    assert_eq!(v.access("ecole").as_deref(), Some("ghp_ecole"));
}

#[tokio::test]
async fn a_full_disk_does_not_waste_the_new_token() {
    let (web, _gh) = github();
    let d = tempfile::tempdir().unwrap();
    let mut v = signed_in(12);
    v.broken = true;
    assert_eq!(Renewer::new(web).token(&v, d.path(), "camille", None).await.unwrap().as_deref(), Some("gho_access_number_1"));
}

#[tokio::test]
async fn the_key_is_read_at_sign_in() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let web = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let (mut s, _) = listener.accept().unwrap();
        let _ = s.read(&mut [0u8; 4096]);
        let body = r#"{"access_token":"gho_abcdefghijklmnop","expires_in":28800,"refresh_token":"ghr_secret","refresh_token_expires_in":15897600,"scope":"repo"}"#;
        s.write_all(format!("HTTP/1.1 200 X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).unwrap();
    });
    let PollResult::Done { token, renewal: Some(r) } = device_poll("CID", "DC", &web).await.unwrap() else { panic!("clé absente") };
    assert_eq!(token, "gho_abcdefghijklmnop");
    assert_eq!((r.refresh_token.as_str(), r.client_id.as_str()), ("ghr_secret", "CID"));
    assert!((r.expires_at - now() - H8).abs() < 30);
    assert!(r.matches(&token));
    assert!(!format!("{r:?}").contains("ghr_secret"), "la clé ne s'affiche jamais");
    assert!(!typhive_core::journal::redact("réponse ghr_secret reçue").contains("ghr_secret"));
}

#[test]
fn private_file_fallback_keeps_key_and_token_apart() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::new(d.path().to_path_buf());
    s.save_account_token_file("Camille", "gho_a").unwrap();
    s.save_renewal_file("Camille", "{\"x\":1}").unwrap();
    assert_eq!(s.load_renewal_file("camille").as_deref(), Some("{\"x\":1}"));
    assert_eq!(s.load_account_token_file("camille").as_deref(), Some("gho_a"));
    s.delete_renewal_file("CAMILLE");
    assert!(s.load_renewal_file("camille").is_none());
    assert!(s.load_account_token_file("camille").is_some());
    assert!(s.save_renewal_file("../evil", "x").is_err());
}
