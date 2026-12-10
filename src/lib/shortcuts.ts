/**
 * Nom de la touche principale, selon le clavier de l'ordinateur :
 * - une lettre = celle écrite sur la touche (`key`) : sur un clavier suisse ou allemand (QWERTZ), la touche Z donne « Z »,
 *   sur un clavier français (AZERTY), la touche A donne « A » ;
 * - si la touche ne donne pas une lettre latine (clavier cyrillique, grec, ou Option + lettre sur Mac qui donne « Ω »…),
 *   on prend sa position (`code`), pour que le raccourci marche quand même ;
 * - un chiffre de la rangée du haut = son chiffre, même quand la touche tape « & » ou « é » (AZERTY) ;
 * - les autres touches (F5, Entrée, flèches, signes) gardent leur nom de position, comme avant.
 */
function keyName(e: Pick<KeyboardEvent, "key" | "code">): string {
  if (/^[a-z]$/i.test(e.key)) return e.key.toUpperCase();
  const pos = /^Key([A-Z])$/.exec(e.code);
  if (pos) return pos[1]!;
  return e.code.replace(/^(Key|Digit)/, "");
}

/** Transforme un évènement clavier en « Ctrl+Alt+1 », ou null si seule une touche modificatrice est pressée. */
export function combo(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): string | null {
  if (["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.metaKey) parts.push("Cmd");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  parts.push(keyName(e));
  return parts.join("+");
}

import { checkCombo, readOverrides } from "./keymap";

/** Valide le raccourci d'un snippet : pas de conflit avec une action de l'application ni un autre snippet. */
export function validateShortcut(c: string, taken: { id: string; shortcut: string; name: string }[], selfId: string, prefs: Record<string, unknown> = {}): string | null {
  return checkCombo(c, readOverrides(prefs), selfId, taken);
}
