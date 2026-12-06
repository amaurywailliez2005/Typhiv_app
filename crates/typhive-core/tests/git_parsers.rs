//! Lecture des sorties de Git (fonctions pures de `git.rs`) et règles de sécurité vérifiées sur des milliers de cas.
//!
//! Trois sortes de tests :
//! 1. sorties de Git écrites à la main, avec les pièges connus (espaces, accents, renommages, conflits, descriptions
//!    sur plusieurs paragraphes) ;
//! 2. comparaison avec le vrai Git, pour que ces sorties écrites à la main restent fidèles à la réalité ;
//! 3. tests « à données aléatoires » (générateur déterministe : un échec se reproduit toujours à l'identique) pour des
//!    règles qui doivent être vraies dans TOUS les cas (un conflit lu puis réécrit redonne le même fichier, aucun chemin
//!    ne sort du projet, aucune sortie tronquée ne fait planter l'application).

use std::path::{Component, Path};
use std::sync::Once;

use typhive_core::git::*;
use typhive_core::project;

// ───────────── outils de test ─────────────

/// Générateur pseudo-aléatoire minuscule (xorshift64*) : pas de dépendance, et un résultat reproductible.
struct Rng(u64);
impl Rng {
    fn new(seed: u64) -> Self {
        Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }
    fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[self.below(items.len())]
    }
}

static INIT: Once = Once::new();
fn isolate() {
    INIT.call_once(|| {
        let home = Box::leak(Box::new(tempfile::tempdir().unwrap()));
        std::env::set_var("HOME", home.path());
        std::env::set_var("GIT_CONFIG_GLOBAL", home.path().join("gitconfig"));
        std::env::set_var("GIT_CONFIG_NOSYSTEM", "1");
    });
}

fn repo() -> (tempfile::TempDir, Git) {
    isolate();
    let d = tempfile::tempdir().unwrap();
    let g = Git::new(d.path());
    g.init().unwrap();
    g.set_identity("Camille Dupré", "camille@example.com").unwrap();
    (d, g)
}

fn write(p: &Path, f: &str, c: &str) {
    if let Some(parent) = p.join(f).parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(p.join(f), c).unwrap();
}

fn git_raw(dir: &Path, args: &[&str]) -> String {
    let out = std::process::Command::new("git").args(args).current_dir(dir).output().unwrap();
    assert!(out.status.success(), "git {args:?} : {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).into_owned()
}

// ───────────── 1. état des fichiers (git status) ─────────────

#[test]
fn status_reads_branch_counts_and_every_kind_of_entry() {
    let raw = [
        "# branch.oid 1111111111111111111111111111111111111111",
        "# branch.head main",
        "# branch.upstream origin/main",
        "# branch.ab +3 -2",
        "1 .M N... 100644 100644 100644 aaaa bbbb chapitre un.typ",
        "1 A. N... 000000 100644 100644 0000 cccc images/été 2026/photo.png",
        "2 R. N... 100644 100644 100644 dddd dddd R100 nouveau nom.typ",
        "ancien nom.typ",
        "u UU N... 100644 100644 100644 100644 e1 e2 e3 conflit.typ",
        "? brouillon (copie).typ",
        "",
    ]
    .join("\0");
    let st = parse_status(&raw);
    assert!(st.is_repo);
    assert_eq!(st.branch, "main");
    assert_eq!(st.upstream.as_deref(), Some("origin/main"));
    assert_eq!((st.ahead, st.behind), (3, 2));
    let summary: Vec<(&str, &str, &str, bool)> =
        st.files.iter().map(|f| (f.path.as_str(), f.index.as_str(), f.worktree.as_str(), f.conflicted)).collect();
    assert_eq!(
        summary,
        vec![
            ("chapitre un.typ", " ", "M", false),
            ("images/été 2026/photo.png", "A", " ", false),
            // Le renommage donne le NOUVEAU nom ; l'ancien (champ suivant) n'est pas pris pour un fichier de plus.
            ("nouveau nom.typ", "R", " ", false),
            ("conflit.typ", "U", "U", true),
            ("brouillon (copie).typ", " ", "?", false),
        ]
    );
}

#[test]
fn status_without_upstream_or_on_a_detached_head() {
    let st = parse_status("# branch.oid (initial)\0# branch.head main\0");
    assert_eq!((st.branch.as_str(), st.upstream.clone(), st.ahead, st.behind), ("main", None, 0, 0));
    assert!(st.files.is_empty());
    let st = parse_status("# branch.oid abc\0# branch.head (detached)\0");
    assert_eq!(st.branch, "(detached)");
    assert_eq!(parse_status("").files.len(), 0);
}

#[test]
fn status_parsing_matches_the_real_git() {
    let (d, g) = repo();
    let p = d.path();
    write(p, "suivi.typ", "a");
    write(p, "à renommer.typ", "b");
    write(p, "dossier/garde.typ", "c");
    g.stage_all().unwrap();
    g.commit("départ", "").unwrap();
    write(p, "suivi.typ", "a modifié");
    git_raw(p, &["mv", "à renommer.typ", "renommé avec espaces.typ"]);
    write(p, "nouveau dossier/note (1).typ", "n");
    std::fs::remove_file(p.join("dossier/garde.typ")).unwrap();
    let st = g.status().unwrap();
    let mut got: Vec<(String, String, String)> = st.files.iter().map(|f| (f.path.clone(), f.index.clone(), f.worktree.clone())).collect();
    got.sort();
    assert_eq!(
        got,
        vec![
            ("dossier/garde.typ".into(), " ".into(), "D".into()),
            ("nouveau dossier/note (1).typ".into(), " ".into(), "?".into()),
            ("renommé avec espaces.typ".into(), "R".into(), " ".into()),
            ("suivi.typ".into(), " ".into(), "M".into()),
        ]
    );
    assert_eq!(st.branch, "main");
    assert!(st.files.iter().all(|f| !f.conflicted));
}

// ───────────── 2. historique (git log) ─────────────

fn record(fields: [&str; 8]) -> String {
    format!("{}\x1e", fields.join("\x1f"))
}

#[test]
fn log_reads_tags_bodies_and_unpushed_flags() {
    let raw = [
        record(["h1", "s1", "Titre « spécial » | avec : tout", "Élise", "2026-12-04T10:00:00+01:00", "HEAD -> main, tag: v1.0, origin/main, tag: rendu-final", "123+elise@users.noreply.github.com", "Premier paragraphe.\n\nSecond paragraphe : tag: pas-une-étiquette\n"]),
        format!("\n{}", record(["h2", "s2", "Sans description", "Bob", "2026-12-03T09:00:00Z", "", "bob@example.com", ""])),
        "\n".to_string(),
    ]
    .concat();
    let log = parse_log(&raw, |h| h == "h2");
    assert_eq!(log.len(), 2);
    assert_eq!(log[0].subject, "Titre « spécial » | avec : tout");
    assert_eq!(log[0].tags, vec!["v1.0", "rendu-final"], "seules les vraies étiquettes, pas le texte de la description");
    assert_eq!(log[0].body, "Premier paragraphe.\n\nSecond paragraphe : tag: pas-une-étiquette");
    assert_eq!(log[0].email, "123+elise@users.noreply.github.com");
    assert!(!log[0].unpushed && log[1].unpushed);
    assert_eq!((log[1].hash.as_str(), log[1].short.as_str(), log[1].body.as_str()), ("h2", "s2", ""));
    assert!(log[1].tags.is_empty());
}

#[test]
fn log_parsing_matches_the_real_git() {
    let (d, g) = repo();
    write(d.path(), "a.typ", "1");
    g.stage_all().unwrap();
    g.commit("Chapitre 1 : « intro » ✓", "Ligne 1\n\nLigne 3 avec tag: rien").unwrap();
    g.create_tag("v1", "HEAD", None).unwrap();
    write(d.path(), "a.typ", "2");
    g.stage_all().unwrap();
    g.commit("Deuxième", "").unwrap();
    let raw = git_raw(d.path(), &["log", "-n", "10", &format!("--format={LOG_FORMAT}")]);
    let parsed = parse_log(&raw, |_| true);
    let via_git = g.log(10).unwrap();
    assert_eq!(parsed.len(), 2);
    assert_eq!(parsed[0].subject, "Deuxième");
    assert_eq!(parsed[1].subject, "Chapitre 1 : « intro » ✓");
    assert_eq!(parsed[1].body, "Ligne 1\n\nLigne 3 avec tag: rien");
    assert_eq!(parsed[1].tags, vec!["v1"]);
    assert_eq!(parsed[1].author, "Camille Dupré");
    // `Git::log` passe par la même fonction : mêmes résultats (sans dépôt distant, rien n'est « à envoyer »).
    assert_eq!(via_git.iter().map(|c| (&c.hash, &c.subject, &c.body, &c.tags)).collect::<Vec<_>>(), parsed.iter().map(|c| (&c.hash, &c.subject, &c.body, &c.tags)).collect::<Vec<_>>());
    assert!(via_git.iter().all(|c| !c.unpushed));
}

// ───────────── 3. fichiers changés et activité ─────────────

#[test]
fn name_status_pairs_and_odd_endings() {
    let c = parse_name_status("A\0nouveau fichier.typ\0M\0dossier/é.typ\0D\0vieux.png\0");
    let got: Vec<(&str, &str)> = c.iter().map(|x| (x.status.as_str(), x.path.as_str())).collect();
    assert_eq!(got, vec![("A", "nouveau fichier.typ"), ("M", "dossier/é.typ"), ("D", "vieux.png")]);
    // Sortie coupée au milieu d'une paire : la paire incomplète est ignorée, sans plantage.
    assert_eq!(parse_name_status("M\0a.typ\0D").len(), 1);
    assert!(parse_name_status("").is_empty());
}

#[test]
fn file_activity_matches_the_real_git() {
    let (d, g) = repo();
    write(d.path(), "un fichier.typ", "1");
    write(d.path(), "images/é.png", "x");
    g.stage_all().unwrap();
    g.commit("un", "").unwrap();
    std::fs::remove_file(d.path().join("images/é.png")).unwrap();
    write(d.path(), "un fichier.typ", "2");
    g.stage_all().unwrap();
    g.commit("deux", "").unwrap();
    let raw = git_raw(d.path(), &["-c", "core.quotepath=false", "log", "-n", "10", "--no-renames", "--name-status", "-z", "--format=%x01%an%x1f%aI%x1f%ae"]);
    let mut got: Vec<(String, String, String)> =
        parse_file_activity(&raw).into_iter().map(|a| (a.status, a.path, a.author)).collect();
    got.sort();
    assert_eq!(
        got,
        vec![
            ("A".into(), "images/é.png".into(), "Camille Dupré".into()),
            ("A".into(), "un fichier.typ".into(), "Camille Dupré".into()),
            ("D".into(), "images/é.png".into(), "Camille Dupré".into()),
            ("M".into(), "un fichier.typ".into(), "Camille Dupré".into()),
        ]
    );
}

#[test]
fn every_parser_survives_any_truncated_or_garbled_output() {
    // Une sortie de Git coupée (programme interrompu, disque plein) ou abîmée ne doit jamais faire planter l'application.
    let samples = [
        "# branch.head main\0# branch.ab +1 -x\x001 .M N... 1 2 3 a b c.typ\x002 R. N... 1 2 3 a a R100 n.typ\0o.typ\0u UU N... 1 2 3 4 a b c x.typ\0? y.typ\0".to_string(),
        record(["h", "s", "t", "a", "d", "tag: x, tag: y", "e", "b"]).repeat(3),
        "\x01a\x1fd\x1fe\nM\0x.typ\0D\0y.typ\0\x01b\x1fd2\x1fe2\nA\0z.typ\0".to_string(),
    ];
    let mut rng = Rng::new(7);
    for s in &samples {
        let chars: Vec<char> = s.chars().collect();
        for cut in 0..=chars.len() {
            let t: String = chars[..cut].iter().collect();
            let _ = (parse_status(&t), parse_log(&t, |_| false), parse_name_status(&t), parse_file_activity(&t));
        }
        for _ in 0..300 {
            let mut t = chars.clone();
            for _ in 0..3 {
                let i = rng.below(t.len());
                t[i] = *rng.pick(&['\0', '\x1e', '\x1f', '\n', ' ', 'é', '#']);
            }
            let t: String = t.into_iter().collect();
            let _ = (parse_status(&t), parse_log(&t, |_| true), parse_name_status(&t), parse_file_activity(&t));
        }
    }
}

// ───────────── 4. conflits : milliers de fichiers générés ─────────────

/// Morceau de conflit généré, et le texte avec marqueurs qui le représente.
enum Piece {
    Text(String),
    Conflict { ours: String, theirs: String, base: Option<String> },
}

fn random_lines(rng: &mut Rng, eol: &str, max: usize) -> String {
    const WORDS: &[&str] = &["Bonjour", "#let x = 1", "= Titre", "<<", "==", ">>", "||", "é", "  ", "\t", "<label>", "@ref", "$x^2$", "<<<<<<<", "=======x", ">>>>>>>>"];
    let mut out = String::new();
    for _ in 0..rng.below(max + 1) {
        let mut line = String::new();
        for _ in 0..rng.below(4) {
            line.push_str(rng.pick(WORDS));
        }
        // Une ligne qui ressemble exactement à un marqueur de Git n'est pas du texte ordinaire : on la change.
        let bare = line.as_str();
        if bare.starts_with("<<<<<<< ") || bare == "<<<<<<<" || bare == "=======" || bare.starts_with(">>>>>>> ") || bare == ">>>>>>>" || bare.starts_with("||||||| ") || bare == "|||||||" {
            line.insert(0, 'x');
        }
        out.push_str(&line);
        out.push_str(eol);
    }
    out
}

fn random_conflict_file(rng: &mut Rng, eol: &str) -> (String, Vec<Piece>) {
    let mut pieces = vec![];
    let mut text = String::new();
    for i in 0..1 + rng.below(6) {
        if i % 2 == 0 || rng.chance(30) {
            let t = random_lines(rng, eol, 4);
            if !t.is_empty() {
                text.push_str(&t);
                match pieces.last_mut() {
                    Some(Piece::Text(prev)) => prev.push_str(&t),
                    _ => pieces.push(Piece::Text(t)),
                }
            }
        } else {
            let (ours, theirs) = (random_lines(rng, eol, 3), random_lines(rng, eol, 3));
            let base = rng.chance(40).then(|| random_lines(rng, eol, 2));
            text.push_str(&format!("<<<<<<< HEAD{eol}{ours}"));
            if let Some(b) = &base {
                text.push_str(&format!("||||||| base{eol}{b}"));
            }
            text.push_str(&format!("======={eol}{theirs}>>>>>>> origin/main{eol}"));
            pieces.push(Piece::Conflict { ours, theirs, base });
        }
    }
    (text, pieces)
}

#[test]
fn conflict_files_are_read_back_exactly_on_thousands_of_cases() {
    let mut rng = Rng::new(2026);
    for case in 0..3000 {
        let eol = if case % 3 == 0 { "\r\n" } else { "\n" };
        let (text, pieces) = random_conflict_file(&mut rng, eol);
        let segs = parse_conflicts(&text);
        assert_eq!(segs.len(), pieces.len(), "cas {case} : nombre de morceaux\n{text:?}");
        for (s, p) in segs.iter().zip(&pieces) {
            match (s, p) {
                (Segment::Text { text: a }, Piece::Text(b)) => assert_eq!(a, b, "cas {case}"),
                (Segment::Conflict { ours, theirs, base, ours_label, theirs_label }, Piece::Conflict { ours: o, theirs: t, base: b }) => {
                    assert_eq!((ours, theirs, base), (o, t, b), "cas {case}");
                    assert_eq!((ours_label.as_str(), theirs_label.as_str()), ("HEAD", "origin/main"));
                }
                _ => panic!("cas {case} : morceaux de nature différente\n{text:?}"),
            }
        }
        // Choisir partout « ma version » (ou « l'autre ») redonne exactement le fichier attendu, sans marqueur restant.
        let n = pieces.iter().filter(|p| matches!(p, Piece::Conflict { .. })).count();
        let expect = |mine: bool| -> String {
            pieces.iter().map(|p| match p {
                Piece::Text(t) => t.as_str(),
                Piece::Conflict { ours, theirs, .. } => if mine { ours.as_str() } else { theirs.as_str() },
            }).collect()
        };
        assert_eq!(apply_choices(&segs, &vec![Choice::Ours; n]), expect(true), "cas {case}");
        assert_eq!(apply_choices(&segs, &vec![Choice::Theirs; n]), expect(false), "cas {case}");
        // « Garder les deux » ne perd aucune ligne et ne laisse aucun marqueur.
        let both = apply_choices(&segs, &vec![Choice::Both; n]);
        assert!(!both.lines().any(|l| l.starts_with("<<<<<<< ") || l == "=======" || l.starts_with(">>>>>>> ")), "cas {case}");
        for p in &pieces {
            if let Piece::Conflict { ours, theirs, .. } = p {
                assert!(both.contains(ours.as_str()) && both.contains(theirs.as_str()), "cas {case}");
            }
        }
    }
}

#[test]
fn a_damaged_conflict_file_never_loses_a_single_character() {
    // Fichier coupé n'importe où (marqueurs incomplets) : le texte doit revenir intact, morceaux mis bout à bout.
    let mut rng = Rng::new(99);
    for case in 0..600 {
        let (text, _) = random_conflict_file(&mut rng, if case % 2 == 0 { "\n" } else { "\r\n" });
        let cut = text.char_indices().map(|(i, _)| i).nth(rng.below(text.chars().count().max(1))).unwrap_or(0);
        let t = &text[..cut];
        let segs = parse_conflicts(t);
        let all_text = segs.iter().all(|s| matches!(s, Segment::Text { .. }));
        if all_text {
            let joined: String = segs.iter().map(|s| if let Segment::Text { text } = s { text.as_str() } else { "" }).collect();
            assert_eq!(joined, t, "cas {case} : du texte a été perdu");
        }
    }
}

// ───────────── 5. chemins : rien ne sort jamais du projet ─────────────

fn random_path(rng: &mut Rng) -> String {
    const PARTS: &[&str] = &["..", ".", "", "a", "é t", ".git", ".GIT", ".git.", ".git ", "C:", "c:", "\\", "/", "//", "\\\\", "x.typ", "~", "..\\..", "%2e%2e", "\u{2215}", "con", "a:b", " ", "...", ".. "];
    let mut s = String::new();
    for _ in 0..1 + rng.below(6) {
        s.push_str(rng.pick(PARTS));
        if rng.chance(70) {
            s.push_str(rng.pick(&["/", "\\", ""]));
        }
    }
    s
}

#[test]
fn no_generated_path_ever_leaves_the_project() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().join("projet");
    std::fs::create_dir_all(&root).unwrap();
    let mut rng = Rng::new(42);
    let mut accepted = 0;
    for _ in 0..20_000 {
        let rel = random_path(&mut rng);
        if let Ok(p) = project::resolve(&root, &rel) {
            accepted += 1;
            assert!(p.starts_with(&root), "« {rel} » donne {p:?}, hors du projet");
            let inside = p.strip_prefix(&root).unwrap();
            assert!(
                inside.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir)),
                "« {rel} » contient un composant dangereux : {inside:?}"
            );
        }
    }
    // Garde-fou du test : il faut aussi des chemins acceptés, sinon on ne vérifie rien.
    assert!(accepted > 1000, "seulement {accepted} chemins acceptés");
}

#[test]
fn colons_never_reach_a_hidden_windows_stream() {
    // Trouvé par le test aléatoire ci-dessus : « ./c: » était accepté. Sous Windows, « a.typ:b » écrit dans un flux caché
    // de a.typ (invisible, ignoré par Git) : c'est refusé avec un message clair. Ailleurs, « : » est un caractère permis.
    let d = tempfile::tempdir().unwrap();
    let root = d.path().join("projet");
    std::fs::create_dir_all(&root).unwrap();
    for rel in ["notes.typ:secret", "./c:", "dossier/c:", "a:b/x.typ", "notes.typ::$DATA"] {
        let r = project::resolve(&root, rel);
        if cfg!(windows) {
            // « a:b/… » était déjà refusé (Windows y lit le lecteur « a: ») ; les autres le sont par la nouvelle règle.
            let e = r.expect_err(rel).to_string();
            assert!(e.contains("deux-points") || e.contains("Chemin non autorisé"), "{rel} : {e}");
            assert!(project::write_text(&root, rel, "x").is_err(), "{rel}");
        } else {
            assert!(r.unwrap().starts_with(&root), "{rel}");
        }
    }
    if cfg!(windows) {
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0, "rien n'a été écrit");
    }
}

#[test]
fn the_history_folder_is_recognised_under_every_disguise() {
    let mut rng = Rng::new(5);
    for _ in 0..5000 {
        let first = rng.pick(&[".git", ".GIT", ".Git", ".git.", ".git ", ".git..", ".git. ", "./.git", ".//.git", "\\.git", "a/../.git"]).to_string();
        let rest = rng.pick(&["", "/", "/config", "\\hooks\\pre-commit", "/objects/ab"]).to_string();
        let rel = format!("{first}{rest}");
        assert!(project::is_history_path(&rel), "« {rel} » n'est pas reconnu comme le dossier .git");
    }
    for ok in [".gitignore", ".github/workflows/x.yml", "git/x", "a/.git/x", ".gitattributes", "x.git"] {
        assert!(!project::is_history_path(ok), "« {ok} » pris à tort pour le dossier .git");
    }
}

#[test]
fn deleting_never_reaches_the_project_itself_or_its_history() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().join("projet");
    std::fs::create_dir_all(root.join(".git")).unwrap();
    std::fs::write(root.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
    std::fs::write(root.join("garde.typ"), "x").unwrap();
    let mut rng = Rng::new(11);
    for _ in 0..3000 {
        let rel = rng.pick(&["", ".", "./", "/", "\\", "./.", ".git", ".GIT", ".git/", "./.git", ".git.", ".git ", ".git/HEAD", " ", ". ", "..", "a/..", "./."]).to_string();
        let _ = project::delete(&root, &rel);
        assert!(root.join(".git/HEAD").exists(), "« {rel} » a supprimé l'historique");
        assert!(root.join("garde.typ").exists(), "« {rel} » a supprimé le projet");
    }
}
