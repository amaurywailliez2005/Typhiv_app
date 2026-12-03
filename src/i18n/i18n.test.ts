import { describe, expect, it } from "vitest";
import { translate } from "./index";
import { DE } from "./de";
import { EN } from "./en";
import { TOPICS } from "../components/HelpModal";
import { ACTIONS } from "../lib/keymap";
import { SYMBOL_GROUPS } from "../lib/symbols";

describe("i18n", () => {
  it("traduit un texte exact", () => {
    expect(translate("Enregistrer", "en")).toBe("Save");
    expect(translate("Enregistrer", "de")).toBe("Speichern");
    expect(translate("Enregistrer", "fr")).toBe("Enregistrer");
  });
  it("garde les espaces autour et ignore les espaces multiples", () => {
    expect(translate("  Annuler \n", "en")).toBe("  Cancel \n");
    expect(translate("Aucun  \n projet ouvert.", "en")).toBe("No project open.");
  });
  it("traduit les textes avec variables", () => {
    expect(translate("3 remplacement(s) dans 2 fichier(s)", "en")).toBe("3 replacement(s) in 2 file(s)");
    expect(translate("✓ Enregistré", "de")).toBe("✓ Gespeichert");
    expect(translate("« a.typ » existe déjà", "en")).toBe("“a.typ” already exists");
  });
  it("laisse un texte inconnu en français", () => {
    expect(translate("Un texte jamais vu", "en")).toBe("Un texte jamais vu");
  });
  it("les deux dictionnaires ont les mêmes clés et n'inventent aucune variable", () => {
    expect(Object.keys(EN).sort()).toEqual(Object.keys(DE).sort());
    for (const k of Object.keys(EN)) {
      const vars = (s: string) => new Set(s.match(/\{\d+\}/g) ?? []);
      const known = vars(k);
      for (const v of vars(EN[k]!)) expect(known.has(v), `EN « ${k} » : ${v}`).toBe(true);
      for (const v of vars(DE[k]!)) expect(known.has(v), `DE « ${k} » : ${v}`).toBe(true);
    }
  });
  it("tous les textes de l'aide et tous les raccourcis sont traduits en anglais et en allemand", () => {
    const keys = [
      ...TOPICS.flatMap((t) => [t.title, ...t.body.flatMap((b) => (typeof b === "string" ? [b] : b.steps))]),
      ...ACTIONS.map((a) => a.label),
      "Raccourcis", "Voici les raccourcis actuels. Pour en changer : Réglages → Raccourcis. Les snippets peuvent aussi avoir le leur (panneau Snippets).",
    ];
    for (const k of keys) {
      expect(EN[k], `EN manquant : ${k.slice(0, 60)}`).toBeTruthy();
      expect(DE[k], `DE manquant : ${k.slice(0, 60)}`).toBeTruthy();
      expect(translate(k, "en")).not.toBe(k);
    }
  });
  it("traduit les messages d'erreur Git en français renvoyés par le moteur", () => {
    expect(translate("GitHub a refusé l'envoi : le dépôt en ligne contient des versions que vous n'avez pas encore. Cliquez sur « Récupérer », puis renvoyez.", "en")).toContain("GitHub refused the upload");
    expect(translate("En clair : impossible de lire l'identifiant. Texte d'origine : Cannot prompt", "de")).toBe("Auf Deutsch: impossible de lire l'identifiant. Originaltext: Cannot prompt");
  });
  it("la palette de symboles, la carte GitHub d'accueil et les nouveaux messages sont traduits", () => {
    const keys = [
      ...SYMBOL_GROUPS.map((g) => g.title),
      "Compte GitHub", "· Connecté à GitHub", "Se connecter à GitHub",
      "Connectez-vous une fois : vous restez connecté d'un lancement à l'autre, jusqu'à ce que vous vous déconnectiez.",
      "GitHub ne reconnaît plus cette connexion (jeton révoqué ou expiré) : reconnectez-vous une fois, elle sera ensuite conservée.",
      "Texte trop long pour une vérification.", "Trop de demandes au correcteur : réessayez dans une minute.",
      "Dépôt de modèles trop volumineux une fois décompressé.",
      "Document très long : la grammaire n'est vérifiée que sur les 180 000 premiers caractères.",
    ];
    for (const k of keys) {
      if (k !== "Relations") expect(translate(k, "en"), `EN : ${k}`).not.toBe(k);
      expect(translate(k, "de"), `DE : ${k}`).not.toBe(k);
    }
    expect(translate("Seuls vos propres dépôts peuvent être supprimés depuis Typhive : « a/b » appartient à un autre compte.", "en")).toContain("belongs to another account");
    expect(translate("Cette sauvegarde est illisible, le projet n'a pas été modifié (zip).", "de")).toContain("nicht lesbar");
  });
});
