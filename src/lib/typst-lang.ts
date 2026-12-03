import { StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { tagHighlighter, tags as t } from "@lezer/highlight";

interface State { block: boolean; math: boolean; raw: boolean }

const KEYWORDS = /^#(set|show|let|import|include|if|else|for|while|return|break|continue|context|in|not|and|or)(?![\w-])/;

/** Coloration syntaxique de Typst (version légère : suffisante pour lire et repérer les structures). */
export const typstLanguage = StreamLanguage.define<State>({
  name: "typst",
  startState: () => ({ block: false, math: false, raw: false }),
  token(stream, st) {
    if (st.block) {
      while (!stream.eol()) {
        if (stream.match("*/")) { st.block = false; break; }
        stream.next();
      }
      return "comment";
    }
    if (st.raw) {
      if (stream.match(/^[^`]*```/)) st.raw = false; else stream.skipToEnd();
      return "monospace";
    }
    if (st.math) {
      if (stream.peek() === "$") { stream.next(); st.math = false; return "math"; }
      stream.eatWhile(/[^$]/);
      return "math";
    }
    if (stream.sol() && stream.match(/^=+\s.*/)) return "heading";
    if (stream.sol() && stream.match(/^\s*([-+]|\d+\.|\/)\s/)) return "meta";
    if (stream.match("//")) { stream.skipToEnd(); return "comment"; }
    if (stream.match("/*")) { st.block = true; return "comment"; }
    if (stream.match("```")) { st.raw = true; return "monospace"; }
    if (stream.match(/^`[^`\n]*`/)) return "monospace";
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    if (stream.peek() === "$") { stream.next(); st.math = true; return "math"; }
    if (stream.match(KEYWORDS)) return "keyword";
    if (stream.match(/^#[A-Za-z_][\w-]*/)) return "func";
    if (stream.match(/^@[\w:.-]+/) || stream.match(/^<[\w:.-]+>/)) return "labelName";
    const prev = stream.start > 0 ? stream.string[stream.start - 1] : " ";
    if (!/\w/.test(prev)) {
      if (stream.match(/^\*[^*\n]+\*/)) return "strong";
      if (stream.match(/^_[^_\n]+_/)) return "emphasis";
      if (stream.match(/^\d+(\.\d+)?(pt|cm|mm|in|em|%|fr|deg)?(?![\w])/)) return "number";
    }
    stream.next();
    return null;
  },
  languageData: {
    commentTokens: { line: "//", block: { open: "/*", close: "*/" } },
    closeBrackets: { brackets: ["(", "[", "{", '"', "$", "`"] },
  },
  tokenTable: { math: t.special(t.string), func: t.function(t.variableName) },
});

/**
 * Couleurs par classes CSS fixes (définies dans index.css) plutôt que par styles injectés à l'exécution :
 * elles s'affichent même si la politique de sécurité de la fenêtre bloque les balises <style> dynamiques.
 */
export const TOKEN_CLASSES: [unknown, string][] = [
  [t.heading, "tok-heading"], [t.comment, "tok-comment"], [t.keyword, "tok-keyword"],
  [t.function(t.variableName), "tok-func"], [t.special(t.string), "tok-math"], [t.string, "tok-string"],
  [t.labelName, "tok-label"], [t.number, "tok-number"], [t.strong, "tok-strong"], [t.emphasis, "tok-emphasis"],
  [t.monospace, "tok-mono"], [t.meta, "tok-meta"],
];
export const typstHighlight = syntaxHighlighting(
  tagHighlighter(TOKEN_CLASSES.map(([tag, class_]) => ({ tag: tag as never, class: class_ }))),
);
