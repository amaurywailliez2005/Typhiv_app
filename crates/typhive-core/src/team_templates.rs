//! Modèles partagés par une équipe, ou par une seule sous-équipe.
//!
//! Ils sont rangés dans le dépôt privé de l'espace (`typhive-equipe` ou `typhive-equipe-<sous-équipe>`, celui des rappels
//! et des discussions), dossier `modeles/`, un sous-dossier par modèle avec son `template.json`. Ils ont donc les mêmes
//! lecteurs que les rappels, et suivent la sous-équipe si on la renomme.
//!
//! Tous les membres peuvent utiliser un modèle et en ajouter. Le changer ou le supprimer est réservé à la personne qui l'a
//! ajouté et aux administrateurs de l'équipe. (C'est Typhive qui tient cette règle : sur github.com, une personne qui a le
//! droit d'écrire dans le dépôt pourrait la contourner ; l'historique du dépôt garde alors l'ancien modèle.)
//!
//! Une copie est gardée sur l'ordinateur : hors ligne, les modèles restent utilisables.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::error::{Error, Result};
use crate::github::GitHub;
use crate::team::{ensure_space, space_repo};
use crate::templates::{meta_json, read_repo_zip, slug, Files, Meta, TemplateInfo};

/// Dossier des modèles dans le dépôt de l'espace.
pub const DIR: &str = "modeles";
pub const MAX_FILES: usize = 200;
pub const MAX_FILE: usize = 10_000_000;
pub const MAX_TOTAL: usize = 25_000_000;
pub const MAX_NAME: usize = 100;

// ───────────────────────── copie gardée sur l'ordinateur ─────────────────────────

fn zip_file(data: &Path, org: &str, repo: &str) -> PathBuf {
    data.join("templates").join("teams").join(format!("{}__{repo}.zip", org.to_lowercase()))
}

/// Identifiant d'un modèle d'équipe : `team:<équipe>/<dépôt>:<dossier>`.
fn split_id(id: &str) -> Option<(&str, &str, &str)> {
    let (full, folder) = id.strip_prefix("team:")?.rsplit_once(':')?;
    let (org, repo) = full.split_once('/')?;
    let ok = |s: &str| !s.is_empty() && !s.starts_with('.') && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    (ok(org) && ok(repo) && ok(folder)).then_some((org, repo, folder))
}

/// Modèles connus d'un espace (dernière copie lue ; vide si l'équipe n'en a pas). `label` : le nom montré comme origine.
pub fn list(data: &Path, org: &str, sub: Option<&str>, label: &str) -> Vec<TemplateInfo> {
    let repo = space_repo(sub);
    let zip = zip_file(data, org, &repo);
    if !zip.is_file() {
        return vec![];
    }
    let mut v: Vec<TemplateInfo> = read_repo_zip(&zip, false, Some(DIR))
        .unwrap_or_default()
        .into_iter()
        .map(|(folder, (meta, preview, _))| TemplateInfo::shared(format!("team:{org}/{repo}:{folder}"), &folder, meta, label, preview))
        .collect();
    v.sort_by_key(|t| t.name.to_lowercase());
    v
}

/// Nom, description, auteur, aperçu et fichiers d'un modèle (copie locale).
fn read(data: &Path, id: &str) -> Result<(Meta, Option<Vec<u8>>, Files)> {
    let gone = || Error::msg("Ce modèle n'est plus dans l'équipe : actualisez la liste.");
    let (org, repo, folder) = split_id(id).ok_or_else(gone)?;
    let zip = zip_file(data, org, repo);
    if !zip.is_file() {
        return Err(gone());
    }
    read_repo_zip(&zip, true, Some(DIR))?.remove(folder).ok_or_else(gone)
}

pub fn files(data: &Path, id: &str) -> Result<Files> {
    Ok(read(data, id)?.2)
}

/// Copie un modèle de l'équipe dans « Mes modèles », pour en changer le contenu. Renvoie l'identifiant `mine:x`.
pub fn copy_to_mine(data: &Path, id: &str) -> Result<String> {
    let (meta, _, files) = read(data, id)?;
    let name = if meta.name.trim().is_empty() { split_id(id).map(|x| x.2).unwrap_or("modele").to_string() } else { meta.name };
    crate::templates::add_mine(data, &name, &meta.description, &files)
}

/// Relit les modèles d'un espace. Rien n'est téléchargé s'ils n'ont pas changé. `at` : version à lire (sinon la dernière).
pub async fn refresh(gh: &GitHub, data: &Path, org: &str, sub: Option<&str>, at: Option<&str>) -> Result<()> {
    let repo = space_repo(sub);
    let zip = zip_file(data, org, &repo);
    let stamp = zip.with_extension("version");
    let forget = || {
        let _ = std::fs::remove_file(&zip);
        let _ = std::fs::remove_file(&stamp);
    };
    let Some((branch, root)) = gh.root_entries(org, &repo, at).await? else {
        forget(); // pas encore de dépôt, ou plus d'accès à cet espace
        return Ok(());
    };
    let Some(version) = root.into_iter().find(|(name, _)| name == DIR).map(|(_, sha)| sha) else {
        forget();
        return Ok(());
    };
    if zip.is_file() && std::fs::read_to_string(&stamp).is_ok_and(|v| v == version) {
        return Ok(());
    }
    let bytes = gh.archive(org, &repo, at.unwrap_or(&branch)).await?;
    std::fs::create_dir_all(zip.parent().unwrap())?;
    let tmp = zip.with_extension("part");
    std::fs::write(&tmp, &bytes)?;
    // L'archive est vérifiée avant de remplacer la copie précédente.
    if let Err(e) = read_repo_zip(&tmp, false, Some(DIR)) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    std::fs::rename(&tmp, &zip)?;
    std::fs::write(&stamp, version)?;
    Ok(())
}

// ───────────────────────── ajouter, changer, supprimer ─────────────────────────

/// Chemin d'un fichier de modèle : relatif, sans « .. » ni dossier `.git`, en barres « / ».
fn safe_path(p: &str) -> bool {
    p.len() <= 300 && !p.contains(['\\', ':', '\0']) && p.split('/').all(|c| !c.is_empty() && c != "." && c != ".." && !c.eq_ignore_ascii_case(".git"))
}

fn check_name(name: &str) -> Result<&str> {
    let n = name.trim();
    if n.is_empty() {
        return Err(Error::msg("Donnez un nom au modèle."));
    }
    if n.chars().count() > MAX_NAME {
        return Err(Error::msg(format!("Nom de modèle trop long ({MAX_NAME} caractères au plus).")));
    }
    Ok(n)
}

fn check_files(files: &Files) -> Result<()> {
    if files.is_empty() {
        return Err(Error::msg("Ce modèle ne contient aucun fichier."));
    }
    if files.len() > MAX_FILES {
        return Err(Error::msg(format!("Ce modèle contient trop de fichiers ({} ; {MAX_FILES} au plus).", files.len())));
    }
    if let Some(p) = files.keys().find(|p| !safe_path(p)) {
        return Err(Error::msg(format!("Nom de fichier refusé dans le modèle : « {p} ».")));
    }
    if let Some(p) = files.iter().find(|(_, b)| b.len() > MAX_FILE).map(|(p, _)| p) {
        return Err(Error::msg(format!("Fichier trop lourd dans le modèle : « {p} » ({} Mo au plus).", MAX_FILE / 1_000_000)));
    }
    if files.values().map(Vec::len).sum::<usize>() > MAX_TOTAL {
        return Err(Error::msg(format!("Modèle trop lourd ({} Mo au plus) : allégez d'abord ses images.", MAX_TOTAL / 1_000_000)));
    }
    Ok(())
}

/// Un nom de dossier libre (« rapport », sinon « rapport-2 »…) parmi les fichiers déjà présents dans le dépôt.
fn free_folder(remote: &[String], name: &str) -> String {
    let base: String = slug(name).chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(60).collect();
    let base = match base.trim_matches('-') {
        "" => "modele",
        b => b,
    };
    let taken = |f: &str| remote.iter().any(|p| p.to_lowercase().starts_with(&format!("{DIR}/{f}/")));
    (1..).map(|i| if i == 1 { base.to_string() } else { format!("{base}-{i}") }).find(|f| !taken(f)).unwrap()
}

/// Un changement : l'organisation, la sous-équipe (`None` : toute l'équipe) et la personne connectée.
pub struct Place<'a> {
    pub org: &'a str,
    pub sub: Option<&'a str>,
    pub who: &'a str,
}

/// Le contenu à mettre dans un modèle : ses fichiers, et l'image de sa première page si on a pu la faire.
pub struct Content {
    pub files: Files,
    pub preview: Option<Vec<u8>>,
}

/// Dossier d'un modèle existant, si la personne a le droit de le changer (elle l'a ajouté, ou elle est administratrice).
async fn may_change(gh: &GitHub, data: &Path, at: &Place<'_>, id: &str) -> Result<(String, Meta)> {
    refresh(gh, data, at.org, at.sub, None).await?;
    let (meta, _, _) = read(data, id)?;
    let (org, repo, folder) = split_id(id).ok_or_else(|| Error::msg("Modèle inconnu."))?;
    if !org.eq_ignore_ascii_case(at.org) || repo != space_repo(at.sub) {
        return Err(Error::msg("Modèle inconnu."));
    }
    if !meta.author.eq_ignore_ascii_case(at.who) {
        let admin = gh.org_memberships().await?.iter().any(|m| m.organization.login.eq_ignore_ascii_case(at.org) && m.role == "admin");
        if !admin {
            return Err(Error::msg("Seuls la personne qui a ajouté ce modèle et les administrateurs de l'équipe peuvent le changer."));
        }
    }
    Ok((folder.to_string(), meta))
}

async fn remote_files(gh: &GitHub, at: &Place<'_>) -> Result<(String, Vec<String>)> {
    let repo = space_repo(at.sub);
    if let Some(x) = gh.repo_files(at.org, &repo).await? {
        return Ok(x);
    }
    ensure_space(gh, at.org, at.sub).await?;
    gh.repo_files(at.org, &repo)
        .await?
        .ok_or_else(|| Error::msg(format!("Impossible d'enregistrer le modèle : le dépôt « {}/{repo} » est introuvable ou vous n'y avez pas accès.", at.org)))
}

/// Ajoute un modèle (`id` absent : `content` obligatoire), ou change celui qui existe : son nom, sa description et, si
/// `content` est donné, tous ses fichiers. La copie locale est mise à jour.
pub async fn save(gh: &GitHub, data: &Path, at: &Place<'_>, id: Option<&str>, name: &str, description: &str, content: Option<Content>) -> Result<()> {
    let name = check_name(name)?;
    if let Some(c) = &content {
        check_files(&c.files)?;
    } else if id.is_none() {
        return Err(Error::msg("Ce modèle ne contient aucun fichier."));
    }
    let old = match id {
        Some(id) => Some(may_change(gh, data, at, id).await?),
        None => None,
    };
    let (branch, remote) = remote_files(gh, at).await?;
    let (folder, author, verb) = match &old {
        Some((folder, meta)) => (folder.clone(), meta.author.clone(), "modifié"),
        None => (free_folder(&remote, name), at.who.to_string(), "ajouté"),
    };
    let base = format!("{DIR}/{folder}");
    let mut changes: BTreeMap<String, Option<Vec<u8>>> = BTreeMap::new();
    if let Some(c) = content {
        for r in remote.iter().filter(|r| r.starts_with(&format!("{base}/"))) {
            changes.insert(r.clone(), None);
        }
        for (p, b) in c.files {
            changes.insert(format!("{base}/{p}"), Some(b));
        }
        if let Some(p) = c.preview.filter(|p| p.len() < 400_000) {
            changes.insert(format!("{base}/preview.png"), Some(p));
        }
    }
    changes.insert(format!("{base}/template.json"), Some(meta_json(name, description, &author)?));
    let commit = gh.commit_files(at.org, &space_repo(at.sub), &branch, &changes.into_iter().collect::<Vec<_>>(), &format!("Modèle {verb} : {name}")).await?;
    refresh(gh, data, at.org, at.sub, Some(&commit)).await
}

/// Retire un modèle de l'équipe. Les projets déjà créés avec lui ne changent pas.
pub async fn remove(gh: &GitHub, data: &Path, at: &Place<'_>, id: &str) -> Result<()> {
    let (folder, meta) = may_change(gh, data, at, id).await?;
    let (branch, remote) = remote_files(gh, at).await?;
    let changes: Vec<_> = remote.into_iter().filter(|r| r.starts_with(&format!("{DIR}/{folder}/"))).map(|r| (r, None)).collect();
    if changes.is_empty() {
        return refresh(gh, data, at.org, at.sub, None).await; // un collègue vient de le retirer
    }
    let commit = gh.commit_files(at.org, &space_repo(at.sub), &branch, &changes, &format!("Modèle supprimé : {}", meta.name)).await?;
    refresh(gh, data, at.org, at.sub, Some(&commit)).await
}
