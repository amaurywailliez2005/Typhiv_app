import { useMemo } from "react";
import { openExternal } from "../actions";
import { renderMarkdown } from "../lib/markdown";
import { useStore } from "../store";

/** Aperçu d'un fichier .md ouvert (rendu simple, mis à jour à chaque frappe). */
export function MarkdownView({ root, path }: { root: string; path: string }) {
  const text = useStore((s) => s.projects[root]?.buffers[path] ?? "");
  const html = useMemo(() => renderMarkdown(text), [text]);
  return (
    <div className="h-full overflow-auto bg-[var(--preview-bg)] p-4" onClick={(e) => {
      const a = (e.target as HTMLElement).closest("a[data-ext]") as HTMLAnchorElement | null;
      if (a) { e.preventDefault(); void openExternal(a.getAttribute("href")!); }
    }}>
      <article className="md mx-auto max-w-[720px] rounded bg-white p-8 text-[14px] leading-relaxed text-neutral-900 shadow" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
