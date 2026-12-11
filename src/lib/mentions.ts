// Commentaires qui vous visent : « // @momo : relis ce paragraphe ». Typhive prévient la personne visée (dans sa cloche) ;
// rien n'est envoyé à personne et personne ne sait qui a ouvert quoi. Règles sans effet de bord, testées seules.
import type { CommentItem } from "../api";
import type { Directory } from "./directory";
import { pathKey } from "./pinned";

/** Réglage : vos autres noms pour les mentions (en plus de vos identifiants GitHub), ex. ["momo"]. */
export const MENTION_NAMES_PREF = "mentionNames";

/** Un nom : lettres, chiffres, « - », « _ », « . » (comme dans le moteur : tools.rs, parse_review). */
const NAME = "[\\p{L}\\p{N}][\\p{L}\\p{N}_.-]*";
/** « @nom » au milieu d'un commentaire, mais pas dans une adresse (« marie@exemple.fr »). */
const MENTION_RE = new RegExp(`(^|[^\\p{L}\\p{N}_@.-])@(${NAME})`, "gu");

const clean = (n: string) => n.trim().replace(/^@+/, "").replace(/[._-]+$/, "").toLowerCase();

/** Personnes visées par un commentaire : celle du début (« // @momo : … ») et celles citées dans le texte (« … voir avec @lea »). */
export function mentionsIn(c: Pick<CommentItem, "author" | "message">): string[] {
  const out = new Set<string>();
  if (c.author) out.add(clean(c.author));
  for (const m of c.message.matchAll(MENTION_RE)) out.add(clean(m[2]!));
  out.delete("");
  return [...out];
}

/** Vos noms : ceux donnés dans le réglage, puis vos identifiants GitHub (tous les comptes connectés), sans doublon. */
export function myNames(prefs: Record<string, unknown>, logins: string[]): string[] {
  const raw = prefs[MENTION_NAMES_PREF];
  const given = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  return [...new Set([...given, ...logins].map(clean).filter(Boolean))];
}

/** Lit ce que l'utilisateur a tapé (« momo, @maurice ») : liste de noms valides. */
export function parseNames(text: string): string[] {
  const valid = new RegExp(`^${NAME}$`, "u");
  return [...new Set(text.split(/[\s,;]+/).map((x) => x.trim().replace(/^@+/, "").replace(/[._-]+$/, "")).filter((x) => valid.test(x)))];
}

/** Le commentaire vous vise-t-il ? (par votre identifiant, votre vrai nom, votre surnom ou l'un de vos pseudos) */
export const isForMe = (c: Pick<CommentItem, "author" | "message">, dir: Pick<Directory, "find">) => mentionsIn(c).some((n) => dir.find(n)?.me);

/** Les « @mots » d'un commentaire qui ne correspondent à personne de connu. */
export const unknownIn = (c: Pick<CommentItem, "author" | "message">, dir: Pick<Directory, "find">) => mentionsIn(c).filter((n) => !dir.find(n));

/** Petite empreinte d'un texte (pour reconnaître un commentaire déjà annoncé, même s'il a changé de ligne). */
function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Clé d'un commentaire : projet, fichier, texte. Déplacé dans le fichier : même clé ; modifié : nouvelle annonce. */
export const mentionKey = (root: string, c: Pick<CommentItem, "file" | "raw">) => `${pathKey(root)}|${c.file}|${hash(c.raw.trim())}`;

/** Commentaires qui vous visent et pas encore annoncés. */
export function newMentions(root: string, items: CommentItem[], dir: Pick<Directory, "find">, seen: Set<string>): CommentItem[] {
  const keys = new Set<string>();
  return items.filter((c) => {
    if (!isForMe(c, dir)) return false;
    const k = mentionKey(root, c);
    if (seen.has(k) || keys.has(k)) return false;
    keys.add(k);
    return true;
  });
}

/** Garde seulement les clés les plus récentes (la liste « déjà annoncé » ne grossit pas sans fin). */
export const MAX_SEEN_MENTIONS = 2000;
export function rememberSeen(seen: string[], add: string[]): string[] {
  const out = [...seen.filter((k) => !add.includes(k)), ...add];
  return out.slice(Math.max(0, out.length - MAX_SEEN_MENTIONS));
}
