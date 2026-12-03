import { useStore } from "../store";

/** Tous les snippets connus (application + tous les projets ouverts) pour détecter les conflits de raccourcis. */
export function allSnippetsFlat() {
  const st = useStore.getState();
  return [...st.snippets, ...Object.values(st.projectSnippets).flat()].map((s) => ({ id: s.id, shortcut: s.shortcut, name: s.name }));
}
