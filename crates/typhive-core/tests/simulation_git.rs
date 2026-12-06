//! Grande simulation du travail à plusieurs sur un même projet Git (comme avec GitHub, mais avec un dépôt local
//! qui joue le rôle du serveur). Plusieurs personnes écrivent, enregistrent des versions, synchronisent, se
//! marchent sur les pieds (conflits), renomment, suppriment, posent des étiquettes… dans un ordre tiré au hasard
//! mais **reproductible** (graine fixe). On passe par les mêmes fonctions que l'application, dans le même ordre
//! que les boutons (« Synchroniser » = récupérer puis envoyer ; écran de conflit = `conflict_segments` puis
//! `resolve_conflicts` ou, si le fichier ne se lit pas comme du texte, `resolve_with_side`).
//!
//! Ce qui doit toujours être vrai :
//! - aucune marque de conflit (`<<<<<<<`, `=======`, `>>>>>>>`) ne reste dans un fichier après résolution ;
//! - une récupération ne touche jamais un fichier modifié mais pas encore enregistré dans une version ;
//! - à la fin, après une dernière synchronisation de chacun, tout le monde a exactement les mêmes fichiers ;
//! - aucune version enregistrée n'est perdue de l'historique ; toutes les étiquettes partagées arrivent chez tous ;
//! - dans le scénario « sans perte » (ajouts seulement, conflits résolus par « Garder les deux »), chaque ligne
//!   écrite par quelqu'un se retrouve à la fin, une fois et une seule.
//!
//! La version courte tourne à chaque `cargo test`. La version longue (plusieurs graines, plus de monde, des
//! centaines d'étapes) se lance à la main : `cargo test -p typhive-core --test simulation_git -- --ignored`.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::process::Command;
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

/// Générateur pseudo-aléatoire minuscule (xorshift64*) : pas de dépendance, et un résultat reproductible.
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

/// Git lancé directement (pour les vérifications seulement, jamais pour simuler un geste de l'utilisateur).
fn raw(dir: &Path, args: &[&str]) -> (bool, String) {
    let o = Command::new("git").arg("-C").arg(dir).args(args).output().unwrap();
    (o.status.success(), String::from_utf8_lossy(&o.stdout).into_owned() + &String::from_utf8_lossy(&o.stderr))
}

fn head(dir: &Path) -> String {
    let (ok, out) = raw(dir, &["rev-parse", "HEAD"]);
    assert!(ok, "{out}");
    out.trim().to_string()
}

struct Person {
    name: String,
    dir: PathBuf,
    git: Git,
}

/// Contenu de tous les fichiers d'un dossier de travail (sans `.git`), chemins avec des `/`.
fn snapshot(dir: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut out = BTreeMap::new();
    for e in walkdir::WalkDir::new(dir).into_iter().filter_entry(|e| e.file_name() != ".git") {
        let e = e.unwrap();
        if e.file_type().is_file() {
            let rel = e.path().strip_prefix(dir).unwrap().to_string_lossy().replace('\\', "/");
            out.insert(rel, std::fs::read(e.path()).unwrap());
        }
    }
    out
}

fn marker_lines(text: &str) -> Vec<String> {
    text.lines()
        .filter(|l| l.starts_with("<<<<<<<") || l.starts_with(">>>>>>>") || l.starts_with("|||||||") || l.trim_end() == "=======")
        .map(str::to_string)
        .collect()
}

fn typ_files(dir: &Path) -> Vec<String> {
    snapshot(dir).into_keys().filter(|f| f.ends_with(".typ")).collect()
}

fn write(dir: &Path, rel: &str, content: &[u8]) {
    let p = dir.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, content).unwrap();
}

/// Un dépôt « en ligne » (dépôt nu) et `n` personnes qui en ont chacune une copie.
fn team(n: usize) -> (tempfile::TempDir, PathBuf, Vec<Person>) {
    isolate();
    let d = tempfile::tempdir().unwrap();
    let bare = d.path().join("en-ligne.git");
    let o = Command::new("git").args(["init", "--bare", "-b", "main"]).arg(&bare).output().unwrap();
    assert!(o.status.success());
    let names = ["Camille", "Dominique", "Élise", "Noé", "Yanis", "Zoé"];
    let mut people = vec![];
    for (i, name) in names.iter().take(n).enumerate() {
        let dir = d.path().join(format!("copie-{i}"));
        if i == 0 {
            std::fs::create_dir_all(&dir).unwrap();
            let g = Git::new(&dir);
            g.init().unwrap();
            g.set_identity(name, &format!("{i}@exemple.fr")).unwrap();
            g.set_remote(bare.to_str().unwrap()).unwrap();
            let mut main = String::from("#set page(width: 300pt, height: auto)\n= Rapport commun\n");
            for f in ["intro", "methode", "resultats"] {
                main.push_str(&format!("#include \"chapitres/{f}.typ\"\n"));
                let body: String = (1..=12).map(|k| format!("Ligne {k} du chapitre {f}.\n")).collect();
                write(&dir, &format!("chapitres/{f}.typ"), format!("== {f}\n{body}").as_bytes());
            }
            write(&dir, "main.typ", main.as_bytes());
            write(&dir, "images/schema.png", &binary(0, 0));
            g.stage_all().unwrap();
            g.commit("Premier jet", "").unwrap();
            g.push().unwrap();
            people.push(Person { name: name.to_string(), dir, git: g });
        } else {
            Git::clone_repo(bare.to_str().unwrap(), &dir, None).unwrap();
            let g = Git::new(&dir);
            g.set_identity(name, &format!("{i}@exemple.fr")).unwrap();
            people.push(Person { name: name.to_string(), dir, git: g });
        }
    }
    (d, bare, people)
}

/// Contenu « image » : n'est pas du texte UTF-8 (l'écran de conflit le traite comme un fichier binaire).
fn binary(who: usize, step: usize) -> Vec<u8> {
    let mut v = b"\x89PNG\r\n\x1a\n\0\xff\xfe".to_vec();
    v.extend_from_slice(format!("{who}-{step}").as_bytes());
    v.extend(std::iter::repeat(0xffu8).take(64));
    v
}

#[derive(Default, Debug)]
struct Stats {
    commits: usize,
    syncs: usize,
    pulls_refused_dirty: usize,
    conflicts_text: usize,
    conflicts_binary: usize,
    conflicts_without_markers: usize,
    renames: usize,
    deletions: usize,
    tags: usize,
    choices: BTreeMap<&'static str, usize>,
}

struct World {
    rng: Rng,
    people: Vec<Person>,
    /// Scénario « sans perte » : seulement des ajouts de lignes, conflits résolus en gardant les deux versions.
    lossless: bool,
    /// Lignes uniques écrites (scénario sans perte) : chacune doit se retrouver une fois à la fin.
    tokens: Vec<String>,
    /// Toutes les versions enregistrées par quelqu'un : aucune ne doit disparaître de l'historique.
    commits: BTreeSet<String>,
    tags: Vec<String>,
    /// Compteur pour des noms de fichiers toujours nouveaux
    serial: usize,
    stats: Stats,
}

impl World {
    fn new(seed: u64, n: usize, lossless: bool) -> (tempfile::TempDir, PathBuf, World) {
        let (d, bare, people) = team(n);
        let first = head(&people[0].dir);
        let w = World {
            rng: Rng::new(seed),
            people,
            lossless,
            tokens: vec![],
            commits: BTreeSet::from([first]),
            tags: vec![],
            serial: 0,
            stats: Stats::default(),
        };
        (d, bare, w)
    }

    fn next_serial(&mut self) -> usize {
        self.serial += 1;
        self.serial
    }

    /// Une modification par la personne `p` (pas encore enregistrée dans une version).
    fn edit(&mut self, p: usize, step: usize) {
        let dir = self.people[p].dir.clone();
        let files = typ_files(&dir);
        // Numéro unique (plusieurs modifications peuvent avoir lieu à la même étape)
        let token = format!("⟪{}-{step}-{}⟫", self.people[p].name, self.tokens.len());
        let line = format!("Phrase de {} à l'étape {step} {token}", self.people[p].name);
        let r = self.rng.below(100);
        if self.lossless {
            if r < 8 {
                write(&dir, &format!("chapitres/nouveau-{p}-{step}-{}.typ", self.next_serial()), format!("{line}\n").as_bytes());
            } else {
                let f = files[self.rng.below(files.len())].clone();
                let text = std::fs::read_to_string(dir.join(&f)).unwrap();
                let mut lines: Vec<&str> = text.lines().collect();
                // Souvent à la fin (le cas le plus courant, et celui qui provoque le plus de conflits), sinon n'importe où
                let at = if self.rng.chance(55) { lines.len() } else { self.rng.below(lines.len() + 1) };
                lines.insert(at, &line);
                write(&dir, &f, (lines.join("\n") + "\n").as_bytes());
            }
            self.tokens.push(token);
            return;
        }
        match r {
            0..=54 => {
                // Remplacer, insérer ou supprimer une ligne d'un chapitre
                // Le plus souvent dans un des chapitres de départ (s'il existe encore), vers la fin : c'est là qu'on se gêne.
                let common: Vec<&String> = files.iter().filter(|f| ["intro", "methode", "resultats"].iter().any(|c| f.ends_with(&format!("/{c}.typ")))).collect();
                let f = if !common.is_empty() && self.rng.chance(70) { common[self.rng.below(common.len())].clone() } else { files[self.rng.below(files.len())].clone() };
                let text = std::fs::read_to_string(dir.join(&f)).unwrap();
                let mut lines: Vec<String> = text.lines().map(str::to_string).collect();
                let at = if self.rng.chance(50) { lines.len().saturating_sub(1 + self.rng.below(2)) } else { self.rng.below(lines.len().max(1)) };
                match self.rng.below(3) {
                    0 if !lines.is_empty() => lines[at] = line,
                    1 if lines.len() > 3 => {
                        lines.remove(at);
                    }
                    _ => lines.insert(at.min(lines.len()), line),
                }
                write(&dir, &f, (lines.join("\n") + "\n").as_bytes());
            }
            55..=64 => write(&dir, &format!("chapitres/nouveau-{p}-{step}-{}.typ", self.next_serial()), format!("{line}\n").as_bytes()),
            65..=74 => {
                let imgs: Vec<String> = snapshot(&dir).into_keys().filter(|f| f.ends_with(".png")).collect();
                let target = if imgs.is_empty() || self.rng.chance(30) { format!("images/photo-{p}-{step}.png") } else { imgs[self.rng.below(imgs.len())].clone() };
                write(&dir, &target, &binary(p, step));
            }
            75..=84 => {
                // Supprimer un fichier (jamais main.typ)
                let all: Vec<String> = snapshot(&dir).into_keys().filter(|f| f != "main.typ").collect();
                if all.len() > 2 {
                    let f = &all[self.rng.below(all.len())];
                    std::fs::remove_file(dir.join(f)).unwrap();
                    self.stats.deletions += 1;
                }
            }
            _ => {
                // Renommer un fichier (comme le gestionnaire de fichiers ; les références sont réécrites)
                let all: Vec<String> = snapshot(&dir).into_keys().filter(|f| f != "main.typ").collect();
                if !all.is_empty() {
                    let f = all[self.rng.below(all.len())].clone();
                    let ext = f.rsplit('.').next().unwrap().to_string();
                    let new = format!("{}/renomme-{p}-{step}-{}.{ext}", f.rsplit_once('/').map(|x| x.0).unwrap_or("."), self.next_serial());
                    let new = new.trim_start_matches("./").to_string();
                    typhive_core::project::rename(&dir, &f, &new).unwrap();
                    self.stats.renames += 1;
                }
            }
        }
    }

    /// « Enregistrer une version » (tout ce qui a changé).
    fn commit(&mut self, p: usize, step: usize) {
        let g = &self.people[p].git;
        if g.status().unwrap().files.is_empty() {
            return;
        }
        g.stage_all().unwrap();
        g.commit(&format!("Étape {step} de {}", self.people[p].name), "").unwrap();
        self.commits.insert(head(&self.people[p].dir));
        self.stats.commits += 1;
    }

    /// Bouton « Synchroniser » : récupérer, résoudre les conflits s'il y en a, puis envoyer.
    fn sync(&mut self, p: usize) {
        self.stats.syncs += 1;
        let dir = self.people[p].dir.clone();
        let before = snapshot(&dir);
        let st = self.people[p].git.status().unwrap();
        assert!(!st.in_merge);
        // Fichiers modifiés mais pas encore enregistrés dans une version : une récupération ne doit jamais y toucher.
        let dirty: Vec<String> = st.files.iter().map(|f| f.path.clone()).collect();
        let outcome = self.people[p].git.pull();
        match outcome {
            Err(e) => {
                // Seul refus acceptable : Git protège des fichiers pas encore enregistrés. Rien ne doit avoir bougé.
                assert!(!dirty.is_empty(), "récupération refusée sans fichier en cours : {e}");
                assert!(!self.people[p].git.in_merge(), "refus, mais fusion commencée : {e}");
                assert_eq!(snapshot(&dir), before, "un refus de récupération a modifié des fichiers : {e}");
                self.stats.pulls_refused_dirty += 1;
                return;
            }
            Ok(out) => {
                for f in &dirty {
                    let was = before.get(f.trim_end_matches('/'));
                    let now = std::fs::read(dir.join(f)).ok();
                    if let (Some(was), false) = (was, out.conflicts.contains(f)) {
                        assert_eq!(now.as_ref(), Some(was), "fichier en cours « {f} » modifié par une récupération");
                    }
                }
                if !out.conflicts.is_empty() {
                    self.resolve(p, &out.conflicts);
                }
            }
        }
        for f in typ_files(&dir) {
            let text = std::fs::read_to_string(dir.join(&f)).unwrap();
            assert!(marker_lines(&text).is_empty(), "marques de conflit restées dans {f} chez {} :\n{text}", self.people[p].name);
        }
        let g = &self.people[p].git;
        if g.status().unwrap().ahead > 0 {
            g.push().unwrap_or_else(|e| panic!("envoi refusé juste après une récupération : {e}"));
        }
    }

    /// Écran de conflit : chaque fichier, puis « Terminer la fusion ».
    fn resolve(&mut self, p: usize, conflicts: &[String]) {
        let dir = self.people[p].dir.clone();
        let mut left: Vec<String> = conflicts.to_vec();
        let mut guard = 0;
        while let Some(path) = left.first().cloned() {
            guard += 1;
            assert!(guard < 200, "la résolution ne se termine pas : {left:?}");
            let g = &self.people[p].git;
            match g.conflict_segments(&path) {
                Err(_) => {
                    // Fichier binaire (ou absent) : l'écran propose « Ma version » / « Version distante ».
                    self.stats.conflicts_binary += 1;
                    let ours = self.lossless || self.rng.chance(50);
                    *self.stats.choices.entry(if ours { "binaire : la mienne" } else { "binaire : la leur" }).or_default() += 1;
                    g.resolve_with_side(&path, ours).unwrap_or_else(|e| panic!("« {} » sur {path} : {e}", if ours { "Ma version" } else { "Version distante" }));
                }
                Ok(segs) => {
                    let mut choices = vec![];
                    let mut expect: Vec<String> = vec![];
                    for s in &segs {
                        if let Segment::Conflict { ours, theirs, .. } = s {
                            let c = if self.lossless { 2 } else { self.rng.below(4) };
                            let (choice, name) = match c {
                                0 => (Choice::Ours, "la mienne"),
                                1 => (Choice::Theirs, "la leur"),
                                2 => (Choice::Both, "les deux"),
                                _ => {
                                    let text = format!("Texte réécrit à la main ⟪résolution-{p}-{}⟫\n", self.stats.conflicts_text);
                                    (Choice::Custom { text }, "réécrite")
                                }
                            };
                            match &choice {
                                Choice::Ours => expect.push(ours.clone()),
                                Choice::Theirs => expect.push(theirs.clone()),
                                Choice::Both => {
                                    expect.push(ours.clone());
                                    expect.push(theirs.clone());
                                }
                                Choice::Custom { text } => expect.push(text.clone()),
                            }
                            *self.stats.choices.entry(name).or_default() += 1;
                            choices.push(choice);
                        }
                    }
                    if choices.is_empty() {
                        self.stats.conflicts_without_markers += 1;
                    } else {
                        self.stats.conflicts_text += 1;
                    }
                    g.resolve_conflicts(&path, &choices).unwrap();
                    let text = std::fs::read_to_string(dir.join(&path)).unwrap();
                    assert!(marker_lines(&text).is_empty(), "{path} :\n{text}");
                    for e in expect {
                        assert!(text.contains(e.trim_end()), "le choix fait pour {path} n'est pas dans le résultat :\n{e}\n---\n{text}");
                    }
                }
            }
            let st = g.status().unwrap();
            left = st.files.iter().filter(|f| f.conflicted).map(|f| f.path.clone()).collect();
        }
        self.people[p].git.finish_merge(None).unwrap();
        assert!(!self.people[p].git.in_merge());
        self.commits.insert(head(&dir));
    }

    fn tag(&mut self, p: usize, step: usize) {
        let name = format!("v{step}-{}", self.people[p].name.to_lowercase().replace('é', "e"));
        let g = &self.people[p].git;
        g.create_tag(&name, "HEAD", Some("Étiquette de la simulation")).unwrap();
        // Comme l'application en ligne : envoyée tout de suite (même si la version n'est pas encore en ligne).
        if g.share_tag(&name, false).is_ok() {
            self.tags.push(name);
            self.stats.tags += 1;
        }
    }

    fn run(&mut self, steps: usize) {
        for step in 1..=steps {
            let p = self.rng.below(self.people.len());
            match self.rng.below(100) {
                0..=49 => {
                    self.edit(p, step);
                    if self.lossless || self.rng.chance(75) {
                        self.commit(p, step);
                    }
                }
                50..=89 => {
                    if self.lossless || self.rng.chance(80) {
                        self.commit(p, step);
                    }
                    self.sync(p);
                }
                90..=94 if !self.lossless => {
                    self.commit(p, step);
                    self.tag(p, step);
                }
                _ => {
                    // Plusieurs modifications d'affilée avant de synchroniser
                    for _ in 0..3 {
                        self.edit(p, step);
                    }
                    self.commit(p, step);
                }
            }
        }
        // Fin de journée : chacun enregistre ce qui reste et synchronise, deux tours complets.
        for _ in 0..2 {
            for p in 0..self.people.len() {
                self.commit(p, steps + 1);
                self.sync(p);
            }
        }
    }

    fn check_final(&self, bare: &Path) {
        let remote = {
            let (ok, out) = raw(bare, &["rev-parse", "main"]);
            assert!(ok, "{out}");
            out.trim().to_string()
        };
        let reference = snapshot(&self.people[0].dir);
        for p in &self.people {
            let st = p.git.status().unwrap();
            assert!(st.files.is_empty(), "{} a encore des fichiers non enregistrés : {:?}", p.name, st.files);
            assert_eq!((st.ahead, st.behind, st.in_merge), (0, 0, false), "{}", p.name);
            assert_eq!(head(&p.dir), remote, "{} n'a pas la même version que le dépôt en ligne", p.name);
            let snap = snapshot(&p.dir);
            assert_eq!(snap.keys().collect::<Vec<_>>(), reference.keys().collect::<Vec<_>>(), "{} : fichiers différents", p.name);
            assert!(snap == reference, "{} : contenu différent", p.name);
            for t in &self.tags {
                assert!(raw(&p.dir, &["rev-parse", "-q", "--verify", &format!("refs/tags/{t}")]).0, "{} n'a pas reçu l'étiquette {t}", p.name);
            }
            // L'étiquette est visible dans la liste des versions (là où l'application l'affiche)
            if let Some(t) = self.tags.last() {
                assert!(p.git.log(100_000).unwrap().iter().any(|c| c.tags.contains(t)), "{} : étiquette {t} absente de l'historique affiché", p.name);
            }
        }
        // Aucune version perdue
        for c in &self.commits {
            let (ok, out) = raw(&self.people[0].dir, &["merge-base", "--is-ancestor", c, "HEAD"]);
            assert!(ok, "version {c} perdue de l'historique : {out}");
        }
        let shown = self.people[0].git.log(100_000).unwrap();
        assert!(shown.len() >= self.commits.len(), "historique affiché : {} versions, {} enregistrées", shown.len(), self.commits.len());
        assert!(shown.iter().all(|c| !c.unpushed));
        // Scénario sans perte : chaque phrase écrite est là, une fois et une seule.
        if self.lossless {
            let all: String = reference.iter().filter(|(k, _)| k.ends_with(".typ")).map(|(_, v)| String::from_utf8_lossy(v).into_owned()).collect::<Vec<_>>().join("\n");
            let mut missing = vec![];
            let mut doubled = vec![];
            for t in &self.tokens {
                match all.matches(t.as_str()).count() {
                    0 => missing.push(t.clone()),
                    1 => {}
                    _ => doubled.push(t.clone()),
                }
            }
            assert!(missing.is_empty(), "phrases perdues : {missing:?}");
            assert!(doubled.is_empty(), "phrases en double : {doubled:?}");
            // Et les lignes de départ aussi
            for f in ["intro", "methode", "resultats"] {
                for k in 1..=12 {
                    assert_eq!(all.matches(&format!("Ligne {k} du chapitre {f}.")).count(), 1, "ligne {k} de {f}");
                }
            }
        }
    }
}

fn simulate(seed: u64, people: usize, steps: usize, lossless: bool) -> Stats {
    let (_d, bare, mut w) = World::new(seed, people, lossless);
    w.run(steps);
    w.check_final(&bare);
    eprintln!("graine {seed}, {people} personnes, {steps} étapes, sans perte = {lossless} : {:?}", w.stats);
    w.stats
}

#[test]
fn trois_personnes_sans_perte() {
    let s = simulate(1, 3, 36, true);
    assert!(s.conflicts_text > 0, "la simulation doit provoquer des conflits pour être utile : {s:?}");
}

#[test]
fn trois_personnes_dans_le_desordre() {
    let s = simulate(7, 3, 44, false);
    assert!(s.conflicts_text > 0 && s.renames > 0 && s.deletions > 0 && s.tags > 0, "{s:?}");
}

/// Version longue : 16 simulations (8 graines × avec et sans perte), de 2 à 5 personnes, 200 étapes chacune,
/// quatre à la fois (Git est lent à démarrer sous Windows : compter une demi-heure à une heure).
#[test]
#[ignore]
fn simulation_longue() {
    let runs: Vec<(u64, bool)> = (100..108u64).flat_map(|s| [(s, true), (s, false)]).collect();
    let next = std::sync::atomic::AtomicUsize::new(0);
    let failures = std::sync::Mutex::new(vec![]);
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let Some(&(seed, lossless)) = runs.get(i) else { break };
                let people = 2 + (seed as usize % 4);
                if let Err(e) = std::panic::catch_unwind(|| simulate(seed, people, 200, lossless)) {
                    let msg = e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
                    failures.lock().unwrap().push(format!("graine {seed}, sans perte = {lossless} : {msg}"));
                }
            });
        }
    });
    let f = failures.into_inner().unwrap();
    assert!(f.is_empty(), "{}", f.join("\n\n"));
}

// ───────────── cas précis vus pendant la simulation ─────────────

/// Deux personnes, avec un fichier image : l'une le supprime, l'autre le modifie. L'écran de conflit propose
/// « Ma version » / « Version distante » : les deux boutons doivent marcher, y compris quand la version choisie
/// est… la suppression.
#[test]
fn image_supprimee_d_un_cote_modifiee_de_l_autre() {
    for (who_deletes, keep_ours) in [(0usize, true), (0, false), (1, true), (1, false)] {
        let (_d, bare, mut w) = World::new(3, 2, false);
        let (a, b) = (0usize, 1usize);
        let img = "images/schema.png";
        // a envoie d'abord sa modification, b travaille sur l'ancienne version puis synchronise
        let deleter = if who_deletes == 0 { a } else { b };
        let editor = 1 - deleter;
        std::fs::remove_file(w.people[deleter].dir.join(img)).unwrap();
        write(&w.people[editor].dir, img, &binary(9, 9));
        w.commit(a, 1);
        w.sync(a);
        w.commit(b, 2);
        let out = w.people[b].git.pull().unwrap();
        assert_eq!(out.conflicts, vec![img.to_string()], "cas {who_deletes}/{keep_ours}");
        let g = &w.people[b].git;
        assert!(g.conflict_segments(img).is_err(), "une image se traite comme un fichier binaire");
        g.resolve_with_side(img, keep_ours).unwrap_or_else(|e| panic!("supprimé par {deleter}, garder la mienne = {keep_ours} : {e}"));
        g.finish_merge(None).unwrap();
        // b a supprimé et garde sa version → plus d'image ; b a modifié et garde sa version → son image, etc.
        let b_deleted = deleter == b;
        let expect_present = if keep_ours { !b_deleted } else { b_deleted };
        assert_eq!(w.people[b].dir.join(img).exists(), expect_present, "supprimé par {deleter}, garder la mienne = {keep_ours}");
        if expect_present {
            assert_eq!(std::fs::read(w.people[b].dir.join(img)).unwrap(), binary(9, 9));
        }
        w.commits.insert(head(&w.people[b].dir));
        w.people[b].git.push().unwrap();
        w.sync(a);
        w.check_final(&bare);
    }
}

/// Même situation avec un fichier texte : l'écran n'affiche aucune zone en conflit (le fichier modifié est là,
/// entier). « Marquer comme résolu » garde le texte : rien de ce qu'a écrit l'autre n'est perdu.
#[test]
fn texte_supprime_d_un_cote_modifie_de_l_autre() {
    let (_d, bare, mut w) = World::new(4, 2, false);
    let f = "chapitres/methode.typ";
    std::fs::remove_file(w.people[0].dir.join(f)).unwrap();
    write(&w.people[1].dir, f, "== methode\nTexte réécrit par Dominique.\n".as_bytes());
    w.commit(0, 1);
    w.sync(0);
    w.commit(1, 2);
    let out = w.people[1].git.pull().unwrap();
    assert_eq!(out.conflicts, vec![f.to_string()]);
    let segs = w.people[1].git.conflict_segments(f).unwrap();
    assert!(segs.iter().all(|s| matches!(s, Segment::Text { .. })));
    w.people[1].git.resolve_conflicts(f, &[]).unwrap();
    w.people[1].git.finish_merge(None).unwrap();
    assert!(std::fs::read_to_string(w.people[1].dir.join(f)).unwrap().contains("Texte réécrit par Dominique."));
    w.commits.insert(head(&w.people[1].dir));
    w.people[1].git.push().unwrap();
    w.sync(0);
    w.check_final(&bare);
}
