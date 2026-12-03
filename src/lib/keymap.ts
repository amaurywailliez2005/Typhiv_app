// Raccourcis clavier de l'application : valeurs par défaut adaptées au système, personnalisables dans les réglages.

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

/** « Mod » = Ctrl sous Windows/Linux, Cmd sous macOS. */
const mod = (s: string) => s.replace(/^Mod/, isMac ? "Cmd" : "Ctrl").replace("+Mod", isMac ? "+Cmd" : "+Ctrl");

export type ActionId =
  | "palette" | "save" | "search" | "locate" | "sidebar" | "open" | "clone" | "newFile" | "closeTab" | "exportPdf" | "compile"
  | "theme" | "settings" | "help" | "git" | "files" | "symbols" | "refs" | "comments" | "spell" | "snippets" | "outline" | "quickOpen" | "format" | "present" | "formatCode";

export interface ActionDef { id: ActionId; label: string; group: string; def: string }

export const ACTIONS: ActionDef[] = [
  { id: "palette", label: "Palette de commandes", group: "Général", def: "Mod+K" },
  { id: "quickOpen", label: "Ouverture rapide (fichier, titre, étiquette)", group: "Général", def: "Mod+P" },
  { id: "save", label: "Enregistrer tout et compiler", group: "Général", def: "Mod+S" },
  { id: "compile", label: "Compiler maintenant", group: "Général", def: "Mod+Enter" },
  { id: "settings", label: "Ouvrir les réglages", group: "Général", def: "Mod+Comma" },
  { id: "help", label: "Ouvrir l'aide", group: "Général", def: "F1" },
  { id: "theme", label: "Thème clair / sombre", group: "Général", def: "Mod+Alt+T" },
  { id: "open", label: "Ouvrir un dossier", group: "Projet", def: "Mod+O" },
  { id: "clone", label: "Cloner un projet GitHub", group: "Projet", def: "Mod+Shift+O" },
  { id: "newFile", label: "Nouveau fichier", group: "Projet", def: "Mod+Alt+N" },
  { id: "closeTab", label: "Fermer l'onglet", group: "Projet", def: "Mod+W" },
  { id: "exportPdf", label: "Exporter en PDF", group: "Projet", def: "Mod+Shift+E" },
  { id: "locate", label: "Montrer le curseur dans l'aperçu", group: "Éditeur", def: "Mod+J" },
  { id: "sidebar", label: "Afficher / masquer le panneau de gauche", group: "Affichage", def: "Mod+B" },
  { id: "search", label: "Recherche dans le projet", group: "Affichage", def: "Mod+Shift+F" },
  { id: "files", label: "Panneau Fichiers", group: "Affichage", def: "Mod+Shift+X" },
  { id: "git", label: "Panneau Git", group: "Affichage", def: "Mod+Shift+G" },
  { id: "snippets", label: "Panneau Snippets", group: "Affichage", def: "Mod+Shift+S" },
  { id: "symbols", label: "Panneau Symboles", group: "Affichage", def: "Mod+Shift+Y" },
  { id: "refs", label: "Panneau Bibliographie", group: "Affichage", def: "Mod+Shift+B" },
  { id: "comments", label: "Panneau Commentaires", group: "Affichage", def: "Mod+Shift+C" },
  { id: "spell", label: "Panneau Orthographe", group: "Affichage", def: "Mod+Shift+L" },
  { id: "outline", label: "Panneau Plan", group: "Affichage", def: "Mod+Shift+P" },
  { id: "format", label: "Panneau Mise en forme", group: "Affichage", def: "Mod+Shift+M" },
  { id: "present", label: "Mode présentation (plein écran)", group: "Affichage", def: "F5" },
  { id: "formatCode", label: "Mettre le code en forme", group: "Éditeur", def: "Mod+Alt+L" },
];

/** Raccourcis de l'éditeur gérés par CodeMirror ou le système : jamais réattribuables. */
export const SYSTEM_COMBOS = new Set(["Ctrl+Z", "Cmd+Z", "Ctrl+Y", "Cmd+Shift+Z", "Ctrl+C", "Cmd+C", "Ctrl+V", "Cmd+V", "Ctrl+X", "Cmd+X", "Ctrl+A", "Cmd+A", "Ctrl+F", "Cmd+F", "Ctrl+H", "Ctrl+G", "Cmd+G", "Alt+F4", "Ctrl+Q", "Cmd+Q"]);

export function defaultCombo(a: ActionDef): string {
  return mod(a.def).replace("Comma", ",");
}

export type Overrides = Record<string, string>;

export function readOverrides(prefs: Record<string, unknown>): Overrides {
  const o = prefs["shortcuts"];
  return o && typeof o === "object" ? (o as Overrides) : {};
}

/** Combinaison en vigueur d'une action (la personnalisation l'emporte). */
export function comboOf(a: ActionDef, o: Overrides): string {
  return o[a.id] ?? defaultCombo(a);
}

/** Même forme que `combo()` : la virgule s'écrit « Comma » dans l'évènement clavier. */
const norm = (c: string) => c.replace(",", "Comma");

export function findAction(c: string, o: Overrides): ActionDef | undefined {
  return ACTIONS.find((a) => norm(comboOf(a, o)) === norm(c));
}

/** Pourquoi cette combinaison ne peut pas être attribuée (null = elle peut l'être). */
export function checkCombo(c: string, o: Overrides, selfId: string, others: { id: string; shortcut: string; name: string }[] = []): string | null {
  if (!isMac && /(^|\+)Cmd(\+|$)/.test(c)) return "La touche Windows est réservée au système : utilise Ctrl+Alt à la place.";
  if (!/Ctrl|Alt|Cmd/.test(c) && !/^F\d+$/.test(c)) return "Ajoute Ctrl, Alt ou Cmd à la combinaison.";
  if (SYSTEM_COMBOS.has(c)) return "Ce raccourci est réservé (édition ou système).";
  const act = findAction(c, o);
  if (act && act.id !== selfId) return `Déjà utilisé par l'action « ${act.label} ».`;
  const sn = others.find((s) => s.shortcut === c && s.id !== selfId);
  if (sn) return `Déjà utilisé par le snippet « ${sn.name} ».`;
  return null;
}

/** Affichage lisible : « Ctrl+Maj+K ». */
export function pretty(c: string): string {
  return c.replace("Shift", "Maj").replace("Comma", ",").replace("Enter", "Entrée");
}
