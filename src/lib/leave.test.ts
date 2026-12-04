import { describe, expect, it } from "vitest";
import { leaveQuestion, type LeaveState } from "./leave";

const base: LeaveState = { isRepo: true, hasRemote: true, inMerge: false, changed: 0, ahead: 0, online: true };

describe("question posée en quittant un projet", () => {
  it("rien à faire : aucune question", () => {
    expect(leaveQuestion(base)).toBe("none");
    expect(leaveQuestion({ ...base, isRepo: false, changed: 3 })).toBe("none");
  });
  it("relié à GitHub avec des modifications ou des versions non envoyées : proposer d'envoyer", () => {
    expect(leaveQuestion({ ...base, changed: 2 })).toBe("send");
    expect(leaveQuestion({ ...base, ahead: 1 })).toBe("send");
  });
  it("hors ligne : on propose seulement d'enregistrer une version, envoyée plus tard", () => {
    expect(leaveQuestion({ ...base, online: false, changed: 2 })).toBe("send-later");
    expect(leaveQuestion({ ...base, online: false, ahead: 2 })).toBe("none");
  });
  it("Git sans GitHub : proposer une version", () => {
    expect(leaveQuestion({ ...base, hasRemote: false, changed: 1 })).toBe("version");
    expect(leaveQuestion({ ...base, hasRemote: false, ahead: 4 })).toBe("none");
  });
  it("fusion en cours : ne rien créer par-dessus", () => {
    expect(leaveQuestion({ ...base, inMerge: true, changed: 5 })).toBe("none");
  });
});
