//! Bibliographie et références : lecture des fichiers .bib / Hayagriva (.yml), clés citées, étiquettes.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use serde::Serialize;
use typst_syntax::{parse, LinkedNode, SyntaxKind};

use crate::error::{Error, Result};

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
pub struct BibEntry {
    pub key: String,
    pub kind: String,
    pub title: String,
    pub authors: String,
    pub year: String,
    pub file: String,
    pub line: usize,
}

/// Lit un fichier BibTeX / BibLaTeX.
pub fn parse_bibtex(text: &str, file: &str) -> Vec<BibEntry> {
    let b = text.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'@' {
            i += 1;
            continue;
        }
        let at = i;
        i += 1;
        let ks = i;
        while i < b.len() && (b[i].is_ascii_alphabetic()) {
            i += 1;
        }
        let kind = text[ks..i].to_lowercase();
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= b.len() || !(b[i] == b'{' || b[i] == b'(') {
            continue;
        }
        let open = b[i];
        let close = if open == b'{' { b'}' } else { b')' };
        let body_start = i + 1;
        let mut depth = 1;
        i += 1;
        while i < b.len() && depth > 0 {
            if b[i] == open {
                depth += 1;
            } else if b[i] == close {
                depth -= 1;
            }
            i += 1;
        }
        // Entrée non refermée (fichier tronqué) : le corps va jusqu'à la fin ; on ne tranche jamais au milieu d'un caractère.
        let body = &text[body_start..if depth == 0 { i - 1 } else { text.len() }];
        if matches!(kind.as_str(), "comment" | "string" | "preamble") {
            continue;
        }
        let Some((key, rest)) = body.split_once(',') else { continue };
        let fields = bibtex_fields(rest);
        let get = |n: &str| fields.get(n).cloned().unwrap_or_default();
        let year = {
            let y = get("year");
            if y.is_empty() { get("date").chars().take(4).collect() } else { y }
        };
        out.push(BibEntry {
            key: key.trim().to_string(),
            kind,
            title: get("title"),
            authors: get("author").split(" and ").map(|a| a.trim()).collect::<Vec<_>>().join("; "),
            year,
            file: file.to_string(),
            line: text[..at].matches('\n').count() + 1,
        });
    }
    out
}

fn bibtex_fields(s: &str) -> BTreeMap<String, String> {
    let b = s.as_bytes();
    let mut m = BTreeMap::new();
    let mut i = 0;
    while i < b.len() {
        while i < b.len() && !(b[i].is_ascii_alphabetic()) {
            i += 1;
        }
        let ns = i;
        while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_' || b[i] == b'-') {
            i += 1;
        }
        let name = s[ns..i].to_lowercase();
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= b.len() || b[i] != b'=' {
            continue;
        }
        i += 1;
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        let val;
        if i < b.len() && b[i] == b'{' {
            let st = i + 1;
            let mut d = 1;
            i += 1;
            while i < b.len() && d > 0 {
                if b[i] == b'{' {
                    d += 1;
                } else if b[i] == b'}' {
                    d -= 1;
                }
                i += 1;
            }
            val = s[st..if d == 0 { i - 1 } else { s.len() }].to_string();
        } else if i < b.len() && b[i] == b'"' {
            let st = i + 1;
            i += 1;
            while i < b.len() && b[i] != b'"' {
                i += 1;
            }
            val = s[st..i.min(s.len())].to_string();
            i += 1;
        } else {
            let st = i;
            while i < b.len() && b[i] != b',' {
                i += 1;
            }
            val = s[st..i].trim().to_string();
        }
        m.insert(name, val.replace(['{', '}'], "").split_whitespace().collect::<Vec<_>>().join(" "));
    }
    m
}

/// Lit un fichier Hayagriva (YAML simple : `clé:` puis champs indentés).
pub fn parse_hayagriva(text: &str, file: &str) -> Vec<BibEntry> {
    let mut out: Vec<BibEntry> = vec![];
    let mut cur: Option<BibEntry> = None;
    let mut in_author = false;
    let mut field_indent = 0usize;
    for (n, line) in text.lines().enumerate() {
        if line.trim().is_empty() || line.trim_start().starts_with('#') {
            continue;
        }
        let indent = line.len() - line.trim_start().len();
        let t = line.trim();
        if indent == 0 {
            if let Some(e) = cur.take() {
                out.push(e);
            }
            if let Some(k) = t.strip_suffix(':') {
                cur = Some(BibEntry { key: k.trim().to_string(), file: file.to_string(), line: n + 1, ..Default::default() });
            }
            in_author = false;
            field_indent = 0;
            continue;
        }
        let Some(e) = cur.as_mut() else { continue };
        let unq = |v: &str| v.trim().trim_matches('"').trim_matches('\'').to_string();
        if let Some(rest) = t.strip_prefix("- ").filter(|_| in_author) {
            if !e.authors.is_empty() {
                e.authors.push_str("; ");
            }
            e.authors.push_str(&unq(rest));
            continue;
        }
        if field_indent == 0 {
            field_indent = indent;
        }
        if indent <= field_indent {
            in_author = false;
            if let Some((k, v)) = t.split_once(':') {
                let v = unq(v);
                match k.trim() {
                    "type" => e.kind = v,
                    "title" => e.title = v,
                    "author" => {
                        if v.is_empty() {
                            in_author = true;
                        } else {
                            e.authors = v;
                        }
                    }
                    "date" | "year" => e.year = v.chars().take(4).collect(),
                    _ => {}
                }
            }
        }
    }
    if let Some(e) = cur.take() {
        out.push(e);
    }
    out
}

pub fn list_entries(root: &Path) -> Result<Vec<BibEntry>> {
    let mut out = vec![];
    for e in walkdir::WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
        if !e.file_type().is_file() {
            continue;
        }
        let rel = e.path().strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
        if rel.starts_with(".git/") || rel.starts_with("build/") || rel.starts_with(".typhive/") {
            continue;
        }
        let ext = e.path().extension().and_then(|x| x.to_str()).unwrap_or("").to_ascii_lowercase();
        let Ok(text) = std::fs::read_to_string(e.path()) else { continue };
        match ext.as_str() {
            "bib" => out.extend(parse_bibtex(&text, &rel)),
            "yml" | "yaml" => out.extend(parse_hayagriva(&text, &rel).into_iter().filter(|e| !e.title.is_empty() || !e.kind.is_empty())),
            _ => {}
        }
    }
    out.sort_by(|a, b| a.key.to_lowercase().cmp(&b.key.to_lowercase()));
    Ok(out)
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct RefReport {
    pub entries: Vec<BibEntry>,
    /// Étiquettes `<nom>` définies dans les fichiers .typ : (nom, fichier, ligne).
    pub labels: Vec<(String, String, usize)>,
    /// Clés citées (`@clé`) introuvables : (clé, fichier, ligne).
    pub missing: Vec<(String, String, usize)>,
    /// Entrées de la bibliographie jamais citées.
    pub unused: Vec<String>,
    /// `@clé` qui ne sont ni des références ni des étiquettes mais apparaissent comme texte entre guillemets ailleurs
    /// (abréviations, glossaire, acronymes…) : elles ne sont pas des erreurs.
    pub glossary: Vec<String>,
    /// Fichiers de bibliographie réellement utilisés par `#bibliography(...)`.
    pub used_bibs: Vec<String>,
}

pub fn analyze(root: &Path) -> Result<RefReport> {
    let entries = list_entries(root)?;
    let mut labels = vec![];
    let mut used: Vec<(String, String, usize)> = vec![];
    let mut strings: BTreeSet<String> = BTreeSet::new();
    let mut used_bibs: BTreeSet<String> = BTreeSet::new();
    for e in walkdir::WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
        if !e.file_type().is_file() || e.path().extension().and_then(|x| x.to_str()) != Some("typ") {
            continue;
        }
        let rel = e.path().strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
        if rel.starts_with(".git/") || rel.starts_with("build/") {
            continue;
        }
        let text = std::fs::read_to_string(e.path()).unwrap_or_default();
        let tree = parse(&text);
        fn walk(n: &LinkedNode, text: &str, rel: &str, labels: &mut Vec<(String, String, usize)>, used: &mut Vec<(String, String, usize)>, strings: &mut BTreeSet<String>, bibs: &mut BTreeSet<String>) {
            let line = |off: usize| text[..off].matches('\n').count() + 1;
            match n.kind() {
                SyntaxKind::Str => {
                    let lit = text[n.range()].trim_matches('"');
                    strings.insert(lit.to_string());
                    let l = lit.to_ascii_lowercase();
                    if l.ends_with(".bib") || l.ends_with(".yml") || l.ends_with(".yaml") {
                        let dir = rel.rsplit_once('/').map(|x| x.0).unwrap_or("");
                        let joined = if let Some(r) = lit.strip_prefix('/') { r.to_string() } else if dir.is_empty() { lit.to_string() } else { format!("{dir}/{lit}") };
                        bibs.insert(joined);
                    }
                }
                SyntaxKind::Label => {
                    let t = text[n.range()].trim_start_matches('<').trim_end_matches('>').to_string();
                    // `<clé>` dans `#cite(<clé>)` est une citation, pas une définition ; on la détecte par le parent Args.
                    let is_arg = n.parent().map(|p| p.kind() == SyntaxKind::Args).unwrap_or(false);
                    if is_arg {
                        used.push((t, rel.to_string(), line(n.offset())));
                    } else {
                        labels.push((t, rel.to_string(), line(n.offset())));
                    }
                }
                SyntaxKind::RefMarker => {
                    used.push((text[n.range()].trim_start_matches('@').to_string(), rel.to_string(), line(n.offset())));
                }
                _ => {}
            }
            for c in n.children() {
                walk(&c, text, rel, labels, used, strings, bibs);
            }
        }
        walk(&LinkedNode::new(&tree), &text, &rel, &mut labels, &mut used, &mut strings, &mut used_bibs);
    }
    let known: BTreeSet<&str> = entries.iter().map(|e| e.key.as_str()).chain(labels.iter().map(|l| l.0.as_str())).collect();
    let cited: BTreeSet<&str> = used.iter().map(|u| u.0.as_str()).collect();
    let (glossary_hits, missing): (Vec<_>, Vec<_>) = used.iter().filter(|u| !known.contains(u.0.as_str())).cloned().partition(|u| strings.contains(&u.0));
    let glossary: Vec<String> = glossary_hits.into_iter().map(|u| u.0).collect::<BTreeSet<_>>().into_iter().collect();
    let unused = entries.iter().filter(|e| !cited.contains(e.key.as_str())).map(|e| e.key.clone()).collect();
    let used_bibs: Vec<String> = used_bibs.into_iter().filter(|b| root.join(b).is_file()).collect();
    Ok(RefReport { entries, labels, missing, unused, glossary, used_bibs })
}

/// Ajoute une entrée BibTeX à la fin d'un fichier .bib (créé si besoin). Refuse une clé déjà présente.
pub fn append_bibtex(root: &Path, file: &str, entry: &str) -> Result<String> {
    let parsed = parse_bibtex(entry, file);
    let key = parsed.first().map(|e| e.key.clone()).ok_or_else(|| Error::msg("Entrée BibTeX invalide : elle doit ressembler à @book{cle, title = {…}, …}"))?;
    let path = crate::project::resolve(root, file)?;
    let existing = std::fs::read_to_string(&path).unwrap_or_default();
    if parse_bibtex(&existing, file).iter().any(|e| e.key == key) {
        return Err(Error::msg(format!("La clé « {key} » existe déjà dans {file}.")));
    }
    let mut text = existing;
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    if !text.is_empty() {
        text.push('\n');
    }
    text.push_str(entry.trim());
    text.push('\n');
    crate::project::write_text(root, file, &text)?;
    Ok(key)
}

/// Récupère l'entrée BibTeX d'un DOI (nécessite internet).
pub async fn fetch_doi(doi: &str) -> Result<String> {
    let doi = doi.trim().trim_start_matches("https://doi.org/").trim_start_matches("http://doi.org/").trim_start_matches("doi:");
    if doi.is_empty() || doi.contains(char::is_whitespace) {
        return Err(Error::msg("DOI invalide (exemple : 10.1000/xyz123)."));
    }
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build()?;
    let r = client
        .get(format!("https://doi.org/{doi}"))
        .header("Accept", "application/x-bibtex; charset=utf-8")
        .send()
        .await
        .map_err(|_| Error::msg("Impossible de joindre doi.org : vérifie ta connexion internet."))?;
    if !r.status().is_success() {
        return Err(Error::msg(format!("DOI introuvable (réponse {}).", r.status().as_u16())));
    }
    Ok(r.text().await?)
}
