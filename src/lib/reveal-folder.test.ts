// « Ouvrir l'emplacement du dossier » : l'Explorateur s'ouvre sur le projet (cloné ou non) ;
// un dossier déplacé ou supprimé donne un message clair au lieu d'une erreur technique.
import { beforeEach, describe, expect, it, vi } from "vitest";

const opener = vi.hoisted(() => ({ calls: [] as string[], fail: false }));
vi.mock("@tauri-apps/plugin-opener", () => ({
  revealItemInDir: async (p: string) => {
    opener.calls.push(p);
    if (opener.fail) throw new Error("Failed to reveal: os error 2");
  },
  openUrl: async () => undefined,
}));

import { revealFolder } from "../actions";
import { useStore } from "../store";
import { setLang } from "../i18n";

beforeEach(() => {
  opener.calls = [];
  opener.fail = false;
  useStore.setState({ toasts: [] });
  setLang("fr");
});

describe("ouvrir l'emplacement du dossier", () => {
  it("ouvre l'Explorateur sur le dossier du projet, sans message d'erreur", async () => {
    await revealFolder("C:/Users/moi/Documents/GitHub/mon-rapport");
    expect(opener.calls).toEqual(["C:/Users/moi/Documents/GitHub/mon-rapport"]);
    expect(useStore.getState().toasts.filter((t) => t.kind === "error")).toEqual([]);
  });

  it("dossier déplacé ou supprimé : message clair qui donne le chemin", async () => {
    opener.fail = true;
    await revealFolder("D:/ancien/projet");
    const errors = useStore.getState().toasts.filter((t) => t.kind === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].text).toBe("Le dossier « D:/ancien/projet » est introuvable : il a peut-être été déplacé ou supprimé.");
    expect(errors[0].text).not.toContain("os error");
  });

  it("le message est traduit en anglais et en allemand", async () => {
    opener.fail = true;
    for (const [lang, word] of [["en", "cannot be found"], ["de", "nicht gefunden"]] as const) {
      useStore.setState({ toasts: [] });
      setLang(lang);
      await revealFolder("D:/x");
      expect(useStore.getState().toasts[0].text).toContain(word);
      expect(useStore.getState().toasts[0].text).toContain("D:/x");
    }
  });
});
