import { useEffect, useState } from "react";
import { guard, openFile, removeEntries } from "../actions";
import { api, errMsg, type FileIssue } from "../api";
import { editors } from "../lib/bridge";
import { deletable, emptySelection, firstLines, groupIssues, mentionedInSelection, parseMention, previewKind, pruneSelection, toggleAll } from "../lib/filecheck";
import { toast, useStore } from "../store";
import { Armed, Btn, cx } from "./ui";

const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);

async function blobUrl(root: string, path: string) {
  const b = await api.readBlob(root, path);
  const bin = atob(b.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: b.mime }));
}

/** Aperçu d'un fichier dans la liste : vignette (image, SVG), lecteur (PDF) ou premières lignes (texte). */
function Preview({ root, file, bytes }: { root: string; file: string; bytes: number }) {
  const kind = previewKind(file);
  const [url, setUrl] = useState<string | null>(null);
  const [text, setText] = useState<{ text: string; cut: boolean } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let revoke: string | null = null, alive = true;
    setErr("");
    if (kind === "image" || kind === "pdf") blobUrl(root, file).then((u) => { revoke = u; if (alive) setUrl(u); else URL.revokeObjectURL(u); }).catch((e) => alive && setErr(errMsg(e)));
    else if (kind === "text") api.readText(root, file).then((t) => alive && setText(firstLines(t))).catch((e) => alive && setErr(errMsg(e)));
    return () => { alive = false; if (revoke) URL.revokeObjectURL(revoke); };
  }, [root, file, kind]);
  return (
    <div className="mx-2 mb-2 rounded border border-line bg-bg p-2" data-testid="file-preview">
      {err ? <div className="text-[12px] text-bad">{err}</div>
        : kind === "none" ? <div className="text-[12px] text-dim">Pas d'aperçu pour ce type de fichier ({kb(bytes)}).</div>
        : kind === "text" ? (text ? <pre className="max-h-44 overflow-auto whitespace-pre-wrap font-mono text-[11px]" data-no-i18n>{text.text}{text.cut ? "\n…" : ""}</pre> : <div className="text-[12px] text-dim">Chargement…</div>)
        : !url ? <div className="text-[12px] text-dim">Chargement…</div>
        : kind === "pdf" ? <iframe title={file} src={url} className="h-64 w-full rounded bg-white" />
        : <img src={url} alt={file} className="mx-auto max-h-44 max-w-full rounded bg-white object-contain" />}
      <div className="mt-1 text-[11px] text-dim" data-no-i18n>{kb(bytes)}</div>
    </div>
  );
}

/** « Vérifier les fichiers » : références cassées, fichiers probablement utilisés, fichiers jamais utilisés, avec aperçu et suppression. */
export function FileCheck({ root }: { root: string }) {
  const main = useStore((s) => s.projects[root]?.main ?? null);
  const [issues, setIssues] = useState<FileIssue[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<Set<string>>(emptySelection());

  const check = async () => {
    setBusy(true);
    const r = (await guard(() => api.checkFiles(root))) ?? [];
    setIssues(r);
    setSel((s) => pruneSelection(s, r, main));
    setOpen((o) => new Set([...o].filter((f) => r.some((i) => i.file === f))));
    setBusy(false);
  };
  const go = async (file: string, line = 0) => {
    await openFile(root, file);
    if (line) setTimeout(() => editors[root]?.goTo(line, 1), 60);
  };
  const flip = (set: Set<string>, f: string) => { const n = new Set(set); n.has(f) ? n.delete(f) : n.add(f); return n; };
  const remove = async () => {
    const files = [...sel];
    const done = await removeEntries(root, files);
    if (done.length) toast("success", done.length === 1 ? `« ${done[0]} » supprimé` : `${done.length} fichiers supprimés`);
    await check();
  };

  const g = groupIssues(issues);
  const can = issues ? deletable(issues, main) : [];
  const nMentioned = issues ? mentionedInSelection(sel, issues) : 0;

  const row = (i: FileIssue) => {
    const checked = sel.has(i.file), shown = open.has(i.file);
    return (
      <div key={i.file}>
        <div className={cx("flex items-center gap-2 rounded px-2 py-1 text-[12px] hover:bg-raise", checked && "bg-raise")}>
          <input type="checkbox" aria-label={`Sélectionner ${i.file}`} checked={checked} onChange={() => setSel((s) => flip(s, i.file))} />
          <button className="min-w-0 flex-1 truncate text-left font-mono" title="Ouvrir ce fichier" onClick={() => void go(i.file)} data-no-i18n>{i.file}</button>
          <span className="text-dim" data-no-i18n>{kb(i.bytes)}</span>
          <button className="rounded border border-line px-1.5 text-[11px] text-dim hover:text-fg" aria-expanded={shown} onClick={() => setOpen((o) => flip(o, i.file))}>{shown ? "Masquer" : "Aperçu"}</button>
        </div>
        {i.kind === "mentioned" && (
          <div className="mb-1 ml-8 text-[11px] text-dim">
            Nom cité dans :{" "}
            {i.mentions.map((m, k) => {
              const p = parseMention(m);
              return <span key={m}>{k > 0 && ", "}<button className="font-mono underline decoration-dotted hover:text-fg" onClick={() => void go(p.file, p.line)} data-no-i18n>{m}</button></span>;
            })}
          </div>
        )}
        {shown && <Preview root={root} file={i.file} bytes={i.bytes} />}
      </div>
    );
  };

  const group = (title: string, hint: string, tone: string, list: FileIssue[]) => list.length > 0 && (
    <div className="mt-3">
      <div className="flex items-center gap-2">
        <div className={cx("text-[12px] font-medium", tone)}>{title} ({list.length})</div>
        <button className="ml-auto text-[11px] text-dim underline hover:text-fg" onClick={() => setSel((s) => toggleAll(s, list.map((i) => i.file), !list.every((i) => s.has(i.file))))}>
          {list.every((i) => sel.has(i.file)) ? "Tout décocher" : "Tout cocher"}
        </button>
      </div>
      <p className="mb-1 text-[11px] text-dim">{hint}</p>
      {list.map(row)}
    </div>
  );

  return (
    <>
      <Btn kind="primary" disabled={busy} onClick={() => void check()}>{busy ? "Analyse…" : issues ? "Relancer la vérification" : "Lancer la vérification"}</Btn>
      {issues && issues.length === 0 && <p className="mt-2 text-[12px] text-ok">✔ Tout est cohérent : aucune référence cassée, aucun fichier inutilisé.</p>}
      {g.broken.length > 0 && (
        <div className="mt-3">
          <div className="text-[12px] font-medium text-bad">Fichiers introuvables ({g.broken.length})</div>
          <p className="mb-1 text-[11px] text-dim">Ces fichiers sont demandés dans le code mais n'existent pas. Cliquez pour aller à la ligne concernée.</p>
          {g.broken.map((i, k) => (
            <button key={k} onClick={() => void go(i.file, i.line)} className="flex w-full gap-2 rounded px-2 py-1 text-left text-[12px] hover:bg-raise">
              <span className="font-mono text-bad" data-no-i18n>{i.target}</span><span className="ml-auto font-mono text-dim" data-no-i18n>{i.file}:{i.line}</span>
            </button>
          ))}
        </div>
      )}
      {group("Probablement utilisés", "Aucun appel direct, mais leur nom est écrit ailleurs (chemin construit dans une bibliothèque, annexe citée…). À garder dans le doute.", "text-acc", g.mentioned)}
      {group("Jamais utilisés", "Leur nom n'apparaît nulle part dans le projet. Vérifiez l'aperçu avant de supprimer.", "text-warn", g.unused)}
      {can.length > 0 && (
        <div className="mt-3 flex items-center gap-2 border-t border-line pt-2">
          <span className="text-[12px] text-dim">{sel.size === 0 ? "Cochez les fichiers à supprimer." : sel.size === 1 ? "1 fichier sélectionné" : `${sel.size} fichiers sélectionnés`}</span>
          <div className="ml-auto flex items-center gap-2">
            {nMentioned > 0 && <span className="text-[11px] text-warn">{nMentioned === 1 ? "dont 1 probablement utilisé" : `dont ${nMentioned} probablement utilisés`}</span>}
            <Armed danger disabled={sel.size === 0} label="Supprimer la sélection" armedLabel="Cliquer pour confirmer" onRun={remove} />
          </div>
        </div>
      )}
      {can.length > 0 && <p className="mt-1 text-[11px] text-dim">Les fichiers déjà enregistrés avec Git peuvent être retrouvés dans l'historique.</p>}
    </>
  );
}
