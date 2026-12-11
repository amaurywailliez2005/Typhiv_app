//! Modèles de projet : 7 modèles inclus (hors ligne), des dépôts GitHub de modèles (liste mise en cache),
//! et les modèles personnels (« Enregistrer comme modèle »).
//!
//! Un dépôt de modèles contient un dossier par modèle ; chaque dossier a un `template.json`
//! (`{"name": "…", "description": "…"}`), éventuellement un `preview.png`, et les fichiers du projet.
//! Dans les fichiers texte, `{{name}}` est remplacé par le nom du projet.

use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};

use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

pub const DEFAULT_REPO: &str = "typhive-app/templates";

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TemplateInfo {
    /// `bundled:x`, `mine:x`, `repo:propriétaire/dépôt:dossier` ou `team:équipe/dépôt:dossier` (voir team_templates.rs)
    pub id: String,
    pub name: String,
    pub description: String,
    /// « Inclus », « Mes modèles » ou « propriétaire/dépôt »
    pub source: String,
    /// image PNG en data URL
    pub preview: Option<String>,
    /// Identifiant GitHub de la personne qui l'a partagé (modèles d'équipe seulement).
    pub author: Option<String>,
}

impl TemplateInfo {
    /// Modèle d'un dépôt partagé : le nom du dossier sert de nom s'il n'en a pas.
    pub(crate) fn shared(id: String, folder: &str, meta: Meta, source: &str, preview: Option<Vec<u8>>) -> Self {
        TemplateInfo {
            id,
            name: if meta.name.is_empty() { folder.to_string() } else { meta.name },
            description: meta.description,
            source: source.to_string(),
            preview: preview.and_then(|b| png_data_url(&b)),
            author: Some(meta.author).filter(|a| !a.is_empty()),
        }
    }
}

#[derive(Deserialize, Serialize, Default)]
pub(crate) struct Meta {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub author: String,
}

pub(crate) fn meta_json(name: &str, description: &str, author: &str) -> Result<Vec<u8>> {
    Ok(serde_json::to_vec_pretty(&Meta { name: name.trim().into(), description: description.trim().into(), author: author.into() })?)
}

pub type Files = BTreeMap<String, Vec<u8>>;

fn bundled() -> Vec<(TemplateInfo, Files)> {
    let mk = |id: &str, name: &str, desc: &str, files: &[(&str, &str)]| {
        (
            TemplateInfo { id: format!("bundled:{id}"), name: name.into(), description: desc.into(), source: "Inclus".into(), preview: None, author: None },
            files.iter().map(|(p, c)| (p.to_string(), c.as_bytes().to_vec())).collect::<Files>(),
        )
    };
    vec![
        mk("report", "Rapport", "Page de titre, table des matières, chapitres numérotés et bibliographie.", &[
            ("main.typ", "#set page(paper: \"a4\", margin: 2.5cm, numbering: \"1\")\n#set text(font: \"Libertinus Serif\", size: 11pt, lang: \"fr\")\n#set heading(numbering: \"1.1\")\n#set par(justify: true)\n\n#align(center + horizon)[\n  #text(size: 28pt, weight: \"bold\")[{{name}}]\n\n  #v(1em)\n  Prénom Nom\n\n  #datetime.today().display(\"[day]/[month]/[year]\")\n]\n#pagebreak()\n\n#outline(title: \"Table des matières\")\n#pagebreak()\n\n= Introduction\n\nPrésentez ici le contexte et l'objectif.\n\n= Développement\n\n== Première partie\n\nTexte avec une citation @exemple.\n\n= Conclusion\n\n#bibliography(\"references.bib\", title: \"Bibliographie\")\n"),
            ("references.bib", "@book{exemple,\n  author = {Nom, Prénom},\n  title = {Titre de l'ouvrage},\n  year = {2024},\n  publisher = {Éditeur},\n}\n"),
            ("assets/.gitkeep", ""),
        ]),
        mk("letter", "Lettre", "Lettre formelle avec expéditeur, destinataire, objet et signature.", &[
            ("main.typ", "#set page(paper: \"a4\", margin: (x: 2.5cm, y: 2.5cm))\n#set text(font: \"Libertinus Serif\", size: 11pt, lang: \"fr\")\n#set par(justify: true, leading: 0.8em)\n\n// {{name}}\nPrénom Nom \\\n1 rue Exemple \\\n75000 Paris\n\n#align(right)[\n  Destinataire \\\n2 avenue Exemple \\\n69000 Lyon \\\n#v(0.5em)\n  Paris, le #datetime.today().display(\"[day]/[month]/[year]\")\n]\n\n#v(1.5em)\n*Objet : *…\n\n#v(1em)\nMadame, Monsieur,\n\nCorps de la lettre.\n\nVeuillez agréer, Madame, Monsieur, l'expression de mes salutations distinguées.\n\n#v(2em)\nPrénom Nom\n"),
        ]),
        mk("semester", "Travail de semestre", "Couverture, résumé, table des matières, chapitres, en-tête courant, bibliographie et annexes.", &[
            ("main.typ", include_str!("../templates/semester/main.typ")),
            ("references.bib", include_str!("../templates/semester/references.bib")),
            ("images/.gitkeep", ""),
        ]),
        mk("lab", "Rapport de laboratoire", "Page de titre, objectif, théorie, protocole, tableau de mesures, figure, discussion et références.", &[
            ("main.typ", include_str!("../templates/lab/main.typ")),
            ("references.bib", include_str!("../templates/lab/references.bib")),
            ("images/.gitkeep", ""),
        ]),
        mk("cv", "CV", "Une page A4 : profil, expérience, formation, compétences et langues.", &[
            ("main.typ", include_str!("../templates/cv/main.typ")),
        ]),
        mk("minutes", "Compte rendu de réunion", "Participants, ordre du jour, décisions et tableau des actions à mener.", &[
            ("main.typ", include_str!("../templates/minutes/main.typ")),
        ]),
        mk("slides", "Présentation", "Diaporama 16:9 : diapositive de titre, plan, colonnes, image et conclusion.", &[
            ("main.typ", include_str!("../templates/slides/main.typ")),
            ("images/.gitkeep", ""),
        ]),
    ]
}

pub(crate) fn slug(s: &str) -> String {
    let t: String = s.chars().map(|c| if c.is_alphanumeric() { c.to_ascii_lowercase() } else { '-' }).collect();
    t.trim_matches('-').to_string()
}

fn dir(data: &Path) -> PathBuf {
    data.join("templates")
}

fn repo_zip(data: &Path, repo: &str) -> PathBuf {
    dir(data).join("repos").join(format!("{}.zip", repo.replace('/', "__")))
}

fn png_data_url(bytes: &[u8]) -> Option<String> {
    (bytes.len() < 400_000).then(|| format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

pub fn valid_repo(r: &str) -> bool {
    let mut p = r.split('/');
    let ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_' || c == '.');
    matches!((p.next(), p.next(), p.next()), (Some(a), Some(b), None) if ok(a) && ok(b))
}

/// Place maximale occupée en mémoire par le contenu décompressé d'un dépôt de modèles.
const MAX_UNPACKED: u64 = 120_000_000;

/// Remplace `{{name}}` par le nom du projet en tenant compte de l'endroit : dans un commentaire il est laissé tel quel,
/// entre guillemets il est protégé comme une chaîne, ailleurs comme du texte Typst (« Prix $5 » ou « Cours @maths »
/// ne doivent pas être lus comme du code).
pub fn fill_name(text: &str, name: &str) -> String {
    const TAG: &str = "{{name}}";
    let plain: String = name.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let mut out = String::with_capacity(text.len() + 16);
    for line in text.split_inclusive('\n') {
        if !line.contains(TAG) {
            out.push_str(line);
            continue;
        }
        let in_comment = line.trim_start().starts_with("//");
        let mut rest = line;
        while let Some(i) = rest.find(TAG) {
            let (before, after) = (&rest[..i], &rest[i + TAG.len()..]);
            out.push_str(before);
            let quoted = before.ends_with('"') && after.starts_with('"');
            if in_comment {
                out.push_str(&plain);
            } else if quoted {
                out.push_str(&crate::project::typst_string_escape(&plain));
            } else {
                out.push_str(&crate::project::typst_markup_escape(&plain));
            }
            rest = after;
        }
        out.push_str(rest);
    }
    out
}

/// Lit un zip de dépôt : { dossier -> (meta, fichiers) }. Avec `with_files = false`, seuls les noms, les
/// métadonnées et les aperçus sont lus (suffisant pour afficher la liste). `inside` : les modèles sont dans ce dossier du
/// dépôt, et non à sa racine.
pub(crate) fn read_repo_zip(path: &Path, with_files: bool, inside: Option<&str>) -> Result<BTreeMap<String, (Meta, Option<Vec<u8>>, Files)>> {
    let mut za = zip::ZipArchive::new(std::fs::File::open(path)?).map_err(|e| Error::msg(format!("Archive de modèles : {e}")))?;
    let mut out: BTreeMap<String, (Meta, Option<Vec<u8>>, Files)> = BTreeMap::new();
    let mut unpacked = 0u64;
    for i in 0..za.len() {
        let mut f = za.by_index(i).map_err(|e| Error::msg(e.to_string()))?;
        if f.is_dir() || f.size() > 20_000_000 {
            continue;
        }
        let Some(p) = f.enclosed_name() else { continue };
        let mut parts: Vec<String> = p.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
        if let Some(d) = inside {
            if parts.get(1).map(String::as_str) != Some(d) {
                continue;
            }
            parts.remove(1);
        }
        // parts[0] = dossier racine du zipball, parts[1] = dossier du modèle
        if parts.len() < 3 || parts[1].starts_with('.') {
            continue;
        }
        let rel = parts[2..].join("/");
        let needed = matches!(rel.as_str(), "template.json" | "preview.png") || with_files;
        if !needed {
            out.entry(parts[1].clone()).or_default().2.insert(rel, vec![]);
            continue;
        }
        unpacked += f.size();
        if unpacked > MAX_UNPACKED {
            return Err(Error::msg("Dépôt de modèles trop volumineux une fois décompressé."));
        }
        let mut buf = vec![];
        f.read_to_end(&mut buf)?;
        let entry = out.entry(parts[1].clone()).or_default();
        match rel.as_str() {
            "template.json" => entry.0 = serde_json::from_slice(&buf).unwrap_or_default(),
            "preview.png" => entry.1 = Some(buf),
            _ => {
                entry.2.insert(rel, buf);
            }
        }
    }
    out.retain(|_, v| !v.2.is_empty());
    Ok(out)
}

pub fn list(data: &Path, repos: &[String]) -> Vec<TemplateInfo> {
    let mut v: Vec<TemplateInfo> = bundled().into_iter().map(|b| b.0).collect();
    if let Ok(rd) = std::fs::read_dir(dir(data).join("mine")) {
        let mut mine: Vec<_> = rd.flatten().filter(|e| e.path().is_dir()).collect();
        mine.sort_by_key(|e| e.file_name());
        for e in mine {
            let meta: Meta = std::fs::read_to_string(e.path().join("template.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
            let id = e.file_name().to_string_lossy().into_owned();
            v.push(TemplateInfo {
                id: format!("mine:{id}"),
                name: if meta.name.is_empty() { id.clone() } else { meta.name },
                description: meta.description,
                source: "Mes modèles".into(),
                preview: std::fs::read(e.path().join("preview.png")).ok().and_then(|b| png_data_url(&b)),
                author: None,
            });
        }
    }
    for repo in repos.iter().filter(|r| valid_repo(r)) {
        let zip = repo_zip(data, repo);
        if !zip.is_file() {
            continue;
        }
        if let Ok(map) = read_repo_zip(&zip, false, None) {
            for (d, (meta, prev, _)) in map {
                v.push(TemplateInfo::shared(format!("repo:{repo}:{d}"), &d, Meta { author: String::new(), ..meta }, repo, prev));
            }
        }
    }
    v
}

/// Télécharge (ou met à jour) la copie locale d'un dépôt de modèles.
pub async fn refresh_repo(data: &Path, repo: &str, token: Option<&str>) -> Result<()> {
    if !valid_repo(repo) {
        return Err(Error::msg("Dépôt de modèles invalide : écrivez-le sous la forme « propriétaire/dépôt »."));
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!("typhive/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| Error::msg(e.to_string()))?;
    let mut req = client.get(format!("https://api.github.com/repos/{repo}/zipball"));
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    let resp = req.send().await.map_err(|e| Error::msg(format!("Réseau indisponible : {e}")))?;
    if !resp.status().is_success() {
        return Err(Error::msg(format!("Dépôt de modèles « {repo} » introuvable ou privé ({}).", resp.status().as_u16())));
    }
    let bytes = resp.bytes().await.map_err(|e| Error::msg(e.to_string()))?;
    if bytes.len() > 60_000_000 {
        return Err(Error::msg("Dépôt de modèles trop volumineux."));
    }
    let dest = repo_zip(data, repo);
    std::fs::create_dir_all(dest.parent().unwrap())?;
    let tmp = dest.with_extension("part");
    std::fs::write(&tmp, &bytes)?;
    read_repo_zip(&tmp, false, None)?; // vérifie avant de remplacer la copie précédente
    std::fs::rename(&tmp, &dest)?;
    Ok(())
}

fn files_of(data: &Path, id: &str) -> Result<Files> {
    if id.starts_with("team:") {
        return crate::team_templates::files(data, id);
    }
    if let Some(b) = id.strip_prefix("bundled:") {
        return bundled().into_iter().find(|t| t.0.id.strip_prefix("bundled:") == Some(b)).map(|t| t.1).ok_or_else(|| Error::msg("Modèle inconnu."));
    }
    if let Some(m) = id.strip_prefix("mine:") {
        if m.contains(['/', '\\']) || m.contains("..") {
            return Err(Error::msg("Modèle inconnu."));
        }
        let root = dir(data).join("mine").join(m);
        let mut files = Files::new();
        for e in walkdir::WalkDir::new(&root).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()) {
            let rel = e.path().strip_prefix(&root).unwrap().to_string_lossy().replace('\\', "/");
            if rel != "template.json" && rel != "preview.png" && !crate::tools::is_skipped(Path::new(&rel), false) {
                files.insert(rel, std::fs::read(e.path())?);
            }
        }
        return if files.is_empty() { Err(Error::msg("Modèle inconnu.")) } else { Ok(files) };
    }
    if let Some(r) = id.strip_prefix("repo:") {
        let (repo, d) = r.rsplit_once(':').ok_or_else(|| Error::msg("Modèle inconnu."))?;
        if !valid_repo(repo) {
            return Err(Error::msg("Modèle inconnu."));
        }
        let mut map = read_repo_zip(&repo_zip(data, repo), true, None)?;
        return map.remove(d).map(|t| t.2).ok_or_else(|| Error::msg("Modèle introuvable dans la copie locale : actualisez la liste."));
    }
    Err(Error::msg("Modèle inconnu."))
}

/// Écrit les fichiers d'un modèle dans un dossier (`name` : le nom du projet à mettre à la place de `{{name}}`).
fn write_files(root: &Path, files: &Files, name: Option<&str>) -> Result<()> {
    std::fs::create_dir_all(root)?;
    for (rel, bytes) in files {
        let p = Path::new(rel);
        if p.is_absolute() || p.components().any(|c| matches!(c, std::path::Component::ParentDir | std::path::Component::Prefix(_))) {
            continue;
        }
        let out = root.join(p);
        std::fs::create_dir_all(out.parent().unwrap())?;
        match (name, std::str::from_utf8(bytes)) {
            (Some(n), Ok(t)) if rel.ends_with(".typ") || rel.ends_with(".md") || rel.ends_with(".bib") => std::fs::write(out, fill_name(t, n))?,
            _ => std::fs::write(out, bytes)?,
        }
    }
    Ok(())
}

/// Crée `parent/name` à partir d'un modèle.
pub fn instantiate(data: &Path, id: &str, parent: &Path, name: &str) -> Result<PathBuf> {
    let name = name.trim();
    let root = crate::project::new_project_dir(parent, name)?;
    write_files(&root, &files_of(data, id)?, Some(name))?;
    if !root.join(".gitignore").exists() {
        std::fs::write(root.join(".gitignore"), "build/\n.typhive/cache/\n")?;
    }
    Ok(root)
}

/// Enregistre le projet comme modèle personnel.
pub fn save_mine(data: &Path, project: &Path, name: &str, description: &str) -> Result<String> {
    let id = slug(name);
    if id.is_empty() {
        return Err(Error::msg("Donnez un nom au modèle."));
    }
    let dest = dir(data).join("mine").join(&id);
    // Mise à jour d'un modèle existant : sans nouvelle description, on garde l'ancienne.
    let description = if description.trim().is_empty() {
        std::fs::read_to_string(dest.join("template.json")).ok().and_then(|s| serde_json::from_str::<Meta>(&s).ok()).map(|m| m.description).unwrap_or_default()
    } else {
        description.to_string()
    };
    let description = description.as_str();
    if dest.exists() {
        std::fs::remove_dir_all(&dest)?;
    }
    std::fs::create_dir_all(&dest)?;
    for e in walkdir::WalkDir::new(project).into_iter().filter_map(|e| e.ok()) {
        let Ok(rel) = e.path().strip_prefix(project) else { continue };
        if rel.as_os_str().is_empty() || crate::tools::is_skipped(rel, false) {
            continue;
        }
        let out = dest.join(rel);
        if e.file_type().is_dir() {
            std::fs::create_dir_all(&out)?;
        } else if e.file_type().is_file() {
            std::fs::copy(e.path(), &out)?;
        }
    }
    std::fs::write(dest.join("template.json"), meta_json(name, description, "")?)?;
    Ok(format!("mine:{id}"))
}

/// Ajoute un modèle personnel à partir de fichiers déjà lus, sans jamais remplacer un modèle existant.
pub fn add_mine(data: &Path, name: &str, description: &str, files: &Files) -> Result<String> {
    let id = free_id(data, &slug(name));
    let dest = dir(data).join("mine").join(&id);
    write_files(&dest, files, None)?;
    std::fs::write(dest.join("template.json"), meta_json(name, description, "")?)?;
    Ok(format!("mine:{id}"))
}

/// Les fichiers d'un projet, tels qu'ils iraient dans un modèle (sans l'historique Git ni les fichiers fabriqués).
pub fn project_files(project: &Path) -> Result<Files> {
    let mut files = Files::new();
    for e in walkdir::WalkDir::new(project).into_iter().filter_entry(|e| !e.path().strip_prefix(project).is_ok_and(|r| crate::tools::is_skipped(r, false))) {
        let e = e.map_err(|x| Error::msg(format!("Dossier illisible : {x}")))?;
        if e.file_type().is_file() {
            let rel = e.path().strip_prefix(project).unwrap().to_string_lossy().replace('\\', "/");
            if rel != "template.json" && rel != "preview.png" {
                if files.len() >= 2_000 || e.metadata().is_ok_and(|m| m.len() > 100_000_000) {
                    return Err(Error::msg("Ce dossier est trop gros pour devenir un modèle."));
                }
                files.insert(rel, std::fs::read(e.path())?);
            }
        }
    }
    Ok(files)
}

/// Un de « mes modèles », avec ses fichiers et son aperçu s'il a déjà été fait.
pub fn mine_files(data: &Path, id: &str) -> Result<Files> {
    mine_dir(data, id)?;
    files_of(data, id)
}
pub fn delete_mine(data: &Path, id: &str) -> Result<()> {
    let Some(m) = id.strip_prefix("mine:") else { return Err(Error::msg("Seuls vos modèles personnels peuvent être supprimés.")) };
    if m.is_empty() || m.contains(['/', '\\']) || m.contains("..") {
        return Err(Error::msg("Modèle inconnu."));
    }
    let d = dir(data).join("mine").join(m);
    if d.is_dir() {
        std::fs::remove_dir_all(d)?;
    }
    Ok(())
}

/// Dossier d'un modèle personnel (identifiant `mine:x`), après vérification du nom.
pub fn mine_dir(data: &Path, id: &str) -> Result<PathBuf> {
    let Some(m) = id.strip_prefix("mine:") else { return Err(Error::msg("Seuls vos modèles personnels peuvent être modifiés.")) };
    if m.is_empty() || m.contains(['/', '\\']) || m.contains("..") {
        return Err(Error::msg("Modèle inconnu."));
    }
    let d = dir(data).join("mine").join(m);
    if d.is_dir() { Ok(d) } else { Err(Error::msg("Modèle inconnu.")) }
}

fn read_meta(d: &Path) -> Meta {
    std::fs::read_to_string(d.join("template.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// Un identifiant libre dans `mine/` à partir de `base` (« base », « base-2 », « base-3 »…).
fn free_id(data: &Path, base: &str) -> String {
    let root = dir(data).join("mine");
    let base = if base.is_empty() { "modele".to_string() } else { base.to_string() };
    if !root.join(&base).exists() {
        return base;
    }
    (2..).map(|n| format!("{base}-{n}")).find(|c| !root.join(c).exists()).unwrap()
}

/// Change le nom et/ou la description d'un modèle personnel. Renvoie son (nouvel) identifiant.
pub fn rename_mine(data: &Path, id: &str, name: &str, description: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Error::msg("Donnez un nom au modèle."));
    }
    let d = mine_dir(data, id)?;
    let wanted = slug(name);
    if wanted.is_empty() {
        return Err(Error::msg("Ce nom ne contient aucun caractère utilisable."));
    }
    let old = id.trim_start_matches("mine:");
    let target = if wanted == old {
        d.clone()
    } else {
        if dir(data).join("mine").join(&wanted).exists() {
            return Err(Error::msg(format!("Vous avez déjà un modèle nommé « {name} »")));
        }
        let t = dir(data).join("mine").join(&wanted);
        std::fs::rename(&d, &t)?;
        t
    };
    std::fs::write(target.join("template.json"), meta_json(name, description, "")?)?;
    Ok(format!("mine:{}", target.file_name().unwrap().to_string_lossy()))
}

/// Copie un modèle personnel sous le nom « … (copie) ». Renvoie l'identifiant de la copie.
pub fn duplicate_mine(data: &Path, id: &str) -> Result<String> {
    let src = mine_dir(data, id)?;
    let meta = read_meta(&src);
    let old = id.trim_start_matches("mine:");
    let base_name = if meta.name.is_empty() { old.to_string() } else { meta.name };
    let name = format!("{base_name} (copie)");
    let new_id = free_id(data, &slug(&name));
    let dest = dir(data).join("mine").join(&new_id);
    for e in walkdir::WalkDir::new(&src).into_iter().filter_map(|e| e.ok()) {
        let rel = e.path().strip_prefix(&src).unwrap();
        let out = dest.join(rel);
        if e.file_type().is_dir() {
            std::fs::create_dir_all(&out)?;
        } else if e.file_type().is_file() {
            std::fs::copy(e.path(), &out)?;
        }
    }
    std::fs::create_dir_all(&dest)?;
    std::fs::write(dest.join("template.json"), meta_json(&name, &meta.description, "")?)?;
    Ok(format!("mine:{new_id}"))
}

/// À appeler quand le contenu d'un modèle a changé : l'aperçu enregistré n'est plus à jour.
pub fn touch_mine(data: &Path, id: &str) -> Result<()> {
    let d = mine_dir(data, id)?;
    let _ = std::fs::remove_file(d.join("preview.png"));
    Ok(())
}

/// Aperçu (première page) d'un modèle, en data URL PNG. Les modèles personnels gardent leur aperçu en cache.
pub fn preview_of(data: &Path, id: &str, engine: &crate::engine::Engine) -> Result<String> {
    let cache = id.starts_with("mine:").then(|| mine_dir(data, id).map(|d| d.join("preview.png"))).transpose()?;
    if let Some(c) = &cache {
        if let Some(u) = std::fs::read(c).ok().and_then(|b| png_data_url(&b)) {
            return Ok(u);
        }
    }
    let bytes = first_page(&files_of(data, id)?, engine)?;
    if let Some(c) = &cache {
        let _ = std::fs::write(c, &bytes);
    }
    Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// Image PNG de la première page d'un modèle, avec « Aperçu » comme nom de projet.
pub fn first_page(files: &Files, engine: &crate::engine::Engine) -> Result<Vec<u8>> {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let tmp = std::env::temp_dir().join(format!("typhive-apercu-{}-{nanos}", std::process::id()));
    std::fs::create_dir_all(&tmp)?;
    let result = render_first_page(files, &tmp, engine);
    let _ = std::fs::remove_dir_all(&tmp);
    result
}

fn render_first_page(files: &Files, tmp: &Path, engine: &crate::engine::Engine) -> Result<Vec<u8>> {
    let root = tmp.join("Aperçu");
    write_files(&root, files, Some("Aperçu"))?;
    let main = ["main.typ"].into_iter().find(|m| root.join(m).is_file()).map(String::from)
        .or_else(|| crate::project::main_file(&root))
        .ok_or_else(|| Error::msg("Ce modèle n'a pas de fichier principal à afficher."))?;
    let out = tmp.join("apercu.png");
    let req = crate::engine::CompileRequest { root: root.to_string_lossy().into(), main, overlay: Default::default() };
    let written = engine.export(&req, &out, "png", 70)?;
    let first = written.first().ok_or_else(|| Error::msg("Aucune page à afficher."))?;
    Ok(std::fs::read(first)?)
}
