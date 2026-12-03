//! Écritures de fichiers qui ne laissent jamais un fichier à moitié écrit : on écrit dans un fichier
//! voisin au nom unique, puis on le renomme. Une coupure ou un plantage pendant l'écriture laisse
//! donc l'ancienne version intacte (au lieu d'un fichier vide).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static COUNTER: AtomicU64 = AtomicU64::new(0);

fn temp_sibling(path: &Path) -> PathBuf {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "fichier".into());
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    path.with_file_name(format!(".{name}.{}-{n}.typhive-tmp", std::process::id()))
}

fn write_temp(tmp: &Path, bytes: &[u8], private: bool) -> std::io::Result<()> {
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    if private {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    #[cfg(not(unix))]
    let _ = private;
    let mut f = opts.open(tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    Ok(())
}

fn write_inner(path: &Path, bytes: &[u8], private: bool) -> std::io::Result<()> {
    // Un lien symbolique doit rester un lien : on écrit alors à travers lui.
    if std::fs::symlink_metadata(path).map(|m| m.file_type().is_symlink()).unwrap_or(false) {
        return std::fs::write(path, bytes);
    }
    let tmp = temp_sibling(path);
    if let Err(e) = write_temp(&tmp, bytes, private) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    // Garde les droits du fichier remplacé (script exécutable, lecture seule déjà refusée plus haut par le système).
    if !private {
        if let Ok(m) = std::fs::metadata(path) {
            let _ = std::fs::set_permissions(&tmp, m.permissions());
        }
    }
    match std::fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(first) => {
            // Windows : le fichier est parfois momentanément verrouillé (antivirus, indexation). Un nouvel essai, puis écriture directe.
            std::thread::sleep(std::time::Duration::from_millis(40));
            if std::fs::rename(&tmp, path).is_ok() {
                return Ok(());
            }
            let _ = std::fs::remove_file(&tmp);
            if path.is_dir() {
                return Err(first);
            }
            std::fs::write(path, bytes)
        }
    }
}

/// Écrit `bytes` dans `path` de façon atomique (le dossier parent est créé au besoin).
pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(p) = path.parent() {
        std::fs::create_dir_all(p)?;
    }
    write_inner(path, bytes, false)
}

/// Comme `write_atomic`, mais le fichier est créé lisible par son seul propriétaire (jetons).
/// Les droits sont posés dès la création : il n'y a jamais d'instant où le fichier est lisible par d'autres.
pub fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(p) = path.parent() {
        std::fs::create_dir_all(p)?;
    }
    write_inner(path, bytes, true)
}

/// Supprime les fichiers temporaires oubliés par un plantage dans ce dossier (hors sous-dossiers).
pub fn sweep_temp(dir: &Path) {
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            if e.file_name().to_string_lossy().ends_with(".typhive-tmp") {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_content_and_leaves_no_temp_file() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.txt");
        write_atomic(&p, b"un").unwrap();
        write_atomic(&p, b"deux").unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), b"deux");
        let names: Vec<_> = std::fs::read_dir(d.path()).unwrap().flatten().map(|e| e.file_name()).collect();
        assert_eq!(names.len(), 1, "{names:?}");
    }

    #[test]
    fn many_threads_never_fail_nor_corrupt() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("shared.json");
        let hs: Vec<_> = (0..8)
            .map(|t| {
                let p = p.clone();
                std::thread::spawn(move || {
                    for i in 0..100 {
                        write_atomic(&p, format!("{{\"t\":{t},\"i\":{i}}}").as_bytes()).unwrap();
                    }
                })
            })
            .collect();
        for h in hs {
            h.join().unwrap();
        }
        let v: serde_json::Value = serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert!(v["t"].is_number());
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn private_file_is_never_world_readable() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("t/x.token");
        write_private(&p, b"secret").unwrap();
        assert_eq!(std::fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600);
        write_private(&p, b"secret2").unwrap();
        assert_eq!(std::fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[cfg(unix)]
    #[test]
    fn keeps_permissions_and_symlinks() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("run.sh");
        std::fs::write(&p, "a").unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        write_atomic(&p, b"b").unwrap();
        assert_eq!(std::fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o755);
        let link = d.path().join("lien");
        std::os::unix::fs::symlink(&p, &link).unwrap();
        write_atomic(&link, b"c").unwrap();
        assert!(std::fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read(&p).unwrap(), b"c");
    }

    #[test]
    fn sweeps_forgotten_temp_files() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join(".a.1-0.typhive-tmp"), "x").unwrap();
        std::fs::write(d.path().join("a.txt"), "x").unwrap();
        sweep_temp(d.path());
        assert!(!d.path().join(".a.1-0.typhive-tmp").exists());
        assert!(d.path().join("a.txt").exists());
    }
}
