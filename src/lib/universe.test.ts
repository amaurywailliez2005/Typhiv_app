import { describe, expect, it } from "vitest";
import type { UniTemplate } from "../api";
import { fold, isUniId, prettyName, searchUniverse, uniId } from "./universe";

const mk = (name: string, description: string, extra: Partial<UniTemplate> = {}): UniTemplate => ({
  name, version: "1.0.0", description, categories: [], disciplines: [], keywords: [], authors: [], template_path: "template", entrypoint: "main.typ", updated_at: 0, ...extra,
});
const items = [
  mk("charged-ieee", "Article au format IEEE", { keywords: ["journal", "paper"], disciplines: ["engineering"] }),
  mk("modern-cv", "Un CV moderne", { categories: ["cv"], authors: ["Éloïse"] }),
  mk("thesis-epfl", "Thèse de doctorat", { keywords: ["thesis"] }),
  mk("lettre", "Lettre formelle avec cv joint"),
];

describe("catalogue Typst", () => {
  it("identifiants de modèles", () => {
    expect(uniId({ name: "a-b", version: "1.2.3" })).toBe("uni:a-b:1.2.3");
    expect(isUniId("uni:a:1.0.0") && !isUniId("mine:a") && !isUniId("bundled:x")).toBe(true);
  });
  it("sans requête, tout le catalogue", () => {
    expect(searchUniverse(items, "  ")).toHaveLength(4);
  });
  it("trouve par nom, mot-clé, discipline, auteur, sans tenir compte des accents ni de la casse", () => {
    expect(searchUniverse(items, "IEEE").map((t) => t.name)).toEqual(["charged-ieee"]);
    expect(searchUniverse(items, "journal")[0]!.name).toBe("charged-ieee");
    expect(searchUniverse(items, "engineering")[0]!.name).toBe("charged-ieee");
    expect(searchUniverse(items, "eloise")[0]!.name).toBe("modern-cv");
    expect(searchUniverse(items, "these")[0]!.name).toBe("thesis-epfl");
    expect(searchUniverse(items, "THÈSE")[0]!.name).toBe("thesis-epfl");
  });
  it("tous les mots doivent correspondre, le nom passe avant la description", () => {
    expect(searchUniverse(items, "modern cv").map((t) => t.name)).toEqual(["modern-cv"]);
    expect(searchUniverse(items, "cv").map((t) => t.name)).toEqual(["modern-cv", "lettre"]);
    expect(searchUniverse(items, "cv introuvable")).toEqual([]);
  });
  it("noms lisibles et pliage", () => {
    expect(prettyName("charged-ieee")).toBe("Charged ieee");
    expect(prettyName("a_b")).toBe("A b");
    expect(fold("Éléphant")).toBe("elephant");
  });
});
