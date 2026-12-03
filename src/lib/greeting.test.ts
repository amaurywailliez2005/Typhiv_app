import { describe, expect, it } from "vitest";
import { greeting, launchLang } from "./greeting";

describe("accueil au lancement", () => {
  it("dit bonjour dans la langue de l'interface", () => {
    expect(greeting("fr")).toBe("Bonjour");
    expect(greeting("en")).toBe("Hello");
    expect(greeting("de")).toBe("Hallo");
  });
  it("préfère le réglage enregistré, sinon la langue du système", () => {
    expect(launchLang("de", "en")).toBe("de");
    expect(launchLang(undefined, "en")).toBe("en");
    expect(launchLang("xx", "fr")).toBe("fr");
  });
});
