// Noms des personnes : le surnom donné dans « Mes contacts » (page d'accueil, panneau Partage) passe avant le nom Git,
// souvent incompréhensible (pseudo, adresse « 12345+login@users.noreply.github.com »…).

export interface Contact { login: string; nick: string }

export const contactsOf = (prefs: Record<string, unknown>): Contact[] => {
  const v = prefs["contacts"];
  return Array.isArray(v) ? (v as Contact[]).filter((c) => c && typeof c.login === "string") : [];
};

/** Ajoute un contact (sans surnom : son identifiant). Déjà présent ou identifiant impossible : le dit, sans rien changer. */
export function addContact(list: Contact[], login: string, nick: string): Contact[] | "exists" | "invalid" {
  const l = login.trim().replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/^@/, "").replace(/\/+$/, "");
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38})$/.test(l)) return "invalid";
  if (list.some((c) => c.login.toLowerCase() === l.toLowerCase())) return "exists";
  return [...list, { login: l, nick: nick.trim() || l }];
}

/** Change un surnom (vide : l'identifiant). Même liste si rien ne change. */
export function renameContact(list: Contact[], login: string, nick: string): Contact[] {
  const n = nick.trim() || login;
  return list.some((c) => c.login === login && c.nick !== n) ? list.map((c) => (c.login === login ? { ...c, nick: n } : c)) : list;
}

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
