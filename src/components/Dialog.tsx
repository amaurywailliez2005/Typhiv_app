// Fenêtre par-dessus l'application (fermée par Échap ou par un clic à côté).
import { useEffect, type ReactNode } from "react";
import { useStore } from "../store";
import { cx } from "./ui";

export const closeModal = () => useStore.setState({ modal: null });

export function Dialog({ title, children, onClose = closeModal, wide }: { title: string; children: ReactNode; onClose?: () => void; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx("max-h-[85vh] overflow-auto rounded-lg border border-line bg-pane p-5 shadow-2xl", wide ? "w-[760px]" : "w-[440px]")} role="dialog" aria-label={title}>
        <h2 className="mb-3 text-[15px] font-semibold">{title}</h2>
        {children}
      </div>
    </div>
  );
}
