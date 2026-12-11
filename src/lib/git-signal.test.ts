import { describe, expect, it } from "vitest";
import type { GitStatus } from "../api";
import { gitSignal } from "./git-signal";

const base: GitStatus = { is_repo: true, branch: "main", upstream: "origin/main", ahead: 0, behind: 0, files: [], has_remote: true, in_merge: false, identity_missing: false };
const file = (conflicted = false) => ({ path: "a.typ", index: " ", worktree: "M", conflicted });

describe("feu tricolore Git", () => {
  it("rien pour un dossier sans Git", () => {
    expect(gitSignal(null).level).toBe("none");
    expect(gitSignal({ ...base, is_repo: false }).level).toBe("none");
  });
  it("vert quand tout est à jour", () => {
    expect(gitSignal(base)).toMatchObject({ level: "ok", label: "À jour" });
    expect(gitSignal({ ...base, has_remote: false }).detail).toContain("pas encore sur GitHub");
  });
  it("orange : à enregistrer ou à envoyer", () => {
    expect(gitSignal({ ...base, files: [file()] })).toMatchObject({ level: "send", label: "À enregistrer" });
    expect(gitSignal({ ...base, ahead: 2 })).toMatchObject({ level: "send", label: "À envoyer" });
    expect(gitSignal({ ...base, ahead: 2 }).detail).toContain("2 version(s) pas encore envoyée(s)");
  });
  it("rouge : il faut recevoir, et il passe avant l'orange", () => {
    expect(gitSignal({ ...base, behind: 1 })).toMatchObject({ level: "receive", label: "À recevoir" });
    expect(gitSignal({ ...base, behind: 3, ahead: 1, files: [file()] }).level).toBe("receive");
    expect(gitSignal({ ...base, behind: 3 }).detail).toContain("3 version(s) plus récente(s)");
  });
  it("lecture seule : rien à enregistrer ni à envoyer, mais une nouvelle version se voit", () => {
    expect(gitSignal({ ...base, ahead: 1, files: [file()] }, true)).toMatchObject({ level: "ok", label: "À jour" });
    expect(gitSignal({ ...base, behind: 1 }, true)).toMatchObject({ level: "receive", label: "À recevoir" });
  });
  it("rouge aussi pour un conflit ou une fusion en cours", () => {
    expect(gitSignal({ ...base, files: [file(true)] })).toMatchObject({ level: "receive", label: "À résoudre" });
    expect(gitSignal({ ...base, in_merge: true })).toMatchObject({ level: "receive", label: "Fusion en cours" });
  });
});
