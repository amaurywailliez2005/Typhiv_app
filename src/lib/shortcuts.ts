/** Transforme un évènement clavier en « Ctrl+Alt+1 », ou null si seule une touche modificatrice est pressée. */
export function combo(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): string | null {
  if (["Control", "Alt", "Shift", "Meta"].includes(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.metaKey) parts.push("Cmd");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  parts.push(e.code.replace(/^(Key|Digit)/, ""));
  return parts.join("+");
}

import { checkCombo, readOverrides } from "./keymap";

/** Valide le raccourci d'un snippet : pas de conflit avec une action de l'application ni un autre snippet. */
export function validateShortcut(c: string, taken: { id: string; shortcut: string; name: string }[], selfId: string, prefs: Record<string, unknown> = {}): string | null {
  return checkCombo(c, readOverrides(prefs), selfId, taken);
}
