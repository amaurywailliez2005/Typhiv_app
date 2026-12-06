//! Tests « durs » : entrées piégées, noms de fichiers bizarres, cas limites qu'un utilisateur finit toujours par rencontrer.

use std::path::Path;
use std::sync::Once;
use std::time::Duration;

use typhive_core::git::{parse_conflicts, Git, Segment};
use typhive_core::{bib, project, tools};

static INIT: Once = Once::new();
fn isolate() {
    INIT.call_once(|| {
        let home = Box::leak(Box::new(tempfile::tempdir().unwrap()));
        std::env::set_var("HOME", home.path());
        std::env::set_var("GIT_CONFIG_GLOBAL", home.path().join("gitconfig"));
        std::env::set_var("GIT_CONFIG_NOSYSTEM", "1");
    });
}

fn write(p: &Path, f: &str, c: &str) {
    if let Some(parent) = p.join(f).parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(p.join(f), c).unwrap();
}

/// Lance `f` dans un fil séparé : un bug de boucle sans fin fait échouer le test au lieu de le bloquer.
fn within<T: Send + 'static>(secs: u64, f: impl FnOnce() -> T + Send + 'static) -> T {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(f());
    });
    rx.recv_timeout(Duration::from_secs(secs)).expect("trop long : boucle sans fin ?")
}

fn count_files(p: &Path) -> usize {
    walkdir::WalkDir::new(p).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()).count()
}

// ───────────────────────── fichiers du projet ─────────────────────────

/// Glisser le dossier « chapitres » dans « chapitres » (ou dans un de ses sous-dossiers) ne doit pas copier sans fin.
#[test]
fn importing_a_folder_into_itself_does_not_copy_forever() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().to_path_buf();
    write(&root, "chapitres/intro.typ", "= Intro");
    write(&root, "chapitres/sous/b.typ", "= B");
    let r = root.clone();
    let res = within(30, move || project::import_paths(&r, "chapitres", &[r.join("chapitres")]).map_err(|e| e.to_string()));
    let n = count_files(&root);
    assert!(n <= 4, "le dossier s'est copié en boucle : {n} fichiers ({res:?})");
    let r = root.clone();
    let res2 = within(30, move || project::import_paths(&r, "chapitres/sous", &[r.join("chapitres")]).map_err(|e| e.to_string()));
    assert!(count_files(&root) <= 6, "copie dans un sous-dossier de lui-même : {res2:?}");
}

/// Sous Windows, « .GIT » et « .git. » désignent le dossier de l'historique : il ne doit jamais être supprimé par là.
#[test]
fn the_history_folder_cannot_be_deleted_by_a_disguised_name() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    write(root, ".git/HEAD", "ref: refs/heads/main\n");
    for name in [".git", ".GIT", ".Git/", "./.git", ".git.", ".git ", "a/../.git"] {
        let _ = project::delete(root, name);
        assert!(root.join(".git/HEAD").exists(), "« {name} » a supprimé l'historique");
    }
}

#[test]
fn the_history_folder_cannot_be_renamed_or_overwritten() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    write(root, ".git/HEAD", "ref: refs/heads/main\n");
    write(root, "main.typ", "= A");
    assert!(project::rename(root, ".git", "ancien-historique").is_err(), "renommer .git doit être refusé");
    assert!(project::rename(root, "main.typ", ".git/HEAD").is_err(), "écraser un fichier de .git doit être refusé");
    assert!(project::rename(root, "main.typ", ".GIT/autre").is_err(), "déplacer dans .git doit être refusé");
    assert!(root.join(".git/HEAD").exists() && root.join("main.typ").exists());
}

/// Déplacer un dossier dans son propre sous-dossier : message clair, rien de perdu.
#[test]
fn moving_a_folder_into_itself_is_refused_cleanly() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    write(root, "a/x.typ", "= X");
    let e = project::rename(root, "a", "a/b").unwrap_err().to_string();
    assert!(e.contains("lui-même") || e.contains("dans lui"), "message peu clair : {e}");
    assert!(root.join("a/x.typ").exists());
}

#[test]
fn paths_leaving_the_project_are_always_refused() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().join("projet");
    std::fs::create_dir_all(&root).unwrap();
    // Refusés sur tous les systèmes.
    for bad in ["../x.typ", "a/../../x.typ", "..\\x.typ", "a\\..\\..\\x.typ"] {
        assert!(project::write_text(&root, bad, "pirate").is_err(), "« {bad} » accepté");
        assert!(project::save_new_bytes(&root, bad, b"pirate").is_err(), "« {bad} » accepté (binaire)");
    }
    // Lecteurs et partages réseau : refusés, ou lus comme un simple sous-dossier du projet ; jamais hors du projet.
    for odd in ["C:\\x.typ", "C:x.typ", "\\\\serveur\\partage\\x.typ", "//serveur/partage/x.typ"] {
        if let Ok(p) = project::resolve(&root, odd) {
            assert!(p.starts_with(&root), "« {odd} » sort du projet : {p:?}");
        }
    }
    if cfg!(windows) {
        assert!(project::resolve(&root, "C:\\x.typ").is_err() && project::resolve(&root, "C:x.typ").is_err());
    }
    assert!(!d.path().join("x.typ").exists());
}

#[test]
fn files_with_unusual_names_round_trip() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    for name in ["é à ç.typ", "日本語.typ", "-n.typ", "a[1].typ", "100% fini.typ", "l'été.typ", "emoji 🎉.typ"] {
        project::write_text(root, name, "= Titre").unwrap();
        assert_eq!(project::read_text(root, name).unwrap(), "= Titre", "{name}");
    }
    let tree = project::list_tree(root).unwrap();
    assert!(tree.iter().any(|e| e.path == "emoji 🎉.typ"));
}

#[test]
fn project_names_that_windows_rejects_are_cleaned() {
    for (raw, ok) in [("   ", false), ("..", false), ("a/b", false), ("Rapport: final?", true), ("CON", true), ("nul.txt", true), ("Thèse 2026", true)] {
        match project::folder_name(raw) {
            Ok(n) => {
                assert!(ok, "« {raw} » aurait dû être refusé, donné « {n} »");
                assert!(!n.is_empty() && !n.ends_with('.') && !n.ends_with(' '));
                assert!(!n.chars().any(|c| "<>:\"/\\|?*".contains(c)), "{n}");
                let stem = n.split('.').next().unwrap().to_uppercase();
                assert!(!["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str()), "nom réservé gardé : {n}");
            }
            Err(_) => assert!(!ok, "« {raw} » refusé à tort"),
        }
    }
}

// ───────────────────────── recherche / remplacement ─────────────────────────

#[test]
fn case_insensitive_replace_keeps_accents_and_positions() {
    let (out, n) = project::replace_in("ÉCOLE, école, Ecole", "école", "lycée", false);
    assert_eq!(n, 2, "{out}");
    assert_eq!(out, "lycée, lycée, Ecole");
    // Caractères dont la minuscule change de longueur en octets.
    let (out, n) = project::replace_in("İstanbul et KELVIN", "kelvin", "K", false);
    assert_eq!((out.as_str(), n), ("İstanbul et K", 1));
    let (out, n) = project::replace_in("aaa", "aa", "b", true);
    assert_eq!((out.as_str(), n), ("ba", 1), "pas de chevauchement");
    let (out, n) = project::replace_in("x", "", "y", false);
    assert_eq!((out.as_str(), n), ("x", 0), "recherche vide : rien ne change");
}

// ───────────────────────── renommage et références ─────────────────────────

#[test]
fn renaming_an_image_updates_every_form_of_reference_and_nothing_else() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    write(root, "assets/logo.png", "png");
    write(root, "assets/logo.png.bak", "x");
    write(root, "main.typ", "#image(\"assets/logo.png\")\n#image(\"/assets/logo.png\")\n#image(\"./assets/logo.png\")\n// \"assets/logo.png.bak\"\n#include \"chap/a.typ\"\n");
    write(root, "chap/a.typ", "#image(\"../assets/logo.png\")\n#image(\"assets/logo.png\")\n");
    project::rename(root, "assets/logo.png", "assets/marque.png").unwrap();
    let main = project::read_text(root, "main.typ").unwrap();
    assert_eq!(main, "#image(\"assets/marque.png\")\n#image(\"/assets/marque.png\")\n#image(\"./assets/marque.png\")\n// \"assets/logo.png.bak\"\n#include \"chap/a.typ\"\n");
    // Dans chap/a.typ, "assets/logo.png" désigne chap/assets/logo.png (qui n'existe pas) : il ne doit pas être touché.
    let a = project::read_text(root, "chap/a.typ").unwrap();
    assert_eq!(a, "#image(\"../assets/marque.png\")\n#image(\"assets/logo.png\")\n");
}

#[test]
fn renaming_a_file_only_by_case_works() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    write(root, "Logo.png", "png");
    write(root, "main.typ", "#image(\"Logo.png\")");
    project::rename(root, "Logo.png", "logo.png").unwrap();
    let names: Vec<String> = std::fs::read_dir(root).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert!(names.contains(&"logo.png".to_string()), "{names:?}");
    assert_eq!(project::read_text(root, "main.typ").unwrap(), "#image(\"logo.png\")");
}

// ───────────────────────── Git ─────────────────────────

fn repo() -> (tempfile::TempDir, Git) {
    isolate();
    let d = tempfile::tempdir().unwrap();
    let g = Git::new(d.path());
    g.init().unwrap();
    g.set_identity("Camille", "camille@example.com").unwrap();
    (d, g)
}

/// Un nom avec crochets ou étoile ne doit pas être lu comme un motif : annuler « a[1].typ » ne touche pas « a1.typ ».
#[test]
fn discarding_a_file_with_brackets_does_not_touch_other_files() {
    let (d, g) = repo();
    let r = d.path();
    write(r, "a1.typ", "v1");
    write(r, "a[1].typ", "v1");
    g.stage_all().unwrap();
    g.commit("départ", "").unwrap();
    write(r, "a1.typ", "v2 précieux");
    write(r, "a[1].typ", "v2");
    g.discard("a[1].typ").unwrap();
    assert_eq!(std::fs::read_to_string(r.join("a[1].typ")).unwrap(), "v1");
    assert_eq!(std::fs::read_to_string(r.join("a1.typ")).unwrap(), "v2 précieux", "le travail de a1.typ a été perdu");
}

#[test]
fn staging_a_file_with_brackets_stages_only_that_file() {
    let (d, g) = repo();
    let r = d.path();
    write(r, "a1.typ", "x");
    write(r, "a[1].typ", "x");
    g.stage(&["a[1].typ".to_string()]).unwrap();
    let st = g.status().unwrap();
    let staged: Vec<&str> = st.files.iter().filter(|f| f.index != " " && f.index != "?").map(|f| f.path.as_str()).collect();
    assert_eq!(staged, vec!["a[1].typ"], "{:?}", st.files);
}

#[test]
fn unusual_file_names_go_through_status_commit_and_history() {
    let (d, g) = repo();
    let r = d.path();
    let names = ["é à.typ", "日本.typ", "-n.typ", "--help.typ", "l'été \"x\".typ"];
    for n in names {
        if std::fs::write(r.join(n), "x").is_err() {
            continue; // nom interdit par ce système (guillemets sous Windows)
        }
    }
    let st = g.status().unwrap();
    for n in names.iter().filter(|n| r.join(n).exists()) {
        assert!(st.files.iter().any(|f| f.path == *n), "« {n} » absent du statut : {:?}", st.files);
    }
    g.stage(&names.iter().filter(|n| r.join(n).exists()).map(|s| s.to_string()).collect::<Vec<_>>()).unwrap();
    g.commit("noms bizarres", "").unwrap();
    for n in names.iter().filter(|n| r.join(n).exists()) {
        assert_eq!(g.file_at("HEAD", n).unwrap(), "x", "{n}");
    }
}

#[test]
fn commit_titles_with_special_characters_are_kept_exactly() {
    let (d, g) = repo();
    write(d.path(), "a.typ", "x");
    g.stage_all().unwrap();
    let title = "-- « Chapitre 2 » : 100 % fini; $HOME `ls` && rm -rf / 🎉";
    g.commit(title, "corps\navec | pipe et \t tab").unwrap();
    let log = g.log(5).unwrap();
    assert_eq!(log[0].subject, title);
}

#[test]
fn conflict_parsing_survives_windows_line_endings_and_broken_markers() {
    let crlf = "début\r\n<<<<<<< HEAD\r\nmoi\r\n=======\r\ntoi\r\n>>>>>>> autre\r\nfin\r\n";
    let segs = parse_conflicts(crlf);
    let n = segs.iter().filter(|s| matches!(s, Segment::Conflict { .. })).count();
    assert_eq!(n, 1, "{segs:?}");
    if let Some(Segment::Conflict { ours, theirs, .. }) = segs.iter().find(|s| matches!(s, Segment::Conflict { .. })) {
        assert!(ours.contains("moi") && theirs.contains("toi"));
    }
    // Marqueur jamais refermé : rien ne doit disparaître.
    let broken = "a\n<<<<<<< HEAD\nmoi\n=======\ntoi\n";
    let all: String = parse_conflicts(broken)
        .iter()
        .map(|s| match s {
            Segment::Text { text } => text.clone(),
            Segment::Conflict { ours, theirs, .. } => format!("{ours}{theirs}"),
        })
        .collect();
    assert!(all.contains("moi") && all.contains("toi") && all.contains('a'), "texte perdu : {all:?}");
}

// ───────────────────────── archives zip ─────────────────────────

#[test]
fn zip_with_two_names_differing_only_by_case_loses_nothing() {
    let d = tempfile::tempdir().unwrap();
    let zp = d.path().join("p.zip");
    {
        use std::io::Write;
        let mut z = zip::ZipWriter::new(std::fs::File::create(&zp).unwrap());
        let o = zip::write::SimpleFileOptions::default();
        z.start_file("Notes.typ", o).unwrap();
        z.write_all(b"majuscule").unwrap();
        z.start_file("notes.typ", o).unwrap();
        z.write_all(b"minuscule").unwrap();
        z.finish().unwrap();
    }
    let dest = d.path().join("out");
    let n = tools::unzip_project(&zp, &dest).unwrap();
    let contents: Vec<String> = walkdir::WalkDir::new(&dest)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .map(|e| std::fs::read_to_string(e.path()).unwrap())
        .collect();
    assert_eq!(n, 2);
    assert!(contents.contains(&"majuscule".to_string()) && contents.contains(&"minuscule".to_string()), "un fichier a été écrasé : {contents:?}");
}

#[test]
fn zip_entries_escaping_the_folder_are_refused() {
    let d = tempfile::tempdir().unwrap();
    let zp = d.path().join("p.zip");
    {
        use std::io::Write;
        let mut z = zip::ZipWriter::new(std::fs::File::create(&zp).unwrap());
        let o = zip::write::SimpleFileOptions::default();
        z.start_file("../evade.typ", o).unwrap();
        z.write_all(b"x").unwrap();
        z.finish().unwrap();
    }
    assert!(tools::unzip_project(&zp, &d.path().join("out")).is_err());
    assert!(!d.path().join("evade.typ").exists());
}

// ───────────────────────── bibliographie / commentaires / plan ─────────────────────────

#[test]
fn bibtex_parser_never_hangs_or_panics_on_broken_files() {
    let cases = [
        "@article{a, title={Un {titre} {{imbriqué}}}, author={Dupont, Jean and Martin, Zoé}, year=2020}",
        "@book{b, title=\"Guillemets \\\" échappés\", year={1999}",
        "@string{x = \"y\"}\n@comment{rien}\n@misc{c,}",
        "@",
        "@@@@{",
        "@article{",
        "@article{d, title={jamais fermé",
        "texte sans entrée",
        "@article{e, title={Émile 🎉 日本}}",
    ];
    for c in cases {
        let t = c.to_string();
        let r = within(5, move || std::panic::catch_unwind(|| bib::parse_bibtex(&t, "x.bib")).is_ok());
        assert!(r, "plantage sur : {c}");
    }
    let e = bib::parse_bibtex(cases[0], "x.bib");
    assert_eq!(e.len(), 1);
    assert_eq!(e[0].key, "a");
    assert!(e[0].title.contains("imbriqué"), "{:?}", e[0]);
    let e = bib::parse_bibtex(cases[8], "x.bib");
    assert!(e[0].title.contains("Émile"), "{e:?}");
}

#[test]
fn removing_comments_never_touches_urls_or_strings() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    let src = "Voir https://typst.app // vrai commentaire\n#link(\"https://a.b/c//d\")[lien]\n/* bloc */Texte\n#let s = \"// pas un commentaire\"\n";
    write(root, "main.typ", src);
    let items = tools::scan_comments(root).unwrap();
    let raws: Vec<&str> = items.iter().map(|c| c.raw.as_str()).collect();
    assert_eq!(raws, vec!["// vrai commentaire", "/* bloc */"], "{raws:?}");
    let refs: Vec<&tools::CommentItem> = items.iter().collect();
    let out = tools::strip_comments(src, &refs).unwrap();
    assert_eq!(out, "Voir https://typst.app\n#link(\"https://a.b/c//d\")[lien]\nTexte\n#let s = \"// pas un commentaire\"\n");
}

#[test]
fn outline_survives_include_loops_and_missing_files() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    write(root, "main.typ", "= Début\n#include \"a.typ\"\n#include \"absent.typ\"\n#include \"main.typ\"\n");
    write(root, "a.typ", "== A\n#include \"main.typ\"\n#include \"a.typ\"\n");
    let r = root.to_path_buf();
    let h = within(10, move || project::outline_document(&r, "main.typ", &Default::default()));
    let titles: Vec<&str> = h.iter().map(|x| x.title.as_str()).collect();
    assert_eq!(titles, vec!["Début", "A"]);
}

#[test]
fn pasted_images_never_overwrite_and_leave_no_temporary_file() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    let png = [0x89u8, b'P', b'N', b'G', 0, 1, 2, 3, 255];
    // Dossier créé au besoin, contenu exact (octets quelconques).
    assert_eq!(project::save_new_bytes(root, "images/collage.png", &png).unwrap(), "images/collage.png");
    assert_eq!(std::fs::read(root.join("images/collage.png")).unwrap(), png);
    // Le nom existe : -2, puis -3 ; l'image d'origine n'est jamais écrasée.
    assert_eq!(project::save_new_bytes(root, "images/collage.png", b"deux").unwrap(), "images/collage-2.png");
    assert_eq!(project::save_new_bytes(root, "/images/collage.png", b"trois").unwrap(), "images/collage-3.png");
    assert_eq!(std::fs::read(root.join("images/collage.png")).unwrap(), png);
    assert_eq!(std::fs::read(root.join("images/collage-3.png")).unwrap(), b"trois");
    // Sans extension.
    assert_eq!(project::save_new_bytes(root, "images/brut", b"x").unwrap(), "images/brut");
    assert_eq!(project::save_new_bytes(root, "images/brut", b"y").unwrap(), "images/brut-2");
    // Aucun fichier temporaire oublié dans le dossier.
    let names: Vec<String> = std::fs::read_dir(root.join("images")).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert!(names.iter().all(|n| !n.contains("tmp")), "{names:?}");
    assert_eq!(names.len(), 5, "{names:?}");
}
