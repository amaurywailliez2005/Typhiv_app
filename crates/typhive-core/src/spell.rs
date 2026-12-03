//! Zones à vérifier par le correcteur orthographique : seulement le vrai texte du document,
//! jamais le code Typst, les formules, les chaînes de code, les blocs bruts, les étiquettes ni les commentaires.

use serde::Serialize;
use typst_syntax::{parse, LinkedNode, SyntaxKind};

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TextRange {
    /// Positions en unités UTF-16 (celles de CodeMirror / JavaScript).
    pub from: usize,
    pub to: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LangMark {
    pub at: usize,
    pub lang: String,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct SpellZones {
    pub ranges: Vec<TextRange>,
    /// `#set text(lang: "fr")` : la langue vaut à partir de `at`.
    pub langs: Vec<LangMark>,
}

/// Table octet → position UTF-16, construite en un seul passage : chaque conversion coûte ensuite O(1)
/// (l'ancienne version recomptait depuis le début du texte à chaque zone, soit un coût quadratique).
fn utf16_index(text: &str) -> impl Fn(usize) -> usize {
    let mut table: Vec<u32> = Vec::with_capacity(text.len() + 1);
    let mut pos = 0u32;
    for c in text.chars() {
        for _ in 0..c.len_utf8() {
            table.push(pos);
        }
        pos += c.len_utf16() as u32;
    }
    table.push(pos);
    move |byte| table[byte.min(table.len() - 1)] as usize
}

pub fn zones(text: &str) -> SpellZones {
    let root = parse(text);
    let to16 = utf16_index(text);
    let mut out = SpellZones::default();
    fn walk(n: &LinkedNode, text: &str, out: &mut SpellZones, to16: &dyn Fn(usize) -> usize, skip: bool) {
        let k = n.kind();
        let hard = matches!(
            k,
            SyntaxKind::Equation
                | SyntaxKind::Raw
                | SyntaxKind::RawLang
                | SyntaxKind::RawDelim
                | SyntaxKind::RawTrimmed
                | SyntaxKind::Label
                | SyntaxKind::Ref
                | SyntaxKind::RefMarker
                | SyntaxKind::LineComment
                | SyntaxKind::BlockComment
                | SyntaxKind::Link
                | SyntaxKind::Str
        );
        // Le code n'est pas du texte, mais un bloc de contenu `[ … ]` en redevient.
        let code = matches!(k, SyntaxKind::Code | SyntaxKind::CodeBlock | SyntaxKind::Args | SyntaxKind::Params | SyntaxKind::SetRule | SyntaxKind::LetBinding | SyntaxKind::ShowRule | SyntaxKind::ModuleImport | SyntaxKind::ModuleInclude);
        let skip_here = if hard { true } else if k == SyntaxKind::ContentBlock { false } else { skip || code };
        if matches!(k, SyntaxKind::FuncCall | SyntaxKind::SetRule) {
            lang_of_call(n, text, out, to16);
        }
        for c in n.children() {
            walk(&c, text, out, to16, skip_here);
        }
        if k == SyntaxKind::Text && !skip_here {
            let r = n.range();
            out.ranges.push(TextRange { from: to16(r.start), to: to16(r.end) });
        }
    }
    walk(&LinkedNode::new(&root), text, &mut out, &to16, false);
    out.ranges.sort_by_key(|r| r.from);
    out.langs.sort_by_key(|l| l.at);
    out
}

/// Repère `text(lang: "xx")` (typiquement dans `#set text(lang: "fr")`).
fn lang_of_call(n: &LinkedNode, text: &str, out: &mut SpellZones, to16: &dyn Fn(usize) -> usize) {
    let mut kids = n.children();
    let Some(callee) = kids.find(|c| c.kind() == SyntaxKind::Ident) else { return };
    if &text[callee.range()] != "text" {
        return;
    }
    let Some(args) = kids.find(|c| c.kind() == SyntaxKind::Args) else { return };
    let named: Vec<LinkedNode> = args.children().filter(|c| c.kind() == SyntaxKind::Named).collect();
    for nm in named {
        let mut parts = nm.children();
        let Some(name) = parts.find(|c| c.kind() == SyntaxKind::Ident) else { continue };
        if &text[name.range()] != "lang" {
            continue;
        }
        if let Some(val) = nm.children().find(|c| c.kind() == SyntaxKind::Str) {
            let v = text[val.range()].trim_matches('"').to_lowercase();
            out.langs.push(LangMark { at: to16(n.range().start), lang: v });
        }
    }
}
