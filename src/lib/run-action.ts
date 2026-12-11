import {
  closeTab, closePages, exportPdf, formatCurrent, locateInPreview, newFile, pickAndOpenProject, refuseIfReadOnly, requestCompile, saveAll, toggleTheme,
} from "../actions";
import { useStore, type Panel } from "../store";
import type { ActionId } from "./keymap";
import { isReadOnly, panelAllowed } from "./readonly";

const PANEL_OF: Partial<Record<ActionId, Panel>> = {
  search: "search", files: "files", git: "git", snippets: "snippets", symbols: "symbols", refs: "refs", comments: "comments", spell: "spell", outline: "outline", format: "format",
};

/** Exécute une action de l'application (raccourci clavier ou palette). */
export function runAction(id: ActionId) {
  const st = useStore.getState();
  const root = st.panes[st.focus] ?? st.panes[0];
  const panel = PANEL_OF[id];
  if (panel) {
    if (!panelAllowed(panel, isReadOnly(root))) return void refuseIfReadOnly(root);
    closePages();
    return useStore.setState({ panel, sidebarOpen: true });
  }
  switch (id) {
    case "quickOpen": return useStore.setState({ quickOpen: !st.quickOpen });
    case "present": return useStore.setState({ presenting: !st.presenting });
    case "formatCode": return void formatCurrent();
    case "palette": return useStore.setState({ paletteOpen: !st.paletteOpen });
    case "save": if (root) void saveAll(root).then(() => requestCompile(root, true)); return;
    case "compile": if (root) requestCompile(root, true); return;
    case "locate": if (root) void locateInPreview(root); return;
    case "sidebar": return useStore.setState({ sidebarOpen: !st.sidebarOpen });
    case "open": return void pickAndOpenProject();
    case "clone": return useStore.setState({ modal: { type: "clone" } });
    case "newFile": if (root) void newFile(root, ""); return;
    case "closeTab": { const p = root ? st.projects[root] : undefined; if (root && p?.active) void closeTab(root, p.active); return; }
    case "exportPdf": if (root) void exportPdf(root, "ask"); return;
    case "theme": return toggleTheme();
    case "settings": return useStore.setState({ modal: { type: "settings" } });
    case "help": return useStore.setState({ modal: { type: "help" } });
  }
}
