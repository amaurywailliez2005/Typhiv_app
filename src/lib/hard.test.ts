// Tests « durs » de l'interface : entrées piégées et cas limites.
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";
import { countChanges, sideBySide } from "./linediff";
import { pathFrom } from "./relpath";
import { buildTree, flatten } from "./tree";
import { figSlug, renderImageTemplate, uniqueLabel } from "./fig-label";
import { isSpellOff, renameInSpellOff, toggleSpellOff } from "./spell-scope";
import { personName } from "./people";
import type { Entry } from "../api";

describe("Markdown : jamais de code exécutable", () => {
  const evil = [
    "[clic](javascript:alert(1))",
    "[clic](JaVaScRiPt:alert(1))",
    "[clic](https://x.y\"onmouseover=\"alert(1))",
    "![x\" onerror=\"alert(1)](https://x.y/a.png)",
    "![x](data:text/html,<script>alert(1)</script>)",
    "<img src=x onerror=alert(1)>",
    "<script>alert(1)</script>",
    "`<script>`",
    "| a | b |\n|---|---|\n| <b onclick=x> | [l](vbscript:x) |",
    "> <iframe src=javascript:x>",
    "\u00000\u0000 texte avec des caractères nuls",
  ];
  for (const src of evil) {
    it(JSON.stringify(src).slice(0, 50), () => {
      const html = renderMarkdown(src);
      // Chaque balise produite : nom autorisé, attributs entre guillemets, jamais d'attribut « on… » ni de lien dangereux.
      for (const [, tag, attrs] of html.matchAll(/<(\w+)([^>]*)>/g)) {
        expect(["script", "iframe", "object", "embed", "svg"]).not.toContain(tag!.toLowerCase());
        const rest = attrs!.replace(/\s*\/$/, "").replace(/\s+([\w-]+)(="[^"]*")?/g, (_, name: string, val?: string) => {
          expect(name.toLowerCase().startsWith("on"), `attribut ${name} dans ${html}`).toBe(false);
          if ((name === "href" || name === "src") && val) expect(val.slice(2, -1)).toMatch(/^(https?:|mailto:|#|data:image\/(png|jpe?g|gif|webp))/i);
          return "";
        });
        expect(rest.trim(), `attribut mal formé dans ${html}`).toBe("");
      }
      expect(html).not.toContain("undefined");
    });
  }
});

describe("Comparaison de versions", () => {
  it("un fichier enregistré avec des fins de ligne Windows n'apparaît pas entièrement modifié", () => {
    const rows = sideBySide("a\r\nb\r\nc\r\n", "a\nb\nc\n");
    expect(countChanges(rows)).toBe(0);
  });
  it("tient la charge sur un gros fichier entièrement différent", () => {
    const a = Array.from({ length: 5000 }, (_, i) => `ligne ${i}`).join("\n");
    const b = Array.from({ length: 5000 }, (_, i) => `autre ${i}`).join("\n");
    const t = performance.now();
    const rows = sideBySide(a, b);
    expect(performance.now() - t).toBeLessThan(3000);
    expect(rows.length).toBe(5000);
  });
  it("garde chaque ligne une seule fois et dans l'ordre", () => {
    const rows = sideBySide("1\n2\n3\n4", "1\nX\n3\n4\n5");
    expect(rows.map((r) => r.left ?? "").join("")).toBe("1234");
    expect(rows.map((r) => r.right ?? "").join("")).toBe("1X345");
  });
  it("fichiers vides", () => {
    expect(sideBySide("", "")).toEqual([]);
    expect(countChanges(sideBySide("", "a"))).toBe(1);
  });
});

describe("Chemins relatifs", () => {
  it("chemins Windows, barres en double, même dossier", () => {
    expect(pathFrom("main\\chap.typ", "assets\\a.png")).toBe("../assets/a.png");
    expect(pathFrom("main/chap.typ", "main/img/a.png")).toBe("img/a.png");
    expect(pathFrom("a/b/c.typ", "a/x.png")).toBe("../x.png");
    expect(pathFrom("c.typ", "c.typ")).toBe("c.typ");
    expect(pathFrom(null, "//assets/a.png")).toBe("/assets/a.png");
  });
});

describe("Arbre des fichiers", () => {
  const e = (path: string, is_dir = false): Entry => ({ path, is_dir, kind: is_dir ? "dir" : "typst", size: 0 }) as Entry;
  it("noms numérotés dans l'ordre naturel, dossiers d'abord, majuscules mélangées", () => {
    const t = buildTree([e("chap10.typ"), e("chap2.typ"), e("Annexes", true), e("Annexes/a.typ"), e("b.typ"), e("A.typ")]);
    expect(flatten(t, new Set()).map((n) => n.entry.path)).toEqual(["Annexes", "Annexes/a.typ", "A.typ", "b.typ", "chap2.typ", "chap10.typ"]);
  });
  it("un fichier dont le dossier manque dans la liste reste visible", () => {
    const t = buildTree([e("perdu/x.typ")]);
    expect(flatten(t, new Set()).map((n) => n.entry.path)).toEqual(["perdu/x.typ"]);
  });
});

describe("Étiquettes de figure", () => {
  it("noms exotiques", () => {
    expect(figSlug("Schéma n°2 (final).PNG")).toBe("fig:schema-n-2-final");
    expect(figSlug("日本.png")).toBe("fig:image");
    expect(figSlug("C:\\Users\\x\\photo.jpg")).toBe("fig:photo");
    expect(uniqueLabel("fig:a", ["fig:a", "fig:a-2"])).toBe("fig:a-3");
  });
  it("un nom contenant {label}, $ ou des guillemets n'abîme pas le modèle", () => {
    const out = renderImageTemplate(`#figure(image("{path}"), caption: [{name}])`, { name: "Prix $5 {label}", path: "a.png", label: "fig:a" });
    expect(out).toBe(`#figure(image("a.png"), caption: [Prix $5 {label}]) <fig:a>`);
  });
});

describe("Orthographe désactivée", () => {
  it("un dossier « chap » ne coupe pas « chapitre »", () => {
    const l = toggleSpellOff([], "chap", true);
    expect(isSpellOff(l, "chap/a.typ")).toBe(true);
    expect(isSpellOff(l, "chapitre/a.typ")).toBe(false);
    expect(isSpellOff(l, "chap.typ")).toBe(false);
  });
  it("renommer « a » ne touche pas « ab »", () => {
    expect(renameInSpellOff(["a/", "ab/", "a/x.typ", "ab.typ"], "a", "z")).toEqual(["z/", "ab/", "z/x.typ", "ab.typ"]);
  });
});

describe("Noms des personnes", () => {
  it("contacts mal formés dans les réglages", () => {
    const prefs = { contacts: [null, 3, { login: 5 }, { login: "cam", nick: "  " }, { login: "zoe", nick: "Zoé" }] };
    expect(personName(prefs, "x", "123+ZOE@users.noreply.github.com")).toBe("Zoé");
    expect(personName(prefs, "cam")).toBe("cam");
    expect(personName({ contacts: "pas une liste" }, "", null, null)).toBe("?");
  });
});
