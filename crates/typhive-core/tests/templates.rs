use std::io::Write;
use typhive_core::templates::*;

fn fake_repo_zip(path: &std::path::Path) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let mut zw = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
    let o = zip::write::SimpleFileOptions::default();
    for (n, c) in [
        ("repo-abc/these/template.json", r#"{"name":"Thèse","description":"Pour une thèse"}"#),
        ("repo-abc/these/main.typ", "= {{name}}\n"),
        ("repo-abc/README.md", "ignoré"),
    ] {
        zw.start_file(n, o).unwrap();
        zw.write_all(c.as_bytes()).unwrap();
    }
    zw.finish().unwrap();
}

#[test]
fn lists_and_instantiates_bundled_repo_and_mine() {
    let data = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let l = list(data.path(), &[]);
    assert!(l.iter().any(|t| t.id == "bundled:report") && l.iter().any(|t| t.id == "bundled:letter"));

    let r = instantiate(data.path(), "bundled:report", out.path(), "Mon rapport").unwrap();
    let main = std::fs::read_to_string(r.join("main.typ")).unwrap();
    assert!(main.contains("Mon rapport") && !main.contains("{{name}}"));
    assert!(instantiate(data.path(), "bundled:report", out.path(), "Mon rapport").is_err());

    // dépôt en cache
    let zip = data.path().join("templates/repos/org__tpl.zip");
    fake_repo_zip(&zip);
    let l = list(data.path(), &["org/tpl".to_string()]);
    let t = l.iter().find(|t| t.id == "repo:org/tpl:these").expect("modèle du dépôt");
    assert_eq!((t.name.as_str(), t.source.as_str()), ("Thèse", "org/tpl"));
    let r2 = instantiate(data.path(), &t.id, out.path(), "Ma thèse").unwrap();
    assert_eq!(std::fs::read_to_string(r2.join("main.typ")).unwrap(), "= Ma thèse\n");

    // modèle personnel
    let id = save_mine(data.path(), &r2, "Ma base", "perso").unwrap();
    assert!(list(data.path(), &[]).iter().any(|t| t.id == id && t.source == "Mes modèles"));
    let r3 = instantiate(data.path(), &id, out.path(), "Copie").unwrap();
    assert!(r3.join("main.typ").exists());
    delete_mine(data.path(), &id).unwrap();
    assert!(!list(data.path(), &[]).iter().any(|t| t.id == id));
    assert!(delete_mine(data.path(), "mine:../x").is_err());
    assert!(!valid_repo("a/b/c") && valid_repo("a/b"));
}

/// Chaque modèle inclus doit se compiler tel quel, hors ligne : aucune erreur, aucun avertissement, aucun paquet.
#[test]
fn every_bundled_template_compiles_cleanly_offline() {
    use std::collections::HashMap;
    use typhive_core::engine::{CompileRequest, Engine};
    let data = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let engine = Engine::new();
    let all: Vec<_> = list(data.path(), &[]).into_iter().filter(|t| t.id.starts_with("bundled:")).collect();
    let ids: Vec<&str> = all.iter().map(|t| t.id.as_str()).collect();
    for want in ["bundled:report", "bundled:letter", "bundled:cv", "bundled:lab", "bundled:minutes", "bundled:slides", "bundled:semester"] {
        assert!(ids.contains(&want), "modèle manquant : {want} (présents : {ids:?})");
    }
    for t in &all {
        let name = format!("Essai {}", t.name);
        let root = instantiate(data.path(), &t.id, out.path(), &name).unwrap();
        let main = std::fs::read_to_string(root.join("main.typ")).unwrap();
        assert!(!main.contains("{{name}}"), "{} : {{{{name}}}} non remplacé", t.id);
        assert!(!main.contains("@preview"), "{} : un modèle inclus ne doit pas dépendre d'un paquet", t.id);
        assert!(!t.description.is_empty() && !t.name.is_empty());
        let res = engine.compile(&CompileRequest { root: root.to_string_lossy().into(), main: "main.typ".into(), overlay: HashMap::new() });
        assert!(res.ok, "{} ne compile pas : {:#?}", t.id, res.diagnostics);
        assert!(res.diagnostics.is_empty(), "{} : avertissements : {:#?}", t.id, res.diagnostics);
        assert!(!res.pages.is_empty(), "{} : aucune page", t.id);
        eprintln!("{:<18} {} page(s), {} mots", t.id, res.pages.len(), res.words);
    }
}

fn make_mine(data: &std::path::Path, name: &str, desc: &str, body: &str) -> String {
    let proj = tempfile::tempdir().unwrap();
    std::fs::write(proj.path().join("main.typ"), body).unwrap();
    std::fs::create_dir_all(proj.path().join("img")).unwrap();
    std::fs::write(proj.path().join("img/a.txt"), "x").unwrap();
    save_mine(data, proj.path(), name, desc).unwrap()
}

#[test]
fn manage_my_templates_rename_duplicate_delete() {
    let data = tempfile::tempdir().unwrap();
    let a = make_mine(data.path(), "Mon rapport", "Ma description", "= {{name}}\n");
    let b = make_mine(data.path(), "Autre", "", "= Autre\n");
    assert_eq!((a.as_str(), b.as_str()), ("mine:mon-rapport", "mine:autre"));

    // description seule : l'identifiant ne change pas
    let same = rename_mine(data.path(), &a, "Mon rapport", "Nouvelle description").unwrap();
    assert_eq!(same, a);
    let t = list(data.path(), &[]).into_iter().find(|t| t.id == a).unwrap();
    assert_eq!((t.name.as_str(), t.description.as_str()), ("Mon rapport", "Nouvelle description"));

    // renommage : nouvel identifiant, l'ancien disparaît, le contenu suit
    let renamed = rename_mine(data.path(), &a, "Rapport de stage", "").unwrap();
    assert_eq!(renamed, "mine:rapport-de-stage");
    let l = list(data.path(), &[]);
    assert!(l.iter().any(|t| t.id == renamed && t.name == "Rapport de stage"));
    assert!(!l.iter().any(|t| t.id == a));
    let out = tempfile::tempdir().unwrap();
    let p = instantiate(data.path(), &renamed, out.path(), "Projet").unwrap();
    assert_eq!(std::fs::read_to_string(p.join("main.typ")).unwrap(), "= Projet\n");
    assert!(p.join("img/a.txt").is_file());

    // refus : nom vide, nom déjà pris, identifiants piégés, modèle fourni
    assert!(rename_mine(data.path(), &renamed, "  ", "").is_err());
    assert!(rename_mine(data.path(), &renamed, "Autre", "").is_err(), "nom déjà pris");
    assert!(rename_mine(data.path(), "mine:../x", "Z", "").is_err());
    assert!(rename_mine(data.path(), "bundled:report", "Z", "").is_err());
    assert!(duplicate_mine(data.path(), "bundled:report").is_err());

    // duplication : « (copie) », puis « (copie) » encore sans écraser
    let c1 = duplicate_mine(data.path(), &renamed).unwrap();
    let c2 = duplicate_mine(data.path(), &renamed).unwrap();
    assert_ne!(c1, c2);
    let l = list(data.path(), &[]);
    assert_eq!(l.iter().find(|t| t.id == c1).unwrap().name, "Rapport de stage (copie)");
    assert!(l.iter().any(|t| t.id == c2 && t.name == "Rapport de stage (copie)"));
    let q = instantiate(data.path(), &c1, out.path(), "DepuisCopie").unwrap();
    assert!(q.join("img/a.txt").is_file() && q.join("main.typ").is_file());
    assert!(!q.join("template.json").exists(), "template.json n'est pas copié dans le projet");

    delete_mine(data.path(), &c1).unwrap();
    delete_mine(data.path(), &c2).unwrap();
    assert!(list(data.path(), &[]).iter().any(|t| t.id == renamed), "les autres modèles restent");
}

#[test]
fn edited_template_files_and_workfiles() {
    let data = tempfile::tempdir().unwrap();
    let id = make_mine(data.path(), "Base", "", "= v1\n");
    let d = mine_dir(data.path(), &id).unwrap();
    // L'édition « sur place » ajoute des fichiers de travail : ils ne doivent pas se retrouver dans les projets créés.
    std::fs::create_dir_all(d.join(".typhive")).unwrap();
    std::fs::write(d.join(".typhive/etat.json"), "{}").unwrap();
    std::fs::create_dir_all(d.join("build")).unwrap();
    std::fs::write(d.join("build/out.pdf"), "x").unwrap();
    std::fs::write(d.join("main.typ"), "= v2\n").unwrap();
    let out = tempfile::tempdir().unwrap();
    let p = instantiate(data.path(), &id, out.path(), "P").unwrap();
    assert_eq!(std::fs::read_to_string(p.join("main.typ")).unwrap(), "= v2\n");
    assert!(!p.join(".typhive/etat.json").exists() && !p.join("build/out.pdf").exists());
}

#[test]
fn preview_is_cached_and_invalidated_by_edits() {
    use typhive_core::engine::Engine;
    let data = tempfile::tempdir().unwrap();
    let engine = Engine::new();
    let id = make_mine(data.path(), "Joli", "", "#set page(width: 100pt, height: 100pt)\n= {{name}}\n");
    let d = mine_dir(data.path(), &id).unwrap();
    assert!(!d.join("preview.png").exists());
    let u1 = preview_of(data.path(), &id, &engine).unwrap();
    assert!(u1.starts_with("data:image/png;base64,"));
    assert!(d.join("preview.png").is_file(), "aperçu mis en cache");
    // le cache sert l'aperçu tel quel…
    std::fs::write(d.join("main.typ"), "#set page(width: 100pt, height: 100pt, fill: red)\n= Rouge\n").unwrap();
    assert_eq!(preview_of(data.path(), &id, &engine).unwrap(), u1);
    // …jusqu'à ce qu'on signale la modification
    touch_mine(data.path(), &id).unwrap();
    assert!(!d.join("preview.png").exists());
    let u2 = preview_of(data.path(), &id, &engine).unwrap();
    assert_ne!(u1, u2);
    // les modèles fournis ont aussi un aperçu, sans cache sur disque
    let u3 = preview_of(data.path(), "bundled:cv", &engine).unwrap();
    assert!(u3.starts_with("data:image/png;base64,"));
    // un modèle qui ne compile pas : message d'erreur, pas de panique
    let bad = make_mine(data.path(), "Cassé", "", "#undefined-function()\n");
    assert!(preview_of(data.path(), &bad, &engine).is_err());
    // aucun dossier temporaire laissé derrière
    let leftovers = std::fs::read_dir(std::env::temp_dir()).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with(&format!("typhive-apercu-{}-", std::process::id()))).count();
    assert_eq!(leftovers, 0);
}
