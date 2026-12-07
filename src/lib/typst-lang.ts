import { StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { Tag, tagHighlighter, tags as t } from "@lezer/highlight";
import { codeLang, codeToken } from "./code-langs";

interface State {
  block: boolean; math: boolean; raw: boolean;
  /** Bloc de code ```langage : nombre d'accents graves qui le ferment, et son langage ("" si aucun ou inconnu). */
  fence: number; lang: string; codeComment: boolean; codeQuote: string;
}

const KEYWORDS = /^#(set|show|let|import|include|if|else|for|while|return|break|continue|context|in|not|and|or)(?![\w-])/;

/**
 * Étiquettes propres aux blocs de code ```langage : elles ont les couleurs du thème « Typst Light » de l'aperçu,
 * distinctes de celles du Typst lui-même (voir code-langs.ts et les classes tok-raw-* de index.css).
 */
const RAW_TAGS = {
  rawKeyword: Tag.define(), rawConstant: Tag.define(), rawString: Tag.define(),
  rawEscape: Tag.define(), rawComment: Tag.define(), rawFunc: Tag.define(),
};

/** Coloration syntaxique de Typst (version légère : suffisante pour lire et repérer les structures). */
export const typstLanguage = StreamLanguage.define<State>({
  name: "typst",
  startState: () => ({ block: false, math: false, raw: false, fence: 3, lang: "", codeComment: false, codeQuote: "" }),
  token(stream, st) {
    if (st.block) {
      while (!stream.eol()) {
        if (stream.match("*/")) { st.block = false; break; }
        stream.next();
      }
      return "comment";
    }
    if (st.raw) {
      const fence = "`".repeat(st.fence);
      if (stream.match(fence)) { st.raw = false; st.codeComment = false; st.codeQuote = ""; return "monospace"; }
      const lang = st.lang ? codeLang(st.lang) : null;
      if (lang) return codeToken(stream, st, lang, fence);
      // Langage inconnu : couleur unie jusqu'à la fin du bloc ou de la ligne.
      while (!stream.eol() && !stream.match(fence, false)) stream.next();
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
    const open = stream.match(/^(`{3,})([A-Za-z][\w+#-]*)?/) as RegExpMatchArray | null;
    if (open) {
      st.raw = true; st.fence = open[1].length; st.lang = open[2] ?? ""; st.codeComment = false; st.codeQuote = "";
      return "monospace";
    }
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
  tokenTable: { math: t.special(t.string), func: t.function(t.variableName), ...RAW_TAGS },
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
  [RAW_TAGS.rawKeyword, "tok-raw-kw"], [RAW_TAGS.rawConstant, "tok-raw-const"], [RAW_TAGS.rawString, "tok-raw-str"],
  [RAW_TAGS.rawEscape, "tok-raw-esc"], [RAW_TAGS.rawComment, "tok-raw-com"], [RAW_TAGS.rawFunc, "tok-raw-fn"],
];
export const typstHighlight = syntaxHighlighting(
  tagHighlighter(TOKEN_CLASSES.map(([tag, class_]) => ({ tag: tag as never, class: class_ }))),
);
