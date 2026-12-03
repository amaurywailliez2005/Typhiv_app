//! Le « monde » Typst : où le compilateur va chercher les fichiers, les polices et les paquets.
//! Les fichiers ouverts dans l'éditeur mais pas encore sauvegardés (`overlay`) sont servis
//! en priorité, ce qui permet la compilation à la frappe sans écrire sur le disque.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use typst::diag::{FileError, FileResult};
use typst::foundations::{Bytes, Datetime, Duration};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, LibraryExt, World};
use typst_ide::IdeWorld;
use typst_kit::datetime::Time;
use typst_kit::downloader::SystemDownloader;
use typst_kit::files::{FileLoader, FileStore, FsRoot};
use typst_kit::fonts::{self, FontStore};
use typst_kit::packages::SystemPackages;
use typst_syntax::{FileId, RootedPath, Source, VirtualPath, VirtualRoot};

use crate::error::{Error, Result};

/// Ressources lourdes partagées par toutes les compilations.
struct Shared {
    library: LazyHash<Library>,
    fonts: FontStore,
    packages: SystemPackages,
}

fn shared() -> &'static Shared {
    static SHARED: OnceLock<Shared> = OnceLock::new();
    SHARED.get_or_init(|| {
        let mut fonts = FontStore::new();
        fonts.extend(fonts::embedded());
        fonts.extend(fonts::system());
        Shared {
            library: LazyHash::new(Library::default()),
            fonts,
            packages: SystemPackages::new(SystemDownloader::new(concat!(
                "typhive/",
                env!("CARGO_PKG_VERSION")
            ))),
        }
    })
}

/// À appeler au démarrage (dans un thread) : charge les polices pour que la première
/// compilation soit instantanée.
pub fn warm_up() {
    let _ = shared();
}

/// Nombre de polices disponibles (utile pour le diagnostic).
pub fn font_count() -> usize {
    shared().fonts.book().families().count()
}

struct ProjectLoader {
    root: FsRoot,
    overlay: HashMap<String, String>,
}

impl FileLoader for ProjectLoader {
    fn load(&self, id: FileId) -> FileResult<Bytes> {
        match id.root() {
            VirtualRoot::Project => {
                if let Some(text) = self.overlay.get(id.vpath().get_without_slash()) {
                    return Ok(Bytes::new(text.clone().into_bytes()));
                }
                self.root.load(id.vpath())
            }
            VirtualRoot::Package(spec) => shared().packages.obtain(spec)?.load(id.vpath()),
        }
    }
}

/// Polices du dossier `fonts/` du projet, ajoutées à celles du système.
struct ProjectFonts {
    book: LazyHash<FontBook>,
    fonts: Vec<Font>,
    base: usize,
}

type FontSignature = Vec<(PathBuf, u64, u128)>;
type FontCache = std::collections::HashMap<PathBuf, (FontSignature, Option<Arc<ProjectFonts>>)>;

/// Polices du projet déjà analysées : tant que les fichiers de `fonts/` ne changent pas (nom, taille, date),
/// elles ne sont ni relues ni réanalysées à chaque compilation.
fn font_cache() -> &'static std::sync::Mutex<FontCache> {
    static C: OnceLock<std::sync::Mutex<FontCache>> = OnceLock::new();
    C.get_or_init(Default::default)
}

fn font_files(dir: &Path) -> FontSignature {
    let mut sig: FontSignature = walkdir::WalkDir::new(dir)
        .max_depth(3)
        .into_iter()
        .flatten()
        .filter(|e| {
            let ext = e.path().extension().and_then(|x| x.to_str()).map(|x| x.to_ascii_lowercase()).unwrap_or_default();
            e.file_type().is_file() && matches!(ext.as_str(), "ttf" | "otf" | "ttc" | "otc")
        })
        .map(|e| {
            let m = e.metadata().ok();
            let t = m.as_ref().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos()).unwrap_or(0);
            (e.path().to_path_buf(), m.map(|m| m.len()).unwrap_or(0), t)
        })
        .collect();
    sig.sort();
    sig
}

fn load_project_fonts(root: &Path) -> Option<Arc<ProjectFonts>> {
    let dir = root.join("fonts");
    if !dir.is_dir() {
        return None;
    }
    let sig = font_files(&dir);
    if let Some((old, cached)) = font_cache().lock().ok()?.get(root) {
        if *old == sig {
            return cached.clone();
        }
    }
    let loaded = parse_project_fonts(&sig).map(Arc::new);
    if let Ok(mut c) = font_cache().lock() {
        c.insert(root.to_path_buf(), (sig, loaded.clone()));
    }
    loaded
}

fn parse_project_fonts(sig: &FontSignature) -> Option<ProjectFonts> {
    let mut fonts = vec![];
    for (path, _, _) in sig {
        if let Ok(data) = std::fs::read(path) {
            fonts.extend(Font::iter(Bytes::new(data)));
        }
    }
    if fonts.is_empty() {
        return None;
    }
    let base_book: &FontBook = shared().fonts.book();
    let mut book = base_book.clone();
    let mut base = 0;
    while base_book.info(base).is_some() {
        base += 1;
    }
    for f in &fonts {
        book.push(f.info().clone());
    }
    Some(ProjectFonts { book: LazyHash::new(book), fonts, base })
}

/// Familles de polices disponibles : (nom, vient du dossier fonts/ du projet).
pub fn font_families(root: &Path) -> Vec<(String, bool)> {
    let mut out: Vec<(String, bool)> = shared().fonts.book().families().map(|(n, _)| (n.to_string(), false)).collect();
    if let Some(pf) = load_project_fonts(root) {
        for f in &pf.fonts {
            let n = f.info().family.clone();
            if let Some(e) = out.iter_mut().find(|(x, _)| x.eq_ignore_ascii_case(&n)) {
                e.1 = true;
            } else {
                out.push((n, true));
            }
        }
    }
    out.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    out.dedup_by(|a, b| a.0 == b.0);
    out
}

pub struct ProjectWorld {
    project_fonts: Option<Arc<ProjectFonts>>,
    main: FileId,
    files: FileStore<ProjectLoader>,
    time: Time,
}

impl ProjectWorld {
    pub fn new(root: &Path, main_rel: &str, overlay: HashMap<String, String>) -> Result<Self> {
        let vpath = VirtualPath::new(main_rel)
            .map_err(|e| Error::msg(format!("Chemin du fichier principal invalide : {e}")))?;
        let main = RootedPath::new(VirtualRoot::Project, vpath).intern();
        Ok(Self {
            project_fonts: load_project_fonts(root),
            main,
            files: FileStore::new(ProjectLoader { root: FsRoot::new(root.to_path_buf()), overlay }),
            time: Time::system(),
        })
    }

    /// Identifiant d'un fichier du projet à partir de son chemin relatif (`a/b.typ`).
    pub fn project_file(&self, rel: &str) -> Option<FileId> {
        let vpath = VirtualPath::new(rel).ok()?;
        Some(RootedPath::new(VirtualRoot::Project, vpath).intern())
    }
}

impl World for ProjectWorld {
    fn library(&self) -> &LazyHash<Library> {
        &shared().library
    }

    fn book(&self) -> &LazyHash<FontBook> {
        match &self.project_fonts {
            Some(p) => &p.book,
            None => shared().fonts.book(),
        }
    }

    fn main(&self) -> FileId {
        self.main
    }

    fn source(&self, id: FileId) -> FileResult<Source> {
        self.files.source(id)
    }

    fn file(&self, id: FileId) -> FileResult<Bytes> {
        self.files.file(id)
    }

    fn font(&self, index: usize) -> Option<Font> {
        if let Some(p) = &self.project_fonts {
            if index >= p.base {
                return p.fonts.get(index - p.base).cloned();
            }
        }
        shared().fonts.font(index)
    }

    fn today(&self, offset: Option<Duration>) -> Option<Datetime> {
        self.time.today(offset)
    }
}

impl IdeWorld for ProjectWorld {
    fn upcast(&self) -> &dyn World {
        self
    }
}

/// Libellé lisible d'un fichier : chemin relatif pour le projet, `@preview/x:1.0/lib.typ` pour un paquet.
pub fn file_label(id: FileId) -> String {
    match id.root() {
        VirtualRoot::Project => id.vpath().get_without_slash().to_string(),
        VirtualRoot::Package(spec) => format!("{}/{}", spec, id.vpath().get_without_slash()),
    }
}

#[allow(dead_code)]
fn _assert_send_sync() {
    fn is<T: Send + Sync>() {}
    is::<ProjectWorld>();
    let _ = FileError::IsDirectory;
}

// ───────────── paquets Typst à l'avance (mode hors ligne) ─────────────

/// Paquets populaires proposés au téléchargement préalable (la dernière version est résolue au moment du clic).
pub const POPULAR_PACKAGES: &[&str] = &[
    "@preview/cetz", "@preview/fletcher", "@preview/touying", "@preview/polylux", "@preview/codly",
    "@preview/showybox", "@preview/gentle-clues", "@preview/ctheorems", "@preview/physica",
    "@preview/unify", "@preview/tablex", "@preview/tablem", "@preview/mitex", "@preview/lilaq",
    "@preview/pinit", "@preview/algorithmic", "@preview/glossarium", "@preview/hydra",
];

#[derive(Debug, Clone, serde::Serialize)]
pub struct PackageFetch {
    pub spec: String,
    pub ok: bool,
    /// déjà présent sur l'ordinateur avant la demande
    pub cached: bool,
    pub error: Option<String>,
}

/// Paquets `@espace/nom:version` cités dans un texte Typst.
pub fn packages_in(text: &str) -> Vec<typst_syntax::package::PackageSpec> {
    use typst_syntax::{parse, LinkedNode, SyntaxKind};
    let root = parse(text);
    let mut out = vec![];
    fn walk(n: &LinkedNode, text: &str, out: &mut Vec<typst_syntax::package::PackageSpec>) {
        if n.kind() == SyntaxKind::Str {
            let s = text[n.range()].trim_matches('"');
            if s.starts_with('@') {
                if let Ok(spec) = s.parse() {
                    out.push(spec);
                }
            }
        }
        for c in n.children() {
            walk(&c, text, out);
        }
    }
    walk(&LinkedNode::new(&root), text, &mut out);
    out
}

fn all_typ_texts(dir: &Path, out: &mut Vec<String>) {
    for e in walkdir::WalkDir::new(dir).into_iter().filter_map(|e| e.ok()) {
        if e.file_type().is_file() && e.path().extension().is_some_and(|x| x == "typ") {
            if let Ok(t) = std::fs::read_to_string(e.path()) {
                out.push(t);
            }
        }
    }
}

/// Télécharge (si besoin) les paquets utilisés par le projet et leurs dépendances, plus éventuellement la liste populaire.
pub fn prefetch_packages(root: Option<&Path>, popular: bool) -> Vec<PackageFetch> {
    use std::collections::{HashSet, VecDeque};
    use typst_syntax::package::{PackageSpec, VersionlessPackageSpec};
    let sh = shared();
    let mut queue: VecDeque<PackageSpec> = VecDeque::new();
    if let Some(r) = root {
        let mut texts = vec![];
        all_typ_texts(r, &mut texts);
        for t in texts {
            queue.extend(packages_in(&t));
        }
    }
    let mut report = vec![];
    if popular {
        for name in POPULAR_PACKAGES {
            let Ok(v) = name.parse::<VersionlessPackageSpec>() else { continue };
            match sh.packages.latest_version(&v) {
                Ok(ver) => queue.push_back(v.at(ver)),
                Err(e) => report.push(PackageFetch { spec: name.to_string(), ok: false, cached: false, error: Some(e.to_string()) }),
            }
        }
    }
    let mut seen: HashSet<String> = HashSet::new();
    while let Some(spec) = queue.pop_front() {
        let key = spec.to_string();
        if !seen.insert(key.clone()) || seen.len() > 400 {
            continue;
        }
        let cached = sh.packages.data().and_then(|d| d.obtain(&spec)).is_some() || sh.packages.cache().and_then(|c| c.obtain(&spec)).is_some();
        match sh.packages.obtain(&spec) {
            Ok(fs) => {
                let mut texts = vec![];
                all_typ_texts(fs.path(), &mut texts);
                for t in texts {
                    queue.extend(packages_in(&t));
                }
                report.push(PackageFetch { spec: key, ok: true, cached, error: None });
            }
            Err(e) => report.push(PackageFetch { spec: key, ok: false, cached: false, error: Some(e.to_string()) }),
        }
    }
    report
}
