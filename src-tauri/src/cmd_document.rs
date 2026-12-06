//! Commandes du document : compilation, aperçu, export, liens aperçu ⇄ code, outils (polices, images, commentaires),
//! bibliographie, sauvegardes locales.
use super::*;

#[tauri::command]
pub async fn rename_label(root_path: String, old: String, new: String) -> Result<Vec<String>> {
    blocking(move || project::rename_label(&root(&root_path), &old, &new)).await
}

#[tauri::command]
pub async fn compile(state: S<'_>, request: CompileRequest) -> Result<CompileOutput> {
    let st = state.inner().clone();
    blocking(move || Ok(st.engine.compile(&request))).await
}

#[tauri::command]
pub async fn render_page(state: S<'_>, root_path: String, index: usize, hash: String, width_px: u32) -> Result<Option<RenderedPage>> {
    let state = state.inner().clone();
    blocking(move || {
        let h = u64::from_str_radix(&hash, 16).map_err(|_| Error::msg("Empreinte de page invalide"))?;
        Ok(state.engine.render_page(&root_path, index, h, width_px))
    })
    .await
}

#[tauri::command]
pub async fn export_pdf(state: S<'_>, request: CompileRequest, dest: String) -> Result<u64> {
    let st = state.inner().clone();
    blocking(move || st.engine.export_pdf(&request, Path::new(&dest))).await
}

#[tauri::command]
pub async fn export_pages(state: S<'_>, request: CompileRequest, dest: String, format: String, ppi: u32) -> Result<Vec<String>> {
    let st = state.inner().clone();
    blocking(move || st.engine.export(&request, Path::new(&dest), &format, ppi)).await
}

#[tauri::command]
pub async fn grammar_check(text: String, lang: String, url: Option<String>) -> Result<Vec<typhive_core::grammar::GrammarMatch>> {
    let url = url.filter(|u| !u.trim().is_empty()).unwrap_or_else(|| typhive_core::grammar::DEFAULT_URL.to_string());
    typhive_core::grammar::check(url.trim(), &text, &lang).await
}

#[tauri::command]
pub async fn backup_now(state: S<'_>, root_path: String) -> Result<Option<typhive_core::backup::Backup>> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::backup::create(&dir, &root(&root_path))).await
}

#[tauri::command]
pub async fn backup_list(state: S<'_>, root_path: String) -> Result<Vec<typhive_core::backup::Backup>> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || Ok(typhive_core::backup::list(&dir, &root(&root_path)))).await
}

#[tauri::command]
pub async fn backup_restore(state: S<'_>, root_path: String, id: String) -> Result<usize> {
    let dir = state.store.dir().to_path_buf();
    blocking(move || typhive_core::backup::restore(&dir, &root(&root_path), &id)).await
}

#[tauri::command]
pub async fn prefetch_packages(root_path: Option<String>, popular: bool) -> Result<Vec<typhive_core::world::PackageFetch>> {
    blocking(move || Ok(typhive_core::world::prefetch_packages(root_path.as_deref().map(Path::new), popular))).await
}

#[tauri::command]
pub async fn list_fonts(root_path: String) -> Result<Vec<(String, bool)>> {
    blocking(move || Ok(typhive_core::world::font_families(&root(&root_path)))).await
}

#[tauri::command]
pub async fn check_files(root_path: String) -> Result<Vec<typhive_core::tools::FileIssue>> {
    blocking(move || {
        let r = root(&root_path);
        let main = typhive_core::project::main_file(&r);
        typhive_core::tools::check_files(&r, main.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn reduce_images(root_path: String, min_kb: u64, max_px: u32, quality: u8) -> Result<typhive_core::tools::ReduceReport> {
    blocking(move || typhive_core::tools::reduce_images(&root(&root_path), min_kb * 1024, max_px, quality)).await
}

#[tauri::command]
pub fn save_pasted_image(root_path: String, rel: String, base64: String) -> Result<String> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64.as_bytes())
        .map_err(|e| Error::msg(format!("Image illisible : {e}")))?;
    typhive_core::project::save_new_bytes(&root(&root_path), &rel, &bytes)
}

#[tauri::command]
pub async fn scan_comments(root_path: String, overrides: Option<std::collections::HashMap<String, String>>) -> Result<Vec<typhive_core::tools::CommentItem>> {
    blocking(move || typhive_core::tools::scan_comments_with(&root(&root_path), &overrides.unwrap_or_default())).await
}

#[tauri::command]
pub async fn outline_document(root_path: String, main: String, overrides: Option<std::collections::HashMap<String, String>>) -> Result<Vec<project::DocHeading>> {
    blocking(move || Ok(project::outline_document(&root(&root_path), &main, &overrides.unwrap_or_default()))).await
}

#[tauri::command]
pub async fn clean_comments(root_path: String, items: Vec<typhive_core::tools::CommentItem>) -> Result<usize> {
    blocking(move || typhive_core::tools::clean_comments(&root(&root_path), &items)).await
}

#[tauri::command]
pub async fn export_clean_zip(root_path: String, dest: String, items: Vec<typhive_core::tools::CommentItem>) -> Result<usize> {
    blocking(move || typhive_core::tools::export_clean_zip(&root(&root_path), Path::new(&dest), &items)).await
}

#[tauri::command]
pub async fn bib_analyze(root_path: String) -> Result<typhive_core::bib::RefReport> {
    blocking(move || typhive_core::bib::analyze(&root(&root_path))).await
}

#[tauri::command]
pub async fn bib_add(root_path: String, file: String, entry: String) -> Result<String> {
    blocking(move || typhive_core::bib::append_bibtex(&root(&root_path), &file, &entry)).await
}

#[tauri::command]
pub async fn bib_doi(doi: String) -> Result<String> {
    typhive_core::bib::fetch_doi(&doi).await
}

#[tauri::command]
pub async fn hover_info(state: S<'_>, root_path: String, file: String, line: usize, column: usize) -> Result<Option<(String, String)>> {
    let st = state.inner().clone();
    blocking(move || Ok(st.engine.hover(&root_path, &file, line, column))).await
}

#[tauri::command]
pub async fn definition_at(state: S<'_>, root_path: String, file: String, line: usize, column: usize) -> Result<Option<typhive_core::engine::JumpTarget>> {
    let st = state.inner().clone();
    blocking(move || Ok(st.engine.definition(&root_path, &file, line, column))).await
}

#[tauri::command]
pub async fn format_typst(text: String) -> Result<String> {
    blocking(move || typhive_core::tools::format_typst(&text)).await
}

#[tauri::command]
pub async fn spell_zones(text: String) -> Result<typhive_core::spell::SpellZones> {
    blocking(move || Ok(typhive_core::spell::zones(&text))).await
}

#[tauri::command]
pub fn preview_click(state: S<'_>, root_path: String, page: usize, x: f64, y: f64) -> Option<JumpTarget> {
    state.engine.jump_from_click(&root_path, page, x, y)
}

#[tauri::command]
pub fn preview_locate(state: S<'_>, root_path: String, file: String, line: usize, column: usize) -> Option<JumpTarget> {
    state.engine.jump_to_preview(&root_path, &file, line, column)
}

#[tauri::command]
pub fn preview_search(state: S<'_>, root_path: String, query: String, case_sensitive: bool) -> Vec<PreviewHit> {
    state.engine.search_preview(&root_path, &query, case_sensitive)
}
