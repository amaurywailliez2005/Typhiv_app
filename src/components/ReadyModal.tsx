import { useEffect, useState } from "react";
import { t } from "../i18n";
import { openFile } from "../actions";
import { api } from "../api";
import { editors } from "../lib/bridge";
import { READY_GROUPS, scanText, sortIssues, type ReadyIssue } from "../lib/ready";
import { getProject } from "../store";
import { Btn, cx } from "./ui";

/** Tout ce qui reste à faire avant de rendre le document, en lisant tous les fichiers .typ du projet. */
async function collect(root: string): Promise<ReadyIssue[]> {
  const p = getProject(root);
  if (!p) return [];
  const list: ReadyIssue[] = [];
  const files = p.tree.filter((e) => !e.is_dir && /\.typ$/i.test(e.path)).slice(0, 400);
  for (const f of files) {
    const text = p.buffers[f.path] ?? (await api.readText(root, f.path).catch(() => null));
    if (text !== null && text.length < 2_000_000) list.push(...scanText(f.path, text));
  }
  for (const d of p.compile.diagnostics.filter((x) => x.severity === "error")) {
    list.push({ kind: "error", file: d.file ?? p.main ?? "", line: d.line, text: d.message });
  }
  const refs = await api.bibAnalyze(root).catch(() => null);
  for (const [key, file, line] of refs?.missing ?? []) list.push({ kind: "ref", file, line, text: "@" + key });
  return sortIssues(list);
}

/** Fenêtre « Prêt à rendre ? » : liste des oublis ; un clic ouvre l'endroit dans le code. */
export function ReadyModal({ root, onClose }: { root: string; onClose: () => void }) {
  const [issues, setIssues] = useState<ReadyIssue[] | null>(null);
  const run = () => { setIssues(null); void collect(root).then(setIssues); };
  useEffect(run, [root]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  const go = async (i: ReadyIssue) => {
    if (!i.file) return;
    onClose();
    await openFile(root, i.file);
    setTimeout(() => editors[root]?.goTo(i.line, 1), 40);
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="max-h-[85vh] w-[680px] overflow-auto rounded-lg border border-line bg-pane p-5 shadow-2xl" role="dialog" aria-label="Prêt à rendre ?">
        <div className="mb-1 flex items-center gap-2">
          <h2 className="text-[15px] font-semibold">Prêt à rendre ?</h2>
          <Btn className="ml-auto" onClick={run} disabled={issues === null}>↻ Vérifier à nouveau</Btn>
          <Btn kind="ghost" onClick={onClose}>Fermer</Btn>
        </div>
        <p className="mb-3 text-[12px] text-dim">Ce qu'on oublie souvent avant d'envoyer un rapport. Cliquez sur une ligne pour aller à l'endroit dans le code.</p>
        {issues === null ? <p className="text-dim">Vérification…</p>
          : issues.length === 0 ? <p className="text-[13px] text-ok">✔ Rien à signaler : pas d'erreur, pas de chose à faire oubliée, toutes les figures ont une légende.</p>
          : READY_GROUPS.map(([kind, title]) => {
            const g = issues.filter((i) => i.kind === kind);
            if (!g.length) return null;
            return (
              <section key={kind} className="mb-3">
                <h3 className={cx("mb-1 text-[13px] font-semibold", kind === "error" || kind === "ref" ? "text-bad" : "text-warn")}>
                  {t(title)} <span className="font-normal text-dim">({g.length})</span>
                </h3>
                <ul className="space-y-0.5">
                  {g.slice(0, 100).map((i, k) => (
                    <li key={k}>
                      <button className="flex w-full items-baseline gap-2 rounded px-1.5 py-1 text-left text-[12px] hover:bg-raise" onClick={() => void go(i)}
                        title={t("Aller à {file}, ligne {line}", { file: i.file, line: i.line })}>
                        <span className="shrink-0 font-mono text-[11px] text-dim" data-no-i18n>{i.file}:{i.line}</span>
                        <span className="min-w-0 truncate font-mono" data-no-i18n>{i.text}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
      </div>
    </div>
  );
}
