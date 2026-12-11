//! Typhive core : tout ce qui n'est pas de l'interface.
//! Ce crate ne dépend pas de Tauri, il est donc testable seul (`cargo test -p typhive-core`).

pub mod accounts;
pub mod ai;
pub mod backup;
pub mod bib;
pub mod snippet_catalog;
pub mod engine;
pub mod error;
pub mod fsx;
pub mod git;
pub mod grammar;
pub mod github;
pub mod journal;
pub mod org_admin;
pub mod project;
pub mod session;
pub mod spell;
pub mod team;
pub mod team_templates;
pub mod templates;
pub mod store;
pub mod tools;
pub mod universe;
pub mod update;
pub mod world;

pub use error::{Error, Result};

/// Version du moteur Typst embarqué (doit suivre la dépendance `typst` du Cargo.toml).
pub const TYPST_VERSION: &str = "0.15.1";
