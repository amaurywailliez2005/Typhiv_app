// Orthographe désactivée : plus aucune correction (ni automatique, ni grammaire), même si ces options étaient cochées.
import { afterEach, describe, expect, it } from "vitest";
import { grammarEnabled, spellAutocorrect, spellEnabled } from "../spell-actions";
import { useStore } from "../store";

const withPrefs = (prefs: Record<string, unknown>) => useStore.setState((s) => ({ settings: { ...s.settings, prefs } }));
afterEach(() => withPrefs({}));

describe("couper l'orthographe coupe toute correction", () => {
  it("options cochées + orthographe active : tout marche", () => {
    withPrefs({ spellAutocorrect: true, grammarOn: true });
    expect([spellEnabled(), spellAutocorrect(), grammarEnabled()]).toEqual([true, true, true]);
  });
  it("orthographe désactivée : correction automatique et grammaire coupées aussi", () => {
    withPrefs({ spellEnabled: false, spellAutocorrect: true, grammarOn: true });
    expect([spellEnabled(), spellAutocorrect(), grammarEnabled()]).toEqual([false, false, false]);
  });
  it("par défaut : orthographe active, le reste désactivé", () => {
    withPrefs({});
    expect([spellEnabled(), spellAutocorrect(), grammarEnabled()]).toEqual([true, false, false]);
  });
});
