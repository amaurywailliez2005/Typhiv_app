// Carnet d'adresses : un surnom pour chaque identifiant GitHub. Page « Mes contacts » (barre de gauche) et panneau Partage.
// Les surnoms s'affichent partout (membres, historique, discussions) et servent à citer quelqu'un avec « @ ».
import { useEffect, useMemo, useState } from "react";
import { closePages, loadPeople, setPref } from "../actions";
import { t } from "../i18n";
import { addContact, contactsOf, renameContact, type Contact } from "../lib/people";
import { toast, useStore } from "../store";
import { Avatar, Btn } from "./ui";

const save = (list: Contact[]) => setPref("contacts", list);

export function ContactsEditor() {
  const raw = useStore((s) => s.settings.prefs["contacts"]);
  const teamPeople = useStore((s) => s.teamPeople);
  const me = useStore((s) => s.user?.login);
  const contacts = useMemo(() => contactsOf({ contacts: raw }), [raw]);
  const [nick, setNick] = useState("");
  const [login, setLogin] = useState("");
  // Les portraits des membres d'équipe déjà connus ; et ceux qui n'ont pas encore de surnom, proposés à l'ajout.
  const people = useMemo(() => new Map(Object.values(teamPeople).flatMap((p) => p.everyone).map((p) => [p.login.toLowerCase(), p])), [teamPeople]);
  const missing = useMemo(() => {
    const has = new Set([...contacts.map((c) => c.login.toLowerCase()), me?.toLowerCase()]);
    return [...people.values()].filter((p) => !has.has(p.login.toLowerCase()));
  }, [people, contacts, me]);
  const add = () => {
    const r = addContact(contacts, login, nick);
    if (r === "exists") return toast("error", "Ce contact existe déjà.");
    if (r === "invalid") return toast("error", "Un identifiant GitHub ne contient que des lettres, des chiffres et des tirets (ce n'est pas l'adresse e-mail).");
    void save(r);
    setNick(""); setLogin("");
  };
  return (
    <div className="space-y-2" data-testid="contacts">
      {contacts.length === 0 && <div className="text-[11px] text-dim">Ajoutez vos collègues une fois : leur surnom s'affichera partout (collaborateurs, historique) et vous pourrez les inviter en un clic, ou les citer avec « @ » dans un commentaire.</div>}
      {contacts.map((c) => (
        <div key={c.login} className="flex items-center gap-2">
          <Avatar size={22} src={people.get(c.login.toLowerCase())?.avatar_url} name={c.nick || c.login} />
          <input key={c.nick} defaultValue={c.nick} data-no-i18n aria-label={t("Surnom de @{login}", { login: c.login })} title={t("Surnom de @{login}", { login: c.login })}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} onBlur={(e) => { const n = renameContact(contacts, c.login, e.target.value); if (n !== contacts) void save(n); }} className="min-w-0 flex-1 px-2 py-1 text-[12px]" />
          <span className="min-w-0 max-w-[45%] truncate text-[11px] text-dim" data-no-i18n>@{c.login}</span>
          <button title="Retirer des contacts" aria-label="Retirer des contacts" className="text-dim hover:text-bad" onClick={() => void save(contacts.filter((x) => x.login !== c.login))}>✕</button>
        </div>
      ))}
      <form className="flex flex-wrap gap-1.5" onSubmit={(e) => { e.preventDefault(); if (login.trim()) add(); }}>
        <input value={nick} onChange={(e) => setNick(e.target.value)} maxLength={60} placeholder="Surnom (ex. Léa)" aria-label="Surnom" className="min-w-[110px] flex-1 px-2 py-1 text-[12px]" />
        <input value={login} onChange={(e) => setLogin(e.target.value)} maxLength={60} placeholder="Identifiant GitHub" aria-label="Identifiant GitHub" className="min-w-[110px] flex-1 px-2 py-1 text-[12px]" />
        <Btn type="submit" kind="primary" disabled={!login.trim()}>Ajouter</Btn>
      </form>
      {missing.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-[11px] text-dim">
          <span>Membres de vos équipes sans surnom :</span>
          {missing.slice(0, 12).map((p) => (
            <button key={p.login} type="button" title="Remplir l'identifiant" className="flex items-center gap-1 rounded-full bg-raise py-0.5 pl-0.5 pr-2 hover:text-fg" onClick={() => setLogin(p.login)} data-no-i18n><Avatar size={16} src={p.avatar_url} name={p.login} />{p.login}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Page « Mes contacts », ouverte depuis la barre de gauche. */
export function ContactsPage() {
  const hasProject = useStore((s) => s.panes.length > 0);
  const teams = useStore((s) => s.teams);
  // Les membres des équipes : pour leurs portraits, et pour proposer ceux qui n'ont pas encore de surnom.
  useEffect(() => { for (const x of teams?.teams ?? []) void loadPeople(x.login); }, [teams]);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="contacts-page">
      <header className="flex items-center gap-2 border-b border-line bg-pane px-4 py-2.5">
        <h1 className="text-[16px] font-semibold">Mes contacts</h1>
        <Btn kind="primary" className="ml-auto" onClick={closePages}>{hasProject ? "← Revenir au projet" : "← Accueil"}</Btn>
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-6">
        <div className="mx-auto max-w-2xl rounded-lg border border-line bg-pane p-4"><ContactsEditor /></div>
      </div>
    </div>
  );
}
