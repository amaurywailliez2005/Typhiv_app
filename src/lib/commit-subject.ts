import type { UiLang } from "../i18n";

/**
 * Titres de versions créés automatiquement par Git ou par le site GitHub, qui sont en anglais
 * (« Merge remote-tracking branch 'origin/main' »…) : on les affiche dans la langue de l'interface.
 * Les titres écrits par une personne ne sont jamais modifiés, sauf s'ils ont exactement la forme d'un titre automatique.
 */
const T: Record<Exclude<UiLang, "en">, Record<string, (m: RegExpMatchArray) => string>> = {
  fr: {
    mergeRemote: (m) => (m[1]!.startsWith("origin/") ? `Fusion des changements de GitHub (${m[1]!.slice(7)})` : `Fusion des changements de « ${m[1]} »`),
    mergeBranch: (m) => `Fusion de la branche « ${m[1]} »${m[2] ? ` dans « ${m[2]} »` : ""}`,
    mergePr: (m) => `Fusion de la demande de modification n°${m[1]} (${m[2]})`,
    initial: () => "Premier enregistrement du projet",
    revert: (m) => `Annulation de « ${m[1]} »`,
    update: (m) => `Modification de ${m[1]}`,
    create: (m) => `Création de ${m[1]}`,
    del: (m) => `Suppression de ${m[1]}`,
    upload: () => "Ajout de fichiers (envoi depuis github.com)",
  },
  de: {
    mergeRemote: (m) => (m[1]!.startsWith("origin/") ? `Änderungen von GitHub zusammengeführt (${m[1]!.slice(7)})` : `Änderungen von „${m[1]}“ zusammengeführt`),
    mergeBranch: (m) => `Branch „${m[1]}“ zusammengeführt${m[2] ? ` in „${m[2]}“` : ""}`,
    mergePr: (m) => `Pull Request Nr. ${m[1]} zusammengeführt (${m[2]})`,
    initial: () => "Erster Stand des Projekts",
    revert: (m) => `Rückgängig gemacht: „${m[1]}“`,
    update: (m) => `Änderung an ${m[1]}`,
    create: (m) => `${m[1]} erstellt`,
    del: (m) => `${m[1]} gelöscht`,
    upload: () => "Dateien hinzugefügt (Upload über github.com)",
  },
};

const RULES: [string, RegExp][] = [
  ["mergeRemote", /^Merge remote-tracking branch '([^']+)'(?: into .+)?$/],
  ["mergeBranch", /^Merge branch '([^']+)'(?: of \S+)?(?: into (.+))?$/],
  ["mergePr", /^Merge pull request #(\d+) from (.+)$/],
  ["initial", /^Initial commit$/],
  ["revert", /^Revert "(.+)"$/],
  ["upload", /^Add files via upload$/],
  ["update", /^Update (\S[^\n]{0,200})$/],
  ["create", /^Create (\S[^\n]{0,200})$/],
  ["del", /^Delete (\S[^\n]{0,200})$/],
];

export function friendlySubject(subject: string, lang: UiLang): string {
  if (lang === "en") return subject;
  const s = subject.trim();
  for (const [key, re] of RULES) {
    const m = s.match(re);
    if (m) return T[lang][key]!(m);
  }
  return subject;
}
