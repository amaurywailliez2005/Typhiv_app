import { useEffect, useState } from "react";
import { api, errMsg, type TemplateInfo } from "../api";
import { toast, useStore } from "../store";

/** Menu du clic droit sur un modèle : créer un projet, ou supprimer (seulement les modèles personnels, en deux clics). */
export function TemplateMenu({ menu, onClose, onUse, onChanged }: {
  menu: { x: number; y: number; t: TemplateInfo };
  onClose: () => void; onUse: (t: TemplateInfo) => void; onChanged: () => void;
}) {
  const [sure, setSure] = useState(false);
  const mine = menu.t.id.startsWith("mine:");
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const del = async () => {
    if (!sure) return setSure(true);
    try { await api.templateDelete(menu.t.id); toast("success", `Modèle « ${menu.t.name} » supprimé`); onChanged(); } catch (e) { toast("error", errMsg(e)); }
    onClose();
  };
  return (
    <div className="fixed inset-0 z-[80]" onMouseDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }}>
      <div className="absolute w-64 rounded border border-line bg-pane p-1 shadow-xl" style={{ left: Math.min(menu.x, window.innerWidth - 270), top: Math.min(menu.y, window.innerHeight - 150) }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="truncate px-2 py-1 text-[11px] text-dim" data-no-i18n>{menu.t.name}</div>
        <button className="w-full rounded px-2 py-1.5 text-left hover:bg-raise" onClick={() => { onClose(); onUse(menu.t); }}>Créer un projet à partir de ce modèle</button>
        {mine && <button className="w-full rounded px-2 py-1.5 text-left hover:bg-raise" onClick={() => { onClose(); useStore.setState({ modal: { type: "my-templates" } }); }}>Gérer mes modèles…</button>}
        {mine ? (
          <button className={sure ? "w-full rounded bg-bad/20 px-2 py-1.5 text-left text-bad" : "w-full rounded px-2 py-1.5 text-left text-bad hover:bg-raise"} onClick={() => void del()}>{sure ? "Cliquer pour confirmer la suppression" : "Supprimer ce modèle…"}</button>
        ) : menu.t.id.startsWith("team:") ? (
          <div className="px-2 py-1.5 text-[12px] text-dim">Modèle d'équipe : il se gère sur la page « Équipes ».</div>
        ) : (
          <div className="px-2 py-1.5 text-[12px] text-dim">Modèle fourni : on ne peut pas le supprimer ici. Pour un dépôt de modèles, retirez-le dans Réglages.</div>
        )}
      </div>
    </div>
  );
}
