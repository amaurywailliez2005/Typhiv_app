// Modèles d'une équipe ou d'une sous-équipe, contre un GitHub imité qui garde vraiment ses fichiers et ses versions
// (jamais contre le vrai GitHub).
use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use base64::Engine;
use serde_json::{json, Value};
use typhive_core::github::GitHub;
use typhive_core::team_templates::{self, copy_to_mine, list, refresh, remove, save, Content, Place, MAX_FILE, MAX_FILES};
use typhive_core::templates::{self, Files};

type Tree = BTreeMap<String, Vec<u8>>;

#[derive(Default)]
struct Hub {
    /// dépôt → identifiant de sa dernière version
    heads: HashMap<String, String>,
    /// versions (et version d'avant), arbres et fichiers envoyés, par identifiant
    commits: HashMap<String, Tree>,
    parents: HashMap<String, String>,
    trees: HashMap<String, Tree>,
    blobs: HashMap<String, Vec<u8>>,
    n: usize,
    log: Vec<String>,
    admins: Vec<&'static str>,
    /// Un collègue envoie ce fichier juste avant notre prochaine mise à jour de la branche.
    rival: Option<(&'static str, &'static str)>,
    /// Seulement le droit de lecture.
    read_only: bool,
}

impl Hub {
    fn id(&mut self, kind: &str) -> String {
        self.n += 1;
        format!("{kind}{}", self.n)
    }
    fn commit(&mut self, repo: &str, t: Tree) {
        let c = self.id("c");
        self.commits.insert(c.clone(), t);
        self.heads.insert(repo.into(), c);
    }
    fn at(&self, repo: &str, at: &str) -> Option<Tree> {
        let c = if at == "main" { self.heads.get(repo)? } else { at };
        self.commits.get(c).cloned()
    }
    fn answer(&mut self, method: &str, path: &str, body: Value, who: &str) -> (u16, Vec<u8>) {
        self.log.push(format!("{method} {path}"));
        let ok = |v: Value| (200, v.to_string().into_bytes());
        let no = |s: u16, m: &str| (s, json!({ "message": m }).to_string().into_bytes());
        if path.starts_with("/user/memberships/orgs") {
            return ok(json!([{ "role": if self.admins.contains(&who) { "admin" } else { "member" }, "state": "active", "organization": { "login": "Labo" } }]));
        }
        if path == "/orgs/labo/repos" {
            let name = body["name"].as_str().unwrap().to_string();
            assert_eq!(body["private"], true, "le dépôt d'une équipe est toujours privé");
            if self.heads.contains_key(&name) {
                return no(422, "name already exists on this account");
            }
            self.commit(&name, Tree::from([("README.md".into(), b"# x".to_vec())]));
            return ok(json!({ "name": name, "full_name": format!("labo/{name}"), "private": true, "html_url": "h", "clone_url": "c", "default_branch": "main" }));
        }
        if path == "/orgs/labo/teams/redaction" {
            return ok(json!({ "id": 5 }));
        }
        if path.starts_with("/orgs/labo/teams/redaction/repos/") {
            return (204, vec![]);
        }
        let Some(rest) = path.strip_prefix("/repos/labo/") else { return no(404, "Not Found") };
        let (repo, rest) = rest.split_once('/').unwrap_or((rest, ""));
        if !self.heads.contains_key(repo) {
            return no(404, "Not Found");
        }
        if method != "GET" && self.read_only {
            return no(403, "Resource not accessible");
        }
        let parts: Vec<&str> = rest.split(['/', '?']).collect();
        match (method, parts.as_slice()) {
            ("GET", [""]) => ok(json!({ "name": repo, "full_name": format!("labo/{repo}"), "private": true, "html_url": "h", "clone_url": "c", "default_branch": "main" })),
            ("GET", ["git", "trees", at, more @ ..]) => {
                let Some(t) = self.at(repo, at) else { return no(404, "Not Found") };
                let list: Vec<Value> = if more.is_empty() {
                    // Racine : l'empreinte d'un dossier résume son contenu.
                    let mut dirs: BTreeMap<&str, Vec<(&String, &Vec<u8>)>> = BTreeMap::new();
                    for (p, b) in &t {
                        dirs.entry(p.split('/').next().unwrap()).or_default().push((p, b));
                    }
                    dirs.iter().map(|(d, c)| json!({ "path": d, "type": "tree", "sha": format!("{:x}", hash(&format!("{c:?}"))) })).collect()
                } else {
                    t.keys().map(|p| json!({ "path": p, "type": "blob", "sha": "x" })).collect()
                };
                ok(json!({ "tree": list, "truncated": false }))
            }
            ("GET", ["zipball", at]) => {
                let t = self.at(repo, at).unwrap();
                let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
                for (p, b) in t {
                    z.start_file(format!("labo-{repo}-abc/{p}"), zip::write::SimpleFileOptions::default()).unwrap();
                    z.write_all(&b).unwrap();
                }
                (200, z.finish().unwrap().into_inner())
            }
            ("POST", ["git", "blobs"]) => {
                let s = self.id("b");
                self.blobs.insert(s.clone(), base64::engine::general_purpose::STANDARD.decode(body["content"].as_str().unwrap()).unwrap());
                ok(json!({ "sha": s }))
            }
            ("GET", ["git", "ref", "heads", "main"]) => ok(json!({ "object": { "sha": self.heads[repo] } })),
            ("GET", ["git", "commits", c]) => {
                let t = format!("t-{c}");
                self.trees.insert(t.clone(), self.commits[*c].clone());
                ok(json!({ "tree": { "sha": t } }))
            }
            ("POST", ["git", "trees"]) => {
                let mut t = self.trees[body["base_tree"].as_str().unwrap()].clone();
                for e in body["tree"].as_array().unwrap() {
                    let p = e["path"].as_str().unwrap().to_string();
                    if let Some(c) = e["content"].as_str() {
                        t.insert(p, c.as_bytes().to_vec());
                    } else if let Some(b) = e["sha"].as_str() {
                        t.insert(p, self.blobs[b].clone());
                    } else if t.remove(&p).is_none() {
                        return no(422, "GitRPC::BadObjectState"); // le vrai GitHub refuse de supprimer ce qui n'existe pas
                    }
                }
                let s = self.id("t");
                self.trees.insert(s.clone(), t);
                ok(json!({ "sha": s }))
            }
            ("POST", ["git", "commits"]) => {
                let s = self.id("c");
                let t = self.trees[body["tree"].as_str().unwrap()].clone();
                self.commits.insert(s.clone(), t);
                self.parents.insert(s.clone(), body["parents"][0].as_str().unwrap().into());
                ok(json!({ "sha": s }))
            }
            ("PATCH", ["git", "refs", "heads", "main"]) => {
                assert_eq!(body["force"], false, "jamais de passage en force");
                if let Some((p, text)) = self.rival.take() {
                    let mut t = self.at(repo, "main").unwrap();
                    t.insert(p.into(), text.as_bytes().to_vec());
                    self.commit(repo, t);
                }
                let c = body["sha"].as_str().unwrap().to_string();
                if self.parents[&c] != self.heads[repo] {
                    return no(422, "Update is not a fast forward");
                }
                self.heads.insert(repo.into(), c);
                ok(json!({}))
            }
            _ => no(404, "Not Found"),
        }
    }
}

fn hash(s: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    s.hash(&mut h);
    h.finish()
}

/// Démarre le faux GitHub. Le jeton envoyé est l'identifiant de la personne.
fn start() -> (String, Arc<Mutex<Hub>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let hub = Arc::new(Mutex::new(Hub { admins: vec!["chef"], ..Default::default() }));
    let h2 = hub.clone();
    std::thread::spawn(move || {
        for s in listener.incoming() {
            let Ok(mut s) = s else { return };
            let (mut buf, mut tmp) = (vec![], [0u8; 65536]);
            let end = loop {
                let n = s.read(&mut tmp).unwrap_or(0);
                if n == 0 { break buf.len(); }
                buf.extend_from_slice(&tmp[..n]);
                if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") { break p + 4; }
            };
            let head = String::from_utf8_lossy(&buf[..end]).to_string();
            let field = |k: &str| head.lines().find(|l| l.to_lowercase().starts_with(k)).map(|l| l[k.len()..].trim().to_string());
            let len: usize = field("content-length:").map(|v| v.parse().unwrap()).unwrap_or(0);
            while buf.len() < end + len {
                let n = s.read(&mut tmp).unwrap_or(0);
                if n == 0 { break; }
                buf.extend_from_slice(&tmp[..n]);
            }
            let who = field("authorization:").unwrap_or_default().rsplit(' ').next().unwrap().to_string();
            let mut first = head.split_whitespace();
            let (m, p) = (first.next().unwrap_or("").to_string(), first.next().unwrap_or("").to_string());
            let body = serde_json::from_slice(&buf[end..]).unwrap_or(Value::Null);
            let (status, out) = h2.lock().unwrap().answer(&m, &p, body, &who);
            let _ = s.write_all(format!("HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", out.len()).as_bytes());
            let _ = s.write_all(&out);
        }
    });
    (url, hub)
}

fn files(list: &[(&str, &[u8])]) -> Files {
    list.iter().map(|(p, b)| (p.to_string(), b.to_vec())).collect()
}
fn content(list: &[(&str, &[u8])]) -> Option<Content> {
    Some(Content { files: files(list), preview: None })
}

/// Une personne et son ordinateur.
struct Pc {
    gh: GitHub,
    who: &'static str,
    data: tempfile::TempDir,
}
impl Pc {
    fn new(url: &str, who: &'static str) -> Self {
        Pc { gh: GitHub::new(who).with_api(url), who, data: tempfile::tempdir().unwrap() }
    }
    fn at<'a>(&'a self, sub: Option<&'a str>) -> Place<'a> {
        Place { org: "labo", sub, who: self.who }
    }
    async fn add(&self, sub: Option<&str>, name: &str, c: &[(&str, &[u8])]) -> Result<(), String> {
        save(&self.gh, self.data.path(), &self.at(sub), None, name, "desc", content(c)).await.map_err(|e| e.to_string())
    }
    async fn refresh(&self, sub: Option<&str>) {
        refresh(&self.gh, self.data.path(), "labo", sub, None).await.unwrap()
    }
    fn names(&self, sub: Option<&str>) -> Vec<String> {
        list(self.data.path(), "labo", sub, "labo").into_iter().map(|t| t.name).collect()
    }
    fn id(&self, sub: Option<&str>, name: &str) -> String {
        list(self.data.path(), "labo", sub, "labo").into_iter().find(|t| t.name == name).unwrap().id
    }
    fn files(&self, id: &str) -> Files {
        team_templates::files(self.data.path(), id).unwrap()
    }
}

const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0, 1];

#[tokio::test]
async fn a_member_shares_a_template_and_a_colleague_creates_a_project_with_it() {
    let (url, _hub) = start();
    let (lea, malik) = (Pc::new(&url, "lea"), Pc::new(&url, "malik"));
    let c = Content { files: files(&[("main.typ", b"= {{name}}\n"), ("images/logo.png", PNG)]), preview: Some(PNG.to_vec()) };
    save(&lea.gh, lea.data.path(), &lea.at(None), None, "  Rapport de stage ", "Avec le logo", Some(c)).await.unwrap();
    assert_eq!(lea.names(None), ["Rapport de stage"], "visible tout de suite chez la personne qui l'ajoute");

    assert!(malik.names(None).is_empty());
    malik.refresh(None).await;
    let t = list(malik.data.path(), "labo", None, "labo").remove(0);
    assert_eq!((t.id.as_str(), t.description.as_str(), t.author.as_deref(), t.source.as_str()), ("team:labo/typhive-equipe:rapport-de-stage", "Avec le logo", Some("lea"), "labo"));
    assert!(t.preview.unwrap().starts_with("data:image/png;base64,"));

    // Créer un projet ne demande rien à GitHub : le modèle est sur l'ordinateur.
    let out = tempfile::tempdir().unwrap();
    let p = templates::instantiate(malik.data.path(), &t.id, out.path(), "Mon stage").unwrap();
    assert_eq!(std::fs::read_to_string(p.join("main.typ")).unwrap(), "= Mon stage\n");
    assert_eq!(std::fs::read(p.join("images/logo.png")).unwrap(), PNG, "une image arrive intacte");
    assert!(!p.join("template.json").exists() && !p.join("preview.png").exists());
}

#[tokio::test]
async fn each_subteam_has_its_own_templates_in_its_own_private_repo() {
    let (url, hub) = start();
    let lea = Pc::new(&url, "lea");
    lea.add(None, "Pour tous", &[("main.typ", b"a")]).await.unwrap();
    lea.add(Some("redaction"), "Interne", &[("main.typ", b"b")]).await.unwrap();
    assert_eq!((lea.names(None), lea.names(Some("redaction"))), (vec!["Pour tous".to_string()], vec!["Interne".to_string()]));
    assert_eq!(lea.id(Some("redaction"), "Interne"), "team:labo/typhive-equipe-redaction:interne");
    let h = hub.lock().unwrap();
    assert!(h.log.iter().any(|l| l == "PUT /orgs/labo/teams/redaction/repos/labo/typhive-equipe-redaction"), "ses membres peuvent y écrire");
    assert!(!h.at("typhive-equipe", "main").unwrap().keys().any(|p| p.contains("interne")));
}

#[tokio::test]
async fn reminders_and_other_files_of_the_space_are_left_alone() {
    let (url, hub) = start();
    hub.lock().unwrap().commit("typhive-equipe", Tree::from([("rappels.json".into(), b"[1]".to_vec())]));
    let lea = Pc::new(&url, "lea");
    lea.refresh(None).await;
    assert!(lea.names(None).is_empty(), "un espace sans modèle");
    lea.add(None, "Lettre", &[("main.typ", b"x")]).await.unwrap();
    remove(&lea.gh, lea.data.path(), &lea.at(None), &lea.id(None, "Lettre")).await.unwrap();
    assert!(lea.names(None).is_empty());
    let h = hub.lock().unwrap();
    assert_eq!(h.at("typhive-equipe", "main").unwrap(), Tree::from([("rappels.json".into(), b"[1]".to_vec())]));
    assert!(!h.log.iter().any(|l| l.starts_with("POST /orgs/")), "le dépôt existait déjà");
}

#[tokio::test]
async fn only_the_author_or_an_administrator_may_change_or_remove_it() {
    let (url, hub) = start();
    let (lea, malik, chef) = (Pc::new(&url, "lea"), Pc::new(&url, "malik"), Pc::new(&url, "chef"));
    lea.add(None, "Lettre", &[("main.typ", b"v1"), ("vieux.typ", b"z")]).await.unwrap();
    let id = lea.id(None, "Lettre");

    let before = hub.lock().unwrap().heads.clone();
    let e = save(&malik.gh, malik.data.path(), &malik.at(None), Some(&id), "Pirate", "", content(&[("main.typ", b"!")])).await.unwrap_err().to_string();
    assert!(e.contains("Seuls la personne qui a ajouté ce modèle et les administrateurs"), "{e}");
    assert!(remove(&malik.gh, malik.data.path(), &malik.at(None), &id).await.is_err());
    assert_eq!(hub.lock().unwrap().heads, before, "rien n'a été envoyé");

    // Son auteur change le contenu : l'ancien fichier disparaît, le dossier reste le même.
    save(&lea.gh, lea.data.path(), &lea.at(None), Some(&id), "Lettre", "neuve", content(&[("main.typ", b"v2")])).await.unwrap();
    assert_eq!(lea.files(&id), files(&[("main.typ", b"v2")]));
    // L'administrateur change seulement le nom : les fichiers et l'auteur restent.
    save(&chef.gh, chef.data.path(), &chef.at(None), Some(&id), "Lettre officielle", "", None).await.unwrap();
    let t = list(chef.data.path(), "labo", None, "").remove(0);
    assert_eq!((t.id.as_str(), t.name.as_str(), t.author.as_deref()), (id.as_str(), "Lettre officielle", Some("lea")));
    assert_eq!(chef.files(&id), files(&[("main.typ", b"v2")]));
    // Un modèle d'un autre espace ne se change pas en passant par celui-ci.
    assert!(remove(&chef.gh, chef.data.path(), &chef.at(Some("redaction")), &id).await.is_err());
    remove(&chef.gh, chef.data.path(), &chef.at(None), &id).await.unwrap();
    lea.refresh(None).await;
    assert!(lea.names(None).is_empty(), "retiré aussi chez les autres");
    let e = templates::instantiate(lea.data.path(), &id, lea.data.path(), "x").unwrap_err().to_string();
    assert!(e.contains("n'est plus dans l'équipe"), "{e}");
}

#[tokio::test]
async fn a_colleague_writing_at_the_same_time_loses_nothing_and_names_never_clash() {
    let (url, hub) = start();
    let lea = Pc::new(&url, "lea");
    lea.add(None, "Lettre", &[("main.typ", b"1")]).await.unwrap();
    hub.lock().unwrap().rival = Some(("rappels.json", "[42]"));
    lea.add(None, "Lettre", &[("main.typ", b"2")]).await.unwrap();
    let t = hub.lock().unwrap().at("typhive-equipe", "main").unwrap();
    assert_eq!(t["rappels.json"], b"[42]", "le rappel du collègue est gardé");
    assert_eq!((t["modeles/lettre/main.typ"].as_slice(), t["modeles/lettre-2/main.typ"].as_slice()), (&b"1"[..], &b"2"[..]));
    assert_eq!(lea.names(None).len(), 2);
}

#[tokio::test]
async fn nothing_is_downloaded_again_when_only_reminders_changed() {
    let (url, hub) = start();
    let lea = Pc::new(&url, "lea");
    lea.add(None, "Lettre", &[("main.typ", b"1")]).await.unwrap();
    let zips = || hub.lock().unwrap().log.iter().filter(|l| l.contains("zipball")).count();
    let n = zips();
    let mut t = hub.lock().unwrap().at("typhive-equipe", "main").unwrap();
    t.insert("rappels.json".into(), b"[]".to_vec());
    hub.lock().unwrap().commit("typhive-equipe", t.clone());
    lea.refresh(None).await;
    assert_eq!(zips(), n);
    t.insert("modeles/lettre/main.typ".into(), b"change".to_vec());
    hub.lock().unwrap().commit("typhive-equipe", t);
    lea.refresh(None).await;
    assert_eq!(zips(), n + 1);
    assert_eq!(lea.files("team:labo/typhive-equipe:lettre")["main.typ"], b"change");
    // Panne de réseau : la copie reste. Plus d'accès à l'espace : elle s'en va.
    let offline = GitHub::new("lea").with_api("http://127.0.0.1:9");
    assert!(refresh(&offline, lea.data.path(), "labo", None, None).await.is_err());
    assert_eq!(lea.names(None), ["Lettre"]);
    hub.lock().unwrap().heads.clear();
    lea.refresh(None).await;
    assert!(lea.names(None).is_empty());
}

#[tokio::test]
async fn bad_content_is_refused_before_anything_is_sent_and_read_only_changes_nothing() {
    let (url, hub) = start();
    let lea = Pc::new(&url, "lea");
    for (name, c, want) in [
        ("", vec![("main.typ", &b"x"[..])], "Donnez un nom"),
        ("A", vec![], "aucun fichier"),
        ("A", vec![("../evil.typ", &b"x"[..])], "refusé"),
        ("A", vec![(".git/config", &b"x"[..])], "refusé"),
        ("A", vec![("C:/x.typ", &b"x"[..])], "refusé"),
    ] {
        let e = lea.add(None, name, &c).await.unwrap_err();
        assert!(e.contains(want), "{e}");
    }
    let big = vec![0u8; MAX_FILE + 1];
    assert!(lea.add(None, "A", &[("gros.png", &big)]).await.unwrap_err().contains("trop lourd"));
    let many: Files = (0..=MAX_FILES).map(|i| (format!("{i}.typ"), vec![])).collect();
    let e = save(&lea.gh, lea.data.path(), &lea.at(None), None, "A", "", Some(Content { files: many, preview: None })).await.unwrap_err().to_string();
    assert!(e.contains("trop de fichiers"), "{e}");
    assert!(hub.lock().unwrap().log.is_empty(), "GitHub n'a même pas été interrogé");

    hub.lock().unwrap().commit("typhive-equipe", Tree::new());
    hub.lock().unwrap().read_only = true;
    let e = lea.add(None, "A", &[("main.typ", b"x")]).await.unwrap_err();
    assert!(!e.is_empty());
    assert!(lea.names(None).is_empty());
    // Identifiants fabriqués : jamais un chemin hors du dossier des modèles.
    for id in ["team:../x:y", "team:labo/..:y", "team:labo/typhive-equipe:../y", "team:", "team:labo/typhive-equipe:absent"] {
        assert!(team_templates::files(lea.data.path(), id).is_err(), "{id}");
    }
}

#[tokio::test]
async fn a_project_becomes_a_template_without_its_history_and_a_copy_goes_to_my_templates() {
    let (url, _hub) = start();
    let lea = Pc::new(&url, "lea");
    let p = tempfile::tempdir().unwrap();
    for (f, t) in [("main.typ", "= Titre\n"), ("chapitres/un.typ", "un"), (".git/config", "secret"), (".typhive/etat.json", "{}"), ("build/a.pdf", "pdf")] {
        std::fs::create_dir_all(p.path().join(f).parent().unwrap()).unwrap();
        std::fs::write(p.path().join(f), t).unwrap();
    }
    let f = templates::project_files(p.path()).unwrap();
    assert_eq!(f.keys().map(String::as_str).collect::<Vec<_>>(), ["chapitres/un.typ", "main.typ"]);
    let image = templates::first_page(&f, &typhive_core::engine::Engine::new()).unwrap();
    assert!(image.starts_with(&PNG[..8]), "image de la première page");
    save(&lea.gh, lea.data.path(), &lea.at(None), None, "Thèse", "", Some(Content { files: f.clone(), preview: Some(image) })).await.unwrap();
    let id = lea.id(None, "Thèse");
    let a = copy_to_mine(lea.data.path(), &id).unwrap();
    let b = copy_to_mine(lea.data.path(), &id).unwrap();
    assert_ne!(a, b, "une deuxième copie ne remplace pas la première");
    assert_eq!(templates::mine_files(lea.data.path(), &a).unwrap(), f);
    assert_eq!(templates::list(lea.data.path(), &[]).iter().filter(|t| t.name == "Thèse").count(), 2);
}
