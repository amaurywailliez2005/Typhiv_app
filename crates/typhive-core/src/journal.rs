//! Journal d'erreurs : un simple fichier texte que l'utilisateur peut envoyer en cas de bug.
//! Les jetons et mots de passe ne sont jamais écrits (voir `redact`).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

static FILE: OnceLock<PathBuf> = OnceLock::new();
static LOCK: Mutex<()> = Mutex::new(());
const MAX_BYTES: u64 = 1_000_000;

/// Prépare le journal dans `dir` (l'ancien est conservé sous `typhive.old.log` s'il est trop gros)
/// et enregistre aussi les plantages du programme.
pub fn init(dir: &Path) {
    let _ = std::fs::create_dir_all(dir);
    let path = dir.join("typhive.log");
    if std::fs::metadata(&path).map(|m| m.len() > MAX_BYTES).unwrap_or(false) {
        let _ = std::fs::rename(&path, dir.join("typhive.old.log"));
    }
    if FILE.set(path).is_err() {
        return;
    }
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log("PLANTAGE", &info.to_string());
        previous(info);
    }));
    log("INFO", &format!("Démarrage de Typhive {} sur {}", env!("CARGO_PKG_VERSION"), std::env::consts::OS));
}

pub fn path() -> Option<PathBuf> {
    FILE.get().cloned()
}

/// Retire ce qui ressemble à un jeton ou à des identifiants dans une adresse.
pub fn redact(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for word in s.split_inclusive(char::is_whitespace) {
        let w = word.trim_end();
        let tail = &word[w.len()..];
        let secret = ["ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_"].iter().any(|p| w.contains(p));
        if secret {
            out.push_str("[jeton masqué]");
        } else if let Some(i) = w.find("://").filter(|_| w.contains('@')) {
            let at = w.rfind('@').unwrap();
            out.push_str(&w[..i + 3]);
            out.push_str("[masqué]");
            out.push_str(&w[at..]);
        } else {
            out.push_str(w);
        }
        out.push_str(tail);
    }
    out
}

pub fn log(level: &str, message: &str) {
    let Some(path) = FILE.get() else { return };
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{} [{}] {}", chrono::Utc::now().format("%Y-%m-%d %H:%M:%S UTC"), level, redact(message));
    }
}

#[cfg(test)]
mod tests {
    use super::redact;

    #[test]
    fn secrets_are_masked() {
        assert_eq!(redact("token ghp_abcdef123 fin"), "token [jeton masqué] fin");
        assert!(redact("clone https://user:pass@github.com/a/b.git ok").contains("[masqué]@github.com"));
        assert!(!redact("clone https://user:pass@github.com/a/b.git").contains("pass"));
        assert_eq!(redact("rien à cacher"), "rien à cacher");
    }
}
