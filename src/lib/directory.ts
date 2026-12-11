// Annuaire des personnes que l'on peut citer avec « @ » dans un commentaire : le carnet d'adresses (surnom ou
// identifiant), les membres de vos équipes, et les vrais noms Git des auteurs du projet. Un « @mot » qui ne correspond
// à personne n'est qu'un mot : il n'apparaît pas comme une personne. Règles sans effet de bord, testées seules.
import { loginFromEmail, type Contact } from "./people";

export interface KnownPerson {
  /** Nom affiché : surnom du contact, sinon vrai nom, sinon identifiant GitHub. */
  label: string;
  login: string | null;
  /** C'est vous. */
  me: boolean;
  /** Ce que l'on écrit après « @ » pour la citer (sans espace) : son prénom s'il est le seul, sinon le nom entier. */
  handle: string;
}

export interface Directory {
  people: KnownPerson[];
  /** La personne citée par « @nom », ou `null` si ce nom n'est celui de personne. */
  find: (name: string) => KnownPerson | null;
}

/** Forme comparable d'un nom : sans accents, majuscules, espaces ni ponctuation (« Léa Martin » = « lea-martin » = « @LeaMartin »). */
export const nameKey = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const firstWord = (s: string) => s.trim().split(/\s+/)[0] ?? "";

export interface DirectorySources {
  contacts: Contact[];
  /** Vos comptes GitHub, et vos autres noms (« Mes pseudos »). */
  me: { accounts: { login: string; name?: string | null }[]; nicknames: string[] };
  /** Identifiants GitHub des membres de vos équipes et des personnes ayant accès. */
  logins: string[];
  /** Auteurs des versions du projet, tels que Git les nomme. */
  authors: { name: string; email?: string | null }[];
}

interface Draft { login: string | null; nick: string | null; names: string[]; me: boolean }

export function buildDirectory(src: DirectorySources): Directory {
  const list: Draft[] = [];
  const same = (a: string | null, b: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
  const byLogin = (login: string) => {
    let p = list.find((x) => same(x.login, login));
    if (!p) { p = { login, nick: null, names: [], me: false }; list.push(p); }
    return p;
  };
  const addName = (p: Draft, n: string | null | undefined) => { const v = n?.trim(); if (v && nameKey(v) && !p.names.some((x) => nameKey(x) === nameKey(v))) p.names.push(v); };

  // Vous d'abord : si deux personnes portent le même nom, un message qui vous vise n'est jamais manqué.
  let self: Draft | null = null;
  for (const a of src.me.accounts) { const p = byLogin(a.login); p.me = true; addName(p, a.name); self ??= p; }
  if (src.me.nicknames.length) {
    if (!self) { self = { login: null, nick: null, names: [], me: true }; list.push(self); }
    for (const n of src.me.nicknames) addName(self, n);
  }
  for (const c of src.contacts) { const login = c.login.trim(); if (!login) continue; const p = byLogin(login); if (c.nick?.trim()) p.nick = c.nick.trim(); }
  for (const l of src.logins) if (l.trim()) byLogin(l.trim());
  for (const a of src.authors) {
    const name = a.name?.trim();
    if (!name || !nameKey(name)) continue;
    const login = loginFromEmail(a.email);
    const k = nameKey(name);
    const known = (login && list.find((x) => same(x.login, login))) || list.find((x) => [x.login, x.nick, ...x.names].some((n) => n && nameKey(n) === k));
    if (known) addName(known, name);
    else list.push({ login, nick: null, names: [name], me: false });
  }

  // Noms entiers d'abord (le premier arrivé l'emporte), puis prénoms, seulement quand une seule personne le porte.
  const index = new Map<string, number>();
  const all = (p: Draft) => [p.login, p.nick, ...p.names].filter((x): x is string => !!x);
  list.forEach((p, i) => { for (const n of all(p)) { const k = nameKey(n); if (k && !index.has(k)) index.set(k, i); } });
  const firsts = new Map<string, Set<number>>();
  list.forEach((p, i) => { for (const n of [p.nick, ...p.names]) if (n && /\s/.test(n.trim())) { const k = nameKey(firstWord(n)); if (k.length >= 2) (firsts.get(k) ?? firsts.set(k, new Set()).get(k)!).add(i); } });
  for (const [k, who] of firsts) if (who.size === 1 && !index.has(k)) index.set(k, [...who][0]!);

  const people = list.map((p, i): KnownPerson => {
    const label = p.nick ?? p.names[0] ?? p.login!;
    const short = firstWord(label);
    const writable = (s: string) => s.replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_.-]/gu, "").replace(/^[^\p{L}\p{N}]+|[._-]+$/gu, "");
    const handle = [short, label, p.login ?? ""].map(writable).find((h) => h && index.get(nameKey(h)) === i) ?? writable(label);
    return { label, login: p.login, me: p.me, handle };
  });
  return { people, find: (name) => { const k = nameKey(name); const i = k ? index.get(k) : undefined; return i === undefined ? null : people[i]!; } };
}
