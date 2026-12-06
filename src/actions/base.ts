// Outils communs : erreurs affichées, réglages, mode hors ligne.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, errMsg } from "../api";
import { toast, useStore } from "../store";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Exécute une action et affiche l'erreur éventuelle sous forme de notification. */
export async function guard<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    toast("error", errMsg(e));
    return undefined;
  }
}

/** Vérifie qu'on est en ligne avant une action GitHub ; sinon explique calmement. */
export function requireOnline(silent = false): boolean {
  if (useStore.getState().online) return true;
  if (!silent) toast("info", "Vous êtes hors ligne : cette action a besoin d'internet. Votre travail reste enregistré sur l'ordinateur.");
  return false;
}

export async function saveSettingsPatch(patch: Partial<ReturnType<typeof useStore.getState>["settings"]>) {
  const settings = { ...useStore.getState().settings, ...patch };
  useStore.setState({ settings });
  await guard(() => api.saveSettings(settings));
}

export const isLocalMode = () => useStore.getState().settings.prefs["localMode"] === true;
export const autoBackupOn = () => { const p = useStore.getState().settings.prefs["autoBackup"]; return p === undefined ? isLocalMode() : p === true; };

export async function setPref(key: string, value: unknown) {
  await saveSettingsPatch({ prefs: { ...useStore.getState().settings.prefs, [key]: value } });
  const p = useStore.getState().panel;
  if (key === "localMode" && value === true && (p === "git" || p === "share")) useStore.setState({ panel: "files" });
}

export async function openExternal(url: string) {
  await guard(() => openUrl(url));
}
