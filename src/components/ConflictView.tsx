import { useState } from "react";
import { abortMerge, finishMerge, resolveConflictFile, selectConflictFile, setConflictChoice } from "../actions";
import { useStore, type ChoiceDraft, type Project } from "../store";
import { Btn, cx } from "./ui";

function resultOf(ours: string, theirs: string, c: ChoiceDraft | null): string | null {
  if (!c) return null;
  switch (c.kind) {
    case "ours": return ours;
    case "theirs": return theirs;
    case "both": return ours + (ours && !ours.endsWith("\n") ? "\n" : "") + theirs;
    case "custom": return c.text;
  }
}

/** Écran de résolution de conflit : pour chaque zone en conflit, garder la version locale, distante, les deux, ou écrire la sienne. */
export function ConflictView({ project }: { project: Project }) {
  const c = project.conflict!;
  const root = project.root;
  const [editing, setEditing] = useState<number | null>(null);
  const resolved = c.choices.filter(Boolean).length;
  const user = useStore((s) => s.user);
  let n = -1;

  if (!c.files.length) {
    return (
      <div className="grid flex-1 place-items-center p-8 text-center">
        <div className="max-w-sm space-y-3">
          <div className="text-[15px] font-medium text-ok">Tous les conflits sont résolus</div>
          <p className="text-dim">Il reste à enregistrer la fusion pour que votre travail et celui de vos collaborateurs soient réunis.</p>
          <div className="flex justify-center gap-2">
            <Btn onClick={() => void abortMerge(root)}>Annuler la fusion</Btn>
            <Btn kind="primary" onClick={() => void finishMerge(root)}>Terminer la fusion</Btn>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-pane px-4 py-2">
        <span className="text-bad">⚠</span>
        <select value={c.current} onChange={(e) => void selectConflictFile(root, e.target.value)} className="px-1 py-1 font-mono text-[12px]">
          {c.files.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <span className="text-dim">{c.binary ? "fichier binaire" : `${resolved}/${c.choices.length} conflit(s) résolu(s)`} · {c.files.length} fichier(s) en conflit</span>
        <Btn className="ml-auto" kind="ghost" onClick={() => void abortMerge(root)}>Annuler la fusion</Btn>
        <Btn kind="primary" disabled={c.choices.some((x) => x === null)} onClick={() => void resolveConflictFile(root)}>Marquer ce fichier comme résolu</Btn>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
        {c.binary && (
          <div className="rounded border border-line p-4">
            <div className="mb-2">Ce fichier ne peut pas être fusionné automatiquement. Choisissez la version à conserver :</div>
            <div className="flex gap-2">
              <Btn className={cx(c.choices[0]?.kind === "ours" && "!bg-acc !text-[var(--on-acc)]")} onClick={() => setConflictChoice(root, 0, { kind: "ours" })}>Ma version</Btn>
              <Btn className={cx(c.choices[0]?.kind === "theirs" && "!bg-acc !text-[var(--on-acc)]")} onClick={() => setConflictChoice(root, 0, { kind: "theirs" })}>Version distante</Btn>
            </div>
          </div>
        )}
        {c.segments.map((s, i) => {
          if (s.type === "text") {
            const lines = s.text.split("\n");
            const shown = lines.length > 7 ? [...lines.slice(0, 3), "…", ...lines.slice(-4)] : lines;
            return <pre key={i} className="whitespace-pre-wrap px-2 font-mono text-[12px] text-dim">{shown.join("\n").trim() ? shown.join("\n") : ""}</pre>;
          }
          n += 1;
          const idx = n;
          const choice = c.choices[idx];
          const result = resultOf(s.ours, s.theirs, choice);
          return (
            <div key={i} className="overflow-hidden rounded border border-line">
              <div className="flex flex-wrap items-center gap-2 bg-raise px-3 py-1.5 text-[12px]">
                <span>Conflit {idx + 1}</span>
                <span className="ml-auto flex flex-wrap gap-1">
                  {([["ours", "Garder la mienne"], ["theirs", "Garder la leur"], ["both", "Garder les deux"]] as const).map(([k, l]) => (
                    <Btn key={k} className={cx(choice?.kind === k ? "!bg-acc !text-[var(--on-acc)]" : "!bg-line hover:!bg-dim/40")} onClick={() => { setEditing(null); setConflictChoice(root, idx, { kind: k }); }}>{l}</Btn>
                  ))}
                  <Btn className={cx(choice?.kind === "custom" ? "!bg-acc !text-[var(--on-acc)]" : "!bg-line hover:!bg-dim/40")} onClick={() => { setEditing(idx); setConflictChoice(root, idx, { kind: "custom", text: result ?? s.ours }); }}>Modifier…</Btn>
                </span>
              </div>
              <div className="grid grid-cols-2">
                <div className="border-r border-line p-3">
                  <div className="mb-1 text-[11px] text-ok">Vous{user ? ` (${user.login})` : ""} · {s.ours_label || "local"}</div>
                  <pre className="whitespace-pre-wrap rounded bg-ok/10 p-2 font-mono text-[12px]">{s.ours || "(vide)"}</pre>
                </div>
                <div className="p-3">
                  <div className="mb-1 text-[11px] text-warn">Distante · {s.theirs_label || "origin"}</div>
                  <pre className="whitespace-pre-wrap rounded bg-warn/10 p-2 font-mono text-[12px]">{s.theirs || "(vide)"}</pre>
                </div>
              </div>
              <div className="border-t border-line p-3">
                <div className="mb-1 text-[11px] text-dim">Résultat</div>
                {editing === idx && choice?.kind === "custom" ? (
                  <textarea autoFocus rows={Math.min(12, Math.max(3, choice.text.split("\n").length + 1))} value={choice.text}
                    onChange={(e) => setConflictChoice(root, idx, { kind: "custom", text: e.target.value })} className="w-full resize-y p-2 font-mono text-[12px]" />
                ) : (
                  <pre className={cx("whitespace-pre-wrap rounded bg-pane p-2 font-mono text-[12px]", result === null && "text-bad")}>{result === null ? "⚠ à résoudre : choisissez une version" : result || "(vide)"}</pre>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
