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
