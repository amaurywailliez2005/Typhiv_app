import { describe, expect, it } from "vitest";
import { friendlySubject } from "./commit-subject";

describe("titres de versions automatiques", () => {
  it("fusion de GitHub en français", () => {
    expect(friendlySubject("Merge remote-tracking branch 'origin/main'", "fr")).toBe("Fusion des changements de GitHub (main)");
    expect(friendlySubject("Merge remote-tracking branch 'origin/main' into travail", "fr")).toBe("Fusion des changements de GitHub (main)");
    expect(friendlySubject("Merge branch 'main' of github.com:a/b", "fr")).toBe("Fusion de la branche « main »");
    expect(friendlySubject("Merge branch 'x' into main", "fr")).toBe("Fusion de la branche « x » dans « main »");
    expect(friendlySubject("Merge pull request #12 from a/b-c", "fr")).toBe("Fusion de la demande de modification n°12 (a/b-c)");
  });
  it("titres du site GitHub", () => {
    expect(friendlySubject("Initial commit", "fr")).toBe("Premier enregistrement du projet");
    expect(friendlySubject("Update main.typ", "fr")).toBe("Modification de main.typ");
    expect(friendlySubject("Create a b.typ", "fr")).toBe("Création de a b.typ");
    expect(friendlySubject("Delete x.bib", "fr")).toBe("Suppression de x.bib");
    expect(friendlySubject('Revert "Ajout du chapitre"', "fr")).toBe("Annulation de « Ajout du chapitre »");
    expect(friendlySubject("Add files via upload", "fr")).toContain("Ajout de fichiers");
  });
  it("allemand ; l'anglais reste tel quel", () => {
    expect(friendlySubject("Merge remote-tracking branch 'origin/main'", "de")).toBe("Änderungen von GitHub zusammengeführt (main)");
    expect(friendlySubject("Merge remote-tracking branch 'origin/main'", "en")).toBe("Merge remote-tracking branch 'origin/main'");
  });
  it("ne touche pas aux titres écrits par une personne", () => {
    for (const s of ["Ajout du chapitre 2", "Update", "Mise à jour de la bibliographie", "Merge des chapitres", "Version automatique"]) expect(friendlySubject(s, "fr")).toBe(s);
  });
});
