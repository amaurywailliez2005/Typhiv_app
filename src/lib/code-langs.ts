// Coloration du code à l'intérieur des blocs ```langage … ``` d'un document Typst (C, Python, Java…).
// Version légère, sans dépendance, avec LES MÊMES COULEURS que l'aperçu : celles du thème « Typst Light »
// (typst-library, src/text/raw.rs) — rouge pour mots-clés, types de base et opérateurs, bleu pour les fonctions
// et les types de bibliothèque, vert pour les chaînes, framboise pour les nombres, gris pour les commentaires.
// Un langage inconnu garde la couleur unie des blocs de code.
import type { StringStream } from "@codemirror/language";

export interface CodeLang {
  keywords: Set<string>;
  /** Types de base (`int`, `void`…) : en rouge, comme les mots-clés (storage.type). */
  types: Set<string>;
  /** Types de bibliothèque (`uint8_t`, `str`…) : en bleu, comme les fonctions (support.type). */
  support?: Set<string>;
  /** true, false, null… : en rouge, comme les mots-clés (constant.language). */
  atoms: Set<string>;
  line: string[];
  block?: [string, string];
  /** `#include`, `#define`… en début de ligne (famille C). */
  preprocessor?: boolean;
  /** Guillemets simples = un seul caractère ('a'), pas une chaîne (Rust : évite de casser sur 'a lifetime). */
  charQuote?: boolean;
  /** Mots-clés en majuscules ou minuscules indifféremment (SQL). */
  caseless?: boolean;
  /** Un nom qui commence par une majuscule est un type de bibliothèque, en bleu (Java, Rust, Swift…). */
  capitalTypes?: boolean;
}

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));

const C_TYPES = "void char short int long float double signed unsigned bool _Bool";
const C_SUPPORT = "size_t ssize_t ptrdiff_t intptr_t uintptr_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t FILE";
const C_KW = "auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static struct switch typedef union volatile while";
const C_ATOMS = "NULL true false";

const c: CodeLang = { keywords: words(C_KW), types: words(C_TYPES), support: words(C_SUPPORT), atoms: words(C_ATOMS), line: ["//"], block: ["/*", "*/"], preprocessor: true };
const cpp: CodeLang = {
  ...c,
  keywords: words(`${C_KW} class namespace template typename public private protected virtual override final new delete this throw try catch using operator friend constexpr noexcept explicit mutable static_cast dynamic_cast reinterpret_cast const_cast nullptr auto`),
  support: words(`${C_SUPPORT} string vector map set std`),
  atoms: words("NULL nullptr true false"),
};
const csharp: CodeLang = {
  keywords: words("abstract as base break case catch class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly ref return sealed sizeof static struct switch this throw try typeof unchecked unsafe using var virtual volatile while async await get set"),
  types: words("bool byte char decimal double float int long object sbyte short string uint ulong ushort void"),
  atoms: words("true false null"), line: ["//"], block: ["/*", "*/"], preprocessor: true, capitalTypes: true,
};
const java: CodeLang = {
  keywords: words("abstract assert break case catch class const continue default do else enum extends final finally for goto if implements import instanceof interface native new package private protected public return static strictfp super switch synchronized this throw throws transient try volatile while var record"),
  types: words("boolean byte char double float int long short void"),
  atoms: words("true false null"), line: ["//"], block: ["/*", "*/"], capitalTypes: true,
};
const js: CodeLang = {
  keywords: words("async await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield"),
  types: words(""), atoms: words("true false null undefined NaN Infinity"), line: ["//"], block: ["/*", "*/"],
};
const ts: CodeLang = {
  ...js,
  keywords: words([...js.keywords].join(" ") + " interface type enum implements private public protected readonly declare namespace abstract as keyof"),
  types: words("string number boolean any unknown never void object bigint symbol"), capitalTypes: true,
};
const rust: CodeLang = {
  keywords: words("as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while"),
  types: words("i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str"),
  atoms: words("true false None Some Ok Err"), line: ["//"], block: ["/*", "*/"], charQuote: true, capitalTypes: true,
};
const go: CodeLang = {
  keywords: words("break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var"),
  types: words("bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr"),
  atoms: words("true false nil iota"), line: ["//"], block: ["/*", "*/"],
};
const python: CodeLang = {
  keywords: words("and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case"),
  types: words(""), support: words("int float str bool list dict set tuple bytes object complex print len range open"),
  atoms: words("True False None self"), line: ["#"],
};
const shell: CodeLang = {
  keywords: words("if then else elif fi for while until do done case esac in function return local export source echo cd exit set unset read shift"),
  types: words(""), atoms: words("true false"), line: ["#"],
};
const sql: CodeLang = {
  keywords: words("select from where insert into values update set delete create table drop alter add primary key foreign references join inner left right outer full on group by order having limit offset as and or not null is in like between distinct union all exists case when then else end index view default unique asc desc"),
  types: words("int integer bigint smallint varchar char text date datetime timestamp boolean float double decimal numeric serial"),
  atoms: words("true false"), line: ["--"], block: ["/*", "*/"], caseless: true,
};
const json: CodeLang = { keywords: words(""), types: words(""), atoms: words("true false null"), line: [] };
const kotlin: CodeLang = {
  keywords: words("as break class continue do else for fun if in interface is object package return super this throw try typealias val var when while import private public protected internal override open abstract data sealed companion suspend"),
  types: words(""),
  atoms: words("true false null"), line: ["//"], block: ["/*", "*/"], capitalTypes: true,
};
const swift: CodeLang = {
  keywords: words("class deinit enum extension func import init let protocol struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch is rethrows throw throws try public private internal fileprivate static override mutating self Self"),
  types: words(""),
  atoms: words("true false nil"), line: ["//"], block: ["/*", "*/"], capitalTypes: true,
};
const php: CodeLang = {
  keywords: words("abstract and as break case catch class const continue default do echo else elseif extends final finally for foreach function global if implements interface namespace new or private protected public require return static switch throw try use var while"),
  types: words("int float string bool array object void"), atoms: words("true false null TRUE FALSE NULL"),
  line: ["//", "#"], block: ["/*", "*/"],
};

const LANGS: Record<string, CodeLang> = {
  c, h: c, cpp, "c++": cpp, cc: cpp, cxx: cpp, hpp: cpp, arduino: cpp, ino: cpp,
  cs: csharp, csharp, "c#": csharp, java, js, javascript: js, jsx: js, mjs: js,
  ts, typescript: ts, tsx: ts, rust, rs: rust, go, golang: go, python, py: python,
  sh: shell, bash: shell, shell, zsh: shell, console: shell, sql, json, kotlin, kt: kotlin, swift, php,
};

/** Description du langage d'un bloc de code (`C`, `py`, `rust`…), ou `null` s'il n'est pas connu. */
export function codeLang(tag: string): CodeLang | null {
  return LANGS[tag.toLowerCase()] ?? null;
}

/** État de la coloration dans un bloc de code (commentaire sur plusieurs lignes, chaîne coupée par un \n). */
export interface CodeState { codeComment: boolean; codeQuote: string }

/**
 * Noms des jetons d'un bloc de code (un par couleur du thème « Typst Light ») ; typst-lang.ts les relie à leurs
 * étiquettes et index.css à leurs couleurs.
 */
export type CodeTokenName = "rawKeyword" | "rawConstant" | "rawString" | "rawEscape" | "rawComment" | "rawFunc";

/** Avance tant qu'on n'est pas en fin de ligne ni devant la fin du bloc (`fence`). */
function eatUntil(stream: StringStream, fence: string, stop?: string): boolean {
  while (!stream.eol()) {
    if (stop && stream.match(stop)) return true;
    if (stream.match(fence, false)) return false;
    stream.next();
  }
  return false;
}

/** Suite d'une chaîne : texte jusqu'au prochain \ ou au guillemet fermant (inclus). */
function stringPart(stream: StringStream, st: CodeState, fence: string): CodeTokenName {
  if (stream.match(/^\\./)) return "rawEscape";
  while (!stream.eol()) {
    if (stream.match(fence, false) || stream.peek() === "\\") return "rawString";
    if (stream.next() === st.codeQuote) { st.codeQuote = ""; return "rawString"; }
  }
  st.codeQuote = ""; // une chaîne ne continue pas à la ligne suivante
  return "rawString";
}

const OPERATOR = /^(?:[=+\-*/%&|^~!<>?]+|:(?!:))/;

/**
 * Lit un jeton de code (le bloc ne se ferme pas ici : l'appelant vérifie la fin ``` avant).
 * Renvoie le nom du jeton, ou null pour un texte sans couleur (noms, ponctuation).
 */
export function codeToken(stream: StringStream, st: CodeState, lang: CodeLang, fence: string): CodeTokenName | null {
  if (stream.sol()) st.codeQuote = "";
  if (st.codeComment && lang.block) {
    if (eatUntil(stream, fence, lang.block[1])) st.codeComment = false;
    return "rawComment";
  }
  if (st.codeQuote) return stringPart(stream, st, fence);
  if (stream.eatSpace()) return null;
  for (const l of lang.line) {
    if (stream.match(l)) { eatUntil(stream, fence); return "rawComment"; }
  }
  if (lang.block && stream.match(lang.block[0])) {
    st.codeComment = !eatUntil(stream, fence, lang.block[1]);
    return "rawComment";
  }
  const before = stream.string.slice(0, stream.start);
  if (lang.preprocessor) {
    if (/^\s*$/.test(before) && stream.match(/^#\s*[A-Za-z]+/)) return "rawKeyword";
    // #include <stdio.h> : le nom du fichier est une chaîne ; #define NOM : le nom est en bleu
    if (/^\s*#\s*include\s*$/.test(before) && stream.match(/^<[^>\n]*>/)) return "rawString";
    if (/^\s*#\s*define\s+$/.test(before) && stream.match(/^[A-Za-z_]\w*/)) return "rawFunc";
  }
  const q = stream.peek();
  if (q === "'" && lang.charQuote) {
    if (stream.match(/^'(?:\\.|[^\\'\n])'/)) return "rawString";
  } else if (q === '"' || q === "'") {
    stream.next();
    st.codeQuote = q;
    return stringPart(stream, st, fence);
  }
  if (stream.match(/^(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)[A-Za-z]*/)) return "rawConstant";
  const word = stream.match(/^[A-Za-z_$][\w$]*/) as RegExpMatchArray | null;
  if (word) {
    const w = word[0];
    const key = lang.caseless ? w.toLowerCase() : w;
    if (lang.keywords.has(key) || lang.types.has(key) || lang.atoms.has(w)) return "rawKeyword";
    if (lang.support?.has(key)) return "rawFunc";
    if (/^\s*\(/.test(stream.string.slice(stream.pos)) || (lang.charQuote && stream.peek() === "!")) return "rawFunc";
    if (lang.capitalTypes && /^[A-Z][a-z]/.test(w)) return "rawFunc";
    return null;
  }
  // Opérateurs (= == << |= & …) en rouge, comme dans l'aperçu ; `->`, `::` et `.` restent sans couleur.
  if (stream.match("->") || stream.match("::")) return null;
  if (stream.match(OPERATOR)) return "rawKeyword";
  stream.next();
  return null;
}
