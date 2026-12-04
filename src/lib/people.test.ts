import { describe, expect, it } from "vitest";
import { loginFromEmail, personName } from "./people";

const prefs = { contacts: [{ login: "mdupont42", nick: "Marie" }, { login: "Jo-Bx", nick: "" }] };

describe("nom affiché d'une personne", () => {
  it("retrouve l'identifiant dans l'adresse noreply de GitHub", () => {
    expect(loginFromEmail("12345+mdupont42@users.noreply.github.com")).toBe("mdupont42");
    expect(loginFromEmail("mdupont42@users.noreply.github.com")).toBe("mdupont42");
    expect(loginFromEmail("marie@ecole.ch")).toBeNull();
    expect(loginFromEmail(undefined)).toBeNull();
  });
  it("le surnom du contact remplace un nom Git incompréhensible", () => {
    expect(personName(prefs, "md42-pc", "12345+mdupont42@users.noreply.github.com")).toBe("Marie");
  });
  it("reconnaît aussi un nom Git égal à l'identifiant (sans tenir compte des majuscules)", () => {
    expect(personName(prefs, "MDupont42")).toBe("Marie");
  });
  it("identifiant donné directement (collaborateurs, réservations)", () => {
    expect(personName(prefs, "Marie Dupont", null, "mdupont42")).toBe("Marie");
  });
  it("contact sans surnom : son identifiant", () => {
    expect(personName(prefs, "x", "1+jo-bx@users.noreply.github.com")).toBe("Jo-Bx");
  });
  it("inconnu : le nom Git tel quel", () => {
    expect(personName(prefs, "Paul", "paul@ecole.ch")).toBe("Paul");
    expect(personName({}, "Paul")).toBe("Paul");
  });
});
