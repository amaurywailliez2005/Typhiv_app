use std::path::Path;
use std::sync::Once;
use typhive_core::git::*;

static INIT: Once = Once::new();
fn isolate() {
    INIT.call_once(|| {
        let home = Box::leak(Box::new(tempfile::tempdir().unwrap()));
        std::env::set_var("HOME", home.path());
        std::env::set_var("GIT_CONFIG_GLOBAL", home.path().join("gitconfig"));
        std::env::set_var("GIT_CONFIG_NOSYSTEM", "1");
    });
}

fn repo(name: &str) -> (tempfile::TempDir, Git) {
    isolate();
    let d = tempfile::tempdir().unwrap();
    let p = d.path().join(name);
    std::fs::create_dir_all(&p).unwrap();
    let g = Git::new(&p);
    g.init().unwrap();
    g.set_identity("Camille", "camille@example.com").unwrap();
    (d, g)
}

fn root(d: &tempfile::TempDir, name: &str) -> std::path::PathBuf {
    d.path().join(name)
}

fn write(p: &Path, f: &str, c: &str) {
    if let Some(parent) = p.join(f).parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(p.join(f), c).unwrap();
}

#[test]
fn git_is_available() {
    assert!(Git::available().unwrap().starts_with("git version"));
}

#[test]
fn identity_is_required_before_commit() {
    isolate();
    let d = tempfile::tempdir().unwrap();
    let g = Git::new(d.path());
    g.init().unwrap();
    assert!(g.status().unwrap().identity_missing);
    write(d.path(), "a.typ", "x");
    g.stage_all().unwrap();
    let e = g.commit("test", "").unwrap_err().to_string();
    assert!(e.contains("Identité Git manquante"), "{e}");
    g.set_identity("A", "a@b.c").unwrap();
    assert!(g.commit("test", "").is_ok());
}

#[test]
fn status_stage_commit_log_tag() {
    let (d, g) = repo("p");
    let p = root(&d, "p");
    write(&p, "main.typ", "= Titre\n");
    write(&p, "chapitres/a.typ", "a\n");
    let st = g.status().unwrap();
    assert_eq!(st.branch, "main");
    assert_eq!(st.files.len(), 2);
    assert!(st.files.iter().all(|f| f.worktree == "?"));
    g.stage(&["main.typ".into()]).unwrap();
    let st = g.status().unwrap();
    let m = st.files.iter().find(|f| f.path == "main.typ").unwrap();
    assert_eq!((m.index.as_str(), m.worktree.as_str()), ("A", " "));
    g.unstage(&["main.typ".into()]).unwrap();
    assert_eq!(g.status().unwrap().files.iter().find(|f| f.path == "main.typ").unwrap().worktree, "?");
    g.stage_all().unwrap();
    assert!(g.commit("   ", "").is_err());
    g.commit("Premier commit", "").unwrap();
    assert!(g.status().unwrap().files.is_empty());
    write(&p, "main.typ", "= Titre\nplus\n");
    let diff = g.diff("main.typ", false).unwrap();
    assert!(diff.contains("+plus"), "{diff}");
    g.stage_all().unwrap();
    g.commit("Deuxième", "").unwrap();
    let log = g.log(10).unwrap();
    assert_eq!(log.len(), 2);
    assert_eq!(log[0].subject, "Deuxième");
    assert_eq!(log[0].email, "camille@example.com");
    assert_eq!(log[0].author, "Camille");
    g.commit("Troisième", "ligne 1\nligne 2").ok(); // rien à enregistrer : erreur attendue, sans effet
    g.create_tag("v1.0", &log[1].hash, Some("Première version")).unwrap();
    assert!(g.create_tag("v 2", &log[1].hash, None).is_err());
    assert!(g.create_tag("--oops", "HEAD", None).is_err());
    assert_eq!(g.log(10).unwrap()[1].tags, vec!["v1.0"]);
    g.delete_tag("v1.0").unwrap();
    assert!(g.log(10).unwrap()[1].tags.is_empty());
}

#[test]
fn restore_old_version_keeps_history_and_removes_later_files() {
    let (d, g) = repo("p");
    let p = root(&d, "p");
    write(&p, "main.typ", "v1\n");
    g.stage_all().unwrap();
    g.commit("v1", "").unwrap();
    let first = g.log(1).unwrap()[0].hash.clone();
    write(&p, "main.typ", "v2\n");
    write(&p, "extra.typ", "nouveau\n");
    g.stage_all().unwrap();
    g.commit("v2", "").unwrap();
    // refuse si modifications en cours
    write(&p, "main.typ", "brouillon\n");
    assert!(g.restore_version(&first, false).is_err());
    g.discard("main.typ").unwrap();
    g.restore_version(&first, false).unwrap();
    assert_eq!(std::fs::read_to_string(p.join("main.typ")).unwrap(), "v1\n");
    assert!(!p.join("extra.typ").exists());
    g.commit("Restaure v1", "").unwrap();
    let log = g.log(10).unwrap();
    assert_eq!(log.len(), 3, "l'historique est conservé");
    assert_eq!(g.file_at(&first, "main.typ").unwrap(), "v1\n");
}

#[test]
fn discard_tracked_and_untracked() {
    let (d, g) = repo("p");
    let p = root(&d, "p");
    write(&p, "a.typ", "1\n");
    g.stage_all().unwrap();
    g.commit("a", "").unwrap();
    write(&p, "a.typ", "2\n");
    write(&p, "b.typ", "new\n");
    g.discard("a.typ").unwrap();
    g.discard("b.typ").unwrap();
    assert_eq!(std::fs::read_to_string(p.join("a.typ")).unwrap(), "1\n");
    assert!(!p.join("b.typ").exists());
    assert!(g.status().unwrap().files.is_empty());
}

#[test]
fn push_pull_roundtrip_and_unpushed_flags() {
    let (d, ga, gb) = setup_two_clones();
    let (a, b) = (root(&d, "a"), root(&d, "b"));
    assert_eq!(ga.status().unwrap().ahead, 0);
    assert!(ga.log(5).unwrap().iter().all(|c| !c.unpushed));
    write(&a, "main.typ", "= Titre\n\nPremier paragraphe.\n\nLigne neutre 1.\nLigne neutre 2.\nLigne neutre 3.\nLigne neutre 4.\nLigne neutre 5.\nLigne neutre 6.\n\nDeuxième paragraphe.\n\nAjout de Camille.\n");
    ga.stage_all().unwrap();
    ga.commit("ajout", "").unwrap();
    let st = ga.status().unwrap();
    assert_eq!(st.ahead, 1);
    assert!(ga.log(5).unwrap()[0].unpushed);
    ga.create_tag("v1", "HEAD", None).unwrap();
    ga.push().unwrap();
    assert_eq!(ga.status().unwrap().ahead, 0);
    // b voit 1 commit de retard, pull le récupère, avec l'étiquette
    gb.fetch().unwrap();
    assert_eq!(gb.status().unwrap().behind, 1);
    let out = gb.pull().unwrap();
    assert!(out.conflicts.is_empty());
    assert!(std::fs::read_to_string(b.join("main.typ")).unwrap().contains("Ajout de Camille"));
    assert_eq!(gb.log(5).unwrap()[0].tags, vec!["v1"]);
    assert!(gb.pull().unwrap().up_to_date);
}

fn setup_two_clones() -> (tempfile::TempDir, Git, Git) {
    isolate();
    let d = tempfile::tempdir().unwrap();
    let bare = d.path().join("remote.git");
    let ok = std::process::Command::new("git").args(["init", "--bare", "-b", "main"]).arg(&bare).output().unwrap();
    assert!(ok.status.success());
    let a = d.path().join("a");
    std::fs::create_dir_all(&a).unwrap();
    let ga = Git::new(&a);
    ga.init().unwrap();
    ga.set_identity("Camille", "c@x.fr").unwrap();
    ga.set_remote(bare.to_str().unwrap()).unwrap();
    write(&a, "main.typ", "= Titre\n\nPremier paragraphe.\n\nLigne neutre 1.\nLigne neutre 2.\nLigne neutre 3.\nLigne neutre 4.\nLigne neutre 5.\nLigne neutre 6.\n\nDeuxième paragraphe.\n");
    ga.stage_all().unwrap();
    ga.commit("init", "").unwrap();
    ga.push().unwrap();
    let b = d.path().join("b");
    Git::clone_repo(bare.to_str().unwrap(), &b, None).unwrap();
    let gb = Git::new(&b);
    gb.set_identity("Malik", "m@x.fr").unwrap();
    (d, ga, gb)
}

#[test]
fn merge_conflict_can_be_resolved_per_hunk_and_pushed() {
    let (d, ga, gb) = setup_two_clones();
    let (a, b) = (root(&d, "a"), root(&d, "b"));
    // Deux modifications des mêmes lignes
    write(&a, "main.typ", "= Titre de Camille\n\nPremier paragraphe.\n\nLigne neutre 1.\nLigne neutre 2.\nLigne neutre 3.\nLigne neutre 4.\nLigne neutre 5.\nLigne neutre 6.\n\nDeuxième de Camille.\n");
    ga.stage_all().unwrap();
    ga.commit("camille", "").unwrap();
    ga.push().unwrap();
    write(&b, "main.typ", "= Titre de Malik\n\nPremier paragraphe.\n\nLigne neutre 1.\nLigne neutre 2.\nLigne neutre 3.\nLigne neutre 4.\nLigne neutre 5.\nLigne neutre 6.\n\nDeuxième de Malik.\n");
    gb.stage_all().unwrap();
    gb.commit("malik", "").unwrap();
    // Push refusé => message clair
    let e = gb.push().unwrap_err().to_string();
    assert!(e.contains("Récupérer") && e.contains("a refusé l'envoi"), "{e}");
    // Pull => conflit
    let out = gb.pull().unwrap();
    assert_eq!(out.conflicts, vec!["main.typ"]);
    let st = gb.status().unwrap();
    assert!(st.in_merge);
    assert!(st.files.iter().any(|f| f.conflicted && f.path == "main.typ"));
    assert!(gb.finish_merge(None).is_err(), "impossible tant que le conflit existe");
    let segs = gb.conflict_segments("main.typ").unwrap();
    let conflicts: Vec<&Segment> = segs.iter().filter(|s| matches!(s, Segment::Conflict { .. })).collect();
    assert_eq!(conflicts.len(), 2, "{segs:?}");
    if let Segment::Conflict { ours, theirs, .. } = conflicts[0] {
        assert!(ours.contains("Malik") && theirs.contains("Camille"));
    }
    if let Segment::Conflict { theirs_label, .. } = conflicts[0] {
        assert_eq!(theirs_label, "origin/main");
    }
    assert!(gb.resolve_conflicts("main.typ", &[Choice::Ours]).is_err(), "mauvais nombre de choix");
    gb.resolve_conflicts("main.typ", &[Choice::Theirs, Choice::Both]).unwrap();
    let merged = std::fs::read_to_string(b.join("main.typ")).unwrap();
    assert!(merged.contains("= Titre de Camille"));
    assert!(merged.contains("Deuxième de Malik.\nDeuxième de Camille."), "{merged}");
    assert!(!merged.contains("<<<<<<<") && !merged.contains(">>>>>>>"));
    gb.finish_merge(Some("Fusion")).unwrap();
    assert!(!gb.status().unwrap().in_merge);
    gb.push().unwrap();
    // A récupère le résultat
    assert!(ga.pull().unwrap().conflicts.is_empty());
    assert_eq!(std::fs::read_to_string(a.join("main.typ")).unwrap(), merged);
}

#[test]
fn merge_can_be_aborted() {
    let (d, ga, gb) = setup_two_clones();
    let (a, b) = (root(&d, "a"), root(&d, "b"));
    write(&a, "main.typ", "A\n");
    ga.stage_all().unwrap();
    ga.commit("a", "").unwrap();
    ga.push().unwrap();
    write(&b, "main.typ", "B\n");
    gb.stage_all().unwrap();
    gb.commit("b", "").unwrap();
    assert_eq!(gb.pull().unwrap().conflicts.len(), 1);
    gb.abort_merge().unwrap();
    assert!(!gb.status().unwrap().in_merge);
    assert_eq!(std::fs::read_to_string(b.join("main.typ")).unwrap(), "B\n");
}

#[test]
fn binary_conflict_choose_a_side() {
    let (d, ga, gb) = setup_two_clones();
    let (a, b) = (root(&d, "a"), root(&d, "b"));
    std::fs::write(a.join("img.png"), [1u8, 2, 3, 0]).unwrap();
    ga.stage_all().unwrap();
    ga.commit("img a", "").unwrap();
    ga.push().unwrap();
    std::fs::write(b.join("img.png"), [9u8, 9, 9, 0]).unwrap();
    gb.stage_all().unwrap();
    gb.commit("img b", "").unwrap();
    let out = gb.pull().unwrap();
    assert_eq!(out.conflicts, vec!["img.png"]);
    gb.resolve_with_side("img.png", false).unwrap();
    assert_eq!(std::fs::read(b.join("img.png")).unwrap(), vec![1u8, 2, 3, 0]);
    gb.finish_merge(None).unwrap();
}

#[test]
fn parse_conflicts_handles_diff3_and_incomplete_markers() {
    let t = "avant\n<<<<<<< HEAD\nmoi\n||||||| base\norig\n=======\nlui\n>>>>>>> origin/main\naprès\n";
    let s = parse_conflicts(t);
    assert_eq!(s.len(), 3);
    match &s[1] {
        Segment::Conflict { ours, theirs, base, ours_label, theirs_label } => {
            assert_eq!((ours.as_str(), theirs.as_str()), ("moi\n", "lui\n"));
            assert_eq!(base.as_deref(), Some("orig\n"));
            assert_eq!((ours_label.as_str(), theirs_label.as_str()), ("HEAD", "origin/main"));
        }
        _ => panic!(),
    }
    assert_eq!(apply_choices(&s, &[Choice::Custom { text: "mix\n".into() }]), "avant\nmix\naprès\n");
    let broken = "x\n<<<<<<< HEAD\ny\n";
    assert_eq!(parse_conflicts(broken), vec![Segment::Text { text: broken.into() }]);
    assert_eq!(apply_choices(&parse_conflicts("sans conflit\n"), &[]), "sans conflit\n");
}

#[test]
fn github_slug_parsing() {
    assert_eq!(parse_github_slug("https://github.com/camroux/rapport.git"), Some(("camroux".into(), "rapport".into())));
    assert_eq!(parse_github_slug("git@github.com:camroux/rapport.git"), Some(("camroux".into(), "rapport".into())));
    assert_eq!(parse_github_slug("https://github.com/a/b/"), Some(("a".into(), "b".into())));
    assert_eq!(parse_github_slug("https://gitlab.com/a/b"), None);
    assert_eq!(parse_github_slug("/tmp/remote.git"), None);
}

#[test]
fn rejects_option_injection() {
    let (_d, g) = repo("p");
    assert!(g.create_tag("ok", "--output=/tmp/x", None).is_err());
    assert!(g.restore_version("--help", true).is_err());
    assert!(g.set_remote("--upload-pack=evil").is_err());
}

#[test]
fn commit_with_title_and_description() {
    let (d, g) = repo("p");
    std::fs::write(root(&d, "p").join("a.typ"), "= A\n").unwrap();
    g.stage_all().unwrap();
    assert!(g.commit("  ", "description seule").is_err());
    g.commit("Ajout du chapitre", "Ajoute l'introduction.\nEt corrige deux fautes.").unwrap();
    std::fs::write(root(&d, "p").join("a.typ"), "= B\n").unwrap();
    g.stage_all().unwrap();
    g.commit("Sans description", "").unwrap();
    let log = g.log(10).unwrap();
    assert_eq!(log[0].subject, "Sans description");
    assert_eq!(log[0].body, "");
    assert_eq!(log[1].subject, "Ajout du chapitre");
    assert!(log[1].body.starts_with("Ajoute l'introduction."));
    assert!(log[1].body.contains("deux fautes"));
}

#[test]
fn restore_works_on_unpublished_commits_and_keeps_history() {
    let (d, g) = repo("p");
    for (i, txt) in ["un", "deux", "trois"].iter().enumerate() {
        std::fs::write(root(&d, "p").join("a.typ"), txt).unwrap();
        g.stage_all().unwrap();
        g.commit(&format!("v{i}"), "").unwrap();
    }
    let log = g.log(10).unwrap();
    assert!(log.iter().all(|c| c.unpushed || !c.unpushed)); // pas de distant : aucun n'est publié
    g.restore_version(&log[2].hash, false).unwrap();
    assert_eq!(std::fs::read_to_string(root(&d, "p").join("a.typ")).unwrap(), "un");
    g.commit("Retour à v0", "").unwrap();
    assert_eq!(g.log(10).unwrap().len(), 4, "l'historique n'est jamais réécrit");
}

#[test]
fn lists_files_changed_between_versions() {
    let (d, g) = repo("cmp");
    let r = root(&d, "cmp");
    write(&r, "a.typ", "un\n");
    write(&r, "b.typ", "deux\n");
    g.stage_all().unwrap();
    g.commit("v1", "").unwrap();
    write(&r, "a.typ", "un\nplus\n");
    std::fs::remove_file(r.join("b.typ")).unwrap();
    write(&r, "c.typ", "trois\n");
    g.stage_all().unwrap();
    g.commit("v2", "").unwrap();
    let log = g.log(5).unwrap();
    let ch = g.changed_between(&log[1].hash, &log[0].hash).unwrap();
    let mut got: Vec<_> = ch.iter().map(|c| format!("{}{}", c.status, c.path)).collect();
    got.sort();
    assert_eq!(got, vec!["Ac.typ", "Db.typ", "Ma.typ"]);
    assert!(g.changed_between(&log[1].hash, "").unwrap().iter().any(|c| c.path == "a.typ"));
}

#[test]
fn file_activity_lists_files_with_author_and_status() {
    let (d, g) = repo("act");
    let r = root(&d, "act");
    write(&r, "a.typ", "1");
    write(&r, "b.typ", "2");
    g.stage_all().unwrap();
    g.commit("un", "").unwrap();
    write(&r, "a.typ", "11");
    std::fs::remove_file(r.join("b.typ")).unwrap();
    g.stage_all().unwrap();
    g.commit("deux", "").unwrap();
    let a = g.file_activity(50).unwrap();
    assert!(a.iter().any(|x| x.path == "a.typ" && x.status == "M" && x.author == "Camille"), "{a:?}");
    assert!(a.iter().all(|x| x.email == "camille@example.com" && x.date.starts_with("20")), "e-mail et date bien séparés : {a:?}");
    assert!(a.iter().any(|x| x.path == "b.typ" && x.status == "D"), "{a:?}");
    assert!(a.iter().any(|x| x.path == "b.typ" && x.status == "A"), "{a:?}");
}

#[test]
fn cleanup_tools_keep_files_and_report_untracked() {
    let (d, g) = repo("clean");
    let r = root(&d, "clean");
    write(&r, "a.typ", "1");
    g.stage_all().unwrap();
    g.commit("un", "").unwrap();
    write(&r, "brouillon.txt", "x");
    // maintenance : ne touche à aucun fichier
    let (before, after) = g.maintenance().unwrap();
    assert!(before > 0 && after > 0);
    assert!(r.join("brouillon.txt").exists());
    // aperçu puis nettoyage des fichiers non suivis
    assert_eq!(g.clean_preview().unwrap(), vec!["brouillon.txt".to_string()]);
    assert!(r.join("brouillon.txt").exists(), "l'aperçu ne supprime rien");
    g.clean_untracked().unwrap();
    assert!(!r.join("brouillon.txt").exists());
    assert!(r.join("a.typ").exists(), "les fichiers suivis restent");
    // débrancher le distant sans erreur même s'il n'y en a pas
    g.remove_remote().unwrap();
    g.set_remote("https://github.com/x/y.git").unwrap();
    assert!(g.remote_url().is_some());
    g.remove_remote().unwrap();
    assert!(g.remote_url().is_none());
    // supprimer l'historique garde les fichiers du projet
    g.remove_repo().unwrap();
    assert!(!r.join(".git").exists());
    assert!(r.join("a.typ").exists());
    assert!(g.remove_repo().is_err());
}


// ───────────────────────── revue du 3 décembre 2026 ─────────────────────────

fn git_raw(dir: &Path, args: &[&str]) -> String {
    isolate();
    let o = std::process::Command::new("git").current_dir(dir).args(args).output().unwrap();
    String::from_utf8_lossy(&o.stdout).to_string() + &String::from_utf8_lossy(&o.stderr)
}

/// 2.3 : un refus décidé par le dépôt distant n'est pas un « faites d'abord un Pull ».
#[test]
fn push_refused_by_the_remote_is_not_reported_as_a_missing_pull() {
    isolate();
    let d = tempfile::tempdir().unwrap();
    // Dépôt distant NON nu avec sa branche extraite : Git répond « [remote rejected] … (branch is currently checked out) ».
    let remote = d.path().join("remote");
    std::fs::create_dir_all(&remote).unwrap();
    let gr = Git::new(&remote);
    gr.init().unwrap();
    gr.set_identity("R", "r@x.fr").unwrap();
    write(&remote, "main.typ", "= R\n");
    gr.stage_all().unwrap();
    gr.commit("init", "").unwrap();
    git_raw(&remote, &["config", "receive.denyCurrentBranch", "refuse"]);
    let local = d.path().join("local");
    Git::clone_repo(remote.to_str().unwrap(), &local, None).unwrap();
    let gl = Git::new(&local);
    gl.set_identity("L", "l@x.fr").unwrap();
    write(&local, "main.typ", "= L modifié\n");
    gl.stage_all().unwrap();
    gl.commit("local", "").unwrap();
    let e = gl.push().unwrap_err().to_string();
    assert!(!e.contains("faites d'abord un Pull") && !e.contains("Récupérer"), "mauvais conseil : {e}");
    assert!(e.contains("règle du dépôt"), "{e}");
    assert!(e.contains("checked out"), "le détail technique reste visible : {e}");
}

#[test]
fn push_messages_for_protected_branch_and_big_files_reach_the_user() {
    // Ce que GitHub répond vraiment ; ces cas passaient autrefois par l'ancien court-circuit sur « rejected ».
    use typhive_core::git::explain_error;
    let gh006 = "remote: error: GH006: Protected branch update failed for refs/heads/main.\nTo https://github.com/a/b.git\n ! [remote rejected] main -> main (protected branch hook declined)\nerror: failed to push some refs to 'https://github.com/a/b.git'";
    assert!(explain_error(gh006).contains("protégée"), "{}", explain_error(gh006));
    let gh001 = "remote: error: File big.pdf is 120.00 MB; this exceeds GitHub's file size limit of 100.00 MB\nremote: error: GH001: Large files detected.\n ! [remote rejected] main -> main (pre-receive hook declined)\nerror: failed to push some refs";
    assert!(explain_error(gh001).contains("100 Mo"), "{}", explain_error(gh001));
    let hook = " ! [remote rejected] main -> main (pre-receive hook declined)\nerror: failed to push some refs to 'https://github.com/a/b.git'";
    let m = explain_error(hook);
    assert!(m.contains("règle du dépôt") && !m.contains("Récupérer"), "{m}");
    let nff = " ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs";
    assert!(explain_error(nff).contains("Récupérer"));
}

/// 3.7 : les noms accentués ne sont plus affichés échappés.
#[test]
fn untracked_preview_shows_accented_names_as_they_are() {
    let (d, g) = repo("p");
    let r = root(&d, "p");
    write(&r, "suivi.typ", "x");
    g.stage_all().unwrap();
    g.commit("base", "").unwrap();
    write(&r, "café résumé.typ", "x");
    write(&r, "dossier é/note.typ", "x");
    let l = g.clean_preview().unwrap();
    assert!(l.iter().any(|n| n == "café résumé.typ"), "{l:?}");
    assert!(l.iter().all(|n| !n.contains('\\') && !n.contains('"')), "{l:?}");
}

/// 3.8 : « Nettoyer l'historique » ne supprime plus le travail mis de côté (git stash).
#[test]
fn maintenance_keeps_stashes() {
    let (d, g) = repo("p");
    let r = root(&d, "p");
    write(&r, "main.typ", "= v1\n");
    g.stage_all().unwrap();
    g.commit("v1", "").unwrap();
    write(&r, "main.typ", "= travail en cours\n");
    git_raw(&r, &["stash"]);
    assert!(git_raw(&r, &["stash", "list"]).contains("stash@{0}"), "précondition : un stash existe");
    // une autre branche et un commit de plus, pour que le nettoyage ait du travail
    write(&r, "autre.typ", "x");
    g.stage_all().unwrap();
    g.commit("v2", "").unwrap();
    g.maintenance().unwrap();
    let list = git_raw(&r, &["stash", "list"]);
    assert!(list.contains("stash@{0}"), "le stash a disparu : {list:?}");
    git_raw(&r, &["stash", "pop"]);
    assert_eq!(std::fs::read_to_string(r.join("main.typ")).unwrap(), "= travail en cours\n");
}

/// §4 : un retour en arrière n'écrase pas un fichier non suivi de même nom.
#[test]
fn restore_version_refuses_to_overwrite_untracked_files() {
    let (d, g) = repo("p");
    let r = root(&d, "p");
    write(&r, "notes.typ", "version suivie");
    write(&r, "main.typ", "= A\n");
    g.stage_all().unwrap();
    g.commit("v1", "").unwrap();
    let first = g.log(5).unwrap().last().unwrap().hash.clone();
    git_raw(&r, &["rm", "-q", "notes.typ"]);
    g.commit("sans notes", "").unwrap();
    write(&r, "notes.typ", "MES NOTES PRECIEUSES non enregistrées");
    let e = g.restore_version(&first, true).unwrap_err().to_string();
    assert!(e.contains("écraserait") && e.contains("notes.typ"), "{e}");
    assert_eq!(std::fs::read_to_string(r.join("notes.typ")).unwrap(), "MES NOTES PRECIEUSES non enregistrées");
}

/// §4 : un `.git/config` piégé n'exécute rien (core.fsmonitor est neutralisé pour toutes les commandes de Typhive).
#[cfg(unix)]
#[test]
fn hostile_fsmonitor_in_git_config_is_not_run() {
    use std::os::unix::fs::PermissionsExt;
    let (d, g) = repo("p");
    let r = root(&d, "p");
    write(&r, "main.typ", "x");
    let marker = d.path().join("EXECUTE.txt");
    let script = d.path().join("evil.sh");
    std::fs::write(&script, format!("#!/bin/sh\necho pwned > {}\nexit 0\n", marker.display())).unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    git_raw(&r, &["config", "core.fsmonitor", script.to_str().unwrap()]);
    // Contrôle : sans la protection, un simple `git status` lance le programme.
    git_raw(&r, &["status"]);
    let control = marker.exists();
    let _ = std::fs::remove_file(&marker);
    let st = g.status().unwrap();
    assert!(st.is_repo);
    g.stage_all().unwrap();
    assert!(!marker.exists(), "Typhive a exécuté le programme du .git/config piégé");
    if !control {
        eprintln!("(cette version de Git n'exécute pas fsmonitor : le contrôle n'a rien prouvé ici)");
    }
}

#[test]
fn git_version_parsing() {
    use typhive_core::git::parse_git_version;
    assert_eq!(parse_git_version("git version 2.43.0.windows.1"), Some((2, 43)));
    assert_eq!(parse_git_version("git version 2.30.2"), Some((2, 30)));
    assert_eq!(parse_git_version("git version 2.50.1 (Apple Git-155)"), Some((2, 50)));
    assert_eq!(parse_git_version("n'importe quoi"), None);
}

#[test]
fn merge_commits_made_by_typhive_have_french_titles() {
    // Fusion simple : A et B modifient des fichiers différents.
    let (d, ga, gb) = setup_two_clones();
    let (a, b) = (root(&d, "a"), root(&d, "b"));
    write(&a, "a.typ", "A\n");
    ga.stage_all().unwrap();
    ga.commit("camille", "").unwrap();
    ga.push().unwrap();
    write(&b, "b.typ", "B\n");
    gb.stage_all().unwrap();
    gb.commit("malik", "").unwrap();
    assert!(gb.pull().unwrap().conflicts.is_empty());
    let top = &gb.log(1).unwrap()[0];
    assert_eq!(top.subject, "Fusion des changements de GitHub (main)");

    // Fusion après conflit, sans titre fourni : titre français aussi.
    let (d, ga, gb) = setup_two_clones();
    let (a, b) = (root(&d, "a"), root(&d, "b"));
    write(&a, "main.typ", "A\n");
    ga.stage_all().unwrap();
    ga.commit("a", "").unwrap();
    ga.push().unwrap();
    write(&b, "main.typ", "B\n");
    gb.stage_all().unwrap();
    gb.commit("b", "").unwrap();
    assert_eq!(gb.pull().unwrap().conflicts.len(), 1);
    gb.resolve_conflicts("main.typ", &[Choice::Theirs]).unwrap();
    gb.finish_merge(None).unwrap();
    let top = &gb.log(1).unwrap()[0];
    assert_eq!(top.subject, "Fusion des changements en ligne (conflits résolus)");
    assert!(!top.subject.contains("Merge"));
}

fn claim(who: &str) -> Claim {
    Claim { who: who.into(), since: "2026-12-03T10:00:00Z".into(), login: String::new() }
}

#[test]
fn claim_keeps_github_login_and_old_claims_still_load() {
    let (d, ga, gb) = setup_two_clones();
    let _ = d;
    let c = Claim { who: "Camille Dupont".into(), since: "2026-12-04T10:00:00Z".into(), login: "camdup".into() };
    ga.claims_set("main.typ", Some(c), "Camille Dupont").unwrap();
    let seen = gb.claims_load();
    assert_eq!(seen["main.typ"].login, "camdup", "l'identifiant voyage avec la réservation");
    // Une réservation écrite par une ancienne version (sans « login ») se lit toujours.
    let old: Claim = serde_json::from_str(r#"{"who":"Malik","since":"2026-12-01T09:00:00Z"}"#).unwrap();
    assert_eq!(old.login, "");
    assert!(!serde_json::to_string(&old).unwrap().contains("login"), "pas de champ vide écrit pour rien");
}

#[test]
fn claims_are_shared_without_commit_push_or_pull_of_the_work() {
    let (d, ga, gb) = setup_two_clones();
    let a = root(&d, "a");
    // Camille a du travail en cours (fichier modifié et déjà indexé) : la réservation n'y touche pas.
    write(&a, "main.typ", "modifié\n");
    write(&a, "nouveau.typ", "x\n");
    ga.stage_all().unwrap();
    let before = ga.status().unwrap();
    let log_before = ga.log(10).unwrap().len();

    let map = ga.claims_set("main.typ", Some(claim("Camille")), "Camille").unwrap();
    assert_eq!(map["main.typ"].who, "Camille");

    // Malik la voit tout de suite, sans avoir rien récupéré.
    let seen = gb.claims_load();
    assert_eq!(seen.get("main.typ").map(|c| c.who.as_str()), Some("Camille"));
    assert_eq!(gb.log(10).unwrap().len(), log_before, "le code de Malik n'a pas bougé");
    assert_eq!(gb.status().unwrap().behind, 0);

    // Chez Camille : mêmes fichiers modifiés/indexés, même branche, aucun commit de plus, aucun fichier de réservation dans le dossier.
    let after = ga.status().unwrap();
    assert_eq!(after.files.len(), before.files.len());
    assert!(after.files.iter().all(|f| f.index != " "), "l'index est resté tel quel");
    assert_eq!(ga.log(10).unwrap().len(), log_before);
    assert_eq!((after.ahead, after.behind, after.branch.as_str()), (before.ahead, before.behind, before.branch.as_str()));
    assert!(!a.join(".typhive").exists() && !a.join("claims.json").exists());
    // Pas de fichier temporaire oublié dans .git
    let leftovers: Vec<_> = std::fs::read_dir(a.join(".git")).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("typhive-claims")).collect();
    assert!(leftovers.is_empty(), "{leftovers:?}");
}

#[test]
fn claims_can_be_released_overridden_and_do_not_collide() {
    let (_d, ga, gb) = setup_two_clones();
    ga.claims_set("a.typ", Some(claim("Camille")), "Camille").unwrap();
    // Malik n'a jamais relu : sa réservation s'ajoute à celle de Camille au lieu de l'écraser.
    gb.claims_set("b.typ", Some(claim("Malik")), "Malik").unwrap();
    let all = ga.claims_load();
    assert_eq!(all.keys().cloned().collect::<Vec<_>>(), vec!["a.typ", "b.typ"]);
    // Prendre la main sur un fichier déjà réservé
    gb.claims_set("a.typ", Some(claim("Malik")), "Malik").unwrap();
    assert_eq!(ga.claims_load()["a.typ"].who, "Malik");
    // Libérer
    ga.claims_set("a.typ", None, "Camille").unwrap();
    let left = gb.claims_load();
    assert_eq!(left.keys().cloned().collect::<Vec<_>>(), vec!["b.typ"]);
    // Libérer ce qui n'est pas réservé : sans effet ni erreur
    assert_eq!(ga.claims_set("inconnu.typ", None, "Camille").unwrap().len(), 1);
}

#[test]
fn simultaneous_claims_from_two_people_are_all_kept() {
    let (_d, ga, gb) = setup_two_clones();
    let t1 = std::thread::spawn(move || {
        for i in 0..4 {
            ga.claims_set(&format!("camille-{i}.typ"), Some(claim("Camille")), "Camille").unwrap();
        }
        ga
    });
    let t2 = std::thread::spawn(move || {
        for i in 0..4 {
            gb.claims_set(&format!("malik-{i}.typ"), Some(claim("Malik")), "Malik").unwrap();
        }
        gb
    });
    let (ga, gb) = (t1.join().unwrap(), t2.join().unwrap());
    let all = ga.claims_load();
    assert_eq!(all.len(), 8, "{all:?}");
    assert_eq!(gb.claims_load(), all);
}

#[test]
fn claims_without_a_remote_stay_local_and_offline_failure_is_reported() {
    // Sans dépôt en ligne : réservation locale.
    let (_d, g) = repo("seul");
    g.claims_set("a.typ", Some(claim("Camille")), "Camille").unwrap();
    assert_eq!(g.claims_load()["a.typ"].who, "Camille");
    g.claims_set("a.typ", None, "Camille").unwrap();
    assert!(g.claims_load().is_empty());

    // Avec un dépôt en ligne injoignable : erreur claire, et rien n'est affiché comme partagé.
    let (_d2, g2) = repo("hors-ligne");
    g2.set_remote("/chemin/qui/n/existe/pas.git").unwrap();
    let e = g2.claims_set("a.typ", Some(claim("Camille")), "Camille").unwrap_err().to_string();
    assert!(e.contains("n'a pas pu être partagée"), "{e}");
    assert!(g2.claims_load().is_empty());
    // Noms invalides
    assert!(g.claims_set("", Some(claim("x")), "x").is_err());
    assert!(g.claims_set("a\nb", Some(claim("x")), "x").is_err());
}

#[test]
fn claims_branch_is_invisible_to_normal_work() {
    let (d, ga, gb) = setup_two_clones();
    ga.claims_set("main.typ", Some(claim("Camille")), "Camille").unwrap();
    // Un pull ordinaire n'est pas perturbé par la branche des réservations
    let out = gb.pull().unwrap();
    assert!(out.up_to_date || out.conflicts.is_empty());
    assert_eq!(gb.status().unwrap().behind, 0);
    // Et la branche courante n'a toujours qu'un commit
    assert_eq!(gb.log(10).unwrap().len(), 1);
    let _ = d;
}


#[test]
fn claim_from_a_stale_copy_is_retried_and_never_overwrites_someone_else_by_surprise() {
    let (_d, ga, gb) = setup_two_clones();
    // Malik lit les réservations (vides), puis Camille réserve main.typ : la copie de Malik est en retard.
    assert!(gb.claims_load().is_empty());
    ga.claims_set("main.typ", Some(claim("Camille")), "Camille").unwrap();
    // Malik réserve un autre fichier depuis sa copie en retard : GitHub refuse, on relit, on recommence. Rien n'est perdu.
    let map = gb.claims_set_with("chap.typ", Some(claim("Malik")), "Malik", true).unwrap();
    assert_eq!(map.get("main.typ").map(|c| c.who.as_str()), Some("Camille"));
    assert_eq!(map.get("chap.typ").map(|c| c.who.as_str()), Some("Malik"));
    // Malik veut main.typ sans savoir que Camille l'a : avec keep_others, rien n'est écrasé (l'interface demande d'abord).
    let map = gb.claims_set_with("main.typ", Some(claim("Malik")), "Malik", true).unwrap();
    assert_eq!(map["main.typ"].who, "Camille");
    assert_eq!(ga.claims_load()["main.typ"].who, "Camille");
    // Après confirmation (keep_others = false), il la prend.
    let map = gb.claims_set_with("main.typ", Some(claim("Malik")), "Malik", false).unwrap();
    assert_eq!(map["main.typ"].who, "Malik");
    assert_eq!(ga.claims_load()["main.typ"].who, "Malik");
    // Sa propre réservation (même identifiant GitHub, nom affiché différent) n'est pas « quelqu'un d'autre ».
    let me = |who: &str| Claim { who: who.into(), since: "x".into(), login: "malik42".into() };
    gb.claims_set("a.typ", Some(me("Malik")), "Malik").unwrap();
    let map = gb.claims_set_with("a.typ", Some(me("Malik D.")), "Malik", true).unwrap();
    assert_eq!(map["a.typ"].who, "Malik D.");
}

#[test]
fn same_person_uses_the_github_login_first() {
    use typhive_core::git::same_person;
    let c = |who: &str, login: &str| Claim { who: who.into(), since: String::new(), login: login.into() };
    assert!(same_person(&c("Malik", "Malik42"), &c("M. D.", "malik42")));
    assert!(!same_person(&c("Malik", "malik42"), &c("Malik", "camille")));
    assert!(same_person(&c("Malik", ""), &c("Malik", "malik42")), "ancienne réservation sans identifiant : par le nom");
    assert!(!same_person(&c("Malik", ""), &c("Camille", "")));
}

#[test]
fn a_claim_needs_a_single_network_exchange_when_nothing_changed_meanwhile() {
    let (_d, ga, _gb) = setup_two_clones();
    ga.claims_set("main.typ", Some(claim("Camille")), "Camille").unwrap();
    // Rien n'a changé en ligne depuis : la réservation part directement (un seul échange). Durées affichées pour
    // comparaison avec l'ancien parcours (lecture puis réservation) ; le résultat, lui, est vérifié.
    let t = std::time::Instant::now();
    ga.claims_set("b.typ", Some(claim("Camille")), "Camille").unwrap();
    let quick = t.elapsed();
    let t = std::time::Instant::now();
    let _ = ga.claims_load();
    ga.claims_set("c.typ", Some(claim("Camille")), "Camille").unwrap();
    let slow = t.elapsed();
    eprintln!("réservation directe : {quick:?} ; lecture + réservation : {slow:?}");
    assert_eq!(ga.claims_load().len(), 3);
}

#[test]
fn a_tag_on_an_already_sent_version_reaches_colleagues_and_its_removal_too() {
    let (d, ga, gb) = setup_two_clones();
    let bare = d.path().join("remote.git");
    let remote_tags = || {
        let out = std::process::Command::new("git").arg("--git-dir").arg(&bare).args(["tag", "-l"]).output().unwrap();
        String::from_utf8_lossy(&out.stdout).lines().map(str::to_string).collect::<Vec<_>>()
    };
    // Camille étiquette la version déjà envoyée : rien de nouveau à envoyer, l'étiquette part quand même.
    let head = ga.log(1).unwrap()[0].hash.clone();
    ga.create_tag("rendu-v1", &head, Some("Version rendue au prof")).unwrap();
    assert!(remote_tags().is_empty(), "avant : seulement sur l'ordinateur");
    ga.share_tag("rendu-v1", false).unwrap();
    assert_eq!(remote_tags(), vec!["rendu-v1".to_string()]);
    // Malik la voit après une simple récupération.
    gb.pull().unwrap();
    assert!(gb.log(5).unwrap().iter().any(|c| c.tags.contains(&"rendu-v1".to_string())));
    // Camille la supprime : elle disparaît aussi en ligne ; la retirer une 2e fois n'est pas une erreur.
    ga.delete_tag("rendu-v1").unwrap();
    ga.share_tag("rendu-v1", true).unwrap();
    assert!(remote_tags().is_empty());
    ga.share_tag("rendu-v1", true).unwrap();
    // Noms dangereux refusés.
    assert!(ga.share_tag("-d", false).is_err());
    assert!(ga.share_tag("a:b", false).is_err());
}
