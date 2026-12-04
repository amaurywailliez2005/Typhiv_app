import { describe, expect, it } from "vitest";
import { pathFrom } from "./relpath";

describe("chemin d'une image vu depuis le fichier qui la cite", () => {
  it("fichier à la racine : chemin tel quel", () => {
    expect(pathFrom("report.typ", "assets/a.png")).toBe("assets/a.png");
  });
  it("fichier dans un sous-dossier : on remonte (cas de la capture : main/02-specification.typ)", () => {
    expect(pathFrom("main/02-specification.typ", "assets/image-20261204-101752.png")).toBe("../assets/image-20261204-101752.png");
  });
  it("image dans le même dossier que le fichier", () => {
    expect(pathFrom("main/chap.typ", "main/img/a.png")).toBe("img/a.png");
  });
  it("dossiers voisins profonds", () => {
    expect(pathFrom("a/b/c.typ", "a/x/y.png")).toBe("../x/y.png");
  });
  it("un fichier n'est jamais confondu avec un dossier du même nom", () => {
    expect(pathFrom("main/x.typ", "main")).toBe("../main");
  });
  it("sans fichier de départ : chemin depuis la racine", () => {
    expect(pathFrom(null, "assets/a.png")).toBe("/assets/a.png");
  });
});
