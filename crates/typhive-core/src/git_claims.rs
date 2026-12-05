//! « Je travaille sur ce fichier », partagé sans commit ni push du travail en cours.
//!
//! Les réservations vivent sur une branche à part, `typhive-claims`, qui ne contient qu'un fichier `claims.json`.
//! Cette branche est construite avec les commandes de bas niveau de Git (aucun fichier du dossier de travail n'est
//! touché, ni l'index, ni la branche courante) puis envoyée seule. Les autres la lisent après un simple `fetch`,
//! sans rien fusionner : ils voient la réservation sans avoir à récupérer le code.
//! Deux personnes qui réservent en même temps ne se gênent pas : le deuxième envoi est refusé par GitHub,
//! on relit la branche et on réapplique sa propre modification par-dessus.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::Git;
use crate::error::{Error, Result};

pub const CLAIMS_BRANCH: &str = "typhive-claims";
const FILE: &str = "claims.json";
const LOCAL_REF: &str = "refs/heads/typhive-claims";
const REMOTE_REF: &str = "refs/remotes/origin/typhive-claims";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Claim {
    pub who: String,
    pub since: String,
    /// Identifiant GitHub de la personne (vide pour les anciennes réservations, faites avant ce champ) :
    /// c'est lui qui permet d'afficher le surnom donné dans les contacts.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub login: String,
}

pub type Claims = BTreeMap<String, Claim>;

fn parse(text: &str) -> Claims {
    serde_json::from_str(text).unwrap_or_default()
}

impl Git {
    fn plumb(&self, args: &[&str], envs: &[(&str, &str)]) -> Result<String> {
        let mut c = self.command(false);
        for (k, v) in envs {
            c.env(k, v);
        }
        let out = c.args(args).output().map_err(|e| Error::Git(format!("Impossible de lancer git ({e}). Git est-il installé ?")))?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).into_owned())
        } else {
            Err(Error::Git(format!("git {} : {}", args.first().unwrap_or(&""), String::from_utf8_lossy(&out.stderr).trim())))
        }
    }

    fn rev_of(&self, r: &str) -> Option<String> {
        let (ok, out, _) = self.exec(&["rev-parse", "--verify", "-q", &format!("{r}^{{commit}}")], false).ok()?;
        ok.then(|| out.trim().to_string()).filter(|s| !s.is_empty())
    }

    fn has_origin(&self) -> bool {
        self.exec(&["remote", "get-url", "origin"], false).map(|r| r.0).unwrap_or(false)
    }

    /// Relit la branche des réservations sur GitHub (échec réseau ignoré : on garde ce qu'on avait).
    fn claims_fetch(&self) {
        if self.has_origin() {
            let spec = format!("+{LOCAL_REF}:{REMOTE_REF}");
            let _ = self.exec(&["fetch", "--no-tags", "origin", &spec], true);
        }
    }

    /// Sommet de la branche à lire : la copie en ligne si elle existe, sinon la copie locale.
    fn claims_tip(&self) -> Option<String> {
        if self.has_origin() {
            if let Some(t) = self.rev_of(REMOTE_REF) {
                return Some(t);
            }
        }
        self.rev_of(LOCAL_REF)
    }

    fn claims_at(&self, tip: &Option<String>) -> Claims {
        let Some(t) = tip else { return Claims::new() };
        self.exec(&["show", &format!("{t}:{FILE}")], false).ok().filter(|r| r.0).map(|r| parse(&r.1)).unwrap_or_default()
    }

    /// Réservations actuelles (après relecture en ligne si possible). Ne renvoie jamais d'erreur : hors ligne, c'est le dernier état connu.
    pub fn claims_load(&self) -> Claims {
        self.claims_fetch();
        let tip = self.claims_tip();
        self.claims_at(&tip)
    }

    fn claims_commit(&self, map: &Claims, parent: &Option<String>, author: &str) -> Result<String> {
        let gitdir = self.plumb(&["rev-parse", "--absolute-git-dir"], &[])?.trim().to_string();
        let dir = std::path::PathBuf::from(&gitdir);
        let content = dir.join("typhive-claims.tmp");
        let index = dir.join("typhive-claims.index");
        let _ = std::fs::remove_file(&index);
        std::fs::write(&content, serde_json::to_string_pretty(map)? + "\n")?;
        let result = (|| -> Result<String> {
            let blob = self.plumb(&["hash-object", "-w", &content.to_string_lossy()], &[])?.trim().to_string();
            let idx = index.to_string_lossy().into_owned();
            self.plumb(&["update-index", "--add", "--cacheinfo", &format!("100644,{blob},{FILE}")], &[("GIT_INDEX_FILE", &idx)])?;
            let tree = self.plumb(&["write-tree"], &[("GIT_INDEX_FILE", &idx)])?.trim().to_string();
            let who = if author.trim().is_empty() { "Typhive" } else { author.trim() };
            let envs = [("GIT_AUTHOR_NAME", who), ("GIT_AUTHOR_EMAIL", "typhive@users.noreply.github.com"), ("GIT_COMMITTER_NAME", who), ("GIT_COMMITTER_EMAIL", "typhive@users.noreply.github.com")];
            let mut args = vec!["commit-tree".to_string(), tree, "-m".into(), "Typhive : réservations de fichiers".into()];
            if let Some(p) = parent {
                args.push("-p".into());
                args.push(p.clone());
            }
            let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
            Ok(self.plumb(&refs, &envs)?.trim().to_string())
        })();
        let _ = std::fs::remove_file(&content);
        let _ = std::fs::remove_file(&index);
        result
    }

    /// Pose (`Some`) ou retire (`None`) la réservation d'un fichier, puis la partage. Renvoie l'état final.
    /// Avec un dépôt en ligne, un échec d'envoi (hors ligne, droits) est une erreur : on ne laisse pas croire que c'est partagé.
    pub fn claims_set(&self, path: &str, claim: Option<Claim>, author: &str) -> Result<Claims> {
        self.claims_set_with(path, claim, author, false)
    }

    /// Comme `claims_set`. Avec `keep_others`, une réservation d'une AUTRE personne sur ce fichier n'est pas écrasée :
    /// l'état actuel est renvoyé sans rien changer (à l'interface de demander confirmation, puis de rappeler sans).
    ///
    /// Rapide : on part du dernier état connu de GitHub et on envoie directement (un seul échange réseau dans le cas
    /// courant). Si quelqu'un a changé les réservations entre-temps, GitHub refuse l'envoi ; on relit alors et on recommence.
    /// Un envoi accepté prouve donc que l'état de départ (et la vérification `keep_others`) était à jour.
    pub fn claims_set_with(&self, path: &str, claim: Option<Claim>, author: &str, keep_others: bool) -> Result<Claims> {
        if path.trim().is_empty() || path.chars().any(|c| c.is_control()) || path.len() > 500 {
            return Err(Error::msg("Nom de fichier invalide."));
        }
        let remote = self.has_origin();
        let old_local = self.rev_of(LOCAL_REF);
        for attempt in 0..10u64 {
            // Relecture en ligne seulement si l'envoi précédent a été refusé, ou si on n'a encore jamais lu la branche.
            if remote && (attempt > 0 || self.rev_of(REMOTE_REF).is_none()) {
                self.claims_fetch();
            }
            let tip = if remote { self.rev_of(REMOTE_REF).or_else(|| self.rev_of(LOCAL_REF)) } else { self.rev_of(LOCAL_REF) };
            let current = self.claims_at(&tip);
            let mut map = current.clone();
            match &claim {
                Some(c) => {
                    if keep_others && current.get(path).is_some_and(|o| !same_person(o, c)) {
                        return Ok(current);
                    }
                    map.insert(path.to_string(), c.clone());
                }
                None => {
                    map.remove(path);
                }
            }
            if current == map {
                return Ok(map); // rien à changer
            }
            let commit = self.claims_commit(&map, &tip, author)?;
            self.plumb(&["update-ref", LOCAL_REF, &commit], &[])?;
            if !remote {
                return Ok(map);
            }
            let spec = format!("{LOCAL_REF}:{LOCAL_REF}");
            let (ok, _, err) = self.exec(&["push", "-q", "--no-verify", "origin", &spec], true)?;
            if ok {
                // La copie « en ligne » connue est maintenant celle-ci : la prochaine réservation partira d'ici.
                let _ = self.plumb(&["update-ref", REMOTE_REF, &commit], &[]);
                return Ok(map);
            }
            let low = err.to_lowercase();
            if low.contains("rejected") || low.contains("non-fast-forward") || low.contains("fetch first") || low.contains("failed to update ref") {
                // L'état en ligne a changé (ou quelqu'un réserve en même temps) : on relit puis on réapplique.
                // Après un premier refus, petite attente variable pour ne pas se heurter à nouveau.
                if attempt > 0 {
                    let jitter = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos() % 90).unwrap_or(0) as u64;
                    std::thread::sleep(std::time::Duration::from_millis(20 + attempt * 25 + jitter));
                }
                continue;
            }
            // Échec réel : on remet la copie locale comme avant pour ne pas afficher une réservation non partagée.
            match &old_local {
                Some(o) => {
                    let _ = self.plumb(&["update-ref", LOCAL_REF, o], &[]);
                }
                None => {
                    let _ = self.plumb(&["update-ref", "-d", LOCAL_REF], &[]);
                }
            }
            return Err(Error::Git(format!("La réservation n'a pas pu être partagée : {}", super::clean_error(&err))));
        }
        Err(Error::msg("Trop de réservations en même temps : réessayez dans un instant."))
    }
}

/// Même personne ? Par identifiant GitHub quand les deux en ont un, sinon par nom affiché.
pub fn same_person(a: &Claim, b: &Claim) -> bool {
    if !a.login.is_empty() && !b.login.is_empty() {
        a.login.eq_ignore_ascii_case(&b.login)
    } else {
        a.who == b.who
    }
}
