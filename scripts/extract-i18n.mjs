// Liste les textes français affichés par l'interface, pour préparer/vérifier les traductions (src/i18n/*.ts).
// Utilisation : node scripts/extract-i18n.mjs [sortie.json]
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const out = new Map();
const clean = (s) => s.replace(/\s+/g, " ").trim();
const wanted = (s) => /\p{L}{2}/u.test(s) && !/^[\w./:@#%()[\]=,;{}$*+<>|&!?'"`~\\^-]+$/.test(s) || /[À-ÿ]/.test(s) || /^[A-ZÀ-Ý][a-zà-ÿ]+(\s|$)/.test(s);
const add = (s, f) => { s = clean(s); if (s && wanted(s) && s.length < 400 && !out.has(s)) out.set(s, f); };

function inClassName(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isJsxAttribute(p) && ["className", "key", "type", "d", "viewBox", "id", "role", "htmlFor", "list", "href", "src", "style"].includes(p.name.text)) return true;
    if (ts.isCallExpression(p) && ["cx", "invoke", "c", "import", "require", "listen", "emit", "setItem", "getItem", "querySelector", "closest", "addEventListener", "removeEventListener", "log", "logEvent", "dispatchEvent"].includes(p.expression.getText?.() ?? "")) return true;
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) return true;
    if (ts.isPropertyAssignment(p) && ["className", "class", "key", "type", "kind", "id", "cmd"].includes(p.name.getText?.() ?? "")) return true;
    if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind)) return true;
    if (ts.isCaseClause(p)) return true;
  }
  return false;
}

function scanTs(file) {
  const src = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  (function visit(n) {
    if (ts.isJsxText(n)) add(n.text, file);
    else if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !inClassName(n)) add(n.text, file);
    else if (ts.isTemplateExpression(n) && !inClassName(n)) {
      let s = n.head.text; let i = 0;
      for (const sp of n.templateSpans) { s += `{${i++}}` + sp.literal.text; }
      add(s, file);
    }
    ts.forEachChild(n, visit);
  })(sf);
}

function scanRs(file) {
  const src = fs.readFileSync(file, "utf8").replace(/\/\/.*$/gm, "");
  for (const m of src.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
    let s = m[1].replace(/\\n/g, " ").replace(/\\"/g, '"');
    let i = 0; s = s.replace(/\{[^}]*\}/g, () => `{${i++}}`);
    if (/[éèêàùçôîû]|\b(le|la|les|un|une|de|du|des|est|pas|sur|dans|vous|votre|impossible|introuvable)\b/i.test(s) && /\s/.test(s)) add(s, file);
  }
}

function walk(d, rs) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!["node_modules", "target", "tests"].includes(e.name)) walk(p, rs); }
    else if (!rs && /\.tsx?$/.test(e.name) && !/\.(test|d)\./.test(e.name) && !p.startsWith("src/i18n")) scanTs(p);
    else if (rs && e.name.endsWith(".rs")) scanRs(p);
  }
}
walk("src", false); walk("src-tauri/src", true); walk("crates/typhive-core/src", true);
const list = [...out.entries()].sort((a, b) => a[0].localeCompare(b[0], "fr"));
fs.writeFileSync(process.argv[2] ?? "i18n-strings.json", JSON.stringify(Object.fromEntries(list), null, 1));
console.log(list.length, "textes");
