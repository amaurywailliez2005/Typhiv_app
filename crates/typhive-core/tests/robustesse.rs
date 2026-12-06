//! Robustesse de la compilation et des outils de l'éditeur pendant la frappe : on part de chaque modèle inclus et on
//! le « tape » de travers des centaines de fois (morceaux de code coupés, crochets non fermés, guillemets, formules,
//! fichiers absents, boucles infinies…), comme quelqu'un qui écrit et dont le document est recompilé à chaque touche.
//!
//! Ce qui doit toujours être vrai : aucune erreur interne de Typst (plantage rattrapé), une réponse en temps
//! raisonnable, des erreurs placées dans un fichier et à une ligne qui existent, l'aperçu dessinable quand ça compile,
//! et le survol / « aller à la définition » / le lien code → aperçu qui ne plantent jamais, même sur du code cassé.
//!
//! Version longue : `cargo test -p typhive-core --test robustesse -- --ignored`.

use std::collections::HashMap;
use std::time::{Duration, Instant};
use typhive_core::engine::{CompileRequest, Engine};
use typhive_core::templates;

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

const PIECES: &[&str] = &[
    "#", "#let ", "#set ", "#show ", "#import \"", "#include \"absent.typ\"", "#image(\"absent.png\")", "#image(\"\")", "[", "]", "(", ")", "{", "}",
    "$", "$ x^2 $", "\"", "\\", "@", "@inconnu", "<", ">", "<etiquette>", "=", "== ", "- ", "+ ", "/ ", "*", "_", "`", "```", "//", "/*", "*/",
    "\n", "\n\n", "  ", "é", "中文", "😀", "\u{200b}", "\u{feff}", "#pagebreak()", "#v(1fr)", "#h(-5cm)", "#box(width: -1pt)[x]",
    "#table(columns: 0)", "#table(columns: 3, [a])", "#figure(", "caption: [", "#lorem(30)", "#text(size: 0pt)[x]", "#text(size: 1000pt)[x]",
    "#let f(n) = f(n)\n#f(1)", "#while true {}", "#for i in range(5) [#i]", "#context counter(page).get()", "#datetime.today()",
    "#bibliography(\"absent.bib\")", "#cite(<x>)", "#footnote[note]", "#place(top)[x]", "#columns(3)[", "#align(center)[",
    "#set page(width: 1pt)", "#set page(height: auto)", "#set text(lang: \"zz\")", "#set heading(numbering: \"(i)\")", "#outline()",
    "#math.mat((1, 2), (3, 4))", "$ sum_(i=0)^oo $", "#calc.pow(10, 400)", "#str(1/0)", "#(1/3)", "#array.range(3).map(x => x)",
];

fn mutate(rng: &mut Rng, text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let at = rng.below(chars.len() + 1);
    let mut out: String;
    match rng.below(10) {
        // Supprimer un morceau (comme une sélection effacée)
        0..=2 if !chars.is_empty() => {
            let len = 1 + rng.below(40.min(chars.len()));
            let end = (at + len).min(chars.len());
            out = chars[..at.min(end)].iter().collect();
            out.extend(&chars[end..]);
        }
        // Coller un morceau d'ailleurs dans le document
        3 if chars.len() > 10 => {
            let from = rng.below(chars.len() - 5);
            let piece: String = chars[from..(from + 1 + rng.below(60)).min(chars.len())].iter().collect();
            out = chars[..at].iter().collect();
            out.push_str(&piece);
            out.extend(&chars[at..]);
        }
        _ => {
            out = chars[..at].iter().collect();
            out.push_str(PIECES[rng.below(PIECES.len())]);
            out.extend(&chars[at..]);
        }
    }
    out
}

fn line_count(text: &str) -> usize {
    text.split('\n').count()
}

fn fuzz(seed: u64, edits: usize) {
    let data = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let engine = Engine::new();
    let mut rng = Rng::new(seed);
    let all: Vec<_> = templates::list(data.path(), &[]).into_iter().filter(|t| t.id.starts_with("bundled:")).collect();
    let (mut compiled_ok, mut with_errors, mut slowest) = (0, 0, Duration::ZERO);
    for t in &all {
        let root = templates::instantiate(data.path(), &t.id, out.path(), &format!("Essai {}", t.name)).unwrap();
        let root_s = root.to_string_lossy().to_string();
        let mut text = std::fs::read_to_string(root.join("main.typ")).unwrap();
        // Dernière version qui compilait : souvent, on corrige sa faute (retour à cette version) avant de continuer.
        let mut good = text.clone();
        for i in 0..edits {
            text = mutate(&mut rng, &text);
            if text.len() > 200_000 {
                text.truncate(text.char_indices().nth(100_000).map(|(i, _)| i).unwrap_or(text.len()));
            }
            let mut overlay = HashMap::new();
            overlay.insert("main.typ".to_string(), text.clone());
            let t0 = Instant::now();
            let res = engine.compile(&CompileRequest { root: root_s.clone(), main: "main.typ".into(), overlay });
            let took = t0.elapsed();
            slowest = slowest.max(took);
            assert!(took < Duration::from_secs(30), "{} modification {i} : compilation trop longue ({took:?})", t.id);
            for d in &res.diagnostics {
                assert!(!d.message.contains("erreur interne"), "{} modification {i} : plantage de Typst : {}\n---\n{text}", t.id, d.message);
                if d.file.as_deref() == Some("main.typ") {
                    assert!(d.line >= 1 && d.line <= line_count(&text) + 1, "{} : ligne d'erreur impossible {} : {}", t.id, d.line, d.message);
                    assert!(d.end_line >= d.line, "{} : fin d'erreur avant son début", t.id);
                }
            }
            if res.ok {
                good = text.clone();
                compiled_ok += 1;
                if let Some(p) = res.pages.first() {
                    let h = u64::from_str_radix(&p.hash, 16).unwrap();
                    assert!(engine.render_page(&root_s, 0, h, 300).is_some(), "{} : aperçu impossible à dessiner", t.id);
                    let _ = engine.jump_from_click(&root_s, 1, rng.below(600) as f64, rng.below(800) as f64);
                }
            } else {
                with_errors += 1;
                if rng.below(10) < 6 {
                    text = good.clone();
                }
            }
            // Outils de l'éditeur à des positions au hasard (y compris hors du texte)
            for _ in 0..3 {
                let line = 1 + rng.below(line_count(&text) + 2);
                let col = 1 + rng.below(80);
                let _ = engine.hover(&root_s, "main.typ", line, col);
                let _ = engine.definition(&root_s, "main.typ", line, col);
                let _ = engine.jump_to_preview(&root_s, "main.typ", line, col);
            }
            let _ = engine.search_preview(&root_s, PIECES[rng.below(PIECES.len())], rng.below(2) == 0);
        }
    }
    eprintln!("graine {seed} : {compiled_ok} compilations réussies, {with_errors} avec erreurs, la plus lente {slowest:?}");
    assert!(compiled_ok > 0 && with_errors > 0, "le test doit passer par les deux cas");
}

#[test]
fn modeles_tapes_de_travers() {
    fuzz(1, 30);
}

#[test]
#[ignore]
fn modeles_tapes_de_travers_longtemps() {
    for seed in 2..6 {
        fuzz(seed, 250);
    }
}

/// Chaque modèle inclus, créé avec un nom piégé, compile sans erreur et affiche ce nom.
#[test]
fn modeles_avec_des_noms_pieges() {
    let data = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let engine = Engine::new();
    let names = ["Prix 5$ #1 @maths", "- Projet", "= Titre", "1. Rapport", "+ Plus", "Mémoire <final> [v2]", "Jean-Pierre & Zoé", "a*b*c _x_", "中文 😀", "Rapport \"cité\""];
    for t in templates::list(data.path(), &[]).into_iter().filter(|t| t.id.starts_with("bundled:")) {
        for (i, name) in names.iter().enumerate() {
            let parent = out.path().join(t.id.replace(':', "-"));
            std::fs::create_dir_all(&parent).unwrap();
            let root = templates::instantiate(data.path(), &t.id, &parent, &format!("{name} Zq{i}")).unwrap();
            let main = std::fs::read_to_string(root.join("main.typ")).unwrap();
            let res = engine.compile(&CompileRequest { root: root.to_string_lossy().into(), main: "main.typ".into(), overlay: HashMap::new() });
            assert!(res.ok, "{} avec le nom « {name} » ne compile pas : {:?}\n{main}", t.id, res.diagnostics);
            assert!(res.diagnostics.is_empty(), "{} avec « {name} » : {:?}", t.id, res.diagnostics);
            // Le mot le plus long du nom se retrouve dans le document (sauf si le modèle ne l'affiche pas)
            let shown = main.lines().any(|l| !l.trim_start().starts_with("//") && !l.contains("document(title") && l.contains(&format!("Zq{i}")));
            if !shown {
                continue;
            }
            let word = name.split(|c: char| !c.is_alphanumeric()).max_by_key(|w| w.chars().count()).unwrap();
            let root_s = root.to_string_lossy().to_string();
            assert!(!engine.search_preview(&root_s, word, true).is_empty(), "{} : « {word} » (du nom « {name} ») absent du document", t.id);
        }
    }
}
