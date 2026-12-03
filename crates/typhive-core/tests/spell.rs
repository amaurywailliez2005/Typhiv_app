use typhive_core::spell::zones;

fn words(text: &str) -> Vec<String> {
    let u: Vec<u16> = text.encode_utf16().collect();
    zones(text).ranges.iter().map(|r| String::from_utf16(&u[r.from..r.to]).unwrap()).collect()
}

#[test]
fn only_real_text() {
    let src = "#set text(lang: \"fr\")\n= Titre éléphant\nUn paragraphe *gras* avec #strong[contenu] et `code brut` et $x^2$.\n#let truc = \"chaîne\"\n// commentaire ignoré\n#figure(image(\"a.png\"), caption: [légende ici])\nVoir @cible <cible>\n";
    let joined = words(src).join(" ");
    assert!(joined.contains("Titre éléphant"), "{joined}");
    assert!(joined.contains("paragraphe"));
    assert!(joined.contains("contenu"));
    assert!(joined.contains("légende ici"), "{joined}");
    for bad in ["brut", "chaîne", "commentaire", "cible", "truc", "a.png", "x^2"] {
        assert!(!joined.contains(bad), "« {bad} » ne devrait pas être vérifié : {joined}");
    }
}

#[test]
fn offsets_are_utf16() {
    let src = "😀 mot";
    let z = zones(src);
    let last = z.ranges.last().unwrap();
    assert_eq!((last.from, last.to), (0, 6)); // un seul morceau de texte ; l'émoji vaut 2 unités UTF-16
}

#[test]
fn language_markers() {
    let z = zones("#set text(lang: \"de\")\nHallo\n#set text(lang: \"EN\", size: 11pt)\nHello");
    assert_eq!(z.langs.len(), 2);
    assert_eq!(z.langs[0].lang, "de");
    assert_eq!(z.langs[1].lang, "en");
    assert!(z.langs[1].at > z.langs[0].at);
}
