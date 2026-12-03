import { Component, type ReactNode } from "react";
import { SUPPORT_EMAIL, reportProblem } from "../actions";
import { translate } from "../i18n";

/** Évite l'écran blanc : en cas d'erreur d'affichage, on explique et on propose de prévenir. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    try { void import("../api").then(({ api }) => api.logEvent("ERROR", `Erreur d'affichage : ${error.message}\n${(info.componentStack ?? "").slice(0, 1500)}`)); } catch { /* ignoré */ }
  }
  render() {
    if (!this.state.error) return this.props.children;
    const err = this.state.error;
    return (
      <div style={{ position: "fixed", inset: 0, display: "grid", placeItems: "center", background: "var(--bg, #12151c)", color: "var(--fg, #dde2ee)", fontFamily: "system-ui, sans-serif" }}>
        <div style={{ maxWidth: 520, padding: 24, textAlign: "center" }}>
          <h2 style={{ fontSize: 18, marginBottom: 8 }}>{translate("Oups, Typhive a rencontré un problème")}</h2>
          <p style={{ opacity: 0.7, fontSize: 14 }}>{translate("Vos fichiers sont enregistrés et ne sont pas perdus. Rechargez l'application ; si cela se reproduit, écrivez-moi : le rapport se prépare tout seul.")}</p>
          <pre style={{ margin: "12px 0", padding: 8, fontSize: 11, opacity: 0.6, whiteSpace: "pre-wrap", textAlign: "left", maxHeight: 100, overflow: "auto" }}>{err.message}</pre>
          <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
            <button onClick={() => location.reload()} style={{ padding: "8px 14px", borderRadius: 6, background: "#3cc4c4", color: "#0c1117", border: 0 }}>{translate("Recharger")}</button>
            <button onClick={() => void reportProblem(err.message)} style={{ padding: "8px 14px", borderRadius: 6, background: "#222733", color: "#dde2ee", border: "1px solid #2b3140" }}>{translate("Écrire à")} {SUPPORT_EMAIL}</button>
          </div>
        </div>
      </div>
    );
  }
}
