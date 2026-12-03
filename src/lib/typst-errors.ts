// Traduction (au mieux) des messages d'erreur de Typst, qui sont en anglais.
// Chaque règle reconnaît une forme de message ; les messages inconnus restent en anglais.
import type { UiLang } from "../i18n";

interface Rule { re: RegExp; fr: string; de: string }

const R = (re: RegExp, fr: string, de: string): Rule => ({ re, fr, de });

const RULES: Rule[] = [
  R(/^unknown variable: (.+)$/, "variable inconnue : $1", "unbekannte Variable: $1"),
  R(/^unexpected argument: (.+)$/, "argument inattendu : $1", "unerwartetes Argument: $1"),
  R(/^missing argument: (.+)$/, "argument manquant : $1", "fehlendes Argument: $1"),
  R(/^unexpected argument$/, "argument inattendu", "unerwartetes Argument"),
  R(/^file not found \(searched at (.+)\)$/, "fichier introuvable (cherché à l'emplacement : $1)", "Datei nicht gefunden (gesucht in: $1)"),
  R(/^failed to load file \(.*?\)$/, "impossible de lire le fichier", "Datei konnte nicht gelesen werden"),
  R(/^failed to decode image \((.+)\)$/, "image illisible ($1)", "Bild nicht lesbar ($1)"),
  R(/^failed to load image.*$/, "impossible de charger l'image", "Bild konnte nicht geladen werden"),
  R(/^failed to download package \((.+)\)$/, "échec du téléchargement du paquet ($1) — vérifie ta connexion internet", "Paket konnte nicht heruntergeladen werden ($1) — prüfe deine Internetverbindung"),
  R(/^package not found \(searched for (.+)\)$/, "paquet introuvable ($1)", "Paket nicht gefunden ($1)"),
  R(/^expected expression$/, "une expression est attendue", "Ausdruck erwartet"),
  R(/^expected (.+), found (.+)$/, "$1 attendu, mais $2 trouvé", "$1 erwartet, aber $2 gefunden"),
  R(/^expected (.+)$/, "$1 attendu", "$1 erwartet"),
  R(/^unclosed delimiter$/, "délimiteur non fermé", "nicht geschlossenes Trennzeichen"),
  R(/^unclosed string$/, "chaîne de caractères non fermée (il manque un guillemet)", "nicht geschlossene Zeichenkette (Anführungszeichen fehlt)"),
  R(/^unclosed label$/, "étiquette non fermée (il manque un >)", "nicht geschlossenes Label (> fehlt)"),
  R(/^unclosed raw text$/, "bloc de code non fermé (il manque un ` )", "nicht geschlossener Codeblock (` fehlt)"),
  R(/^unclosed block comment$/, "commentaire /* … */ non fermé", "nicht geschlossener Blockkommentar /* … */"),
  R(/^unclosed equation$/, "formule non fermée (il manque un $)", "nicht geschlossene Formel ($ fehlt)"),
  R(/^unexpected end of block comment$/, "fin de commentaire inattendue", "unerwartetes Ende des Kommentars"),
  R(/^unexpected closing (.+)$/, "$1 fermant inattendu", "unerwartetes schließendes $1"),
  R(/^unexpected (.+)$/, "$1 inattendu", "unerwartetes $1"),
  R(/^invalid number suffix: (.+)$/, "suffixe de nombre invalide : $1", "ungültiges Zahlensuffix: $1"),
  R(/^invalid (.+)$/, "$1 invalide", "ungültiger Wert: $1"),
  R(/^cannot add (.+) and (.+)$/, "impossible d'additionner $1 et $2", "$1 und $2 können nicht addiert werden"),
  R(/^cannot subtract (.+) from (.+)$/, "impossible de soustraire $1 de $2", "$1 kann nicht von $2 subtrahiert werden"),
  R(/^cannot multiply (.+) with (.+)$/, "impossible de multiplier $1 par $2", "$1 und $2 können nicht multipliziert werden"),
  R(/^cannot divide (.+) by (.+)$/, "impossible de diviser $1 par $2", "$1 kann nicht durch $2 geteilt werden"),
  R(/^cannot compare (.+) with (.+)$/, "impossible de comparer $1 avec $2", "$1 kann nicht mit $2 verglichen werden"),
  R(/^cannot access (.+)$/, "accès impossible à $1", "Zugriff auf $1 nicht möglich"),
  R(/^cannot mutate a temporary value$/, "impossible de modifier une valeur temporaire", "ein temporärer Wert kann nicht verändert werden"),
  R(/^division by zero$/, "division par zéro", "Division durch null"),
  R(/^label `<(.+)>` does not exist in the document$/, "l'étiquette <$1> n'existe pas dans le document", "das Label <$1> existiert im Dokument nicht"),
  R(/^label `<(.+)>` occurs multiple times in the document$/, "l'étiquette <$1> apparaît plusieurs fois dans le document", "das Label <$1> kommt mehrfach im Dokument vor"),
  R(/^cannot reference (.+)$/, "impossible de faire référence à $1", "Verweis auf $1 nicht möglich"),
  R(/^unknown font family: (.+)$/, "police inconnue : $1 (une autre sera utilisée)", "unbekannte Schriftfamilie: $1 (eine andere wird verwendet)"),
  R(/^dictionary does not contain key (.+)$/, "le dictionnaire ne contient pas la clé $1", "das Dictionary enthält den Schlüssel $1 nicht"),
  R(/^array index out of bounds \(index: (.+), len: (.+)\)$/, "indice hors limites (indice : $1, taille : $2)", "Index außerhalb des Bereichs (Index: $1, Länge: $2)"),
  R(/^type (.+) has no method `(.+)`$/, "le type $1 n'a pas de méthode « $2 »", "der Typ $1 hat keine Methode „$2“"),
  R(/^maximum function call depth exceeded$/, "profondeur maximale d'appels de fonctions dépassée (boucle infinie ?)", "maximale Aufruftiefe überschritten (Endlosschleife?)"),
  R(/^maximum show rule depth exceeded$/, "profondeur maximale des règles show dépassée (boucle infinie ?)", "maximale Tiefe der Show-Regeln überschritten (Endlosschleife?)"),
  R(/^layout did not converge within 5 attempts$/, "la mise en page ne se stabilise pas (5 essais)", "das Layout konvergiert nicht (5 Versuche)"),
  R(/^panicked with: (.+)$/, "erreur : $1", "Fehler: $1"),
  R(/^can only be used when context is known \(try wrapping this in a `context` expression\)$/, "utilisable seulement dans un contexte (essaie de l'entourer de #context)", "nur im Kontext verwendbar (versuche, es in #context zu setzen)"),
  R(/^the document is empty$/, "le document est vide", "das Dokument ist leer"),
  R(/^expected semicolon or line break$/, "point-virgule ou retour à la ligne attendu", "Semikolon oder Zeilenumbruch erwartet"),
  R(/^this function is deprecated.*$/, "cette fonction est obsolète", "diese Funktion ist veraltet"),
  R(/^no text within (.+)$/, "aucun texte entre $1", "kein Text innerhalb von $1"),
  R(/^this (.+) is empty$/, "$1 vide", "leeres $1"),
  R(/^unknown (.+): (.+)$/, "$1 inconnu : $2", "unbekannt ($1): $2"),
  R(/^no such (.+)$/, "$1 introuvable", "$1 nicht gefunden"),
];

const HINTS: Rule[] = [
  R(/^if you meant to display multiple (.+), try wrapping them in `\[\]`$/, "si tu voulais afficher plusieurs $1, entoure-les de crochets [ ]", "wenn du mehrere $1 anzeigen wolltest, setze sie in eckige Klammern [ ]"),
  R(/^try (.+)$/, "essaie $1", "versuche $1"),
  R(/^you can (.+)$/, "tu peux $1", "du kannst $1"),
  R(/^did you mean (.+)\?$/, "voulais-tu dire $1 ?", "meintest du $1?"),
  R(/^make sure (.+)$/, "vérifie que $1", "stelle sicher, dass $1"),
  R(/^check (.+)$/, "vérifie $1", "prüfe $1"),
  R(/^error occurred in this call of function `(.+)`$/, "l'erreur vient de cet appel de la fonction « $1 »", "der Fehler stammt aus diesem Aufruf der Funktion „$1“"),
];

function apply(rules: Rule[], msg: string, lang: UiLang): string | null {
  if (lang === "en") return null;
  const m = msg.trim();
  for (const r of rules) {
    const g = r.re.exec(m);
    if (g) return (lang === "fr" ? r.fr : r.de).replace(/\$(\d)/g, (_, i: string) => g[Number(i)] ?? "");
  }
  return null;
}

export interface Translated { text: string; original: string | null }

/** Message d'erreur dans la langue de l'application. `original` n'est renseigné que si une traduction a été trouvée. */
export function translateDiag(msg: string, lang: UiLang): Translated {
  const t = apply(RULES, msg, lang);
  return t ? { text: t.charAt(0).toUpperCase() + t.slice(1), original: msg } : { text: msg, original: null };
}

export function translateHint(msg: string, lang: UiLang): Translated {
  const t = apply(HINTS, msg, lang);
  return t ? { text: t, original: msg } : { text: msg, original: null };
}
