use typhive_core::bib::*;

const BIB: &str = r#"
@book{knuth84, author = {Donald E. Knuth and Leslie Lamport}, title = {The {TeX}book}, year = 1984}
@article{doe2020,
  title = "Un titre",
  author = "Jane Doe",
  date = {2020-05-01}
}
@comment{ignoré}
"#;

#[test]
fn parses_bibtex() {
    let e = parse_bibtex(BIB, "refs.bib");
    assert_eq!(e.len(), 2);
    assert_eq!(e[0].key, "knuth84");
    assert_eq!(e[0].title, "The TeXbook");
    assert_eq!(e[0].authors, "Donald E. Knuth; Leslie Lamport");
    assert_eq!(e[0].year, "1984");
    assert_eq!(e[1].year, "2020");
    assert_eq!(e[1].line, 3);
}

#[test]
fn parses_hayagriva() {
    let y = "harry:\n    type: Book\n    title: Harry Potter\n    author:\n      - Rowling, J. K.\n      - Autre, A.\n    date: 1997\n\nsolo:\n    type: Article\n    title: \"Court\"\n    author: Martin\n";
    let e = parse_hayagriva(y, "r.yml");
    assert_eq!(e.len(), 2);
    assert_eq!(e[0].authors, "Rowling, J. K.; Autre, A.");
    assert_eq!(e[0].year, "1997");
    assert_eq!(e[1].authors, "Martin");
}

#[test]
fn finds_missing_and_unused() {
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("refs.bib"), BIB).unwrap();
    std::fs::write(d.path().join("main.typ"), "= T <intro>\nVoir @knuth84 et @inconnu, puis @intro et #cite(<absent>).\n#bibliography(\"refs.bib\")\n").unwrap();
    let r = analyze(d.path()).unwrap();
    let miss: Vec<_> = r.missing.iter().map(|m| m.0.as_str()).collect();
    assert_eq!(miss, vec!["inconnu", "absent"]);
    assert_eq!(r.unused, vec!["doe2020"]);
    assert!(r.labels.iter().any(|l| l.0 == "intro"));
}

#[test]
fn appends_without_duplicates() {
    let d = tempfile::tempdir().unwrap();
    let k = append_bibtex(d.path(), "refs.bib", "@misc{a1, title={X}}").unwrap();
    assert_eq!(k, "a1");
    assert!(append_bibtex(d.path(), "refs.bib", "@misc{a1, title={Y}}").is_err());
    assert!(append_bibtex(d.path(), "refs.bib", "n'importe quoi").is_err());
    append_bibtex(d.path(), "refs.bib", "@misc{a2, title={Z}}").unwrap();
    assert_eq!(parse_bibtex(&std::fs::read_to_string(d.path().join("refs.bib")).unwrap(), "refs.bib").len(), 2);
}

#[test]
fn abbreviations_are_not_missing_references() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    std::fs::create_dir_all(r.join("settings")).unwrap();
    std::fs::write(r.join("settings/refs.bib"), "@book{k1, title={T}, author={A}, year={2020}}\n").unwrap();
    std::fs::write(r.join("settings/acro.typ"), "#let acronyms = (\"hei\": \"Haute école\")\n").unwrap();
    std::fs::write(r.join("main.typ"), "Voir @hei et @k1 et @vraiment-absent.\n#bibliography(\"settings/refs.bib\")\n").unwrap();
    let rep = typhive_core::bib::analyze(r).unwrap();
    assert_eq!(rep.glossary, vec!["hei"]);
    assert_eq!(rep.missing.iter().map(|m| m.0.as_str()).collect::<Vec<_>>(), vec!["vraiment-absent"]);
    assert_eq!(rep.used_bibs, vec!["settings/refs.bib"]);
}
