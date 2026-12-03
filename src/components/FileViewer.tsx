import { useEffect, useState } from "react";
import { api, errMsg } from "../api";
import { toast } from "../store";
import { Btn } from "./ui";

/** Affiche une image ou un PDF du projet (non modifiable ici). */
export function FileViewer({ root, path, kind }: { root: string; path: string; kind: string | undefined }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let revoke: string | null = null;
    setUrl(null);
    setError(null);
    api.readBlob(root, path).then((b) => {
      const bin = atob(b.data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      revoke = URL.createObjectURL(new Blob([bytes], { type: b.mime }));
      setUrl(revoke);
    }).catch((e) => setError(errMsg(e)));
    return () => { if (revoke) URL.revokeObjectURL(revoke); };
  }, [root, path]);

  if (error) return <div className="p-6 text-bad">{error}</div>;
  if (!url) return <div className="p-6 text-dim">Chargement…</div>;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-[12px] text-dim">
        <span className="font-mono">{path}</span>
        <Btn className="ml-auto" onClick={() => void api.openInSystem(root, path).catch((e) => toast("error", errMsg(e)))}>Ouvrir avec l'application du système</Btn>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-[var(--preview-bg)] p-4 text-center">
        {kind === "pdf" ? <iframe title={path} src={url} className="h-full min-h-[400px] w-full rounded bg-white" /> : <img src={url} alt={path} className="mx-auto max-w-full rounded bg-white" />}
      </div>
    </div>
  );
}
