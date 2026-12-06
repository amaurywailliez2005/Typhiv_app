// Petits ponts entre composants : l'éditeur et l'aperçu s'enregistrent ici pour que les panneaux
// (snippets, recherche, plan…) puissent les piloter sans passer par l'état React.

export interface EditorHandle {
  insert(text: string): void;
  /** Insère un snippet au format VS Code ; Tab passe d'un champ à l'autre. */
  insertSnippet(body: string): void;
  goTo(line: number, column: number): void;
  goToOffset(pos: number): void;
  focus(): void;
  /** Le curseur est-il à l'intérieur d'une formule $…$ ? */
  inMath(): boolean;
  cursor(): { line: number; column: number };
  /** Surligne toutes les occurrences d'un texte (`null` pour effacer). */
  highlight(query: string | null, caseSensitive?: boolean): void;
  /** Souligne les fautes d'orthographe et de grammaire trouvées. */
  setFaults(faults: import("./spell").Fault[]): void;
  /** Remplace le texte entre deux positions (utilisé par la correction orthographique). */
  replaceRange(from: number, to: number, text: string): void;
  /** Si le mot juste avant le curseur est le préfixe d'un snippet (`lookup` donne son texte), le remplace. */
  expandPrefix(lookup: (word: string) => string | null): boolean;
  /** Entoure la sélection (ou un texte d'exemple, qui reste sélectionné) : `*gras*`, `#underline[…]`… */
  wrap(before: string, after: string, placeholder: string): void;
  /** Met un préfixe au début des lignes sélectionnées (`= `, `- `…) ; un second clic l'enlève. */
  linePrefix(prefix: string): void;
  /** Texte entier et remplacement complet (mise en forme du code) en gardant la position du curseur. */
  getText(): string;
  replaceAll(text: string): void;
  /** Modification de l'IA affichée dans ce fichier : l'accepter ou la refuser (false si elle n'y est pas). */
  aiDecide(key: string, accepted: boolean): boolean;
  /** Fait défiler jusqu'à une modification de l'IA affichée (false si elle n'y est pas). */
  aiReveal(key: string): boolean;
}
export interface PreviewHandle {
  scrollTo(page: number, x: number, y: number): void;
  flash(page: number, x: number, y: number): void;
  /** Défile jusqu'à ce point seulement s'il n'est pas déjà visible (l'aperçu suit le curseur). */
  reveal(page: number, x: number, y: number): void;
}

export const editors: Record<string, EditorHandle | undefined> = {};
export const previews: Record<string, PreviewHandle | undefined> = {};

import type { RefReport } from "../api";
/** Dernière analyse des références par projet (alimente la complétion après `@`). */
export const refsCache: Record<string, RefReport | undefined> = {};
