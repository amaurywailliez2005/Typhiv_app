import { t } from "../i18n";
import { useEffect, useMemo, useState } from "react";
import { api, errMsg, type CommentItem } from "../api";
import { currentMentionNames, directoryOf, followJump, loadPeople, setPref, guard, gitCommit, refreshTree, reloadAll, saveAll, setMentionNames } from "../actions";
import { MENTION_NAMES_PREF, isForMe, parseNames, unknownIn } from "../lib/mentions";
import { addContact, contactsOf, renameContact } from "../lib/people";
import { Btn } from "../components/ui";
import { askText, toast, useStore, type Project } from "../store";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { basename, dirname } from "../lib/tree";

const TASK_RE = /^(todo|fixme|à faire|a faire)\b[\s:!-]*/i;
const PALETTE = ["#3cc4c4", "#e5b567", "#f09483", "#7fb0ff", "#c792ea", "#7cc98f", "#e5718a"];
const colorOf = (name: string) => PALETTE[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length]!;

/** Textes non enregistrés des fichiers .typ ouverts : le panneau reflète donc ce qui est tapé, sans attendre l'enregistrement. */
const typBuffers = (p: Project) => Object.fromEntries(Object.entries(p.buffers).filter(([k]) => /\.typ$/i.test(k)));

export function CommentsPanel({ project }: { project: Project }) {
  const root = project.root;
  const [items, setItems] = useState<CommentItem[]>([]);
  const [chosen, setFilter] = useState<string | null>(null);
  const namesRaw = useStore((s) => s.settings.prefs[MENTION_NAMES_PREF]);
  const login = useStore((s) => s.user?.login ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const names = useMemo(() => currentMentionNames(), [namesRaw, login]);
  // Les personnes connues : un « @mot » qui n'est celui de personne n'est pas traité comme une personne.
  const prefs = useStore((s) => s.settings.prefs);
  const teams = useStore((s) => s.teams);
  const teamPeople = useStore((s) => s.teamPeople);
  const log = project.log;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const dir = useMemo(() => directoryOf(root), [root, prefs, login, teamPeople, log]);
  useEffect(() => { for (const x of teams?.teams ?? []) void loadPeople(x.login); }, [teams]);
  const [editNames, setEditNames] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      api.scanComments(root, typBuffers(project)).then((l) => { setItems(l); setLoaded(true); }).catch((e) => toast("error", errMsg(e)));
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, project.buffers]);

  const isTask = (i: CommentItem) => TASK_RE.test(i.message);
  const who = (i: CommentItem) => (i.author ? dir.find(i.author) : null);
  const people = [...new Set(items.map(who).filter((p) => !!p))].sort((a, b) => a.label.localeCompare(b.label));
  const unknown = [...new Set(items.flatMap((i) => unknownIn(i, dir)))].sort();
  const todo = items.filter((i) => who(i) || isTask(i));
  const mine = items.filter((i) => isForMe(i, dir));
  // Au départ : « Pour moi » s'il y a des commentaires qui vous visent, sinon « À traiter ».
  const filter = chosen ?? (mine.length ? "me" : "todo");
  const list = filter === "me" ? mine : filter === "all" ? items : filter === "tasks" ? items.filter(isTask) : filter === "other" ? items.filter((i) => !who(i) && !isTask(i)) : filter.startsWith("@") ? items.filter((i) => who(i)?.label === filter.slice(1)) : todo;

  const chip = (k: string, label: string, n: number) => (
    <button key={k} onClick={() => setFilter(k)} className={`rounded-full px-2 py-0.5 text-[11px] ${filter === k ? "bg-acc text-[var(--on-acc)]" : "bg-raise text-dim hover:text-fg"}`}>{label} <span className="opacity-70">{n}</span></button>
  );
  const makeContact = async (name: string) => {
    const gh = (await askText({ title: t("Ajouter « {name} » à mes contacts", { name }), label: "Son identifiant GitHub", initial: "", confirm: "Ajouter" }))?.trim().replace(/^@/, "");
    if (!gh) return;
    const all = contactsOf(prefs);
    const known = all.find((c) => c.login.toLowerCase() === gh.toLowerCase());
    const next = known ? renameContact(all, known.login, name) : addContact(all, gh, name);
    if (typeof next === "string") return void toast("error", "Un identifiant GitHub ne contient que des lettres, des chiffres et des tirets (ce n'est pas l'adresse e-mail).");
    await setPref("contacts", next);
  };
  return (
    <div className="space-y-2 px-3 pb-4">
      <p className="text-[11px] text-dim">
        Écris <span className="font-mono">// @Marie : à reformuler</span> ou <span className="font-mono">// TODO : vérifier</span> dans ton texte : invisible dans le PDF, la liste ci-dessous se met à jour en tapant. Marie est prévenue dans sa cloche quand elle reçoit ta version.
      </p>
      <div className="flex flex-wrap gap-1">
        {mine.length > 0 && chip("me", "Pour moi", mine.length)}
        {chip("todo", "À traiter", todo.length)}
        {people.map((p) => chip("@" + p.label, "@" + p.label, items.filter((i) => who(i) === p).length))}
        {chip("tasks", "TODO", items.filter(isTask).length)}
        {chip("other", "Autres", items.filter((i) => !who(i) && !isTask(i)).length)}
        {chip("all", "Tous", items.length)}
      </div>
      <div className="rounded bg-raise/50 px-2 py-1.5 text-[11px] text-dim">
        {editNames === null ? (
          <div className="flex items-center gap-1">
            <span className="min-w-0 flex-1">
              🔔 Typhive vous prévient quand un commentaire vous vise :{" "}
              <span className="font-mono text-fg" data-no-i18n>{names.length ? names.map((n) => "@" + n).join(", ") : "—"}</span>
            </span>
            <button className="shrink-0 underline hover:text-fg" onClick={() => setEditNames(((Array.isArray(namesRaw) ? namesRaw : []) as string[]).join(", "))}>Mes pseudos…</button>
          </div>
        ) : (
          <form className="space-y-1" onSubmit={(e) => { e.preventDefault(); void setMentionNames(parseNames(editNames)).then(() => setEditNames(null)); }}>
            <div>Vos autres noms dans les commentaires, en plus de votre identifiant GitHub (séparés par des virgules) :</div>
            <input autoFocus value={editNames} onChange={(e) => setEditNames(e.target.value)} placeholder={t("ex. : momo, maurice")} className="w-full px-2 py-1 font-mono text-[12px]" aria-label="Mes pseudos" />
            <div className="flex justify-end gap-1"><Btn type="button" kind="ghost" onClick={() => setEditNames(null)}>Annuler</Btn><Btn type="submit" kind="primary">Enregistrer</Btn></div>
          </form>
        )}
      </div>
      {unknown.length > 0 && (
        <div className="rounded bg-raise/50 px-2 py-1.5 text-[11px] text-dim">
          <span>Personne de connu derrière ces noms (ni dans vos contacts, ni dans vos équipes, ni parmi les auteurs du projet). Cliquez pour ajouter un contact :</span>
          <span className="mt-1 flex flex-wrap gap-1">{unknown.slice(0, 12).map((n) => <button key={n} className="rounded bg-raise px-1.5 font-mono hover:text-fg" onClick={() => void makeContact(n)} data-no-i18n>@{n} +</button>)}</span>
        </div>
      )}
      <Btn kind="primary" className="w-full" disabled={!items.length} onClick={() => useStore.setState({ modal: { type: "clean-comments", root } })}>🧹 Nettoyer avant publication…</Btn>
      {loaded && list.length === 0 && <p className="text-[12px] text-dim">Rien ici pour l'instant.</p>}
      {list.map((c) => {
        const task = isTask(c);
        const forMe = isForMe(c, dir);
        const person = who(c);
        const color = person ? colorOf(person.label) : task ? "#e5b567" : "var(--line)";
        return (
          <button key={`${c.file}:${c.start}`} className="block w-full min-w-0 overflow-hidden rounded border-l-4 bg-raise/50 px-2 py-1.5 text-left hover:bg-raise" style={{ borderLeftColor: color }}
            onClick={() => void followJump(root, { kind: "file", file: c.file, line: c.line, column: 1, url: null, page: 0, x: 0, y: 0 })}>
            <div className="flex items-center gap-1.5 text-[11px]">
              {person && <span className="rounded px-1.5 py-px font-semibold text-[var(--on-acc)]" style={{ background: color }} title={person.login ? "@" + person.login : undefined} data-no-i18n>@{person.label}</span>}
              {task && <span className="rounded bg-warn/20 px-1.5 py-px font-semibold text-warn">TODO</span>}
              {forMe && <span className="rounded bg-acc/20 px-1.5 py-px font-semibold text-acc">pour moi</span>}
              <span className="ml-auto min-w-0 truncate font-mono text-dim" title={`${c.file}:${c.line}`} data-no-i18n>{c.file}:{c.line}</span>
            </div>
            <div className="mt-0.5 break-words text-[13px] [overflow-wrap:anywhere]" data-no-i18n>{c.author && !person && <span className="text-dim">@{c.author} </span>}{(task ? c.message.replace(TASK_RE, "") : c.message) || <i className="text-dim">(vide)</i>}</div>
          </button>
        );
      })}
    </div>
  );
}

export function CleanCommentsModal({ root, onClose }: { root: string; onClose: () => void }) {
  const [items, setItems] = useState<CommentItem[]>([]);
  const [scope, setScope] = useState<"review" | "all">("review");
  const [off, setOff] = useState<Set<string>>(new Set());
  const [how, setHow] = useState<"commit" | "zip" | "none">("commit");
  const [busy, setBusy] = useState(false);
  const isRepo = useStore((s) => s.projects[root]?.git?.is_repo ?? false);
  const key = (c: CommentItem) => `${c.file}:${c.start}`;
  useEffect(() => {
    void saveAll(root).then(() => api.scanComments(root)).then(setItems).catch((e) => toast("error", errMsg(e)));
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [root, onClose]);
  useEffect(() => { if (!isRepo && how === "commit") setHow("zip"); }, [isRepo, how]);

  const candidates = scope === "review" ? items.filter((i) => i.author) : items;
  const chosen = candidates.filter((c) => !off.has(key(c)));

  const apply = async () => {
    if (!chosen.length) return;
    setBusy(true);
    try {
      if (how === "commit") {
        const ok = await gitCommit(root, "Version avant nettoyage des commentaires", "", [], false);
        if (!ok && useStore.getState().projects[root]?.git?.identity_missing) return;
      } else if (how === "zip") {
        const dest = await saveDialog({ title: t("Copie propre du projet (sans les commentaires choisis)"), defaultPath: `${dirname(root)}/${basename(root)}-propre.zip`, filters: [{ name: "Zip", extensions: ["zip"] }] });
        if (!dest) return;
        const n = await guard(() => api.exportCleanZip(root, dest, chosen));
        if (n === undefined) return;
        toast("success", "Copie propre créée", { label: "Afficher", run: () => void revealItemInDir(dest) });
        if (!(await confirmInPlace())) return onClose();
      }
      const n = await guard(() => api.cleanComments(root, chosen));
      if (n !== undefined) {
        await reloadAll(root);
        await refreshTree(root);
        toast("success", `${n} commentaire(s) retiré(s). Ctrl+Z dans l'éditeur ne peut pas les restaurer : utilise l'historique Git si besoin.`);
        onClose();
      }
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="max-h-[88vh] w-[640px] overflow-auto rounded-lg border border-line bg-pane p-5 shadow-2xl" role="dialog" aria-label="Nettoyer les commentaires">
        <h2 className="mb-1 text-[15px] font-semibold">Nettoyer avant publication</h2>
        <p className="mb-3 text-[12px] text-dim">Décoche ce que tu veux garder. Rien n'est modifié tant que tu n'as pas validé.</p>
        <div className="mb-2 flex gap-4 text-[12px]">
          <label className="flex gap-1"><input type="radio" checked={scope === "review"} onChange={() => setScope("review")} />Commentaires de relecture (@Prénom)</label>
          <label className="flex gap-1"><input type="radio" checked={scope === "all"} onChange={() => setScope("all")} />Tous les commentaires // et /* */</label>
        </div>
        <div className="max-h-56 overflow-auto rounded border border-line">
          {candidates.length === 0 && <div className="p-3 text-[12px] text-dim">Aucun commentaire de ce type.</div>}
          {candidates.map((c) => (
            <label key={key(c)} className="flex cursor-pointer gap-2 border-b border-line px-2 py-1 text-[12px] last:border-0 hover:bg-raise">
              <input type="checkbox" checked={!off.has(key(c))} onChange={(e) => setOff((o) => { const n = new Set(o); if (e.target.checked) n.delete(key(c)); else n.add(key(c)); return n; })} />
              <span className="min-w-0 flex-1 truncate font-mono">{c.raw.replace(/\s+/g, " ")}</span>
              <span className="font-mono text-dim">{c.file}:{c.line}</span>
            </label>
          ))}
        </div>
        <div className="mt-3 space-y-1 text-[12px]">
          <div className="font-medium">Avant de nettoyer :</div>
          <label className={"flex gap-1 " + (isRepo ? "" : "opacity-40")}><input type="radio" disabled={!isRepo} checked={how === "commit"} onChange={() => setHow("commit")} />Enregistrer d'abord une version Git (tu pourras revenir en arrière)</label>
          <label className="flex gap-1"><input type="radio" checked={how === "zip"} onChange={() => setHow("zip")} />Créer une copie propre en zip, puis choisir de nettoyer aussi le projet</label>
          <label className="flex gap-1"><input type="radio" checked={how === "none"} onChange={() => setHow("none")} />Nettoyer directement (sans filet)</label>
        </div>
        <div className="mt-4 flex items-center gap-2">
          <span className="text-[12px] text-dim">{chosen.length} commentaire(s) à retirer</span>
          <Btn className="ml-auto" onClick={onClose}>Annuler</Btn>
          <Btn kind="primary" disabled={!chosen.length || busy} onClick={() => void apply()}>{busy ? "…" : "Nettoyer"}</Btn>
        </div>
      </div>
    </div>
  );
}

async function confirmInPlace(): Promise<boolean> {
  const { askConfirm } = await import("../store");
  return askConfirm({ title: "Nettoyer aussi le projet ?", message: "La copie propre est créée. Veux-tu aussi retirer ces commentaires du projet ouvert ?", confirm: "Oui, nettoyer le projet", danger: true });
}
