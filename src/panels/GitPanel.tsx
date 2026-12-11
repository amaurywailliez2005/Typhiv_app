import { useEffect, useMemo, useState } from "react";
import {
  copyToEdit, gitCommit, gitDeleteTag, gitDiscard, gitInit, gitPull, gitPush, gitRestoreVersion, gitSync, loadConflicts, openFile, saveSettingsPatch,
  AUTO_VERSION_SUBJECT, setPref, setSimpleMode, simpleMinutes, syncNow,
} from "../actions";
import type { FileStatus } from "../api";
import { useStore, type Project } from "../store";
import { personName } from "../lib/people";
import { Btn, cx, timeAgo } from "../components/ui";
import { RefreshBtn } from "../components/Shell";

const KIND: Record<string, [string, string, string]> = {
  A: ["Nouveau", "text-ok", "N"],
  "?": ["Nouveau", "text-ok", "N"],
  M: ["Modifié", "text-warn", "M"],
  D: ["Supprimé", "text-bad", "S"],
  R: ["Renommé", "text-warn", "R"],
};
const kindOf = (f: FileStatus) => KIND[f.index !== " " && f.index !== "?" ? f.index : f.worktree] ?? ["Modifié", "text-warn", "M"];

export function GitPanel({ project }: { project: Project }) {
  const root = project.root;
  const git = project.git;
  const info = useStore((s) => s.info);
  const settings = useStore((s) => s.settings);
  const online = useStore((s) => s.online);
  const [title, setTitle] = useState("");
  const [showAuto, setShowAuto] = useState(false);
  const [body, setBody] = useState("");
  const [withBody, setWithBody] = useState(false);
  const [off, setOff] = useState<Set<string>>(new Set()); // fichiers décochés
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const readOnly = useStore((s) => !!s.readOnly[root]);
  const syncBtn = useStore((s) => s.settings.prefs["syncButton"] === true);
  const simple = useStore((s) => s.settings.prefs["gitSimple"] === true);
  useStore((s) => s.settings.prefs["gitSimpleMin"]); // relit le délai quand il change
  const changes = useMemo(() => (git?.files ?? []).filter((f) => !f.conflicted), [git]);
  const conflicted = useMemo(() => (git?.files ?? []).filter((f) => f.conflicted), [git]);
  // Les fichiers qui n'existent plus dans la liste ne restent pas décochés
  useEffect(() => { setOff((o) => new Set([...o].filter((p) => changes.some((f) => f.path === p)))); }, [changes]);

  const run = async (k: string, f: () => Promise<unknown>) => { setBusy(k); try { await f(); } finally { setBusy(null); } };

  if (info && !info.git) {
    return (
      <div className="space-y-2 px-3 text-dim">
        <div className="text-bad">Git n'est pas disponible sur cet ordinateur.</div>
        <p>Vous pouvez continuer à écrire, compiler et exporter normalement : tout est enregistré dans vos fichiers. L'historique des versions et le partage ont besoin de Git (git-scm.com).</p>
      </div>
    );
  }
  if (!git) return <div className="px-3 text-dim">Chargement…</div>;
  if (!git.is_repo) {
    return (
      <div className="space-y-3 px-3">
        <ModeSwitch simple={simple} />
        <p className="text-dim">Ce dossier n'a pas encore d'historique. Activez-le pour pouvoir enregistrer des versions, y revenir et travailler à plusieurs.</p>
        <Btn kind="primary" onClick={() => void gitInit(root)}>Activer l'historique (Git)</Btn>
      </div>
    );
  }

  const selected = changes.filter((f) => !off.has(f.path));
  const canCommit = selected.length > 0 && title.trim().length > 0 && !busy;
  const submit = () => run("commit", async () => {
    if (await gitCommit(root, title, withBody ? body : "", [...off])) { setTitle(""); setBody(""); setWithBody(false); setOff(new Set()); }
  });

  // Une seule phrase pour dire où on en est, et l'action qui va avec.
  const state: { text: string; tone: string; action?: [string, () => void] } = conflicted.length
    ? { text: `${conflicted.length} fichier${conflicted.length > 1 ? "s" : ""} en conflit : il faut choisir quelle version garder.`, tone: "border-bad/60 bg-bad/10", action: ["Résoudre", () => void loadConflicts(root)] }
    : git.in_merge
      ? { text: "Une fusion est en cours.", tone: "border-bad/60 bg-bad/10", action: ["Continuer", () => void loadConflicts(root)] }
      : changes.length
        ? { text: `${changes.length} fichier${changes.length > 1 ? "s" : ""} modifié${changes.length > 1 ? "s" : ""} depuis la dernière version.`, tone: "border-warn/60 bg-warn/10" }
        : git.ahead > 0
          ? { text: `${git.ahead} version${git.ahead > 1 ? "s" : ""} pas encore envoyée${git.ahead > 1 ? "s" : ""} sur GitHub.`, tone: "border-acc/60 bg-acc/10", action: ["Envoyer", () => void run("push", () => gitPush(root))] }
          : git.behind > 0
            ? { text: "Des changements ont été faits en ligne par d'autres personnes.", tone: "border-acc/60 bg-acc/10", action: ["Récupérer", () => void run("pull", () => gitPull(root))] }
            : { text: git.has_remote ? "Tout est à jour." : "Tout est enregistré. Ce projet n'est pas encore sur GitHub.", tone: "border-ok/50 bg-ok/10" };

  if (readOnly) {
    return (
      <div className="space-y-4 px-3 pb-6">
        <div className={cx("space-y-2 rounded border p-3", git.behind > 0 ? "border-acc/60 bg-acc/10" : "border-ok/50 bg-ok/10")}>
          <div className="flex items-center justify-between text-[11px] text-dim"><span>⎇ {git.branch}</span><span className="flex items-center gap-2">{!online && <span className="text-warn">Hors ligne</span>}<RefreshBtn /></span></div>
          <div>{git.behind > 0 ? "Une version plus récente est en ligne." : "Vous avez la dernière version connue."}</div>
          <Btn kind={git.behind > 0 ? "primary" : "plain"} disabled={!!busy} title="Récupérer les changements faits en ligne" onClick={() => void run("pull", () => gitPull(root))}>↓ Récupérer{git.behind ? ` (${git.behind})` : ""}</Btn>
        </div>
        {(changes.length > 0 || git.ahead > 0) && (
          <section className="space-y-2 rounded border border-warn/60 bg-warn/10 p-3 text-[12px]">
            <p>Ce dossier contient des modifications faites avant la lecture seule. Elles ne peuvent pas être envoyées, mais rien n'est perdu : faites votre copie modifiable pour continuer avec elles.</p>
            {changes.map((f) => (
              <div key={f.path} className="flex items-center gap-1.5">
                <button className="min-w-0 flex-1 truncate text-left font-mono hover:text-acc" onClick={() => useStore.setState({ modal: { type: "diff", root, path: f.path, staged: false } })} data-no-i18n>{f.path}</button>
                <button className="text-dim underline hover:text-fg" title="Remet ce fichier comme dans le projet d'origine" onClick={() => void gitDiscard(root, f.path)}>Remettre l'original</button>
              </div>
            ))}
            <Btn onClick={() => void copyToEdit(root)}>Faire ma copie modifiable…</Btn>
          </section>
        )}
        <History project={project} showAuto={showAuto} setShowAuto={setShowAuto} open={open} setOpen={setOpen} readOnly />
      </div>
    );
  }

  const history = <History project={project} showAuto={showAuto} setShowAuto={setShowAuto} open={open} setOpen={setOpen} />;

  if (simple) {
    return (
      <div className="space-y-4 px-3 pb-6">
        <ModeSwitch simple />
        <div className={cx("space-y-2 rounded border p-3", state.tone)}>
          <div className="flex items-center justify-between text-[11px] text-dim"><span>⎇ {git.branch}</span><span className="flex items-center gap-2">{git.has_remote && !online && <span className="text-warn">Hors ligne</span>}<RefreshBtn /></span></div>
          <div>{state.text}</div>
          {conflicted.length > 0 || git.in_merge
            ? state.action && <Btn kind="primary" disabled={!!busy} onClick={state.action[1]}>{state.action[0]}</Btn>
            : <Btn kind="primary" className="w-full py-1.5" disabled={!!busy} onClick={() => void run("sync", () => syncNow(root, { confirmErrors: true }))}>
                {busy === "sync" ? "Synchronisation…" : git.has_remote ? "⇅ Synchroniser maintenant" : "Enregistrer une version maintenant"}
              </Btn>}
        </div>
        <div className="space-y-1.5 text-[12px]">
          <div className="flex items-center gap-2">
            <span className="text-dim">Automatiquement toutes les</span>
            <select value={String(simpleMinutes())} onChange={(e) => void setPref("gitSimpleMin", Number(e.target.value))} className="px-1 py-1 text-[12px]">
              <option value="5">5 min</option><option value="10">10 min</option><option value="15">15 min</option><option value="30">30 min</option><option value="60">60 min</option>
            </select>
          </div>
          <p className="text-[11px] text-dim">{git.has_remote
            ? "Typhive enregistre une version de votre travail et l'envoie sur GitHub, puis récupère celui des autres. Hors ligne, les versions restent sur l'ordinateur et partent au retour d'internet."
            : "Typhive enregistre une version de votre travail sur cet ordinateur. Publiez le projet (panneau Partage) pour l'envoyer aussi sur GitHub."}</p>
          {!git.has_remote && <Btn className="w-full" onClick={() => useStore.setState({ panel: "share" })}>Publier sur GitHub…</Btn>}
        </div>
        {history}
      </div>
    );
  }

  return (
    <div className="space-y-4 px-3 pb-6">
      <ModeSwitch simple={false} />
      <div className={cx("space-y-2 rounded border p-3", state.tone)}>
        <div className="flex items-center justify-between text-[11px] text-dim"><span>⎇ {git.branch}</span><span className="flex items-center gap-2">{git.has_remote && !online && <span className="text-warn">Hors ligne</span>}<RefreshBtn /></span></div>
        <div>{state.text}</div>
        {state.action && <Btn kind="primary" disabled={!!busy} onClick={state.action[1]}>{busy ? "…" : state.action[0]}</Btn>}
      </div>

      {changes.length > 0 && (
        <section className="space-y-2">
          <div className="text-[11px] text-dim">Enregistrer une version</div>
          <input value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && canCommit) void submit(); }}
            placeholder="Titre (ex. Ajout du chapitre 2)" className="w-full px-2 py-1.5 text-[12px]" />
          {withBody ? (
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} placeholder="Description (facultative)" className="w-full resize-none px-2 py-1.5 text-[12px]" />
          ) : (
            <button className="text-[11px] text-acc hover:underline" onClick={() => setWithBody(true)}>+ Ajouter une description</button>
          )}
          <div className="rounded border border-line">
            {changes.map((f) => {
              const [label, color, letter] = kindOf(f);
              const on = !off.has(f.path);
              return (
                <div key={f.path} className="group flex items-center gap-1.5 px-2 py-1 hover:bg-raise">
                  <input type="checkbox" checked={on} aria-label={`Inclure ${f.path}`} onChange={() => setOff((o) => { const n = new Set(o); on ? n.add(f.path) : n.delete(f.path); return n; })} />
                  <button className={cx("min-w-0 flex-1 truncate text-left font-mono text-[12px]", !on && "text-dim line-through")} title={`${f.path} : voir ce qui a changé`}
                    onClick={() => useStore.setState({ modal: { type: "diff", root, path: f.path, staged: false } })} onDoubleClick={() => void openFile(root, f.path)}>{f.path}</button>
                  <span className={cx("text-[11px]", color)} title={label}>{letter}</span>
                  <button title="Annuler les modifications de ce fichier" className="invisible h-5 w-5 rounded text-dim hover:bg-line hover:text-fg group-hover:visible" onClick={() => void gitDiscard(root, f.path)}>↶</button>
                </div>
              );
            })}
          </div>
          <Btn kind="primary" className="w-full py-1.5" disabled={!canCommit} onClick={() => void submit()}>
            {busy === "commit" ? "Enregistrement…" : `Enregistrer la version (${selected.length})`}
          </Btn>
          {!title.trim() && <div className="text-[11px] text-dim">Donnez un titre court à cette version.</div>}
        </section>
      )}

      {git.has_remote && (
        <div className="flex gap-1.5">
          {syncBtn && <Btn kind="primary" className="w-full" disabled={!!busy} title="Récupère les changements des autres, puis envoie les vôtres" onClick={() => void run("sync", () => gitSync(root))}>⇅ Synchroniser</Btn>}
          <Btn className="flex-1" disabled={!!busy} title="Récupérer les changements faits en ligne" onClick={() => void run("pull", () => gitPull(root))}>↓ Récupérer{git.behind ? ` (${git.behind})` : ""}</Btn>
          <Btn className="flex-1" disabled={!!busy || (!git.ahead && !!git.upstream)} title="Envoyer vos versions sur GitHub" onClick={() => void run("push", () => gitPush(root))}>↑ Envoyer{git.ahead ? ` (${git.ahead})` : ""}</Btn>
        </div>
      )}
      {!git.has_remote && <Btn className="w-full" onClick={() => useStore.setState({ panel: "share" })}>Publier sur GitHub…</Btn>}

      {history}

      <details className="border-t border-line pt-3">
        <summary className="cursor-pointer text-[11px] text-dim hover:text-fg">Plus d'options</summary>
        <div className="mt-2 space-y-2">
          <div className="text-[11px] text-dim">Envoi et réception automatiques</div>
          <div className="flex items-center gap-2">
            <select value={settings.auto_sync_minutes} onChange={(e) => void saveSettingsPatch({ auto_sync_minutes: Number(e.target.value) })} className="px-1 py-1 text-[12px]">
              <option value={0}>Désactivée</option><option value={5}>Toutes les 5 min</option><option value={15}>Toutes les 15 min</option><option value={30}>Toutes les 30 min</option>
            </select>
            <Btn disabled={!!busy || !git.has_remote} onClick={() => void run("sync", () => gitSync(root))}>Synchroniser</Btn>
          </div>
          <div className="text-[11px] text-dim">Récupère le travail des autres, puis envoie les versions que vous avez déjà enregistrées. À la différence du mode Simple, Typhive n'enregistre jamais de version à votre place : sans clic sur « Enregistrer », rien de nouveau ne part.</div>
          <Btn onClick={() => useStore.setState({ modal: { type: "identity" } })}>Mon nom et mon e-mail pour Git…</Btn>
        </div>
      </details>
    </div>
  );
}

/** Choix du mode, en haut du panneau : « Simple » (Typhive gère tout) ou « Avancé » (vous choisissez chaque version). */
function ModeSwitch({ simple }: { simple: boolean }) {
  return (
    <div className="space-y-1">
      <div className="flex rounded border border-line p-0.5 text-[12px]" role="radiogroup" aria-label="Mode Git">
        <button role="radio" aria-checked={simple} className={cx("flex-1 rounded px-2 py-1", simple ? "bg-acc text-[var(--on-acc)]" : "text-dim hover:text-fg")} onClick={() => !simple && void setSimpleMode(true)}>Simple</button>
        <button role="radio" aria-checked={!simple} className={cx("flex-1 rounded px-2 py-1", !simple ? "bg-acc text-[var(--on-acc)]" : "text-dim hover:text-fg")} onClick={() => simple && void setSimpleMode(false)}>Avancé</button>
      </div>
      <div className="text-[11px] text-dim">{simple ? "Typhive s'occupe de tout : versions et envoi automatiques." : "Vous choisissez quand enregistrer une version et quand l'envoyer."}</div>
    </div>
  );
}

function History({ project, showAuto, setShowAuto, open, setOpen, readOnly = false }: {
  project: Project; showAuto: boolean; setShowAuto: (v: boolean) => void; open: string | null; setOpen: (v: string | null) => void;
  /** Projet en lecture seule : on peut regarder et comparer les versions, pas y revenir ni les étiqueter. */
  readOnly?: boolean;
}) {
  const root = project.root;
  const git = project.git!;
  const prefs = useStore((s) => s.settings.prefs);
  return (
    <>
        <section>
          <div className="mb-1 flex items-center text-[11px] text-dim">
            <span className="flex-1">Historique</span>
            {project.log.some((c, i) => i > 0 && c.subject === AUTO_VERSION_SUBJECT && !c.tags.length) && (
              <button className="hover:text-fg" aria-expanded={showAuto} onClick={() => setShowAuto(!showAuto)}>
                {showAuto ? "▾ Replier les versions automatiques" : "▸ Afficher les versions automatiques"}
              </button>
            )}
          </div>
          {project.log.map((c, i) => {
            const auto = c.subject === AUTO_VERSION_SUBJECT && i > 0 && !c.tags.length;
            if (auto && !showAuto) {
              const prev = project.log[i - 1]!;
              if (prev.subject === AUTO_VERSION_SUBJECT && !prev.tags.length && i - 1 > 0) return null;
              let n = 0;
              while (project.log[i + n] && project.log[i + n]!.subject === AUTO_VERSION_SUBJECT && !project.log[i + n]!.tags.length) n++;
              return <button key={c.hash} className="w-full border-b border-line/60 py-1.5 text-left text-[11px] text-dim hover:text-fg" onClick={() => setShowAuto(true)}>▸ {n} version{n > 1 ? "s" : ""} automatique{n > 1 ? "s" : ""} (afficher)</button>;
            }
            return (
            <div key={c.hash} className="border-b border-line/60">
              <button className="w-full py-1.5 text-left" onClick={() => setOpen(open === c.hash ? null : c.hash)} aria-expanded={open === c.hash}>
                <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                  <span className="font-medium">{c.subject}</span>
                  {c.tags.map((t) => <span key={t} className="rounded bg-warn/20 px-1.5 text-[10px] text-warn">🏷 {t}</span>)}
                  {c.unpushed && git.has_remote && <span className="rounded bg-acc/20 px-1.5 text-[10px] text-acc">pas envoyée</span>}
                </div>
                <div className="text-[11px] text-dim"><span data-no-i18n>{personName(prefs, c.author, c.email)}</span> · {timeAgo(c.date)}{i === 0 && " · version actuelle"}</div>
              </button>
              {open === c.hash && (
                <div className="space-y-2 pb-2">
                  {c.body && <p className="whitespace-pre-wrap text-[12px] text-dim">{c.body}</p>}
                  <div className="font-mono text-[10px] text-dim">{c.short}</div>
                  <div className="flex flex-wrap gap-1">
                    {!readOnly && <Btn onClick={() => void gitRestoreVersion(root, c.hash, c.short, c.subject)}>{i === 0 ? "Annuler les modifications en cours" : "Revenir à cette version"}</Btn>}
                    <Btn onClick={() => useStore.setState({ modal: { type: "compare", root, a: c.hash, b: i === 0 ? (project.log[1]?.hash ?? "") : "" } })}>Comparer…</Btn>
                    {!readOnly && <Btn onClick={() => useStore.setState({ modal: { type: "tag", root, commit: c.hash } })}>Étiqueter</Btn>}
                    {!readOnly && c.tags.map((t) => <Btn key={t} kind="ghost" onClick={() => void gitDeleteTag(root, t)}>Retirer « {t} »</Btn>)}
                  </div>
                </div>
              )}
            </div>
            );
          })}
          {showAuto && project.log.some((c) => c.subject === AUTO_VERSION_SUBJECT) && <button className="py-1 text-[11px] text-dim hover:text-fg" onClick={() => setShowAuto(false)}>▾ Replier les versions automatiques</button>}
          {!project.log.length && <div className="text-dim">Aucune version pour l'instant. Modifiez un fichier, donnez un titre, puis enregistrez.</div>}
        </section>
    </>
  );
}
