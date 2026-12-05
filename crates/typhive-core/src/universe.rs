//! Catalogue des modèles officiels de Typst (Typst Universe, https://typst.app/universe).
//!
//! Le site publie un index JSON de tous les paquets ; ceux qui ont une clé `template` sont des modèles de projet.
//! On en garde la dernière version de chacun dans un cache local (la recherche marche donc hors ligne après un
//! premier chargement), on télécharge à la demande leur vignette (première page) et, pour créer un projet,
//! l'archive du paquet dont on extrait seulement le dossier du modèle — comme le fait `typst init`.

use std::io::Read;
use std::path::{Path, PathBuf};

use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::fsx;

pub const BASE: &str = "https://packages.typst.org/preview";

const MAX_INDEX: usize = 60_000_000;
const MAX_THUMB: usize = 3_000_000;
const MAX_ARCHIVE: usize = 60_000_000;
const MAX_UNPACKED: u64 = 120_000_000;
const MAX_ENTRIES: usize = 5_000;
/// Au-delà, l'index mis en cache est considéré comme à rafraîchir.
pub const STALE_SECS: i64 = 24 * 3600;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct UniTemplate {
    pub name: String,
    pub version: String,
    pub description: String,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(default)]
    pub disciplines: Vec<String>,
    #[serde(default)]
    pub keywords: Vec<String>,
    #[serde(default)]
    pub authors: Vec<String>,
    /// Dossier du modèle dans l'archive du paquet (« template » en général).
    pub template_path: String,
    /// Fichier principal du modèle, relatif à `template_path`.
    pub entrypoint: String,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Serialize, Deserialize, Default)]
struct Cache {
    fetched: i64,
    items: Vec<UniTemplate>,
}

/// Contenu du catalogue tel que le voit l'interface.
#[derive(Debug, Clone, Serialize, Default)]
pub struct Catalog {
    pub items: Vec<UniTemplate>,
    /// Date (secondes Unix) du dernier téléchargement, ou `None` si le catalogue n'a jamais été chargé.
    pub fetched: Option<i64>,
    pub stale: bool,
}

fn universe_dir(data: &Path) -> PathBuf {
    data.join("templates").join("universe")
}

pub fn valid_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 80 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_') && !s.starts_with(['-', '_'])
}

pub fn valid_version(s: &str) -> bool {
    parse_version(s).is_some()
}

fn parse_version(s: &str) -> Option<(u64, u64, u64)> {
    let mut it = s.split('.');
    let a = it.next()?.parse().ok()?;
    let b = it.next()?.parse().ok()?;
    let c = it.next()?.parse().ok()?;
    if it.next().is_some() || s.len() > 30 {
        return None;
    }
    Some((a, b, c))
}

fn strings(v: &serde_json::Value, key: &str) -> Vec<String> {
    v.get(key).and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|s| s.as_str().map(|s| s.to_string())).collect()).unwrap_or_default()
}

/// Ne garde de l'index que les modèles, dans leur dernière version, triés par nom.
pub fn parse_index(json: &str) -> Result<Vec<UniTemplate>> {
    let all: Vec<serde_json::Value> = serde_json::from_str(json).map_err(|e| Error::msg(format!("Catalogue Typst illisible : {e}")))?;
    let mut best: std::collections::BTreeMap<String, ((u64, u64, u64), UniTemplate)> = Default::default();
    for e in all {
        let Some(tpl) = e.get("template").filter(|t| t.is_object()) else { continue };
        let (Some(name), Some(version)) = (e.get("name").and_then(|v| v.as_str()), e.get("version").and_then(|v| v.as_str())) else { continue };
        let Some(ver) = parse_version(version) else { continue };
        if !valid_name(name) {
            continue;
        }
        let path = tpl.get("path").and_then(|v| v.as_str()).unwrap_or("template").trim_matches('/').to_string();
        if !safe_rel(&path) {
            continue;
        }
        let item = UniTemplate {
            name: name.to_string(),
            version: version.to_string(),
            description: e.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            categories: strings(&e, "categories"),
            disciplines: strings(&e, "disciplines"),
            keywords: strings(&e, "keywords"),
            authors: strings(&e, "authors"),
            template_path: path,
            entrypoint: tpl.get("entrypoint").and_then(|v| v.as_str()).unwrap_or("main.typ").to_string(),
            updated_at: e.get("updatedAt").and_then(|v| v.as_i64()).unwrap_or(0),
        };
        match best.get(name) {
            Some((old, _)) if *old >= ver => {}
            _ => {
                best.insert(name.to_string(), (ver, item));
            }
        }
    }
    Ok(best.into_values().map(|(_, t)| t).collect())
}

/// Chemin relatif sans `..`, sans lettre de lecteur ni racine ; vide accepté (= racine de l'archive).
fn safe_rel(p: &str) -> bool {
    !p.contains(':')
        && !p.starts_with(['/', '\\'])
        && !p.split(['/', '\\']).any(|c| c == "..")
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// Catalogue en cache (aucun accès réseau).
pub fn load(data: &Path) -> Catalog {
    let cache: Cache = std::fs::read_to_string(universe_dir(data).join("index.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    let fetched = (cache.fetched > 0).then_some(cache.fetched);
    Catalog { stale: fetched.map(|f| now() - f > STALE_SECS).unwrap_or(true), items: cache.items, fetched }
}

fn client() -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent(concat!("typhive/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| Error::msg(e.to_string()))
}

async fn get(url: &str, max: usize) -> Result<Vec<u8>> {
    let resp = client()?.get(url).send().await.map_err(|e| Error::msg(format!("Réseau indisponible : {e}")))?;
    if !resp.status().is_success() {
        return Err(Error::msg(format!("Le catalogue Typst a répondu {}.", resp.status().as_u16())));
    }
    if resp.content_length().map(|n| n as usize > max).unwrap_or(false) {
        return Err(Error::msg("Fichier du catalogue Typst trop volumineux."));
    }
    let bytes = resp.bytes().await.map_err(|e| Error::msg(format!("Réseau indisponible : {e}")))?;
    if bytes.len() > max {
        return Err(Error::msg("Fichier du catalogue Typst trop volumineux."));
    }
    Ok(bytes.to_vec())
}

/// Télécharge l'index et remplace le cache. Renvoie le nombre de modèles.
pub async fn refresh(data: &Path, base: &str) -> Result<usize> {
    let bytes = get(&format!("{base}/index.json"), MAX_INDEX).await?;
    let items = parse_index(&String::from_utf8_lossy(&bytes))?;
    if items.is_empty() {
        return Err(Error::msg("Le catalogue Typst ne contient aucun modèle (réponse inattendue)."));
    }
    let n = items.len();
    let cache = Cache { fetched: now(), items };
    fsx::write_atomic(&universe_dir(data).join("index.json"), serde_json::to_string(&cache)?.as_bytes())?;
    Ok(n)
}

fn image_mime(b: &[u8]) -> Option<&'static str> {
    if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else if b.starts_with(b"\x89PNG") {
        Some("image/png")
    } else if b.starts_with(&[0xFF, 0xD8]) {
        Some("image/jpeg")
    } else {
        None
    }
}

fn data_url(b: &[u8]) -> Option<String> {
    image_mime(b).map(|m| format!("data:{m};base64,{}", base64::engine::general_purpose::STANDARD.encode(b)))
}

/// Adresse de l'aperçu (première page) d'un modèle sur Typst Universe : petite image (~15 Ko) pour la liste,
/// grande (jusqu'à ~500 Ko) quand on agrandit. Vérifié en décembre 2026 sur plusieurs modèles.
pub fn thumb_url(base: &str, name: &str, version: &str, large: bool) -> String {
    let base = base.trim_end_matches('/');
    if large {
        format!("{base}/thumbnails/{name}-{version}.webp")
    } else {
        format!("{base}/thumbnails/{name}-{version}-small.webp")
    }
}

/// Aperçu d'un modèle, en data URL. Rien n'est gardé sur le disque (l'interface le garde en mémoire le temps de la
/// session) : parcourir des centaines de modèles ne remplit pas l'ordinateur. Hors ligne : pas d'aperçu.
pub async fn thumb(data: &Path, base: &str, name: &str, version: &str, large: bool) -> Result<String> {
    if !valid_name(name) || !valid_version(version) {
        return Err(Error::msg("Modèle inconnu."));
    }
    // Anciennes versions : vignettes rangées sur le disque. On fait le ménage une fois.
    let old = universe_dir(data).join("thumbs");
    if old.is_dir() {
        let _ = std::fs::remove_dir_all(&old);
    }
    let bytes = get(&thumb_url(base, name, version, large), MAX_THUMB).await?;
    data_url(&bytes).ok_or_else(|| Error::msg("Aperçu illisible."))
}

/// Extrait le dossier `template_path` d'une archive `.tar.gz` de paquet dans `dest` (créé au besoin).
/// Renvoie le nombre de fichiers écrits.
pub fn extract_template(archive: &Path, template_path: &str, dest: &Path) -> Result<usize> {
    let prefix = template_path.trim_matches('/');
    if !safe_rel(prefix) {
        return Err(Error::msg("Modèle invalide."));
    }
    let file = std::fs::File::open(archive)?;
    let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(file));
    let (mut count, mut total) = (0usize, 0u64);
    std::fs::create_dir_all(dest)?;
    for (i, entry) in tar.entries().map_err(|e| Error::msg(format!("Archive de modèle illisible : {e}")))?.enumerate() {
        if i > MAX_ENTRIES {
            return Err(Error::msg("Archive de modèle trop grande."));
        }
        let mut entry = entry.map_err(|e| Error::msg(format!("Archive de modèle illisible : {e}")))?;
        let kind = entry.header().entry_type();
        if !(kind.is_file() || kind.is_dir()) {
            continue; // liens symboliques et fichiers spéciaux ignorés
        }
        let raw = entry.path().map_err(|e| Error::msg(e.to_string()))?.to_string_lossy().replace('\\', "/");
        let path = raw.trim_start_matches("./");
        if !safe_rel(path) {
            continue;
        }
        let rel = if prefix.is_empty() {
            path
        } else if let Some(r) = path.strip_prefix(prefix).and_then(|r| r.strip_prefix('/')) {
            r
        } else {
            continue;
        };
        if rel.is_empty() {
            continue;
        }
        let out = dest.join(rel);
        if kind.is_dir() {
            std::fs::create_dir_all(&out)?;
            continue;
        }
        total += entry.header().size().unwrap_or(0);
        if total > MAX_UNPACKED {
            return Err(Error::msg("Modèle trop volumineux une fois décompressé."));
        }
        let mut buf = Vec::new();
        entry.by_ref().take(MAX_UNPACKED).read_to_end(&mut buf)?;
        fsx::write_atomic(&out, &buf)?;
        count += 1;
    }
    Ok(count)
}

/// Télécharge (ou retrouve en cache) l'archive d'un paquet.
async fn archive(data: &Path, base: &str, name: &str, version: &str) -> Result<PathBuf> {
    let file = universe_dir(data).join("pkgs").join(format!("{name}-{version}.tar.gz"));
    if file.is_file() {
        return Ok(file);
    }
    let bytes = get(&format!("{base}/{name}-{version}.tar.gz"), MAX_ARCHIVE).await?;
    if bytes.len() < 2 || bytes[0] != 0x1f || bytes[1] != 0x8b {
        return Err(Error::msg("Archive de modèle illisible : ce n'est pas un .tar.gz."));
    }
    fsx::write_atomic(&file, &bytes)?;
    Ok(file)
}

/// Crée `parent/project_name` à partir d'un modèle du catalogue.
pub async fn instantiate(data: &Path, base: &str, name: &str, version: &str, parent: &Path, project_name: &str) -> Result<PathBuf> {
    let project_name = project_name.trim();
    crate::project::folder_name(project_name)?;
    if !valid_name(name) || !valid_version(version) {
        return Err(Error::msg("Modèle inconnu."));
    }
    let info = load(data).items.into_iter().find(|t| t.name == name && t.version == version).ok_or_else(|| Error::msg("Modèle introuvable dans le catalogue local : actualisez la liste."))?;
    let root = crate::project::new_project_dir(parent, project_name)?;
    let file = archive(data, base, name, version).await?;
    let written = std::fs::create_dir_all(parent).map_err(Error::from).and_then(|_| extract_template(&file, &info.template_path, &root));
    match written {
        Ok(0) => {
            let _ = std::fs::remove_dir_all(&root);
            Err(Error::msg("Ce modèle ne contient aucun fichier."))
        }
        Err(e) => {
            let _ = std::fs::remove_dir_all(&root);
            Err(e)
        }
        Ok(_) => {
            if !root.join(".gitignore").exists() {
                std::fs::write(root.join(".gitignore"), "build/\n.typhive/cache/\n")?;
            }
            // Le fichier principal du modèle n'est pas toujours `main.typ`.
            if info.entrypoint != "main.typ" && safe_rel(&info.entrypoint) && root.join(&info.entrypoint).is_file() {
                let _ = crate::project::set_main_file(&root, &info.entrypoint);
            }
            Ok(root)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const INDEX: &str = r#"[
      {"name":"charged-ieee","version":"0.1.3","description":"IEEE","categories":["paper"],"disciplines":["engineering"],"keywords":["ieee","journal"],"authors":["A"],"template":{"path":"template","entrypoint":"main.typ","thumbnail":"thumbnail.png"},"updatedAt":1700000000},
      {"name":"charged-ieee","version":"0.1.10","description":"IEEE récent","template":{"path":"template","entrypoint":"main.typ"}},
      {"name":"charged-ieee","version":"0.1.9","description":"IEEE ancien","template":{"path":"template","entrypoint":"main.typ"}},
      {"name":"cetz","version":"0.3.0","description":"dessin"},
      {"name":"../evil","version":"1.0.0","template":{"path":"template","entrypoint":"main.typ"}},
      {"name":"bad-path","version":"1.0.0","template":{"path":"../x","entrypoint":"main.typ"}},
      {"name":"bad-version","version":"1.x","template":{"path":"t","entrypoint":"main.typ"}},
      {"name":"zeta","version":"2.0.0","description":"Z","template":{"path":"/template/","entrypoint":"letter.typ"}}
    ]"#;

    #[test]
    fn index_keeps_only_templates_latest_version_and_safe_entries() {
        let v = parse_index(INDEX).unwrap();
        let names: Vec<_> = v.iter().map(|t| format!("{}@{}", t.name, t.version)).collect();
        assert_eq!(names, vec!["charged-ieee@0.1.10", "zeta@2.0.0"], "{names:?}");
        assert_eq!(v[0].description, "IEEE récent");
        assert_eq!(v[1].template_path, "template");
        assert_eq!(v[1].entrypoint, "letter.typ");
        assert!(parse_index("pas du json").is_err());
    }

    #[test]
    fn name_and_version_validation() {
        assert!(valid_name("charged-ieee") && valid_name("a_b1"));
        for bad in ["", "../x", "A", "a/b", "-a", "a b", "a.b"] {
            assert!(!valid_name(bad), "{bad}");
        }
        assert!(valid_version("0.1.10") && !valid_version("1.2") && !valid_version("1.2.3.4") && !valid_version("a.b.c") && !valid_version("../1.0"));
    }

    fn make_tar_gz(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut tar = tar::Builder::new(Vec::new());
        for (path, bytes) in entries {
            let mut h = tar::Header::new_gnu();
            h.set_size(bytes.len() as u64);
            h.set_mode(0o644);
            h.set_entry_type(tar::EntryType::Regular);
            // `set_path` refuse « .. » : on écrit le nom brut pour tester la défense.
            let name: &mut [u8] = &mut h.as_old_mut().name[..];
            name.fill(0);
            name[..path.len()].copy_from_slice(path.as_bytes());
            h.set_cksum();
            tar.append(&h, *bytes).unwrap();
        }
        let raw = tar.into_inner().unwrap();
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        std::io::Write::write_all(&mut gz, &raw).unwrap();
        gz.finish().unwrap()
    }

    #[test]
    fn extracts_only_the_template_folder_and_refuses_escapes() {
        let d = tempfile::tempdir().unwrap();
        let gz = make_tar_gz(&[
            ("typst.toml", b"[package]"),
            ("lib.typ", b"#let x = 1"),
            ("template/main.typ", "#import \"@preview/zeta:2.0.0\": *\n= Titre é".as_bytes()),
            ("template/sub/refs.bib", b"@book{a}"),
            ("./template/./img.bin", &[0, 1, 2]),
            ("template/../../evil.txt", b"mal"),
            ("template-autre/x.typ", b"non"),
            ("templatex", b"non"),
        ]);
        let a = d.path().join("p.tar.gz");
        std::fs::write(&a, gz).unwrap();
        let out = d.path().join("proj");
        let n = extract_template(&a, "template", &out).unwrap();
        assert_eq!(n, 3);
        assert!(std::fs::read_to_string(out.join("main.typ")).unwrap().contains("Titre é"));
        assert!(out.join("sub/refs.bib").is_file() && out.join("img.bin").is_file());
        assert!(!out.join("typst.toml").exists() && !out.join("lib.typ").exists() && !out.join("x.typ").exists());
        assert!(!d.path().join("evil.txt").exists() && !d.path().join("proj/../evil.txt").exists());
        assert!(extract_template(&a, "../x", &out).is_err());
    }

    #[test]
    fn extraction_with_root_template_path_takes_everything() {
        let d = tempfile::tempdir().unwrap();
        let a = d.path().join("p.tar.gz");
        std::fs::write(&a, make_tar_gz(&[("main.typ", b"x"), ("a/b.typ", b"y")])).unwrap();
        assert_eq!(extract_template(&a, "", &d.path().join("o")).unwrap(), 2);
    }

    #[test]
    fn image_kinds_are_recognised() {
        assert!(data_url(b"RIFF\x00\x00\x00\x00WEBPVP8 ").unwrap().starts_with("data:image/webp;base64,"));
        assert!(data_url(b"\x89PNG\r\n\x1a\n").unwrap().starts_with("data:image/png"));
        assert!(data_url(b"<html>").is_none());
    }

    #[test]
    fn empty_cache_is_stale_and_empty() {
        let d = tempfile::tempdir().unwrap();
        let c = load(d.path());
        assert!(c.items.is_empty() && c.fetched.is_none() && c.stale);
    }
}
