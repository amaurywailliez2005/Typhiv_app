import { useEffect } from "react";
import { useStore } from "../store";

/** Mode concentration : gère le plein écran, la touche Échap et le bouton de sortie (le code lui-même reste dans le volet habituel). */
export function FocusMode() {
  const on = useStore((s) => s.focusMode);
  const hasPane = useStore((s) => s.panes.length > 0);
  useEffect(() => { if (on && !hasPane) useStore.setState({ focusMode: false }); }, [on, hasPane]);
  useEffect(() => {
    if (!on) return;
    const quit = () => useStore.setState({ focusMode: false });
    void document.documentElement.requestFullscreen?.().catch(() => {});
    // Échap : on ne réagit que si l'éditeur ne s'en est pas déjà servi (fermer une liste de suggestions, par exemple).
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !useStore.getState().modal) quit(); };
    const fs = () => { if (!document.fullscreenElement) quit(); };
    window.addEventListener("keydown", key);
    document.addEventListener("fullscreenchange", fs);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("fullscreenchange", fs);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, [on]);
  if (!on) return null;
  return (
    <button className="fixed right-3 top-2 z-[60] rounded bg-raise/80 px-2 py-1 text-[11px] text-dim opacity-30 transition-opacity hover:opacity-100 focus:opacity-100"
      title="Revenir à l'affichage normal (Échap ou Ctrl+Alt+F)" onClick={() => useStore.setState({ focusMode: false })}>Quitter la concentration (Échap)</button>
  );
}
