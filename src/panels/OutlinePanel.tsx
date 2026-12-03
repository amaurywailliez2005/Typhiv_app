import { useEffect, useMemo, useState } from "react";
import { api, type DocHeading } from "../api";
import { followJump } from "../actions";
import { prettyHeading } from "../lib/heading-title";
import { isTypst } from "../lib/tree";
import { type Project } from "../store";

/** Plan du document : titres du fichier principal et, à l'endroit de chaque #include, ceux des fichiers inclus. */
export function OutlinePanel({ project }: { project: Project }) {
  const [heads, setHeads] = useState<DocHeading[]>([]);
  const [whole, setWhole] = useState(true);
  const active = project.active;
  const main = project.main;
  const root = project.root;
  const text = active ? project.buffers[active] : undefined;
  const useWhole = whole && !!main;
  const start = useWhole ? main! : active;

  useEffect(() => {
    if (!start || !isTypst(start)) { setHeads([]); return; }
    const ov = Object.fromEntries(Object.entries(project.buffers).filter(([k]) => /\.typ$/i.test(k)));
    const t = setTimeout(() => api.outlineDocument(root, start, ov).then(setHeads).catch(() => setHeads([])), 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.buffers, start, root]);

  const words = useMemo(() => (text ?? "").replace(/^\s*(=+|\/\/|#).*$/gm, "").split(/\s+/).filter(Boolean).length, [text]);
  const base = Math.min(...heads.map((h) => h.level), 1);
  let lastFile = "";
  return (
    <div className="px-3 pb-4">
      <div className="mb-2 flex items-center gap-2 text-[11px] text-dim">
        <span className="min-w-0 flex-1 truncate" data-no-i18n>{start ?? "Aucun fichier"} · {heads.length} titre(s) · ~{words} mots</span>
        {main && <button className="shrink-0 rounded bg-raise px-1.5 py-0.5 hover:text-fg" onClick={() => setWhole(!whole)}
          title={useWhole ? "Le plan montre tout le document (fichiers inclus compris). Cliquez pour ne voir que le fichier ouvert." : "Le plan montre le fichier ouvert seulement. Cliquez pour voir tout le document."}>{useWhole ? "Voir ce fichier seulement" : "Voir le document entier"}</button>}
      </div>
      {heads.map((h, i) => {
        const header = h.file !== lastFile && useWhole;
        lastFile = h.file;
        return (
          <div key={i}>
            {header && <div className="mt-2 truncate text-[10px] uppercase tracking-wide text-dim" data-no-i18n>{h.file}</div>}
            <button className="block w-full break-words py-1 text-left leading-snug hover:text-acc" title={h.title} style={{ paddingLeft: (h.level - base) * 12 }} data-no-i18n
              onClick={() => void followJump(root, { kind: "file", file: h.file, line: h.line, column: 1, url: null, page: 0, x: 0, y: 0 })}>
              {prettyHeading(h.title)}
            </button>
          </div>
        );
      })}
      {!heads.length && <div className="text-dim">Aucun titre (= Titre) trouvé.</div>}
    </div>
  );
}
