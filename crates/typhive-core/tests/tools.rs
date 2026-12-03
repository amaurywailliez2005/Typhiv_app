use typhive_core::tools::*;

fn w(root: &std::path::Path, rel: &str, c: &[u8]) {
    let p = root.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, c).unwrap();
}

#[test]
fn zip_roundtrip_with_and_without_git() {
    let d = tempfile::tempdir().unwrap();
    w(d.path(), "main.typ", b"= Hi");
    w(d.path(), "assets/a.txt", b"x");
    w(d.path(), ".git/HEAD", b"ref");
    let z1 = d.path().join("../zip-nogit.zip");
    let z2 = d.path().join("../zip-git.zip");
    assert_eq!(zip_project(d.path(), &z1, false).unwrap(), 2);
    assert_eq!(zip_project(d.path(), &z2, true).unwrap(), 3);
    let out = tempfile::tempdir().unwrap();
    let dest = out.path().join("copie");
    unzip_project(&z2, &dest).unwrap();
    assert!(dest.join("main.typ").is_file() && dest.join(".git/HEAD").is_file());
    assert!(unzip_project(&z2, &dest).is_err(), "dossier non vide refusé");
}

#[test]
fn finds_broken_and_unused() {
    let d = tempfile::tempdir().unwrap();
    w(d.path(), "main.typ", b"#include \"chap/a.typ\"\n#image(\"img/ok.png\")\n#image(\"img/manque.png\")\n#let x = \"texte\"\n");
    w(d.path(), "chap/a.typ", b"#image(\"../img/ok.png\")\n");
    w(d.path(), "chap/orphelin.typ", b"x");
    w(d.path(), "img/ok.png", b"1");
    w(d.path(), "img/inutile.png", b"12345");
    let issues = check_files(d.path(), Some("main.typ")).unwrap();
    let broken: Vec<_> = issues.iter().filter(|i| i.kind == "broken").collect();
    assert_eq!(broken.len(), 1);
    assert_eq!(broken[0].target, "img/manque.png");
    assert_eq!(broken[0].line, 3);
    let unused: Vec<_> = issues.iter().filter(|i| i.kind == "unused").map(|i| i.file.as_str()).collect();
    assert_eq!(unused, vec!["chap/orphelin.typ", "img/inutile.png"]);
}

#[test]
fn mentioned_files_are_probably_used_not_unused() {
    let d = tempfile::tempdir().unwrap();
    // Chemin construit dynamiquement dans une bibliothèque : Typst le charge, mais aucun littéral ne le désigne.
    w(d.path(), "main.typ", b"#import \"lib/outils.typ\": logo\n#logo()\n");
    w(d.path(), "lib/outils.typ", b"#let logo() = image(\"../picture_template/\" + \"logo_hes\" + \".svg\")\n");
    w(d.path(), "picture_template/logo_hes.svg", b"<svg/>");
    // Nom complet cité en commentaire / dans un fichier de données.
    w(d.path(), "annexes/rapport.pdf", b"%PDF");
    w(d.path(), "notes.yml", b"annexe: annexes/rapport.pdf\n");
    // Rien ne les cite : vraiment inutilisés.
    w(d.path(), "img/vieux.png", b"1");
    w(d.path(), "exemple_tableaux.typ", b"= x");
    let issues = check_files(d.path(), Some("main.typ")).unwrap();
    let kind = |f: &str| issues.iter().find(|i| i.file == f).map(|i| i.kind);
    assert_eq!(kind("picture_template/logo_hes.svg"), Some("mentioned"), "{issues:?}");
    assert_eq!(kind("annexes/rapport.pdf"), Some("mentioned"));
    assert_eq!(kind("img/vieux.png"), Some("unused"));
    assert_eq!(kind("exemple_tableaux.typ"), Some("unused"));
    assert_eq!(kind("main.typ"), None, "le fichier principal n'est jamais signalé");
    let m = issues.iter().find(|i| i.file == "picture_template/logo_hes.svg").unwrap();
    assert_eq!(m.mentions, vec!["lib/outils.typ:1".to_string()]);
    let a = issues.iter().find(|i| i.file == "annexes/rapport.pdf").unwrap();
    assert_eq!(a.mentions, vec!["notes.yml:1".to_string()]);
}

#[test]
fn short_or_embedded_names_do_not_count_as_mentions() {
    let d = tempfile::tempdir().unwrap();
    w(d.path(), "main.typ", b"Un texte avec logotype et imagerie partout, figure 12.\n");
    w(d.path(), "img/logo.png", b"1"); // radical court (< 5 caractères) : pas de repli sur le radical
    w(d.path(), "img/image.png", b"1"); // « imagerie » contient « image » mais pas comme mot entier
    w(d.path(), "img/12.png", b"1");
    let issues = check_files(d.path(), Some("main.typ")).unwrap();
    for f in ["img/logo.png", "img/image.png", "img/12.png"] {
        let i = issues.iter().find(|i| i.file == f).unwrap();
        assert_eq!(i.kind, "unused", "{f} : {:?}", i.mentions);
    }
}

#[test]
fn mentions_are_capped_and_a_file_never_cites_itself() {
    let d = tempfile::tempdir().unwrap();
    w(d.path(), "main.typ", b"x");
    w(d.path(), "data/mesures.csv", b"mesures.csv\n");
    for k in 0..8 {
        w(d.path(), &format!("c{k}.typ"), b"// voir data/mesures.csv\n");
    }
    let issues = check_files(d.path(), Some("main.typ")).unwrap();
    let i = issues.iter().find(|i| i.file == "data/mesures.csv").unwrap();
    assert_eq!(i.kind, "mentioned");
    assert_eq!(i.mentions.len(), 5);
    assert!(i.mentions.iter().all(|m| !m.starts_with("data/mesures.csv")));
}

#[test]
fn reduces_images_without_touching_originals() {
    let d = tempfile::tempdir().unwrap();
    let img = image::RgbImage::from_fn(1600, 1200, |x, y| image::Rgb([(x / 6) as u8, (y / 5) as u8, ((x + y) / 11) as u8]));
    let p = d.path().join("photo.png");
    img.save(&p).unwrap();
    let before = std::fs::read(&p).unwrap();
    let r = reduce_images(d.path(), 1000, 800, 70).unwrap();
    assert_eq!(r.files, 1);
    assert!(r.after < r.before);
    assert_eq!(std::fs::read(&p).unwrap(), before);
    assert!(d.path().join("images-reduites/photo.jpg").is_file());
}

#[test]
fn scans_and_cleans_comments() {
    let d = tempfile::tempdir().unwrap();
    let src = "= Titre\n// @Marie : reformuler ce passage\nTexte // @Paul: vérifier la source\n#let u = \"http://x.fr // pas un commentaire\"\n/* note privée */\nFin\n";
    w(d.path(), "main.typ", src.as_bytes());
    let all = scan_comments(d.path()).unwrap();
    assert_eq!(all.len(), 3, "{all:?}");
    assert_eq!(all[0].author.as_deref(), Some("Marie"));
    assert_eq!(all[0].message, "reformuler ce passage");
    assert_eq!(all[0].line, 2);
    assert_eq!(all[1].author.as_deref(), Some("Paul"));
    assert_eq!(all[2].author, None);
    // seulement les commentaires de relecture
    let review: Vec<_> = all.iter().filter(|c| c.author.is_some()).cloned().collect();
    // copie zip nettoyée : le projet reste intact
    let z = d.path().join("../clean.zip");
    export_clean_zip(d.path(), &z, &review).unwrap();
    assert_eq!(std::fs::read_to_string(d.path().join("main.typ")).unwrap(), src);
    let out = tempfile::tempdir().unwrap();
    unzip_project(&z, &out.path().join("c")).unwrap();
    assert_eq!(std::fs::read_to_string(out.path().join("c/main.typ")).unwrap(), "= Titre\nTexte\n#let u = \"http://x.fr // pas un commentaire\"\n/* note privée */\nFin\n");
    // nettoyage en place
    assert_eq!(clean_comments(d.path(), &all).unwrap(), 3);
    assert_eq!(std::fs::read_to_string(d.path().join("main.typ")).unwrap(), "= Titre\nTexte\n#let u = \"http://x.fr // pas un commentaire\"\nFin\n");
    // fichier modifié depuis l'analyse : refus, rien n'est touché
    w(d.path(), "main.typ", b"x");
    assert!(clean_comments(d.path(), &all).is_err());
}

#[test]
fn comments_live_and_document_outline_follow_includes() {
    use std::collections::HashMap;
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    std::fs::create_dir_all(r.join("chap")).unwrap();
    std::fs::write(r.join("main.typ"), "= Titre\n#include \"chap/a.typ\"\n== Fin\n").unwrap();
    std::fs::write(r.join("chap/a.typ"), "= Chapitre A\n#include \"b.typ\"\n").unwrap();
    std::fs::write(r.join("chap/b.typ"), "== Sous B\n//@amaury à relire\n").unwrap();
    let o = typhive_core::project::outline_document(r, "main.typ", &HashMap::new());
    let got: Vec<_> = o.iter().map(|h| format!("{}:{}", h.file, h.title)).collect();
    assert_eq!(got, vec!["main.typ:Titre", "chap/a.typ:Chapitre A", "chap/b.typ:Sous B", "main.typ:Fin"]);
    // texte non enregistré
    let mut ov = HashMap::new();
    ov.insert("chap/a.typ".to_string(), "= Nouveau\n".to_string());
    let o = typhive_core::project::outline_document(r, "main.typ", &ov);
    assert!(o.iter().any(|h| h.title == "Nouveau") && !o.iter().any(|h| h.title == "Sous B"));
    // commentaire sans espace après //
    let c = typhive_core::tools::scan_comments(r).unwrap();
    assert_eq!(c[0].author.as_deref(), Some("amaury"));
    ov.clear();
    ov.insert("chap/b.typ".to_string(), "// @marie : vite\n".to_string());
    let c = typhive_core::tools::scan_comments_with(r, &ov).unwrap();
    assert_eq!(c[0].author.as_deref(), Some("marie"));
}

#[test]
fn format_typst_tidies_and_rejects_syntax_errors() {
    let out = typhive_core::tools::format_typst("#let  x=1\n=   Titre\n").unwrap();
    assert!(out.contains("#let x = 1"), "{out}");
    assert!(typhive_core::tools::format_typst("#let (").is_err());
}

#[test]
fn rename_label_updates_all_references() {
    let d = tempfile::tempdir().unwrap();
    w(d.path(), "a.typ", b"= Intro <intro>\nVoir @intro et @autre.\n");
    w(d.path(), "sub/b.typ", b"Retour a @intro[page] ou #ref(<intro>).\n");
    let changed = typhive_core::project::rename_label(d.path(), "intro", "debut").unwrap();
    assert_eq!(changed.len(), 2);
    let a = std::fs::read_to_string(d.path().join("a.typ")).unwrap();
    assert!(a.contains("<debut>") && a.contains("@debut ") && a.contains("@autre"), "{a}");
    let b = std::fs::read_to_string(d.path().join("sub/b.typ")).unwrap();
    assert!(b.contains("@debut[page]") && b.contains("<debut>"), "{b}");
    assert!(typhive_core::project::rename_label(d.path(), "debut", "bad name").is_err());
}

#[test]
fn moving_a_file_into_a_folder_rewrites_includes() {
    let d = tempfile::tempdir().unwrap();
    w(d.path(), "main.typ", b"#include \"chap.typ\"\n");
    w(d.path(), "chap.typ", b"= Chapitre\n#image(\"img.png\")\n");
    w(d.path(), "img.png", b"x");
    typhive_core::project::rename(d.path(), "chap.typ", "chapitres/chap.typ").unwrap();
    let m = std::fs::read_to_string(d.path().join("main.typ")).unwrap();
    assert!(m.contains("chapitres/chap.typ"), "{m}");
    let c = std::fs::read_to_string(d.path().join("chapitres/chap.typ")).unwrap();
    assert!(c.contains("../img.png") || c.contains("/img.png"), "{c}");
}

#[test]
fn duplicate_copies_project_and_clears_template_flag() {
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("src");
    w(&src, "main.typ", b"= Hi");
    w(&src, "img/a.png", b"x");
    w(&src, ".git/HEAD", b"ref");
    w(&src, "build/out.pdf", b"pdf");
    typhive_core::project::set_main_file(&src, "main.typ").unwrap();
    typhive_core::project::set_template_flag(&src, Some("Rapport".into())).unwrap();
    assert_eq!(typhive_core::project::template_flag(&src).as_deref(), Some("Rapport"));
    assert_eq!(typhive_core::project::load_config(&src).main.as_deref(), Some("main.typ"));
    let out = typhive_core::project::duplicate(&src, d.path(), "copie", false).unwrap();
    assert!(out.join("img/a.png").is_file() && !out.join(".git").exists() && !out.join("build").exists());
    assert!(typhive_core::project::template_flag(&out).is_none());
    assert_eq!(typhive_core::project::load_config(&out).main.as_deref(), Some("main.typ"));
    assert!(typhive_core::project::duplicate(&src, d.path(), "copie", false).is_err());
    let g = typhive_core::project::duplicate(&src, d.path(), "copie-git", true).unwrap();
    assert!(g.join(".git/HEAD").is_file());
}
