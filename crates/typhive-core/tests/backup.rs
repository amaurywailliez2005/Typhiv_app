use typhive_core::backup::*;

#[test]
fn backs_up_only_changes_and_restores() {
    let data = tempfile::tempdir().unwrap();
    let proj = tempfile::tempdir().unwrap();
    let r = proj.path();
    std::fs::write(r.join("main.typ"), "v1").unwrap();
    assert!(create(data.path(), r).unwrap().is_some());
    assert!(create(data.path(), r).unwrap().is_none(), "rien n'a changé");
    std::fs::write(r.join("main.typ"), "version deux plus longue").unwrap();
    std::fs::write(r.join("extra.typ"), "x").unwrap();
    assert!(create(data.path(), r).unwrap().is_some());
    let l = list(data.path(), r);
    assert_eq!(l.len(), 2);
    let oldest = l.last().unwrap().id.clone();
    restore(data.path(), r, &oldest).unwrap();
    assert_eq!(std::fs::read_to_string(r.join("main.typ")).unwrap(), "v1");
    assert!(!r.join("extra.typ").exists());
    assert!(list(data.path(), r).len() >= 3, "l'état d'avant restauration est gardé");
    assert!(restore(data.path(), r, "../x").is_err());
}

/// Liste pleine (20 sauvegardes) : restaurer la plus ancienne marche, même si la sauvegarde de l'état actuel, faite
/// juste avant, la retire de la liste ; et l'état d'avant la restauration est bien gardé.
#[test]
fn restaurer_la_plus_ancienne_quand_la_liste_est_pleine() {
    let data = tempfile::tempdir().unwrap();
    let proj = tempfile::tempdir().unwrap();
    let r = proj.path();
    for i in 0..KEEP {
        std::fs::write(r.join("main.typ"), format!("état numéro {i} {}", "x".repeat(i))).unwrap();
        assert!(create(data.path(), r).unwrap().is_some());
    }
    let l = list(data.path(), r);
    assert_eq!(l.len(), KEEP);
    let oldest = l.last().unwrap().id.clone();
    std::fs::write(r.join("main.typ"), "travail du jour").unwrap();
    restore(data.path(), r, &oldest).unwrap();
    assert_eq!(std::fs::read_to_string(r.join("main.typ")).unwrap(), "état numéro 0 ");
    let after = list(data.path(), r);
    assert_eq!(after.len(), KEEP);
    // La sauvegarde la plus récente est l'état d'avant la restauration : on peut revenir en arrière
    restore(data.path(), r, &after[0].id).unwrap();
    assert_eq!(std::fs::read_to_string(r.join("main.typ")).unwrap(), "travail du jour");
}
