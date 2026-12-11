// Outils de l'administrateur sur la page « Équipes » : gérer les membres, créer, modifier ou supprimer une sous-équipe,
// lui confier un projet. Montrés seulement au propriétaire de l'organisation, et en ligne.
import { useMemo, useState } from "react";
import { addMember, cancelInvite, deleteSubteam, giveProject, openExternal, removeMember, saveSubteam, setAdmin } from "../actions";
import type { People, Person, SubTeam, Team } from "../api";
import { t } from "../i18n";
import { contactsOf, personName } from "../lib/people";
import { buildTeamTree, possibleParents } from "../lib/team-tree";
import { useStore } from "../store";
import { Dialog, closeModal } from "./Dialog";
import { Avatar, Btn, Field, cx } from "./ui";

/** Attend la fin d'un changement en grisant les boutons (GitHub met une à trois secondes). */
function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = async <T,>(f: () => Promise<T>): Promise<T> => { setBusy(true); try { return await f(); } finally { setBusy(false); } };
  return [busy, run] as const;
}

const newSubteam = (org: string, parent?: string) => useStore.setState({ modal: { type: "subteam", org, parent } });

/** Boutons sous le titre de l'équipe ou de la sous-équipe choisie. */
export function AdminBar({ team, sub }: { team: Team; sub: SubTeam | null }) {
  const online = useStore((s) => s.online);
  const [busy, run] = useBusy();
  if (!team.owner) return null;
  const off = !online || busy;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="team-admin">
      <Btn disabled={off} onClick={() => newSubteam(team.login, sub && !sub.secret ? sub.slug : undefined)}>{sub ? "+ Sous-équipe à l'intérieur" : "+ Nouvelle sous-équipe"}</Btn>
      {sub && <Btn disabled={off} title="Changer son nom, sa description ou la sous-équipe qui la contient" onClick={() => useStore.setState({ modal: { type: "subteam", org: team.login, sub: sub.slug } })}>Renommer ou déplacer…</Btn>}
      {sub && <Btn kind="ghost" className="hover:!text-bad" disabled={off} onClick={() => void run(() => deleteSubteam(team.login, sub.slug))}>Supprimer…</Btn>}
      {!online && <span className="text-[11px] text-dim">Hors ligne : les changements d'équipe ont besoin d'internet.</span>}
    </div>
  );
}

const MEMBERS_SHOWN = 12;

/** Membres de l'équipe ou de la sous-équipe : portraits pour tous, gestion pour l'administrateur. */
export function Members({ team, sub, people }: { team: Team; sub: SubTeam | null; people: People }) {
  const prefs = useStore((s) => s.settings.prefs);
  const online = useStore((s) => s.online);
  const me = useStore((s) => s.user?.login.toLowerCase());
  const [all, setAll] = useState(false);
  const [edit, setEdit] = useState(false);
  const [busy, run] = useBusy();
  const list = sub ? people.subteams[sub.slug] : people.everyone;
  const canManage = team.owner && online;
  const admins = useMemo(() => new Set(people.admins.map((x) => x.toLowerCase())), [people.admins]);
  if (!list || (!list.length && !team.owner)) return null;
  const shown = all ? list : list.slice(0, MEMBERS_SHOWN);
  const nameOf = (p: Person) => personName(prefs, `@${p.login}`, null, p.login);
  const manage = edit && canManage;
  return (
    <div data-testid="team-members">
      <div className="mb-1.5 flex items-center gap-1 text-[12px] font-medium">
        <span>Membres</span><span className="font-normal text-dim" data-no-i18n>({list.length})</span>
        {canManage && <button className="ml-2 rounded bg-raise px-2 py-0.5 text-[11px] font-normal text-dim hover:text-fg" aria-expanded={edit} onClick={() => setEdit(!edit)}>{edit ? "Terminer" : "Gérer les membres"}</button>}
      </div>
      {!manage ? (
        <div className="flex flex-wrap gap-1.5">
          {shown.map((p) => (
            <button key={p.login} className="flex items-center gap-1.5 rounded-full border border-line bg-pane py-0.5 pl-0.5 pr-2.5 text-[12px] hover:border-acc/50" title={`@${p.login}`} onClick={() => void openExternal(`https://github.com/${p.login}`)} data-no-i18n>
              <Avatar size={20} src={p.avatar_url} name={p.login} />{nameOf(p)}
            </button>
          ))}
          {list.length > shown.length && <button className="px-2 text-[12px] text-dim hover:text-fg" onClick={() => setAll(true)} data-no-i18n>{t("Voir les {n} autres", { n: list.length - shown.length })}</button>}
          {!list.length && <span className="text-[12px] text-dim">Personne pour le moment.</span>}
        </div>
      ) : (
        <div className={cx("rounded-lg border border-line bg-pane p-3", busy && "opacity-60")}>
          <AddMember team={team} sub={sub} people={people} busy={busy} run={run} />
          <div className="mt-2 max-h-80 overflow-auto">
            {list.map((p) => {
              const isMe = p.login.toLowerCase() === me;
              return (
                <div key={p.login} className="flex items-center gap-2 border-b border-line/60 py-1.5 text-[12px]">
                  <Avatar size={22} src={p.avatar_url} name={p.login} />
                  <span className="min-w-0 flex-1 truncate" data-no-i18n>{nameOf(p)}{nameOf(p) !== p.login && nameOf(p) !== `@${p.login}` && <span className="text-[11px] text-dim"> @{p.login}</span>}</span>
                  {isMe ? <span className="text-[11px] text-dim">C'est vous</span> : (
                    <>
                      {!sub && (
                        <select value={admins.has(p.login.toLowerCase()) ? "admin" : "member"} disabled={busy} aria-label={t("Rôle de {who}", { who: p.login })} onChange={(e) => { const admin = e.target.value === "admin"; void run(() => setAdmin(team.login, p.login, admin)); }} className="py-0.5 text-[11px]">
                          <option value="member">Membre</option><option value="admin">Administrateur</option>
                        </select>
                      )}
                      <button disabled={busy} className="text-dim hover:text-bad disabled:opacity-40" onClick={() => void run(() => removeMember(team.login, sub?.slug ?? null, p.login))}>Retirer</button>
                    </>
                  )}
                </div>
              );
            })}
            {!sub && people.invited.map((i) => (
              <div key={i.id} className="flex items-center gap-2 border-b border-line/60 py-1.5 text-[12px]">
                <Avatar size={22} name={i.name} />
                <span className="min-w-0 flex-1 truncate" data-no-i18n>{i.name}</span>
                <span className="text-[11px] text-warn">Invitation en attente</span>
                <button disabled={busy} className="text-dim hover:text-bad disabled:opacity-40" onClick={() => void run(() => cancelInvite(team.login, i.id))}>Annuler</button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function AddMember({ team, sub, people, busy, run }: { team: Team; sub: SubTeam | null; people: People; busy: boolean; run: <T>(f: () => Promise<T>) => Promise<T> }) {
  const prefs = useStore((s) => s.settings.prefs);
  const [who, setWho] = useState("");
  const [admin, setAdminRole] = useState(false);
  const here = new Set((sub ? people.subteams[sub.slug] ?? [] : people.everyone).map((p) => p.login.toLowerCase()));
  // D'abord les membres de l'équipe (pour une sous-équipe), puis le carnet d'adresses.
  const known = [...(sub ? people.everyone.map((p) => p.login) : []), ...contactsOf(prefs).map((c) => c.login)];
  const choices = [...new Map(known.map((l) => [l.toLowerCase(), l])).values()].filter((l) => !here.has(l.toLowerCase()));
  const id = `people-${team.login}-${sub?.slug ?? ""}`;
  return (
    <form className="flex flex-wrap items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); const w = who.trim(); if (w && !busy) void run(() => addMember(team.login, sub?.slug ?? null, w, admin)).then((ok) => { if (ok) setWho(""); }); }}>
      <input list={id} value={who} onChange={(e) => setWho(e.target.value)} maxLength={254} placeholder={sub ? "Identifiant GitHub" : "Identifiant GitHub ou adresse e-mail"} aria-label="Personne à ajouter" className="min-w-[180px] flex-1 px-2 py-1 text-[12px]" />
      <datalist id={id}>{choices.map((l) => <option key={l} value={l} data-no-i18n>{personName(prefs, l, null, l)}</option>)}</datalist>
      {!sub && <select value={admin ? "admin" : "member"} onChange={(e) => setAdminRole(e.target.value === "admin")} aria-label="Rôle" className="px-1 py-1 text-[12px]"><option value="member">Membre</option><option value="admin">Administrateur</option></select>}
      <Btn type="submit" kind="primary" disabled={!who.trim() || busy}>{busy ? "Envoi…" : sub ? "Ajouter" : "Inviter"}</Btn>
    </form>
  );
}

/** Confier un projet de l'équipe à la sous-équipe. */
export function GiveProject({ team, sub }: { team: Team; sub: SubTeam }) {
  const online = useStore((s) => s.online);
  const [open, setOpen] = useState(false);
  const [repo, setRepo] = useState("");
  const [write, setWrite] = useState(true);
  const [busy, run] = useBusy();
  const free = team.repos.filter((r) => !sub.repos.some((x) => x.toLowerCase() === r.full_name.toLowerCase()));
  if (!team.owner || !online || !free.length) return null;
  if (!open) return <Btn onClick={() => setOpen(true)}>Confier un projet de l'équipe…</Btn>;
  return (
    <form className="flex w-full flex-wrap items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); if (repo) void run(() => giveProject(team.login, sub.slug, repo, write)).then((ok) => { if (ok) { setRepo(""); setOpen(false); } }); }}>
      <select value={repo} onChange={(e) => setRepo(e.target.value)} aria-label="Projet" className="min-w-[160px] flex-1 px-1 py-1 text-[12px]">
        <option value="">Choisir un projet…</option>
        {free.map((r) => <option key={r.full_name} value={r.full_name} data-no-i18n>{r.name}</option>)}
      </select>
      <select value={write ? "write" : "read"} onChange={(e) => setWrite(e.target.value === "write")} aria-label="Droit de la sous-équipe" className="px-1 py-1 text-[12px]"><option value="write">Peut modifier</option><option value="read">Lecture seule</option></select>
      <Btn type="submit" kind="primary" disabled={!repo || busy}>{busy ? "Envoi…" : "Confier"}</Btn>
      <Btn type="button" kind="ghost" onClick={() => setOpen(false)}>Annuler</Btn>
    </form>
  );
}

/** Fenêtre « Nouvelle sous-équipe » / « Modifier la sous-équipe ». */
export function SubteamModal({ org, sub, parent }: { org: string; sub?: string; parent?: string }) {
  const team = useStore((s) => s.teams?.teams.find((x) => x.login.toLowerCase() === org.toLowerCase()));
  const [old] = useState(() => team?.subteams.find((s) => s.slug === sub));
  const [f, setF] = useState({ name: old?.name ?? "", description: old?.description ?? "", parent: old ? old.parent_slug ?? "" : parent ?? "", secret: false });
  const [busy, run] = useBusy();
  if (!team || (sub && !old)) return null;
  const places = possibleParents(buildTeamTree(team.subteams), sub ?? null);
  // Refusé par GitHub (nom déjà pris…) : la fenêtre reste ouverte avec ce qui a été écrit.
  const save = () => void run(async () => {
    const ok = await saveSubteam(org, sub ?? null, { ...f, parent: f.parent || null });
    if (ok && useStore.getState().modal?.type === "subteam") closeModal();
  });
  return (
    <Dialog title={sub ? "Modifier la sous-équipe" : "Nouvelle sous-équipe"}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (f.name.trim()) save(); }}>
        <Field label="Nom"><input autoFocus value={f.name} maxLength={100} onChange={(e) => setF({ ...f, name: e.target.value })} className="w-full px-2 py-1.5" /></Field>
        <Field label="Description (facultatif)"><input value={f.description} maxLength={200} onChange={(e) => setF({ ...f, description: e.target.value })} className="w-full px-2 py-1.5" /></Field>
        <Field label="Contenue dans">
          <select value={f.parent} onChange={(e) => setF({ ...f, parent: e.target.value })} className="w-full px-2 py-1.5">
            <option value="">Aucune (directement dans l'équipe)</option>
            {places.map((p) => <option key={p.team.slug} value={p.team.slug} data-no-i18n>{"  ".repeat(p.depth)}{p.team.name}</option>)}
          </select>
        </Field>
        {f.parent && <p className="text-[11px] text-dim">Ses membres auront aussi accès aux projets de la sous-équipe qui la contient.</p>}
        {!sub && !f.parent && (
          <label className="flex items-center gap-2 text-[12px]"><input type="checkbox" checked={f.secret} onChange={(e) => setF({ ...f, secret: e.target.checked })} />Secrète : seuls ses membres et les administrateurs savent qu'elle existe</label>
        )}
        <div className="flex justify-end gap-2"><Btn type="button" kind="ghost" onClick={closeModal}>Annuler</Btn><Btn type="submit" kind="primary" disabled={!f.name.trim() || busy}>{busy ? "Envoi…" : sub ? "Enregistrer" : "Créer"}</Btn></div>
      </form>
    </Dialog>
  );
}
