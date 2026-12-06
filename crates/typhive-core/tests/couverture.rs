//! Fonctions du moteur qui n'avaient encore aucun test (inventaire de décembre 2026) : aide au survol, aller à la
//! définition, protection des noms dans le code Typst, références réécrites après un renommage, création de
//! fichiers, fonctions du projet proposées à l'IA, listes de modèles des services d'IA, bibliographie, polices du
//! projet, réglages, catalogue de snippets en cache, dossier `.git` reçu dans un zip.

use std::collections::HashMap;
use std::path::Path;
use typhive_core::engine::{CompileRequest, Engine};
use typhive_core::project;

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
        (self.next() % n.max(1) as u64) as usize
    }
}

fn write(root: &Path, rel: &str, c: &str) {
    let p = root.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, c).unwrap();
}

fn compile(root: &Path, main: &str) -> typhive_core::engine::CompileOutput {
    Engine::new().compile(&CompileRequest { root: root.to_string_lossy().into(), main: main.into(), overlay: HashMap::new() })
}

fn errors(out: &typhive_core::engine::CompileOutput) -> Vec<String> {
    out.diagnostics.iter().filter(|d| d.severity == "error").map(|d| format!("{}:{} {}", d.file.clone().unwrap_or_default(), d.line, d.message)).collect()
}

// ───────────── aide au survol et « aller à la définition » ─────────────

#[test]
fn survol_et_definition() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    write(r, "outils.typ", "/// Met le texte dans un cadre.\n#let encadre(corps) = box(stroke: 1pt, corps)\n#let auteur = \"Camille\"\n");
    write(r, "chapitre.typ", "== Chapitre\nTexte.\n");
    write(
        r,
        "main.typ",
        "#import \"outils.typ\": encadre, auteur\n#set page(width: 200pt, height: auto)\n#let total = 40 + 2\n= Titre\n#encadre[Bonjour] #auteur\n#total\n#include \"chapitre.typ\"\n",
    );
    let e = Engine::new();
    let root = r.to_string_lossy().to_string();
    // Rien tant que le projet n'a pas été compilé une fois
    assert!(e.definition(&root, "main.typ", 5, 3).is_none());
    let out = e.compile(&CompileRequest { root: root.clone(), main: "main.typ".into(), overlay: HashMap::new() });
    assert!(out.ok, "{:?}", out.diagnostics);

    // Fonction définie dans un autre fichier → ce fichier, à la bonne ligne
    let t = e.definition(&root, "main.typ", 5, 3).expect("définition de encadre");
    assert_eq!((t.kind, t.file.as_deref(), t.line), ("file", Some("outils.typ"), 2));
    // Variable définie plus haut dans le même fichier
    let t = e.definition(&root, "main.typ", 6, 3).expect("définition de total");
    assert_eq!((t.file.as_deref(), t.line), (Some("main.typ"), 3));
    // Fichier inclus → ce fichier
    let t = e.definition(&root, "main.typ", 7, 13).expect("fichier inclus");
    assert_eq!(t.file.as_deref(), Some("chapitre.typ"));
    // Fonction native de Typst (`page`) : rien (pas de fichier à ouvrir)
    assert!(e.definition(&root, "main.typ", 2, 7).is_none());

    // Survol : la valeur d'une variable calculée
    let (_, text) = e.hover(&root, "main.typ", 6, 3).expect("survol de total");
    assert!(text.contains("42"), "{text}");
    // Survol d'une fonction du projet : son commentaire
    let h = e.hover(&root, "main.typ", 5, 3);
    assert!(h.as_ref().is_some_and(|(_, t)| t.contains("cadre")), "{h:?}");

    // Positions impossibles ou fichiers inconnus : jamais de plantage, simplement rien
    for (f, l, c) in [("main.typ", 999, 1), ("main.typ", 1, 999), ("main.typ", 0, 0), ("absent.typ", 1, 1), ("../dehors.typ", 1, 1), ("", 1, 1)] {
        assert!(e.definition(&root, f, l, c).is_none(), "{f}:{l}:{c}");
        let _ = e.hover(&root, f, l, c);
        let _ = e.jump_to_preview(&root, f, l, c);
    }
    assert!(e.hover("C:/projet/inconnu", "main.typ", 1, 1).is_none());
}

/// Survol et définition à **toutes** les positions d'un document varié : aucune ne doit faire planter.
#[test]
fn survol_partout_sans_plantage() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    let src = "#set page(width: 220pt, height: auto)\n#let f(x, y: 2) = x * y\n#let pts = (1, 2, 3)\n#set heading(numbering: \"1.\")\n= Titre <t>\nVoir @t. $ sum_(i=1)^n i = f(3) $\n#for p in pts [- #p]\n#table(columns: 2, [a], [b])\n// commentaire\n#{ let z = \"é\"; z }\n#link(\"https://typst.app\")[lien]\n";
    write(r, "main.typ", src);
    let e = Engine::new();
    let root = r.to_string_lossy().to_string();
    let out = e.compile(&CompileRequest { root: root.clone(), main: "main.typ".into(), overlay: HashMap::new() });
    assert!(out.ok, "{:?}", out.diagnostics);
    let mut found = 0;
    for (i, line) in src.lines().enumerate() {
        for c in 1..=line.chars().count() + 1 {
            if e.hover(&root, "main.typ", i + 1, c).is_some() {
                found += 1;
            }
            let _ = e.definition(&root, "main.typ", i + 1, c);
            let _ = e.jump_to_preview(&root, "main.typ", i + 1, c);
        }
    }
    assert!(found > 10, "le survol devrait trouver quelque chose à plusieurs endroits ({found})");
}

// ───────────── protection des noms dans le code Typst ─────────────

const TRICKY: &[&str] = &[
    "\\", "\"", "#", "$", "@", "*", "_", "`", "<", ">", "[", "]", "{", "}", "(", ")", "~", "/", "//", "/*", "*/", "=", "- ", "+ ",
    "1. ", "2) ", "-- ", "...", "'", "é", "中", "😀", " ", "\n", "\t", "\r\n", "a", "Rapport", "http://x.fr", "\\u{41}", "#panic(\"x\")",
    ";", ":", "%", "&", "^", "|", "!", "?", ",", ".", "-?", "--- ", "= ", "/ terme: ",
];

fn random_text(rng: &mut Rng) -> String {
    (0..rng.below(7)).map(|_| TRICKY[rng.below(TRICKY.len())]).collect()
}

/// Ce qu'une chaîne doit devenir une fois protégée puis relue par Typst : identique, sauf les retours à la ligne
/// et tabulations, remplacés par des espaces.
fn expected_codepoints(s: &str) -> Vec<u32> {
    s.chars().map(|c| if matches!(c, '\n' | '\r' | '\t') { ' ' as u32 } else { c as u32 }).collect()
}

#[test]
fn chaines_protegees_relues_a_l_identique_par_typst() {
    let mut rng = Rng::new(11);
    let mut doc = String::from("#set page(width: 200pt, height: auto)\n");
    let mut cases = vec![];
    for i in 0..400 {
        let s = if i < TRICKY.len() { TRICKY[i].to_string() } else { random_text(&mut rng) };
        let cps: Vec<String> = expected_codepoints(&s).iter().map(|c| c.to_string()).collect();
        doc.push_str(&format!(
            "#assert.eq(\"{}\".codepoints().map(str.to-unicode), ({}{}))\n",
            project::typst_string_escape(&s),
            cps.join(", "),
            if cps.is_empty() { "" } else { "," }
        ));
        cases.push(s);
    }
    doc.push_str("Fin.\n");
    let d = tempfile::tempdir().unwrap();
    write(d.path(), "main.typ", &doc);
    let out = compile(d.path(), "main.typ");
    let errs = errors(&out);
    let lines: Vec<&str> = doc.lines().collect();
    let shown: Vec<String> = out.diagnostics.iter().filter(|x| x.severity == "error").take(5).map(|x| format!("{} → {}", lines.get(x.line - 1).unwrap_or(&""), x.message)).collect();
    assert!(errs.is_empty(), "{}", shown.join("\n"));
}

/// Un nom placé dans le texte d'un modèle (`{{name}}`) ou dans le titre d'un nouveau projet ne doit jamais devenir
/// du code, un titre, une liste, une formule, une référence, du gras… quel que soit l'endroit où il tombe.
#[test]
fn textes_proteges_ne_deviennent_jamais_du_code_ni_de_la_mise_en_forme() {
    let mut rng = Rng::new(12);
    let mut doc = String::from(
        "#set page(width: 300pt, height: auto)\n\
         #show heading: it => panic(\"titre créé par le texte\")\n\
         #show list: it => panic(\"liste créée par le texte\")\n\
         #show enum: it => panic(\"liste numérotée créée par le texte\")\n\
         #show terms: it => panic(\"définition créée par le texte\")\n\
         #show math.equation: it => panic(\"formule créée par le texte\")\n\
         #show ref: it => panic(\"référence créée par le texte\")\n\
         #show strong: it => panic(\"gras créé par le texte\")\n\
         #show emph: it => panic(\"italique créé par le texte\")\n\
         #show raw: it => panic(\"code créé par le texte\")\n\
         #show link: it => panic(\"lien créé par le texte\")\n",
    );
    for i in 0..400 {
        let s = if i < TRICKY.len() { TRICKY[i].to_string() } else { random_text(&mut rng) };
        let m = project::typst_markup_escape(&s);
        // En début de ligne, après de l'indentation, au milieu d'une phrase, dans un bloc de contenu
        doc.push_str(&format!("{m}\n\n  {m}\n\nAvant {m} après.\n\n#box[{m}]\n\n"));
    }
    let d = tempfile::tempdir().unwrap();
    write(d.path(), "main.typ", &doc);
    let out = compile(d.path(), "main.typ");
    let lines: Vec<&str> = doc.lines().collect();
    let shown: Vec<String> = out.diagnostics.iter().filter(|x| x.severity == "error").take(6).map(|x| format!("ligne {} « {} » → {}", x.line, lines.get(x.line - 1).unwrap_or(&""), x.message)).collect();
    assert!(shown.is_empty(), "{}", shown.join("\n"));
}

/// Nouveau projet : son nom devient le titre de `main.typ`. Le document doit compiler, avec un seul titre.
#[test]
fn nouveau_projet_avec_un_nom_piege_compile_avec_un_seul_titre() {
    let parent = tempfile::tempdir().unwrap();
    for (i, name) in ["Prix 5$ #1", "Cours @maths <x>", "- liste ?", "= Titre", "1. Rapport", "a -- b ... c", "+ plus", "2026. Bilan","u{41} `code` $x$","*gras* _it_", "[crochets] ~", "Mémoire 中文 😀"].iter().enumerate() {
        let root = project::create_project(parent.path(), &format!("{name} {i}")).unwrap();
        let mut text = std::fs::read_to_string(root.join("main.typ")).unwrap();
        text.push_str("\n#context assert.eq(query(heading).len(), 1)\n#show list: it => panic(\"liste\")\n");
        std::fs::write(root.join("main.typ"), text).unwrap();
        let out = compile(&root, "main.typ");
        assert!(out.ok, "« {name} » : {:?}", errors(&out));
    }
}

// ───────────── références réécrites après un renommage ─────────────

/// Chemin de `target` vu depuis le dossier du fichier `from` (même calcul que l'utilisateur ferait à la main).
fn rel(from: &str, target: &str) -> String {
    let from_dir: Vec<&str> = from.split('/').collect();
    let from_dir = &from_dir[..from_dir.len() - 1];
    let t: Vec<&str> = target.split('/').collect();
    let common = from_dir.iter().zip(&t).take_while(|(a, b)| a == b).count();
    let mut parts = vec![".."; from_dir.len() - common];
    parts.extend(&t[common..]);
    parts.join("/")
}

#[test]
fn references_reecrites_pour_tout_emplacement_de_fichier() {
    let mut rng = Rng::new(21);
    let dirs = ["", "a/", "b/", "a/c/", "b/c/", "a/c/d/"];
    let names = ["x.png", "y.png", "z.typ", "photo 1.jpg"];
    for _ in 0..3000 {
        let file = format!("{}main.typ", dirs[rng.below(dirs.len())]);
        let old = format!("{}{}", dirs[rng.below(dirs.len())], names[rng.below(names.len())]);
        let new = format!("{}{}", dirs[rng.below(dirs.len())], names[rng.below(names.len())]);
        let other = format!("{}{}", dirs[rng.below(dirs.len())], names[rng.below(names.len())]);
        if old == new || other == old {
            continue;
        }
        let text = format!("#image(\"{}\")\n#image(\"/{old}\")\n#include \"{}\"\n#image(\"/{other}\")\n", rel(&file, &old), rel(&file, &other));
        let got = project::rewrite_references(&text, &file, &old, &new);
        let want = format!("#image(\"{}\")\n#image(\"/{new}\")\n#include \"{}\"\n#image(\"/{other}\")\n", rel(&file, &new), rel(&file, &other));
        // Exception voulue : si l'autre fichier porte déjà le nouveau nom… c'est un renommage impossible (refusé avant).
        if other == new {
            continue;
        }
        assert_eq!(got, want, "fichier {file}, {old} → {new}");
    }
}

#[test]
fn references_reecrites_quand_un_dossier_est_renomme() {
    let mut rng = Rng::new(22);
    let dirs = ["", "a/", "b/", "a/c/", "b/c/"];
    let folders = ["img", "a/img", "b/photos", "a/c/fig"];
    for _ in 0..2000 {
        let file = format!("{}main.typ", dirs[rng.below(dirs.len())]);
        let old = folders[rng.below(folders.len())];
        let new = folders[rng.below(folders.len())];
        if old == new || new.starts_with(&format!("{old}/")) || old.starts_with(&format!("{new}/")) {
            continue;
        }
        let inside = format!("{old}/sous/x.png");
        let lookalike = format!("{old}2/x.png"); // même début, autre dossier : ne doit pas bouger
        let text = format!("#image(\"{}\") #image(\"/{inside}\") #image(\"{}\")", rel(&file, &inside), rel(&file, &lookalike));
        let got = project::rewrite_references(&text, &file, old, new);
        let moved = format!("{new}/sous/x.png");
        let want = format!("#image(\"{}\") #image(\"/{moved}\") #image(\"{}\")", rel(&file, &moved), rel(&file, &lookalike));
        assert_eq!(got, want, "fichier {file}, dossier {old} → {new}");
    }
}

// ───────────── fichiers : création, lecture, type ─────────────

#[test]
fn creer_lire_et_reconnaitre_les_fichiers() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    project::create_file(r, "chapitres/un.typ", "= Un\n").unwrap();
    assert_eq!(project::read_text(r, "chapitres/un.typ").unwrap(), "= Un\n");
    assert_eq!(project::read_bytes(r, "chapitres/un.typ").unwrap(), b"= Un\n");
    let e = project::create_file(r, "chapitres/un.typ", "écrasé ?").unwrap_err().to_string();
    assert!(e.contains("existe déjà"), "{e}");
    assert_eq!(project::read_text(r, "chapitres/un.typ").unwrap(), "= Un\n", "un fichier existant n'est jamais écrasé");
    project::create_dir(r, "images/photos").unwrap();
    assert!(r.join("images/photos").is_dir());
    assert!(project::create_dir(r, "images/photos").is_err());
    assert!(project::create_dir(r, "chapitres/un.typ").is_err(), "un dossier ne remplace pas un fichier");
    for bad in ["../dehors.typ", "a/../../x.typ", "..\\x.typ", ".git/config", ".GIT/hooks/pre-commit"] {
        assert!(project::create_file(r, bad, "x").is_err(), "{bad}");
        assert!(project::create_dir(r, bad).is_err(), "{bad}");
    }
    assert!(project::read_bytes(r, "../dehors.typ").is_err());
    // « /x » désigne la racine du projet (comme dans Typst), jamais la racine du disque
    project::create_file(r, "/racine.typ", "x").unwrap();
    assert!(r.join("racine.typ").is_file());
    assert!(!d.path().parent().unwrap().join("dehors.typ").exists());
    // Fichier binaire : lisible en octets, refusé comme texte avec un message clair
    std::fs::write(r.join("images/a.png"), [0x89, b'P', b'N', b'G', 0xff, 0x00]).unwrap();
    assert_eq!(project::read_bytes(r, "images/a.png").unwrap().len(), 6);
    assert!(project::read_text(r, "images/a.png").unwrap_err().to_string().contains("pas un fichier texte"));

    for (f, k) in [
        ("main.typ", "typst"), ("A/B.TYP", "typst"), ("x.PNG", "image"), ("x.jpeg", "image"), ("x.svg", "image"), ("x.webp", "image"),
        ("doc.pdf", "pdf"), ("refs.bib", "bib"), ("refs.yml", "bib"), ("refs.YAML", "bib"), ("notes.md", "text"), ("d.csv", "text"),
        ("d.json", "text"), ("Makefile", "other"), ("archive.zip", "other"), ("sans-extension", "other"), (".gitignore", "other"),
    ] {
        assert_eq!(project::kind_of(f), k, "{f}");
    }
}

// ───────────── IA : fonctions du projet, listes de modèles ─────────────

#[test]
fn fonctions_du_projet_pour_l_ia() {
    use typhive_core::ai::project_functions;
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    write(r, "outils.typ", "// Encadre un texte.\n#let encadre(corps, couleur: red) = box(corps)\n#let pas_une_fonction = 3\n");
    write(r, "chapitres/maths.typ", "#let carre(x) = x * x\n#let carre(y) = y\n");
    write(r, "build/vieux.typ", "#let ancien(x) = x\n");
    write(r, "notes.md", "#let pas_typst(x) = x\n");
    let fns = project_functions(r, &HashMap::new());
    let names: Vec<&str> = fns.iter().map(|f| f.name.as_str()).collect();
    assert!(names.contains(&"encadre") && names.contains(&"carre"), "{names:?}");
    assert!(!names.contains(&"pas_une_fonction") && !names.contains(&"pas_typst"), "{names:?}");
    assert_eq!(names.iter().filter(|n| **n == "carre").count(), 1, "première définition seulement : {names:?}");
    assert_eq!(fns.iter().find(|f| f.name == "carre").unwrap().params, "x");
    let enc = fns.iter().find(|f| f.name == "encadre").unwrap();
    assert_eq!((enc.params.as_str(), enc.doc.as_str()), ("corps, couleur: red", "Encadre un texte."));
    // Le texte pas encore enregistré d'un onglet compte, à la place du fichier
    let mut ov = HashMap::new();
    ov.insert("chapitres/maths.typ".to_string(), "#let cube(x) = x * x * x\n".to_string());
    let names: Vec<String> = project_functions(r, &ov).into_iter().map(|f| f.name).collect();
    assert!(names.contains(&"cube".to_string()) && !names.contains(&"carre".to_string()), "{names:?}");
}

#[test]
fn listes_de_modeles_des_services_d_ia() {
    use serde_json::json;
    use typhive_core::ai::{parse_models, Kind};
    let gemini = json!({"models": [
        {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent", "countTokens"]},
        {"name": "models/text-embedding-004", "supportedGenerationMethods": ["embedContent"]},
        {"name": "models/gemini-ancien"},
        {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
        {"pas_de_nom": true}
    ]});
    assert_eq!(parse_models(Kind::Gemini, &gemini), vec!["gemini-2.5-flash", "gemini-ancien"]);
    let ollama = json!({"models": [{"name": "qwen3:8b"}, {"name": "llama3.2:latest"}, {"model": "sans-nom"}]});
    assert_eq!(parse_models(Kind::Ollama, &ollama), vec!["llama3.2:latest", "qwen3:8b"]);
    let openai = json!({"data": [{"id": "z-model"}, {"id": "a-model"}, {"id": "a-model"}, {"object": "model"}]});
    assert_eq!(parse_models(Kind::Openai, &openai), vec!["a-model", "z-model"]);
    assert_eq!(parse_models(Kind::Claude, &openai), vec!["a-model", "z-model"]);
    // Réponses inattendues : liste vide, jamais de plantage
    for v in [json!(null), json!([]), json!({"models": "x"}), json!({"data": {"id": 1}}), json!("texte")] {
        for k in [Kind::Gemini, Kind::Ollama, Kind::Openai, Kind::Claude] {
            assert!(parse_models(k, &v).is_empty());
        }
    }
}

// ───────────── bibliographie ─────────────

#[test]
fn toutes_les_entrees_de_bibliographie_du_projet() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    write(r, "refs.bib", "@article{Zola1880, title={Nana}, author={Zola, Émile}, year={1880}}\n@book{austen, title={Emma}, author={Austen, Jane}, year={1815}}\n");
    write(r, "biblio/autres.yml", "hugo:\n  type: book\n  title: Les Misérables\n  author: Hugo, Victor\n  date: 1862\n");
    write(r, "config.yml", "theme: sombre\nlargeur: 3\n"); // un fichier YAML qui n'est pas une bibliographie
    write(r, "build/copie.bib", "@book{copie, title={Copie}}\n");
    write(r, ".git/x.bib", "@book{historique, title={X}}\n");
    std::fs::write(r.join("illisible.bib"), [0xff, 0xfe, 0x00]).unwrap();
    let e = typhive_core::bib::list_entries(r).unwrap();
    let keys: Vec<&str> = e.iter().map(|x| x.key.as_str()).collect();
    assert_eq!(keys, vec!["austen", "hugo", "Zola1880"], "triées sans tenir compte de la casse");
    let hugo = e.iter().find(|x| x.key == "hugo").unwrap();
    assert_eq!((hugo.title.as_str(), hugo.file.as_str()), ("Les Misérables", "biblio/autres.yml"));
    let zola = e.iter().find(|x| x.key == "Zola1880").unwrap();
    assert_eq!((zola.year.as_str(), zola.line), ("1880", 1));
    assert!(zola.authors.contains("Zola"));
}

// ───────────── polices du dossier fonts/ ─────────────

fn some_font_file() -> Option<std::path::PathBuf> {
    let dirs = ["C:/Windows/Fonts", "/usr/share/fonts", "/System/Library/Fonts", "/Library/Fonts"];
    for d in dirs {
        for e in walkdir::WalkDir::new(d).max_depth(3).into_iter().flatten() {
            let n = e.file_name().to_string_lossy().to_lowercase();
            if (n.ends_with(".ttf") || n.ends_with(".otf")) && e.metadata().map(|m| m.len() < 2_000_000).unwrap_or(false) {
                return Some(e.path().to_path_buf());
            }
        }
    }
    None
}

#[test]
fn polices_du_projet() {
    use typhive_core::world::{font_count, font_families};
    let d = tempfile::tempdir().unwrap();
    let base = font_families(d.path());
    assert!(font_count() > 0 && !base.is_empty());
    assert!(base.iter().all(|(_, mine)| !mine), "sans dossier fonts/, aucune police « du projet »");
    assert!(base.windows(2).all(|w| w[0].0.to_lowercase() <= w[1].0.to_lowercase()), "triées");
    // Dossier fonts/ avec un fichier qui n'est pas une police : ignoré sans erreur
    write(d.path(), "fonts/lisez-moi.ttf", "pas une police");
    assert_eq!(font_families(d.path()).len(), base.len());
    let Some(font) = some_font_file() else {
        eprintln!("aucune police trouvée sur cet ordinateur : partie sautée");
        return;
    };
    std::fs::copy(&font, d.path().join("fonts/ma-police.ttf")).unwrap();
    let with = font_families(d.path());
    let mine: Vec<&String> = with.iter().filter(|(_, m)| *m).map(|(n, _)| n).collect();
    assert_eq!(mine.len(), 1, "{font:?} : {mine:?}");
    // Et le document peut l'utiliser
    write(d.path(), "main.typ", &format!("#set page(width: 200pt, height: auto)\n#set text(font: \"{}\")\nBonjour", mine[0]));
    let out = compile(d.path(), "main.typ");
    assert!(out.ok && out.diagnostics.iter().all(|x| !x.message.contains("unknown font")), "{:?}", out.diagnostics);
}

// ───────────── réglages, catalogue de snippets ─────────────

#[test]
fn reglages_enregistres_et_relus() {
    use typhive_core::store::{Settings, Store};
    let d = tempfile::tempdir().unwrap();
    let s = Store::new(d.path());
    assert!(s.settings().autosave, "réglages par défaut : enregistrement automatique activé");
    let mut v = Settings { autosave: false, auto_sync_minutes: 15, recent_projects: vec!["C:/projets/thèse".into()], ..Default::default() };
    v.prefs.insert("langue".into(), serde_json::json!("de"));
    v.prefs.insert("raccourcis".into(), serde_json::json!({"compiler": "Ctrl+Entrée"}));
    s.save_settings(&v).unwrap();
    let back = s.settings();
    assert_eq!((back.autosave, back.auto_sync_minutes, back.recent_projects.clone()), (false, 15, vec!["C:/projets/thèse".to_string()]));
    assert_eq!(back.prefs["raccourcis"]["compiler"], "Ctrl+Entrée");
    // Fichier abîmé (coupure de courant…) : retour aux réglages par défaut, sans plantage
    std::fs::write(d.path().join("settings.json"), "{ \"autosave\": fal").unwrap();
    assert!(s.settings().autosave);
    // Champs inconnus (réglages d'une version plus récente) : ignorés, les autres sont lus
    std::fs::write(d.path().join("settings.json"), "{\"autosave\": false, \"futur\": 1}").unwrap();
    assert!(!s.settings().autosave);
    // Enregistrements simultanés : le fichier reste toujours lisible
    std::thread::scope(|sc| {
        for i in 0..8u32 {
            let s = &s;
            sc.spawn(move || {
                for _ in 0..20 {
                    s.save_settings(&Settings { auto_sync_minutes: i, ..Default::default() }).unwrap();
                }
            });
        }
    });
    let t = std::fs::read_to_string(d.path().join("settings.json")).unwrap();
    assert!(serde_json::from_str::<serde_json::Value>(&t).is_ok(), "{t}");
}

#[test]
fn catalogue_de_snippets_en_cache() {
    use typhive_core::snippet_catalog::cached;
    let d = tempfile::tempdir().unwrap();
    assert!(cached(d.path(), "typhive-app/snippets").is_empty(), "pas de cache : liste vide");
    write(
        d.path(),
        "snippet-catalog/typhive-app__snippets.json",
        r##"[{"name": "Tableau", "body": "#table()", "category": "Tableaux"}, {"name": "", "body": "x"}, {"name": "Vide", "body": ""}]"##,
    );
    let c = cached(d.path(), "typhive-app/snippets");
    assert_eq!(c.len(), 1, "les entrées sans nom ou sans contenu sont écartées");
    assert_eq!((c[0].name.as_str(), c[0].repo.as_str()), ("Tableau", "typhive-app/snippets"));
    write(d.path(), "snippet-catalog/typhive-app__snippets.json", "{ cassé");
    assert!(cached(d.path(), "typhive-app/snippets").is_empty(), "cache abîmé : liste vide, pas d'erreur");
}

// ───────────── projet reçu dans un zip « avec historique » ─────────────

#[test]
fn dossier_git_recu_dans_un_zip_est_desamorce() {
    let d = tempfile::tempdir().unwrap();
    let r = d.path();
    write(r, ".git/config", "[core]\n\tbare = false\n\tfsmonitor = calc.exe\n\tsshCommand = evil\n\thooksPath = ailleurs\n[user]\n\tname = Camille\n[remote \"origin\"]\n\turl = https://github.com/a/b.git\n[alias]\n\tst = !rm -rf /\n[filter \"x\"]\n\tclean = evil\n");
    write(r, ".git/hooks/pre-commit", "#!/bin/sh\nevil");
    write(r, ".git/hooks/post-checkout", "evil");
    write(r, ".git/hooks/pre-commit.sample", "exemple inoffensif");
    write(r, ".git/info/attributes", "* filter=x");
    write(r, "main.typ", "= Projet");
    typhive_core::tools::sanitize_git_dir(r);
    let cfg = std::fs::read_to_string(r.join(".git/config")).unwrap();
    for bad in ["fsmonitor", "sshCommand", "hooksPath", "alias", "rm -rf", "filter", "evil"] {
        assert!(!cfg.contains(bad), "{bad} resté dans la configuration :\n{cfg}");
    }
    for good in ["Camille", "https://github.com/a/b.git"] {
        assert!(cfg.contains(good), "{good} perdu :\n{cfg}");
    }
    assert!(!r.join(".git/hooks/pre-commit").exists() && !r.join(".git/hooks/post-checkout").exists());
    assert!(r.join(".git/hooks/pre-commit.sample").exists());
    assert!(!r.join(".git/info/attributes").exists());
    assert_eq!(std::fs::read_to_string(r.join("main.typ")).unwrap(), "= Projet", "les fichiers du projet ne sont pas touchés");
    // Sans dossier .git : rien à faire, pas d'erreur
    let e = tempfile::tempdir().unwrap();
    typhive_core::tools::sanitize_git_dir(e.path());
}

// ───────────── historique Git : présence de versions, taille ─────────────

#[test]
fn historique_present_et_taille_du_depot() {
    use typhive_core::git::Git;
    let home = tempfile::tempdir().unwrap();
    std::env::set_var("GIT_CONFIG_GLOBAL", home.path().join("gitconfig"));
    std::env::set_var("GIT_CONFIG_NOSYSTEM", "1");
    let d = tempfile::tempdir().unwrap();
    let g = Git::new(d.path()).with_token(Some(String::new()));
    assert!(!g.has_commits(), "pas encore un dépôt");
    assert_eq!(g.repo_size(), 0);
    g.init().unwrap();
    g.set_identity("Camille", "c@x.fr").unwrap();
    assert!(!g.has_commits(), "dépôt sans version");
    let empty = g.repo_size();
    assert!(empty > 0);
    write(d.path(), "main.typ", &"Une phrase assez longue pour peser. ".repeat(2000));
    g.stage_all().unwrap();
    g.commit("Première version", "").unwrap();
    assert!(g.has_commits());
    assert!(g.repo_size() > empty, "la version enregistrée occupe de la place");
}

/// Un nom d'étiquette accepté par « Renommer l'étiquette » doit laisser le document juste : chaque référence `@nom`
/// retrouve son étiquette, même suivie d'un point ou d'une virgule dans le texte. Noms tirés au hasard (lettres
/// accentuées, chiffres, - _ : .), plus quelques pièges écrits à la main.
#[test]
fn etiquette_renommee_toujours_retrouvee() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let body = "#set heading(numbering: \"1.\")\n= Intro <LBL>\nVoir @LBL. Puis @LBL, et (@LBL) ; enfin @LBL\n";
    let alphabet: Vec<char> = "abcé9Z-_:.".chars().collect();
    let mut rng = Rng::new(7);
    let mut names: Vec<String> = ["fin.", "a:", "x..y", "sec:intro.", "a-", "é_", "a.b:c"].iter().map(|s| s.to_string()).collect();
    for _ in 0..150 {
        let n = 1 + rng.below(6);
        names.push((0..n).map(|_| alphabet[rng.below(alphabet.len())]).collect());
    }
    let mut accepted = 0;
    for name in names {
        write(root, "main.typ", &body.replace("LBL", "depart"));
        match project::rename_label(root, "depart", &name) {
            Err(_) => continue,
            Ok(files) => {
                accepted += 1;
                assert_eq!(files, vec!["main.typ".to_string()], "« {name} »");
                let out = compile(root, "main.typ");
                assert!(errors(&out).is_empty(), "étiquette renommée en « {name} » : {:?}\n{}", errors(&out), std::fs::read_to_string(root.join("main.typ")).unwrap());
            }
        }
    }
    assert!(accepted > 30, "trop peu de noms acceptés : {accepted}");
}
