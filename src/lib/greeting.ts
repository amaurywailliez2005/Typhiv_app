import type { UiLang } from "../i18n";

const HELLO: Record<UiLang, string> = { fr: "Bonjour", en: "Hello", de: "Hallo" };

/** Mot d'accueil affiché au lancement, dans la langue de l'interface. */
export const greeting = (lang: UiLang) => HELLO[lang] ?? HELLO.en;

/** Langue réellement utilisée : la préférence enregistrée si elle est gérée, sinon celle du système. */
export function launchLang(pref: unknown, detected: UiLang): UiLang {
  return pref === "fr" || pref === "en" || pref === "de" ? pref : detected;
}
