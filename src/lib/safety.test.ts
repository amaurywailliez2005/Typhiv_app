// Filets de sécurité : une fenêtre qui plante est fermée proprement, un panneau qui plante peut être réessayé.
import { describe, expect, it } from "vitest";
import { LocalBoundary } from "../components/ErrorBoundary";
import { askChoice, askConfirm, askText, dismissModal, useStore } from "../store";

describe("fermer une fenêtre après un plantage", () => {
  it("une question en attente reçoit « annuler » : l'action qui attend n'est jamais bloquée", async () => {
    const c = askConfirm({ title: "T", message: "M" });
    expect(useStore.getState().modal?.type).toBe("confirm");
    dismissModal();
    expect(useStore.getState().modal).toBeNull();
    await expect(c).resolves.toBe(false);

    const ch = askChoice({ title: "T", message: "M", options: [{ id: "a", label: "A" }] });
    dismissModal();
    await expect(ch).resolves.toBeNull();

    const p = askText({ title: "T", label: "L" });
    dismissModal();
    await expect(p).resolves.toBeNull();

    dismissModal(); // rien d'ouvert : sans effet
    expect(useStore.getState().modal).toBeNull();
  });
});

describe("panneau qui plante", () => {
  it("l'erreur est retenue, puis oubliée quand on change de panneau", () => {
    const err = new Error("boum");
    expect(LocalBoundary.getDerivedStateFromError(err)).toEqual({ error: err });
    // Même panneau : l'erreur reste affichée.
    expect(LocalBoundary.getDerivedStateFromProps({ resetKey: "git" }, { error: err, key: "git" })).toBeNull();
    // Autre panneau : on réessaie.
    expect(LocalBoundary.getDerivedStateFromProps({ resetKey: "files" }, { error: err, key: "git" })).toEqual({ error: null, key: "files" });
  });
});
