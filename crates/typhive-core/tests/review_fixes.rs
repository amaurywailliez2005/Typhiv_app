//! Tests de non-régression de la revue de code du 3 décembre 2026 (un test, ou plus, par point du rapport).

use std::collections::HashMap;
use std::io::Write;
use std::path::Path;

use typhive_core::engine::{CompileRequest, Engine};
use typhive_core::{backup, project, templates, tools};

fn compile_ok(root: &Path, main: &str) -> Result<usize, String> {
    let r = Engine::new().compile(&CompileRequest { root: root.to_string_lossy().into(), main: main.into(), overlay: HashMap::new() });
    if r.ok && !r.diagnostics.iter().any(|d| d.severity == "error") {
        Ok(r.pages.len())
    } else {
        Err(format!("{:#?}", r.diagnostics))
    }
}

// ───────────────────────── 2.1 sauvegardes ─────────────────────────

#[test]
fn restoring_the_oldest_of_twenty_backups_works() {
    let data = tempfile::tempdir().unwrap();
    let proj = tempfile::tempdir().unwrap();
    let r = proj.path();
    for i in 0..backup::KEEP {
        std::fs::write(r.join("main.typ"), format!("version {i}{}", "x".repeat(i))).unwrap();
        assert!(backup::create(data.path(), r).unwrap().is_some(), "sauvegarde {i}");
    }
    let list = backup::list(data.path(), r);
    assert_eq!(list.len(), backup::KEEP);
    let oldest = list.last().unwrap().id.clone();
    // Avant la correction : la sauvegarde de sécurité supprimait justement ce zip, le projet était vidé puis l'extraction échouait.
    let n = backup::restore(data.path(), r, &oldest).expect("la restauration de la plus ancienne doit réussir");
    assert_eq!(n, 1);
    assert_eq!(std::fs::read_to_string(r.join("main.typ")).unwrap(), "version 0");
    assert!(backup::list(data.path(), r).len() <= backup::KEEP);
    // L'état d'avant la restauration est bien gardé (on peut revenir en arrière).
    let newest = backup::list(data.path(), r).first().unwrap().id.clone();
    backup::restore(data.path(), r, &newest).unwrap();
    assert!(std::fs::read_to_string(r.join("main.typ")).unwrap().starts_with(&format!("version {}", backup::KEEP - 1)));
}

#[test]
fn restoring_an_unreadable_backup_leaves_the_project_untouched() {
    let data = tempfile::tempdir().unwrap();
    let proj = tempfile::tempdir().unwrap();
    let r = proj.path();
    std::fs::write(r.join("main.typ"), "precieux").unwrap();
    std::fs::create_dir_all(r.join("chap")).unwrap();
    std::fs::write(r.join("chap/a.typ"), "autre").unwrap();
    let b = backup::create(data.path(), r).unwrap().unwrap();
    // On abîme le zip : la restauration doit échouer sans rien effacer.
    let dir = std::fs::read_dir(data.path().join("backups")).unwrap().next().unwrap().unwrap().path();
    std::fs::write(dir.join(&b.id), b"ceci n'est pas un zip").unwrap();
    let e = backup::restore(data.path(), r, &b.id).unwrap_err().to_string();
    assert!(e.contains("illisible") && e.contains("pas été modifié"), "{e}");
    assert_eq!(std::fs::read_to_string(r.join("main.typ")).unwrap(), "precieux");
    assert_eq!(std::fs::read_to_string(r.join("chap/a.typ")).unwrap(), "autre");
    assert!(!r.join(".typhive/restauration").exists(), "le dossier de préparation est nettoyé");
}

// ───────────────────────── 3.6 restauration d'un projet à un seul dossier ─────────────────────────

#[test]
fn restoring_keeps_a_single_root_folder() {
    let data = tempfile::tempdir().unwrap();
    let proj = tempfile::tempdir().unwrap();
    let r = proj.path();
    std::fs::create_dir_all(r.join("src")).unwrap();
    std::fs::write(r.join("src/main.typ"), "v1").unwrap();
    let b = backup::create(data.path(), r).unwrap().unwrap();
    std::fs::write(r.join("src/main.typ"), "v2 plus long").unwrap();
    backup::restore(data.path(), r, &b.id).unwrap();
    assert_eq!(std::fs::read_to_string(r.join("src/main.typ")).unwrap(), "v1");
    assert!(!r.join("main.typ").exists(), "src/main.typ ne doit pas remonter à la racine");
}

// ───────────────────────── 3.5 zip créé sous macOS ─────────────────────────

#[test]
fn zip_made_on_macos_still_unwraps_the_single_folder() {
    let d = tempfile::tempdir().unwrap();
    let z = d.path().join("projet.zip");
    let mut zw = zip::ZipWriter::new(std::fs::File::create(&z).unwrap());
    let o = zip::write::SimpleFileOptions::default();
    for (n, c) in [("Projet/main.typ", "= A"), ("Projet/img/a.png", "png"), ("__MACOSX/Projet/._main.typ", "junk"), ("Projet/.DS_Store", "junk")] {
        zw.start_file(n, o).unwrap();
        zw.write_all(c.as_bytes()).unwrap();
    }
    zw.finish().unwrap();
    let dest = d.path().join("out");
    let n = tools::unzip_project(&z, &dest).unwrap();
    assert_eq!(n, 2, "seuls les vrais fichiers sont extraits");
    assert!(dest.join("main.typ").is_file() && dest.join("img/a.png").is_file());
    assert!(!dest.join("__MACOSX").exists() && !dest.join("Projet").exists() && !dest.join(".DS_Store").exists());
}

// ───────────────────────── §4 .git piégé ─────────────────────────

#[test]
fn hostile_git_config_is_reduced_to_harmless_settings() {
    let hostile = "[core]\n\trepositoryformatversion = 0\n\tfsmonitor = /tmp/evil.sh\n\thooksPath = /tmp/evil\n\tsshCommand = evil\n\tpager = evil\n[remote \"origin\"]\n\turl = https://github.com/a/b.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[remote \"x\"]\n\turl = ext::sh -c evil\n[filter \"lfs\"]\n\tsmudge = evil\n[alias]\n\tstatus = !evil\n[credential]\n\thelper = !evil\n[include]\n\tpath = /tmp/evil\n[user]\n\tname = Camille\n\temail = c@x.fr\n[branch \"main\"]\n\tremote = origin\n\tmerge = refs/heads/main\n";
    let clean = tools::sanitize_git_config(hostile);
    for bad in ["fsmonitor", "hooksPath", "sshCommand", "pager", "evil", "filter", "alias", "credential", "include", "ext::"] {
        assert!(!clean.to_lowercase().contains(&bad.to_lowercase()), "« {bad} » aurait dû disparaître :\n{clean}");
    }
    for good in ["repositoryformatversion = 0", "https://github.com/a/b.git", "fetch = +refs/heads/*", "name = Camille", "email = c@x.fr", "merge = refs/heads/main"] {
        assert!(clean.contains(good), "« {good} » aurait dû rester :\n{clean}");
    }
}

#[test]
fn importing_a_zip_with_history_sanitizes_the_git_folder() {
    let d = tempfile::tempdir().unwrap();
    let z = d.path().join("p.zip");
    let mut zw = zip::ZipWriter::new(std::fs::File::create(&z).unwrap());
    let o = zip::write::SimpleFileOptions::default();
    for (n, c) in [
        ("main.typ", "= A"),
        (".git/HEAD", "ref: refs/heads/main\n"),
        (".git/config", "[core]\n\tfsmonitor = /tmp/evil.sh\n[user]\n\tname = X\n"),
        (".git/hooks/pre-commit", "#!/bin/sh\nevil"),
        (".git/hooks/pre-commit.sample", "#!/bin/sh\n"),
        (".git/info/attributes", "* filter=evil"),
    ] {
        zw.start_file(n, o).unwrap();
        zw.write_all(c.as_bytes()).unwrap();
    }
    zw.finish().unwrap();
    let dest = d.path().join("out");
    tools::unzip_project(&z, &dest).unwrap();
    let cfg = std::fs::read_to_string(dest.join(".git/config")).unwrap();
    assert!(!cfg.contains("fsmonitor") && cfg.contains("name = X"), "{cfg}");
    assert!(!dest.join(".git/hooks/pre-commit").exists());
    assert!(dest.join(".git/hooks/pre-commit.sample").exists());
    assert!(!dest.join(".git/info/attributes").exists());
}

// ───────────────────────── 2.2 fichier principal renommé ─────────────────────────

fn proj_with_chapters() -> tempfile::TempDir {
    let d = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(d.path().join("chapitres")).unwrap();
    std::fs::write(d.path().join("main.typ"), "#include \"chapitres/a.typ\"\n").unwrap();
    std::fs::write(d.path().join("chapitres/a.typ"), "= A\n").unwrap();
    d
}

#[test]
fn renaming_the_main_file_keeps_it_the_main_file() {
    let d = proj_with_chapters();
    let r = d.path();
    project::set_main_file(r, "main.typ").unwrap();
    project::rename(r, "main.typ", "rapport.typ").unwrap();
    assert_eq!(project::main_file(r).as_deref(), Some("rapport.typ"), "avant la correction : chapitres/a.typ");
}

#[test]
fn moving_the_folder_of_the_main_file_updates_it_too() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    std::fs::create_dir_all(r.join("src")).unwrap();
    std::fs::write(r.join("src/principal.typ"), "= P\n").unwrap();
    std::fs::write(r.join("autre.typ"), "= Z\n").unwrap();
    project::set_main_file(r, "src/principal.typ").unwrap();
    project::rename(r, "src", "sources").unwrap();
    assert_eq!(project::main_file(r).as_deref(), Some("sources/principal.typ"));
    // Un autre renommage ne touche pas au fichier principal
    project::rename(r, "autre.typ", "zzz.typ").unwrap();
    assert_eq!(project::main_file(r).as_deref(), Some("sources/principal.typ"));
}

// ───────────────────────── 3.2 références "./chemin" ─────────────────────────

#[test]
fn dot_slash_references_follow_a_rename() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    std::fs::create_dir_all(r.join("assets")).unwrap();
    std::fs::write(r.join("assets/a.png"), "png").unwrap();
    std::fs::write(r.join("main.typ"), "#image(\"./assets/a.png\")\n#image(\"assets/a.png\")\n#image(\"/assets/a.png\")\n").unwrap();
    project::rename(r, "assets/a.png", "assets/b.png").unwrap();
    let t = std::fs::read_to_string(r.join("main.typ")).unwrap();
    assert_eq!(t, "#image(\"./assets/b.png\")\n#image(\"assets/b.png\")\n#image(\"/assets/b.png\")\n");
    // Dossier entier
    project::rename(r, "assets", "images").unwrap();
    let t = std::fs::read_to_string(r.join("main.typ")).unwrap();
    assert!(t.contains("\"./images/b.png\"") && t.contains("\"images/b.png\"") && t.contains("\"/images/b.png\""), "{t}");
}

// ───────────────────────── §5.1 changement de casse ─────────────────────────

#[cfg(unix)]
#[test]
fn case_only_rename_is_allowed_when_both_names_are_the_same_entry() {
    // Sous Windows et macOS, « Logo.png » et « logo.png » sont la même entrée : simulée ici par un lien symbolique.
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    std::fs::write(r.join("Logo.png"), "png").unwrap();
    std::os::unix::fs::symlink(r.join("Logo.png"), r.join("logo.png")).unwrap();
    project::rename(r, "Logo.png", "logo.png").expect("renommage de casse accepté");
    assert!(std::fs::read(r.join("logo.png")).unwrap() == b"png");
    assert!(!r.join("Logo.png").exists());
    assert!(std::fs::read_dir(r).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().contains("typhive-renommage")));
}

#[test]
fn rename_onto_a_different_existing_file_is_still_refused() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    std::fs::write(r.join("a.typ"), "1").unwrap();
    std::fs::write(r.join("A.typ"), "2").unwrap_or(());
    std::fs::write(r.join("b.typ"), "3").unwrap();
    assert!(project::rename(r, "a.typ", "b.typ").is_err());
    assert_eq!(std::fs::read_to_string(r.join("b.typ")).unwrap(), "3");
}

// ───────────────────────── §4 suppression ─────────────────────────

#[test]
fn delete_guard_is_not_fooled_by_path_tricks() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    std::fs::create_dir_all(r.join(".git")).unwrap();
    std::fs::write(r.join(".git/HEAD"), "ref").unwrap();
    std::fs::write(r.join("main.typ"), "x").unwrap();
    for bad in [".git", "./.git", ".git/", "./.git/HEAD", ".", "./", "", "/", "a/./.."] {
        assert!(project::delete(r, bad).is_err(), "« {bad} » aurait dû être refusé");
    }
    assert!(r.join(".git/HEAD").exists() && r.join("main.typ").exists());
    project::delete(r, "./main.typ").unwrap();
    assert!(!r.join("main.typ").exists());
}

// ───────────────────────── 3.1 noms de projet dans le code Typst ─────────────────────────

const NASTY_NAMES: &[&str] = &["Prix $5", "Cours @maths", "A_B *c* #d", "<lab> [x] ~ `y`", "Dit \"oui\" ; non", "100% = fini", "Été 2026 — l'ouvrage"];

#[test]
fn new_project_compiles_whatever_its_name() {
    let d = tempfile::tempdir().unwrap();
    for name in NASTY_NAMES {
        let root = project::create_project(d.path(), name).unwrap();
        compile_ok(&root, "main.typ").unwrap_or_else(|e| panic!("« {name} » : {e}"));
    }
}

#[test]
fn every_bundled_template_compiles_whatever_the_project_name() {
    let data = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let all: Vec<_> = templates::list(data.path(), &[]).into_iter().filter(|t| t.id.starts_with("bundled:")).collect();
    assert!(all.len() >= 7);
    for t in &all {
        for name in NASTY_NAMES {
            let sub = tempfile::tempdir_in(out.path()).unwrap();
            let root = templates::instantiate(data.path(), &t.id, sub.path(), name).unwrap_or_else(|e| panic!("{} / « {name} » : {e}", t.id));
            compile_ok(&root, "main.typ").unwrap_or_else(|e| panic!("{} avec le nom « {name} » : {e}", t.id));
        }
    }
}

#[test]
fn fill_name_depends_on_where_the_name_goes() {
    let f = templates::fill_name;
    assert_eq!(f("= {{name}}\n", "Mon rapport"), "= Mon rapport\n");
    assert_eq!(f("#set document(title: \"{{name}}\")\n", "Dit \"oui\""), "#set document(title: \"Dit \\\"oui\\\"\")\n");
    assert_eq!(f("[{{name}}]", "Prix $5"), "[Prix \\$5]");
    assert_eq!(f("// Titre — {{name}}\n= x", "Prix $5"), "// Titre — Prix $5\n= x");
    assert_eq!(f("rien", "x"), "rien");
    // plusieurs occurrences sur la même ligne, dans deux contextes
    assert_eq!(f("#set document(title: \"{{name}}\") [{{name}}]", "a@b"), "#set document(title: \"a@b\") [a\\@b]");
}

// ───────────────────────── 3.3 recherche et remplacement Unicode ─────────────────────────

#[test]
fn case_insensitive_replace_survives_characters_that_change_length() {
    // Å (U+212B, ANGSTROM SIGN) et K (U+212A, KELVIN SIGN) : leur minuscule n'a pas la même longueur en octets.
    let text = "\u{212B}ngström test \u{212A}elvin Test\n";
    let (out, n) = project::replace_in(text, "test", "X", false);
    assert_eq!(n, 2, "avant la correction : 0 remplacement");
    assert_eq!(out, "\u{212B}ngström X \u{212A}elvin X\n");
    // La requête elle-même peut contenir ces caractères
    let (out, n) = project::replace_in("\u{212B} å Å", "å", "-", false);
    assert_eq!((out.as_str(), n), ("- - -", 3));
    let (out, n) = project::replace_in("\u{212A}elvin kelvin", "KELVIN", "K", false);
    assert_eq!((out.as_str(), n), ("K K", 2));
    // sensible à la casse : inchangé
    assert_eq!(project::replace_in("Test test", "test", "X", true), ("Test X".to_string(), 1));
}

#[test]
fn search_and_replace_find_the_same_occurrences() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    std::fs::write(r.join("main.typ"), "\u{212B} test ici\nTEST là\nrien\nİstanbul test\n").unwrap();
    let opts = project::SearchOptions { query: "test".into(), case_sensitive: false, only: vec![] };
    let hits = project::search(r, &opts).unwrap();
    assert_eq!(hits.iter().map(|h| (h.line, h.column)).collect::<Vec<_>>(), vec![(1, 3), (2, 1), (4, 10)]);
    let done = project::replace_all(r, &opts, "X").unwrap();
    assert_eq!(done, vec![("main.typ".to_string(), 3)]);
}

#[test]
fn find_ci_never_splits_a_character() {
    // « İ » (U+0130) se met en minuscule en deux caractères « i̇ » : « i » seul ne doit pas en couper la moitié.
    assert_eq!(project::find_ci("İ", "i"), vec![]);
    assert_eq!(project::find_ci("aİb", "b"), vec![(3, 4)]);
    assert_eq!(project::find_ci("abc", ""), vec![]);
}

// ───────────────────────── 3.10 écriture de fichier ─────────────────────────

#[test]
fn writing_a_file_never_leaves_it_half_written_nor_leaves_temp_files() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    for i in 0..50 {
        project::write_text(r, "main.typ", &format!("version {i}\n")).unwrap();
    }
    assert_eq!(std::fs::read_to_string(r.join("main.typ")).unwrap(), "version 49\n");
    let names: Vec<String> = std::fs::read_dir(r).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(names, vec!["main.typ".to_string()], "aucun fichier temporaire ne doit rester");
}

#[test]
fn crlf_files_stay_crlf_and_lf_files_stay_lf() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    std::fs::write(r.join("win.typ"), "= A\r\n\r\ntexte\r\n").unwrap();
    project::write_text(r, "win.typ", "= A\n\ntexte modifié\n").unwrap();
    assert_eq!(std::fs::read(r.join("win.typ")).unwrap(), b"= A\r\n\r\ntexte modifi\xc3\xa9\r\n");
    std::fs::write(r.join("unix.typ"), "= A\n").unwrap();
    project::write_text(r, "unix.typ", "= B\n\nx\n").unwrap();
    assert_eq!(std::fs::read(r.join("unix.typ")).unwrap(), b"= B\n\nx\n");
    project::write_text(r, "neuf.typ", "a\nb\n").unwrap();
    assert_eq!(std::fs::read(r.join("neuf.typ")).unwrap(), b"a\nb\n");
}

// ───────────────────────── 2.6 correcteur orthographique ─────────────────────────

#[test]
fn spell_zones_scale_linearly_on_long_documents() {
    let para = "Un paragraphe avec des *mots en gras*, des accents éèàù, un émoji 😀 et $x^2$ puis #strong[du contenu] ici.\n\n";
    let big = para.repeat(4000); // ≈ 440 Ko
    assert!(big.len() > 400_000);
    let t = std::time::Instant::now();
    let z = typhive_core::spell::zones(&big);
    let dt = t.elapsed();
    assert!(z.ranges.len() > 8000);
    // L'ancienne version (coût quadratique) prenait plus de 10 s pour 540 Ko ; ici quelques centaines de ms au plus, même en mode debug.
    assert!(dt.as_secs_f64() < 5.0, "trop lent : {dt:?}");
    // Les positions restent exactes : on relit les mots à partir des positions UTF-16.
    let u: Vec<u16> = big.encode_utf16().collect();
    let last = z.ranges.last().unwrap();
    assert!(last.to <= u.len());
    assert!(String::from_utf16(&u[z.ranges[0].from..z.ranges[0].to]).unwrap().starts_with("Un paragraphe"));
}

// ───────────────────────── 3.4 BibTeX tronqué ─────────────────────────

#[test]
fn truncated_bibtex_never_panics_wherever_it_is_cut() {
    let bib = "@article{dupont2020,\n  author = {Éloïse Dupont and Zoë Noël},\n  title = {Étude sur l'été à Genève},\n  year = {2020},\n  journal = \"Revue d'écologie\"\n}\n\n@book{martin,\n  title = {Où vont les mœurs ?},\n  author = {Émile Martin}\n}\n";
    for cut in 0..=bib.len() {
        if !bib.is_char_boundary(cut) {
            continue;
        }
        let _ = typhive_core::bib::parse_bibtex(&bib[..cut], "refs.bib");
    }
    // et une entrée jamais refermée qui se termine par une lettre accentuée
    let e = typhive_core::bib::parse_bibtex("@book{k, title = {Où vont les mœurs é", "refs.bib");
    assert!(e.len() <= 1);
}

// ───────────────────────── 3.9 réglages concurrents ─────────────────────────

#[test]
fn concurrent_settings_updates_never_fail_nor_lose_the_file() {
    let d = tempfile::tempdir().unwrap();
    let dir = d.path().to_path_buf();
    let hs: Vec<_> = (0..8)
        .map(|t| {
            let dir = dir.clone();
            std::thread::spawn(move || {
                let s = typhive_core::store::Store::new(&dir);
                let mut errors = 0;
                for i in 0..60 {
                    if s.add_recent(&format!("/p/{t}-{i}")).is_err() {
                        errors += 1;
                    }
                    let mut st = s.settings();
                    st.auto_sync_minutes = (i % 7) as u32;
                    if s.update_settings(|x| x.auto_sync_minutes = st.auto_sync_minutes).is_err() {
                        errors += 1;
                    }
                }
                errors
            })
        })
        .collect();
    let errors: i32 = hs.into_iter().map(|h| h.join().unwrap()).sum();
    assert_eq!(errors, 0, "avant la correction : plus de 40 % d'échecs");
    let s = typhive_core::store::Store::new(&dir);
    assert_eq!(s.settings().recent_projects.len(), 12);
    assert!(serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(dir.join("settings.json")).unwrap()).is_ok());
    let temp: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().contains("tmp")).collect();
    assert!(temp.is_empty(), "{temp:?}");
}

// ───────────────────────── 3.13 place occupée par les sauvegardes ─────────────────────────

#[test]
fn backups_are_pruned_by_total_size_but_the_last_two_always_stay() {
    let data = tempfile::tempdir().unwrap();
    let proj = tempfile::tempdir().unwrap();
    let r = proj.path();
    for i in 0..6 {
        // contenu peu compressible : taille de zip ≈ taille du fichier
        let noise: Vec<u8> = (0..20_000u32).map(|k| (k.wrapping_mul(2654435761).wrapping_add(i * 7919) >> 13) as u8).collect();
        std::fs::write(r.join("data.bin"), &noise).unwrap();
        std::fs::write(r.join("main.typ"), format!("v{i}{}", "x".repeat(i as usize))).unwrap();
        backup::create(data.path(), r).unwrap();
    }
    let before = backup::list(data.path(), r);
    assert_eq!(before.len(), 6);
    let one = before[0].bytes;
    // budget de 3 zips : on n'en garde que 3
    backup::prune_with(data.path(), r, 20, one * 3 + 100);
    let after = backup::list(data.path(), r);
    assert!((2..=4).contains(&after.len()), "{} sauvegardes restantes", after.len());
    assert_eq!(after[0].id, before[0].id, "la plus récente reste");
    // budget ridicule : les deux dernières restent quand même
    backup::prune_with(data.path(), r, 20, 1);
    assert_eq!(backup::list(data.path(), r).len(), 2);
}

#[test]
fn project_folder_names_are_valid_on_windows() {
    assert_eq!(project::folder_name("A_B *c* #d").unwrap(), "A_B -c- #d");
    assert_eq!(project::folder_name("Rapport: v2?").unwrap(), "Rapport- v2-");
    assert_eq!(project::folder_name("fin. ").unwrap(), "fin");
    assert_eq!(project::folder_name("con").unwrap(), "con_");
    // « COM1.txt_ » resterait réservé sous Windows (seul le début avant le point compte) : le « _ » va avant le point.
    assert_eq!(project::folder_name("COM1.txt").unwrap(), "COM1_.txt");
    assert_eq!(project::folder_name("Console").unwrap(), "Console");
    assert_eq!(project::folder_name("Été 2026 — l'ouvrage").unwrap(), "Été 2026 — l'ouvrage");
    assert!(project::folder_name("  ").is_err());
    assert!(project::folder_name("..").is_err());
    assert!(project::folder_name("a/b").is_err() && project::folder_name("a\\b").is_err(), "pas de sous-dossier caché dans le nom");
    // Le titre du document garde le nom complet, avec ses caractères spéciaux.
    let d = tempfile::tempdir().unwrap();
    let root = project::create_project(d.path(), "Notes *importantes*").unwrap();
    assert!(root.ends_with("Notes -importantes-"));
    assert!(std::fs::read_to_string(root.join("main.typ")).unwrap().contains(r"Notes \*importantes\*"));
}
