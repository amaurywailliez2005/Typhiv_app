//! Plusieurs comptes GitHub sur le même ordinateur.
//! La liste des comptes (sans aucun secret) est dans `accounts.json` ; chaque jeton est rangé à part,
//! par identifiant, dans le trousseau du système (géré par l'application) ou, à défaut, dans un fichier privé.

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::store::Store;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Account {
    pub login: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub avatar_url: String,
    #[serde(default)]
    pub id: u64,
    /// Adresse de commit « noreply » de ce compte (identité Git quand on change de compte hors ligne).
    #[serde(default)]
    pub noreply_email: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct AccountBook {
    #[serde(default)]
    pub active: Option<String>,
    #[serde(default)]
    pub accounts: Vec<Account>,
}

/// Les identifiants GitHub sont faits de lettres, chiffres et tirets : on refuse tout le reste (noms de fichiers sûrs).
pub fn valid_login(l: &str) -> bool {
    !l.is_empty() && l.len() <= 39 && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn same(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

impl Store {
    pub fn accounts(&self) -> AccountBook {
        let mut book: AccountBook = std::fs::read_to_string(self.dir().join("accounts.json"))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        // Cohérence : le compte actif doit exister.
        if let Some(a) = &book.active {
            if !book.accounts.iter().any(|x| same(&x.login, a)) {
                book.active = book.accounts.first().map(|x| x.login.clone());
            }
        }
        book
    }

    fn save_accounts(&self, book: &AccountBook) -> Result<()> {
        crate::fsx::write_atomic(&self.dir().join("accounts.json"), serde_json::to_string_pretty(book)?.as_bytes())?;
        Ok(())
    }

    pub fn active_login(&self) -> Option<String> {
        self.accounts().active
    }

    /// Ajoute ou met à jour un compte (même identifiant = même compte).
    pub fn upsert_account(&self, account: Account, make_active: bool) -> Result<()> {
        let _g = crate::store::lock();
        if !valid_login(&account.login) {
            return Err(Error::GitHub("Identifiant GitHub invalide.".into()));
        }
        let mut book = self.accounts();
        match book.accounts.iter_mut().find(|a| same(&a.login, &account.login)) {
            Some(a) => *a = account.clone(),
            None => book.accounts.push(account.clone()),
        }
        if make_active || book.active.is_none() {
            book.active = Some(account.login);
        }
        self.save_accounts(&book)
    }

    pub fn set_active_account(&self, login: &str) -> Result<Account> {
        let _g = crate::store::lock();
        let mut book = self.accounts();
        let acc = book
            .accounts
            .iter()
            .find(|a| same(&a.login, login))
            .cloned()
            .ok_or_else(|| Error::GitHub(format!("Le compte « {login} » n'est pas enregistré : connectez-le d'abord.")))?;
        book.active = Some(acc.login.clone());
        self.save_accounts(&book)?;
        Ok(acc)
    }

    /// Retire un compte de la liste ; le compte actif passe au suivant s'il y en a un. Le jeton est à effacer par l'appelant.
    pub fn remove_account(&self, login: &str) -> Result<AccountBook> {
        let _g = crate::store::lock();
        let mut book = self.accounts();
        book.accounts.retain(|a| !same(&a.login, login));
        if book.active.as_deref().map(|a| same(a, login)).unwrap_or(false) {
            book.active = book.accounts.first().map(|a| a.login.clone());
        }
        self.save_accounts(&book)?;
        Ok(book)
    }

    // ── repli de stockage du jeton, par compte ──

    fn token_path(&self, login: &str) -> Result<std::path::PathBuf> {
        if !valid_login(login) {
            return Err(Error::GitHub("Identifiant GitHub invalide.".into()));
        }
        Ok(self.dir().join("tokens").join(format!("{}.token", login.to_ascii_lowercase())))
    }

    pub fn load_account_token_file(&self, login: &str) -> Option<String> {
        let p = self.token_path(login).ok()?;
        std::fs::read_to_string(p).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
    }

    pub fn save_account_token_file(&self, login: &str, token: &str) -> Result<()> {
        crate::fsx::write_private(&self.token_path(login)?, token.as_bytes())?;
        Ok(())
    }

    pub fn delete_account_token_file(&self, login: &str) {
        if let Ok(p) = self.token_path(login) {
            let _ = std::fs::remove_file(p);
        }
    }
}
