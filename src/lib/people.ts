// Noms des personnes : le surnom donné dans « Mes contacts » (panneau Partage) passe avant le nom Git,
// souvent incompréhensible (pseudo, adresse « 12345+login@users.noreply.github.com »…).

export interface Contact { login: string; nick: string }

export const contactsOf = (prefs: Record<string, unknown>): Contact[] => {
  const v = prefs["contacts"];
  return Array.isArray(v) ? (v as Contact[]).filter((c) => c && typeof c.login === "string") : [];
};

/** Identifiant GitHub caché dans une adresse « noreply » de GitHub (`123+login@…` ou `login@…`). */
export function loginFromEmail(email: string | null | undefined): string | null {
  const m = /^(?:\d+\+)?([A-Za-z0-9-]+)@users\.noreply\.github\.com$/i.exec((email ?? "").trim());
  return m ? m[1]! : null;
}

/**
 * Nom à afficher pour une personne : surnom du contact si on la reconnaît (identifiant GitHub donné, identifiant tiré
 * de l'adresse noreply, ou nom Git identique à l'identifiant ou au surnom), sinon le nom Git tel quel.
 */
export function personName(prefs: Record<string, unknown>, name: string, email?: string | null, login?: string | null): string {
  const contacts = contactsOf(prefs);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const candidates = [login, loginFromEmail(email), name].filter((x): x is string => !!x && !!x.trim());
  for (const id of candidates) {
    const c = contacts.find((x) => same(x.login, id));
    if (c) return c.nick?.trim() || c.login;
  }
  return name || login || loginFromEmail(email) || "?";
}
