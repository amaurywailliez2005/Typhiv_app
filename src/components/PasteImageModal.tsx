import { useEffect, useMemo, useState } from "react";
import { DEFAULT_IMAGE_TEMPLATE, commitPastedImage, imageCode, imageTemplate, loadRefs, saveSettingsPatch } from "../actions";
import { useStore } from "../store";
import { Btn, Field } from "./ui";

type M = Extract<NonNullable<ReturnType<typeof useStore.getState>["modal"]>, { type: "paste-image" }>;

const stamp = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `image-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

export function PasteImageModal({ m, onClose }: { m: M; onClose: () => void }) {
  const ext = m.mime.includes("jpeg") ? "jpg" : m.mime.includes("gif") ? "gif" : m.mime.includes("webp") ? "webp" : m.mime.includes("svg") ? "svg" : "png";
  const tree = useStore((s) => s.projects[m.root]?.tree);
  const dirs = useMemo(() => (tree ?? []).filter((e) => e.is_dir).map((e) => e.path), [tree]);
  const [name, setName] = useState(() => (m.file && m.file !== "image.png" ? m.file.replace(/\.[^.]+$/, "") : stamp()));
  const [folder, setFolder] = useState("assets");
  const [tpl, setTpl] = useState(imageTemplate);
  const [remember, setRemember] = useState(false);
  const clean = name.trim().replace(/[\\/:*?"<>|]/g, "-") || stamp();
  const rel = `${folder.trim().replace(/^\/+|\/+$/g, "")}${folder.trim() ? "/" : ""}${clean}.${ext}`;
  useEffect(() => { void loadRefs(m.root, true); }, [m.root]);
  const code = useMemo(() => imageCode(m.root, `${clean}.${ext}`, rel, tpl), [m.root, tpl, clean, ext, rel]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => { window.removeEventListener("keydown", h); URL.revokeObjectURL(m.url); };
  }, [onClose, m.url]);

  const ok = async () => {
    if (remember) await saveSettingsPatch({ prefs: { ...useStore.getState().settings.prefs, imageTemplate: tpl } });
    // `{path}` est remplacé côté Rust par le nom réellement utilisé (si le nom existait déjà)
    const done = await commitPastedImage(m.root, rel, m.base64, tpl);
    if (done) onClose();
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="max-h-[88vh] w-[560px] overflow-auto rounded-lg border border-line bg-pane p-5 shadow-2xl" role="dialog" aria-label="Coller une image">
        <h2 className="mb-3 text-[15px] font-semibold">Coller une image</h2>
        <div className="mb-3 grid max-h-40 place-items-center overflow-hidden rounded border border-line bg-bg p-1">
          <img src={m.url} alt="" className="max-h-36 object-contain" />
        </div>
        {m.dims && <div className="mb-2 text-[11px] text-dim">{m.dims.w} × {m.dims.h} px · {Math.round((m.base64.length * 3) / 4 / 1024)} Ko</div>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Nom du fichier"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void ok()} className="w-full px-2 py-1.5" /></Field>
          <Field label="Dossier">
            <input list="paste-dirs" value={folder} onChange={(e) => setFolder(e.target.value)} className="w-full px-2 py-1.5" />
            <datalist id="paste-dirs">{dirs.map((d) => <option key={d} value={d} />)}</datalist>
          </Field>
        </div>
        <div className="mt-2 text-[11px] text-dim">Sera enregistrée : <span className="font-mono">{rel}</span> (un fichier existant n'est jamais remplacé)</div>
        <Field label="Code inséré à l'endroit du curseur (modifiable)">
          <textarea value={tpl} onChange={(e) => setTpl(e.target.value)} rows={4} spellCheck={false} className="w-full px-2 py-1.5 font-mono text-[12px]" />
        </Field>
        <div className="mt-1 text-[11px] text-dim">Variables : <span className="font-mono">{"{path}"}</span> chemin de l'image, <span className="font-mono">{"{name}"}</span> nom, <span className="font-mono">{"{label}"}</span> étiquette (ajoutée automatiquement pour pouvoir écrire @fig:nom).</div>
        <pre className="mt-2 max-h-24 overflow-auto rounded bg-bg p-2 font-mono text-[11px]">{code}</pre>
        <div className="mt-3 flex items-center gap-2">
          <label className="flex gap-1 text-[12px] text-dim"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />Garder ce code par défaut</label>
          <Btn kind="ghost" onClick={() => setTpl(DEFAULT_IMAGE_TEMPLATE)}>Code d'origine</Btn>
          <Btn className="ml-auto" onClick={onClose}>Annuler</Btn>
          <Btn kind="primary" onClick={() => void ok()}>Insérer</Btn>
        </div>
      </div>
    </div>
  );
}
