//! Sauvegardes locales automatiques (pour travailler sans Git) : les N dernières versions d'un projet,
//! stockées en zip dans le dossier de données de Typhive.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::error::{Error, Result};
use crate::tools::{extract_zip, is_skipped, zip_flat};

pub const KEEP: usize = 20;
/// Place maximale occupée par les sauvegardes d'un même projet : au-delà, les plus anciennes sont supprimées (deux restent toujours).
pub const MAX_TOTAL_BYTES: u64 = 1_500_000_000;
/// Un projet plus lourd n'est pas recompressé toutes les dix minutes.
pub const MAX_PROJECT_BYTES: u64 = 800_000_000;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Backup {
    /// nom du fichier (sert d'identifiant)
    pub id: String,
    /// secondes depuis 1970
    pub time: u64,
    pub bytes: u64,
}

fn project_dir(data: &Path, root: &Path) -> PathBuf {
    let mut h = DefaultHasher::new();
    root.to_string_lossy().hash(&mut h);
    let name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let safe: String = name.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    data.join("backups").join(format!("{safe}-{:08x}", h.finish() as u32))
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Taille jusqu'à laquelle un fichier compte par son contenu dans l'empreinte.
const SMALL_FILE: u64 = 256 * 1024;

/// Empreinte du contenu du projet pour ne pas sauvegarder deux fois la même chose, et taille totale des fichiers
/// concernés. Les petits fichiers (le texte : .typ, .bib…) comptent par leur contenu : une modification de même taille
/// faite dans la même seconde que la sauvegarde précédente n'est pas manquée ; les gros (images, PDF) par leur taille et
/// leur date précise, pour rester rapide.
fn fingerprint(root: &Path) -> (u64, u64) {
    let mut h = DefaultHasher::new();
    let mut total = 0u64;
    let mut files: Vec<_> = walkdir::WalkDir::new(root)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter(|e| e.path().strip_prefix(root).map(|r| !is_skipped(r, false)).unwrap_or(false))
        .collect();
    files.sort_by(|a, b| a.path().cmp(b.path()));
    for e in files {
        e.path().strip_prefix(root).ok().hash(&mut h);
        if let Ok(m) = e.metadata() {
            total += m.len();
            m.len().hash(&mut h);
            m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos()).hash(&mut h);
            if m.len() <= SMALL_FILE {
                std::fs::read(e.path()).ok().hash(&mut h);
            }
        }
    }
    (h.finish(), total)
}

/// Le projet a changé de dossier : ses sauvegardes le suivent.
pub fn follow(data: &Path, from: &Path, to: &Path) {
    let (a, b) = (project_dir(data, from), project_dir(data, to));
    if a.is_dir() && !b.exists() {
        let _ = std::fs::rename(a, b);
    }
}

pub fn list(data: &Path, root: &Path) -> Vec<Backup> {
    let dir = project_dir(data, root);
    let mut v = std::fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let stem = name.strip_suffix(".zip")?;
            let mut parts = stem.split('-');
            let time = parts.next()?.parse::<u64>().ok()?;
            // Numéro d'ordre (« s003 ») : départage les sauvegardes faites dans la même seconde. Anciens noms : 0.
            let seq = parts.next().and_then(|p| p.strip_prefix('s')).and_then(|n| n.parse::<u32>().ok()).unwrap_or(0);
            let md = e.metadata().ok();
            let mtime = md.as_ref().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos()).unwrap_or(0);
            Some((seq, mtime, Backup { id: name, time, bytes: md.map(|m| m.len()).unwrap_or(0) }))
        })
        .collect::<Vec<_>>();
    // Plus récente d'abord ; deux sauvegardes dans la même seconde sont départagées par leur numéro d'ordre
    // (la date du fichier n'est pas assez précise sur tous les systèmes).
    v.sort_by(|a, b| b.2.time.cmp(&a.2.time).then(b.0.cmp(&a.0)).then(b.1.cmp(&a.1)).then(b.2.id.cmp(&a.2.id)));
    let v: Vec<Backup> = v.into_iter().map(|x| x.2).collect();
    v
}

/// Garde les `KEEP` plus récentes, dans la limite de place `MAX_TOTAL_BYTES` (les deux dernières restent toujours).
fn prune(data: &Path, root: &Path) {
    prune_with(data, root, KEEP, MAX_TOTAL_BYTES);
}

/// Cœur de `prune`, avec des limites réglables (pour les tests).
pub fn prune_with(data: &Path, root: &Path, keep: usize, max_total: u64) {
    let dir = project_dir(data, root);
    let all = list(data, root);
    let mut total: u64 = all.iter().take(keep).map(|b| b.bytes).sum();
    for (i, old) in all.iter().enumerate() {
        let too_many = i >= keep;
        let too_big = i >= 2 && total > max_total;
        if too_many || too_big {
            let _ = std::fs::remove_file(dir.join(&old.id));
            if !too_many {
                total = total.saturating_sub(old.bytes);
            }
        }
    }
}

/// Crée une sauvegarde si le projet a changé depuis la dernière. `None` = rien de nouveau.
pub fn create(data: &Path, root: &Path) -> Result<Option<Backup>> {
    let dir = project_dir(data, root);
    std::fs::create_dir_all(&dir)?;
    let (fp, total) = fingerprint(root);
    let marker = dir.join("last.fp");
    if std::fs::read_to_string(&marker).ok().and_then(|s| s.trim().parse::<u64>().ok()) == Some(fp) {
        return Ok(None);
    }
    if total > MAX_PROJECT_BYTES {
        return Err(Error::msg("Projet trop volumineux pour la sauvegarde automatique (plus de 800 Mo) : utilisez Git ou exportez un zip."));
    }
    let t = now();
    // Numéro d'ordre = 1 de plus que la plus grande sauvegarde déjà faite pendant cette même seconde.
    let seq = std::fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let n = e.file_name().to_string_lossy().into_owned();
            let mut p = n.strip_suffix(".zip")?.split('-');
            if p.next()?.parse::<u64>().ok()? != t {
                return None;
            }
            Some(p.next().and_then(|x| x.strip_prefix('s')).and_then(|x| x.parse::<u32>().ok()).unwrap_or(0))
        })
        .max()
        .map(|m| m + 1)
        .unwrap_or(0);
    let name = format!("{t}-s{seq:03}-{:04x}.zip", fp as u16);
    let dest = dir.join(&name);
    zip_flat(root, &dest)?;
    std::fs::write(&marker, fp.to_string())?;
    prune(data, root);
    let bytes = std::fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
    Ok(Some(Backup { id: name, time: t, bytes }))
}

/// Déplace tout le contenu de `src` dans `dst` (même disque : simple renommage ; sinon copie).
fn move_tree(src: &Path, dst: &Path) -> Result<()> {
    for e in walkdir::WalkDir::new(src).min_depth(1).into_iter().filter_map(|e| e.ok()) {
        let Ok(rel) = e.path().strip_prefix(src) else { continue };
        let to = dst.join(rel);
        if e.file_type().is_dir() {
            std::fs::create_dir_all(&to)?;
        } else if e.file_type().is_file() {
            if let Some(p) = to.parent() {
                std::fs::create_dir_all(p)?;
            }
            if std::fs::rename(e.path(), &to).is_err() {
                std::fs::copy(e.path(), &to)?;
            }
        }
    }
    Ok(())
}

/// Remet le projet dans l'état d'une sauvegarde. L'état actuel est d'abord sauvegardé : la restauration est réversible.
///
/// Ordre voulu : (1) la sauvegarde choisie est extraite dans un dossier de préparation — si elle est illisible, le projet
/// n'a pas bougé ; (2) l'état actuel est sauvegardé (ce qui peut supprimer la plus ancienne archive, sans conséquence
/// puisque son contenu est déjà prêt) ; (3) seulement alors le projet est vidé puis rempli.
pub fn restore(data: &Path, root: &Path, id: &str) -> Result<usize> {
    if id.contains(['/', '\\']) || id.contains("..") {
        return Err(Error::msg("Sauvegarde inconnue."));
    }
    let dir = project_dir(data, root);
    let zip = dir.join(id);
    if !zip.is_file() {
        return Err(Error::msg("Cette sauvegarde n'existe plus."));
    }
    let stage = root.join(".typhive").join("restauration");
    let _ = std::fs::remove_dir_all(&stage);
    let n = match extract_zip(&zip, &stage, false) {
        Ok(n) => n,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&stage);
            return Err(Error::msg(format!("Cette sauvegarde est illisible, le projet n'a pas été modifié ({e}).")));
        }
    };
    let _ = std::fs::remove_file(dir.join("last.fp"));
    if let Err(e) = create(data, root) {
        let _ = std::fs::remove_dir_all(&stage);
        return Err(Error::msg(format!("Impossible de sauvegarder l'état actuel avant la restauration, le projet n'a pas été modifié ({e}).")));
    }
    let mut first_err: Option<Error> = None;
    for e in walkdir::WalkDir::new(root).contents_first(true).into_iter().filter_map(|e| e.ok()) {
        let Ok(rel) = e.path().strip_prefix(root) else { continue };
        if rel.as_os_str().is_empty() || is_skipped(rel, false) {
            continue;
        }
        if e.file_type().is_file() {
            if let Err(err) = std::fs::remove_file(e.path()) {
                first_err.get_or_insert(err.into());
            }
        } else if e.file_type().is_dir() {
            let _ = std::fs::remove_dir(e.path()); // seulement si vide
        }
    }
    let moved = move_tree(&stage, root);
    let _ = std::fs::remove_dir_all(&stage);
    let _ = std::fs::remove_file(dir.join("last.fp"));
    moved?;
    match first_err {
        Some(e) => Err(Error::msg(format!("Certains fichiers n'ont pas pu être remplacés ({e}). L'état précédent est dans les sauvegardes."))),
        None => Ok(n),
    }
}
