//! Grande simulation du gestionnaire de fichiers : on crée, renomme, déplace, supprime des fichiers et des
//! dossiers au hasard (graine fixe), comme le ferait quelqu'un pendant des semaines, avec des noms piégés
//! (espaces, accents, emoji, casse). On passe par les mêmes fonctions que l'application.
//!
//! Ce qui doit toujours être vrai, après chaque geste :
//! - le document compile, sans erreur, avec le bon fichier principal (même après avoir renommé `main.typ`) ;
//! - aucune référence cassée (`#include`, `#image`, chemins relatifs ou depuis la racine « /… ») ;
//! - rien n'est créé hors du projet.
//!
//! Et aussi : chaque sauvegarde automatique, restaurée plus tard, redonne **exactement** les fichiers de son
//! moment ; un projet exporté en zip puis réimporté est identique et compile.
//!
//! Version longue (à la main) : `cargo test -p typhive-core --test simulation_fichiers -- --ignored`.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use typhive_core::engine::{CompileRequest, Engine};
use typhive_core::{backup, project, tools};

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
    fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }
}

/// Fichiers du projet tels qu'une sauvegarde doit les rendre (sans `.git`, `build`, `.typhive`…).
fn snapshot(root: &Path) -> BTreeMap<String, Vec<u8>> {
    let skip = [".git", "build", ".typhive", "node_modules", "images-reduites"];
    let mut out = BTreeMap::new();
    for e in walkdir::WalkDir::new(root).min_depth(1).into_iter().filter_entry(|e| !(e.depth() == 1 && skip.contains(&e.file_name().to_string_lossy().as_ref()))) {
        let e = e.unwrap();
        let rel = e.path().strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
        if e.file_type().is_file() {
            out.insert(rel, std::fs::read(e.path()).unwrap());
        }
    }
    out
}

fn png(seed: u32) -> Vec<u8> {
    let img = image::RgbImage::from_fn(3, 2, |x, y| image::Rgb([(seed % 251) as u8, x as u8 * 40, y as u8 * 90]));
    let mut out = std::io::Cursor::new(vec![]);
    img.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

/// Chemin de `target` vu depuis le fichier `from` (tous deux relatifs à la racine).
fn rel(from: &str, target: &str) -> String {
    let from_dir: Vec<&str> = from.split('/').collect();
    let from_dir = &from_dir[..from_dir.len() - 1];
    let t: Vec<&str> = target.split('/').collect();
    let common = from_dir.iter().zip(&t).take_while(|(a, b)| a == b).count();
    let mut parts = vec![".."; from_dir.len() - common];
    parts.extend(&t[common..]);
    parts.join("/")
}

const NAMES: &[&str] = &["chapitre", "Annexe B", "résumé", "été 2026", "Ölmühle", "notes_v2", "fig-1", "Données (brutes)", "日本", "café☕", "plan & idées", "x"];
const DIRS: &[&str] = &["", "chapitres", "chapitres/partie 1", "images", "Figures", "annexes/détails", "à trier"];

struct Sim {
    rng: Rng,
    root: std::path::PathBuf,
    engine: Engine,
    /// Fichier principal attendu (il doit suivre ses renommages)
    main: String,
    serial: usize,
    stats: BTreeMap<&'static str, usize>,
}

impl Sim {
    fn files(&self, ext: &str) -> Vec<String> {
        snapshot(&self.root).into_keys().filter(|f| f.to_lowercase().ends_with(ext)).collect()
    }

    fn dirs(&self) -> Vec<String> {
        project::list_tree(&self.root).unwrap().into_iter().filter(|e| e.is_dir).map(|e| e.path).collect()
    }

    fn fresh_name(&mut self, ext: &str) -> String {
        self.serial += 1;
        let dir = DIRS[self.rng.below(DIRS.len())];
        let name = NAMES[self.rng.below(NAMES.len())];
        let file = format!("{name} {}{ext}", self.serial);
        if dir.is_empty() { file } else { format!("{dir}/{file}") }
    }

    /// Une référence vers `target` depuis le fichier `from`, sous une des formes qu'on écrit à la main.
    fn reference(&mut self, from: &str, target: &str) -> String {
        match self.rng.below(3) {
            0 => format!("/{target}"),
            1 if !rel(from, target).starts_with("..") => format!("./{}", rel(from, target)),
            _ => rel(from, target),
        }
    }

    fn append(&mut self, file: &str, line: &str) {
        let mut text = project::read_text(&self.root, file).unwrap();
        if !text.ends_with('\n') {
            text.push('\n');
        }
        text.push_str(line);
        text.push('\n');
        project::write_text(&self.root, file, &text).unwrap();
    }

    fn count(&mut self, what: &'static str) {
        *self.stats.entry(what).or_default() += 1;
    }

    fn step(&mut self) {
        let typs = self.files(".typ");
        let imgs = self.files(".png");
        match self.rng.below(100) {
            // Nouveau chapitre, inclus depuis un fichier existant, avec une image
            0..=17 => {
                let new = self.fresh_name(".typ");
                let mut body = format!("== Partie {}\nTexte de la partie.\n", self.serial);
                if !imgs.is_empty() {
                    let img = imgs[self.rng.below(imgs.len())].clone();
                    body.push_str(&format!("#image(\"{}\", width: 1cm)\n", self.reference(&new, &img)));
                }
                eprintln!("créer {new} :
{body}");
                project::create_file(&self.root, &new, &body).unwrap();
                let host = typs[self.rng.below(typs.len())].clone();
                let r = self.reference(&host, &new);
                eprintln!("inclure {r} depuis {host}");
                self.append(&host, &format!("#include \"{r}\""));
                self.count("chapitre créé");
            }
            // Nouvelle image, utilisée dans un fichier existant
            18..=32 => {
                let new = self.fresh_name(".png");
                let p = project::resolve(&self.root, &new).unwrap();
                std::fs::create_dir_all(p.parent().unwrap()).unwrap();
                std::fs::write(p, png(self.serial as u32)).unwrap();
                let host = typs[self.rng.below(typs.len())].clone();
                let r = self.reference(&host, &new);
                self.append(&host, &format!("#image(\"{r}\", width: 1cm)"));
                self.count("image ajoutée");
            }
            // Renommer ou déplacer un fichier (y compris le fichier principal)
            33..=62 => {
                let all: Vec<String> = typs.iter().chain(imgs.iter()).cloned().collect();
                let old = all[self.rng.below(all.len())].clone();
                let ext = if old.to_lowercase().ends_with(".typ") { ".typ" } else { ".png" };
                let new = self.fresh_name(ext);
                eprintln!("renommer {old} → {new}");
                project::rename(&self.root, &old, &new).unwrap_or_else(|e| panic!("{old} → {new} : {e}"));
                if old == self.main {
                    self.main = new.clone();
                    self.count("fichier principal renommé");
                }
                self.count("fichier renommé");
            }
            // Renommer ou déplacer un dossier
            63..=77 => {
                let dirs = self.dirs();
                if dirs.is_empty() {
                    return;
                }
                let old = dirs[self.rng.below(dirs.len())].clone();
                self.serial += 1;
                let parent = DIRS[self.rng.below(DIRS.len())];
                let leaf = format!("{} {}", NAMES[self.rng.below(NAMES.len())], self.serial);
                let new = if parent.is_empty() { leaf } else { format!("{parent}/{leaf}") };
                eprintln!("renommer le dossier {old} → {new}");
                match project::rename(&self.root, &old, &new) {
                    Ok(_) => {
                        if let Some(rest) = self.main.strip_prefix(&format!("{old}/")) {
                            self.main = format!("{new}/{rest}");
                        }
                        self.count("dossier renommé");
                    }
                    Err(e) => {
                        // Seul refus attendu : déplacer un dossier dans lui-même
                        assert!(new.starts_with(&format!("{old}/")), "{old} → {new} : {e}");
                        self.count("déplacement dans lui-même refusé");
                    }
                }
            }
            // Changer seulement la casse d'un nom de fichier
            78..=85 => {
                let all: Vec<String> = typs.iter().chain(imgs.iter()).cloned().collect();
                let old = all[self.rng.below(all.len())].clone();
                let (dir, name) = old.rsplit_once('/').map(|(d, n)| (format!("{d}/"), n.to_string())).unwrap_or((String::new(), old.clone()));
                let flipped: String = name.chars().map(|c| if c.is_uppercase() { c.to_lowercase().next().unwrap() } else { c.to_uppercase().next().unwrap() }).collect();
                let new = format!("{dir}{flipped}");
                if new == old || flipped.chars().count() != name.chars().count() {
                    return;
                }
                project::rename(&self.root, &old, &new).unwrap_or_else(|e| panic!("casse {old} → {new} : {e}"));
                if old == self.main {
                    self.main = new.clone();
                }
                self.count("casse changée");
            }
            // Fichier brouillon créé puis supprimé, dossier vide créé puis supprimé
            86..=92 => {
                let tmp = self.fresh_name(".md");
                project::create_file(&self.root, &tmp, "brouillon").unwrap();
                project::delete(&self.root, &tmp).unwrap();
                assert!(!project::resolve(&self.root, &tmp).unwrap().exists());
                self.serial += 1;
                let d = format!("vide {}", self.serial);
                project::create_dir(&self.root, &d).unwrap();
                project::delete(&self.root, &d).unwrap();
                self.count("brouillon supprimé");
            }
            // Modification de texte
            _ => {
                let f = typs[self.rng.below(typs.len())].clone();
                self.append(&f, &format!("Phrase ajoutée n° {}.", self.serial));
                self.count("texte modifié");
            }
        }
    }

    fn check(&self, when: &str) {
        let main = project::main_file(&self.root);
        assert_eq!(main.as_deref(), Some(self.main.as_str()), "{when} : mauvais fichier principal");
        let out = self.engine.compile(&CompileRequest { root: self.root.to_string_lossy().into(), main: self.main.clone(), overlay: HashMap::new() });
        let errs: Vec<String> = out.diagnostics.iter().filter(|d| d.severity == "error").map(|d| format!("{:?}:{} {}", d.file, d.line, d.message)).collect();
        assert!(errs.is_empty(), "{when} : le document ne compile plus : {errs:?}");
        let broken: Vec<_> = tools::check_files(&self.root, Some(&self.main)).unwrap().into_iter().filter(|i| i.kind == "broken").map(|i| format!("{}:{} → {}", i.file, i.line, i.target)).collect();
        assert!(broken.is_empty(), "{when} : références cassées {broken:?}");
    }
}

fn simulate(seed: u64, steps: usize) -> BTreeMap<&'static str, usize> {
    let outside = tempfile::tempdir().unwrap();
    let root = outside.path().join("Mon mémoire");
    let data = outside.path().join("donnees-typhive");
    std::fs::create_dir_all(root.join("chapitres")).unwrap();
    std::fs::create_dir_all(root.join("images")).unwrap();
    std::fs::write(root.join("images/logo.png"), png(1)).unwrap();
    std::fs::write(root.join("chapitres/intro.typ"), "== Introduction\n#image(\"../images/logo.png\", width: 1cm)\n").unwrap();
    std::fs::write(root.join("main.typ"), "#set page(width: 200pt, height: auto)\n= Mémoire\n#include \"chapitres/intro.typ\"\n").unwrap();
    let mut sim = Sim { rng: Rng::new(seed), root: root.clone(), engine: Engine::new(), main: "main.typ".into(), serial: 0, stats: BTreeMap::new() };
    sim.check("au départ");
    let mut saved: Vec<(String, BTreeMap<String, Vec<u8>>, String)> = vec![];
    for i in 0..steps {
        sim.step();
        sim.check(&format!("étape {i}"));
        if sim.rng.chance(12) {
            if let Some(b) = backup::create(&data, &root).unwrap() {
                saved.push((b.id, snapshot(&root), sim.main.clone()));
            } else {
                // « Rien n'a changé » ne doit être répondu que si rien n'a changé
                let last = saved.last().map(|s| &s.1);
                assert_eq!(last, Some(&snapshot(&root)), "étape {i} : sauvegarde sautée alors que le projet a changé");
            }
        }
    }
    // Les sauvegardes, restaurées dans le désordre, redonnent chacune exactement leur état
    for _ in 0..saved.len().min(6) {
        let k = sim.rng.below(saved.len());
        let (id, snap, main) = &saved[k];
        // Liste relue à chaque fois : une restauration sauvegarde d'abord l'état actuel, ce qui peut retirer la plus ancienne.
        if !backup::list(&data, &root).iter().any(|b| &b.id == id) {
            continue; // supprimée par la limite du nombre de sauvegardes
        }
        backup::restore(&data, &root, id).unwrap();
        assert!(snapshot(&root) == *snap, "la sauvegarde {id} ne redonne pas le même projet");
        sim.main = main.clone();
        sim.count("sauvegarde restaurée");
    }
    // Export zip puis import : identique, et le document compile
    let zip = outside.path().join("export.zip");
    tools::zip_project(&root, &zip, false).unwrap();
    let copy = outside.path().join("copie importée");
    tools::unzip_project(&zip, &copy).unwrap();
    let (a, b) = (snapshot(&root), snapshot(&copy));
    assert_eq!(a.keys().collect::<Vec<_>>(), b.keys().collect::<Vec<_>>());
    assert!(a == b);
    // Rien n'a été écrit hors du projet (seulement nos dossiers de test)
    let mut outside_entries: Vec<String> = std::fs::read_dir(outside.path()).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    outside_entries.sort();
    assert_eq!(outside_entries, vec!["Mon mémoire", "copie importée", "donnees-typhive", "export.zip"]);
    eprintln!("graine {seed}, {steps} étapes : {:?}, {} sauvegardes", sim.stats, saved.len());
    sim.stats
}

#[test]
fn quelques_semaines_de_gestion_de_fichiers() {
    let s = simulate(5, 150);
    for k in ["chapitre créé", "fichier renommé", "dossier renommé", "fichier principal renommé", "casse changée", "sauvegarde restaurée"] {
        assert!(s.get(k).copied().unwrap_or(0) > 0, "{k} jamais essayé : {s:?}");
    }
}

#[test]
#[ignore]
fn gestion_de_fichiers_longue() {
    for seed in 50..62 {
        simulate(seed, 400);
    }
}

// ───────────── cas précis ─────────────

/// Projet dont tout le contenu est dans un seul dossier : l'export puis l'import ne doivent pas « aplatir » ce dossier
/// (l'import retire le dossier racine unique des zip téléchargés sur Internet).
#[test]
fn zip_d_un_projet_tout_entier_dans_un_dossier() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().join("projet");
    std::fs::create_dir_all(root.join("src/chapitres")).unwrap();
    std::fs::write(root.join("src/main.typ"), "#include \"/src/chapitres/a.typ\"\n").unwrap();
    std::fs::write(root.join("src/chapitres/a.typ"), "A").unwrap();
    project::set_main_file(&root, "src/main.typ").unwrap();
    let zip = d.path().join("p.zip");
    tools::zip_project(&root, &zip, false).unwrap();
    let copy = d.path().join("copie");
    tools::unzip_project(&zip, &copy).unwrap();
    assert!(copy.join("src/main.typ").is_file(), "le dossier src/ a disparu à l'import : {:?}", snapshot(&copy).keys().collect::<Vec<_>>());
    assert!(snapshot(&root) == snapshot(&copy));
    // Une sauvegarde de ce projet se restaure aussi à l'identique
    let data = d.path().join("data");
    let b = backup::create(&data, &root).unwrap().unwrap();
    std::fs::write(root.join("src/main.typ"), "abîmé").unwrap();
    backup::restore(&data, &root, &b.id).unwrap();
    assert_eq!(std::fs::read_to_string(root.join("src/main.typ")).unwrap(), "#include \"/src/chapitres/a.typ\"\n");
}

/// Une modification de même taille, faite dans la même seconde que la sauvegarde précédente, doit quand même être
/// sauvegardée (l'empreinte ne doit pas reposer sur des secondes entières).
#[test]
fn sauvegarde_d_une_modification_rapide_de_meme_taille() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().join("p");
    std::fs::create_dir_all(&root).unwrap();
    let data = d.path().join("data");
    let mut missed = 0;
    for i in 0..20 {
        std::fs::write(root.join("main.typ"), format!("version {:02}", i)).unwrap();
        if backup::create(&data, &root).unwrap().is_none() {
            missed += 1;
        }
    }
    assert_eq!(missed, 0, "{missed} modifications sur 20 n'ont pas été sauvegardées");
}


/// Renommer `main.typ` (jamais choisi explicitement comme fichier principal) : il reste le fichier principal.
#[test]
fn renommer_main_typ_garde_le_fichier_principal() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    std::fs::create_dir_all(root.join("chapitres")).unwrap();
    std::fs::write(root.join("main.typ"), "#include \"chapitres/a.typ\"\n").unwrap();
    std::fs::write(root.join("chapitres/a.typ"), "A").unwrap();
    assert_eq!(project::main_file(root).as_deref(), Some("main.typ"));
    project::rename(root, "main.typ", "these.typ").unwrap();
    assert_eq!(project::main_file(root).as_deref(), Some("these.typ"), "un chapitre ne doit pas devenir le fichier principal");
    project::rename(root, "these.typ", "src/these.typ").unwrap();
    assert_eq!(project::main_file(root).as_deref(), Some("src/these.typ"));
    assert_eq!(std::fs::read_to_string(root.join("src/these.typ")).unwrap(), "#include \"../chapitres/a.typ\"\n");
    project::rename(root, "src", "source").unwrap();
    assert_eq!(project::main_file(root).as_deref(), Some("source/these.typ"));
}
