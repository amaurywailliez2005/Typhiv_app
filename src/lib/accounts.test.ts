import { describe, expect, it } from "vitest";
import { accountOfProject, accountToSwitchTo, projectAccounts, withProjectAccount } from "./accounts";

describe("compte GitHub par projet", () => {
  it("lit une table absente ou invalide comme vide", () => {
    expect(projectAccounts({})).toEqual({});
    expect(projectAccounts({ projectAccounts: [1, 2] })).toEqual({});
    expect(projectAccounts({ projectAccounts: "x" })).toEqual({});
  });
  it("retrouve le compte d'un projet malgré les différences de séparateurs et de casse", () => {
    const prefs = { projectAccounts: { "C:\\Users\\Moi\\Projet": "ecole" } };
    expect(accountOfProject(prefs, "c:/users/moi/projet/")).toBe("ecole");
    expect(accountOfProject(prefs, "C:\\Autre")).toBeUndefined();
  });
  it("associe, remplace et dissocie sans doublon", () => {
    let m = withProjectAccount({}, "/p/a", "perso");
    expect(m).toEqual({ "/p/a": "perso" });
    m = withProjectAccount({ projectAccounts: m }, "/p/A/", "ecole");
    expect(m).toEqual({ "/p/A/": "ecole" });
    expect(withProjectAccount({ projectAccounts: m }, "/p/a", null)).toEqual({});
  });
  it("ne propose de changer de compte que s'il le faut et si le compte existe encore", () => {
    const prefs = { projectAccounts: { "/p/a": "Ecole" } };
    expect(accountToSwitchTo(prefs, "/p/a", "perso", ["perso", "ecole"])).toBe("ecole");
    expect(accountToSwitchTo(prefs, "/p/a", "ECOLE", ["perso", "ecole"])).toBeNull();
    expect(accountToSwitchTo(prefs, "/p/a", "perso", ["perso"])).toBeNull();
    expect(accountToSwitchTo(prefs, "/p/b", "perso", ["perso", "ecole"])).toBeNull();
    expect(accountToSwitchTo(prefs, "/p/a", null, ["ecole"])).toBe("ecole");
  });
});
