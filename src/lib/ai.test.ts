import { describe, expect, it } from "vitest";
import { AI_GROUPS, AI_PRESETS, addMsg, aiConfig, dropLastError, setEditState, withProjectProvider, chatTitle, deleteChat, loadChats, MAX_CHATS, newChat, presetById, saveChats, SENT_MSGS, splitCode, toSend, type AiChats } from "./ai";

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe("réglages IA", () => {
  it("désactivée par défaut, Gemini (gratuit) choisi par défaut", () => {
    const c = aiConfig({});
    expect(c.enabled).toBe(false);
    expect(c.preset.id).toBe("gemini");
    expect(c.model).toBe("gemini-flash-latest");
  });
  it("garde un modèle par service et n'accepte une adresse que là où elle est modifiable", () => {
    const prefs = { aiEnabled: true, aiProvider: "groq", aiModels: { groq: " qwen ", claude: "x" }, aiBases: { groq: "http://pirate", other: "https://api.x.ai/v1" } };
    const c = aiConfig(prefs);
    expect(c.enabled).toBe(true);
    expect(c.model).toBe("qwen");
    expect(c.base).toBe("https://api.groq.com/openai/v1");
    expect(aiConfig({ ...prefs, aiProvider: "other" }).base).toBe("https://api.x.ai/v1");
    expect(aiConfig({ ...prefs, aiProvider: "other", aiModels: { other: "  " } }).model).toBe("");
  });
  it("un service inconnu ou des préférences abîmées ne cassent rien", () => {
    expect(presetById("n'existe pas").id).toBe("gemini");
    expect(aiConfig({ aiProvider: 42, aiModels: "x", aiBases: null, aiEnabled: "true" }).enabled).toBe(false);
  });
  it("identifiants valides pour le trousseau, une seule offre hors ligne", () => {
    for (const p of AI_PRESETS) expect(p.id).toMatch(/^[a-z0-9-]{1,32}$/);
    expect(new Set(AI_PRESETS.map((p) => p.id)).size).toBe(AI_PRESETS.length);
    expect(AI_PRESETS.filter((p) => p.offline).map((p) => p.id)).toEqual(["ollama", "lmstudio"]);
    expect(AI_PRESETS.filter((p) => !p.needsKey).map((p) => p.id)).toEqual(["web", "ollama", "lmstudio"]);
  });
});

describe("discussions", () => {
  it("créer, écrire, ranger, supprimer", () => {
    let d: AiChats = { chats: [], current: null };
    d = newChat(d, 1);
    const a = d.current!;
    d = addMsg(d, a, { role: "user", content: "  Comment   faire un tableau\n en Typst ?" }, 2);
    expect(d.chats[0]!.title).toBe("Comment faire un tableau en Typst ?");
    d = newChat(d, 3);
    const b = d.current!;
    expect(d.chats[0]!.id).toBe(b);
    d = addMsg(d, a, { role: "assistant", content: "Avec #table" }, 4);
    expect(d.chats[0]!.id).toBe(a);
    expect(d.current).toBe(b);
    expect(d.chats[0]!.title).toBe("Comment faire un tableau en Typst ?");
    d = deleteChat(d, b);
    expect(d.current).toBe(a);
    d = deleteChat(d, a);
    expect(d).toEqual({ chats: [], current: null });
    expect(addMsg(d, "absent", { role: "user", content: "x" })).toBe(d);
  });
  it("nombre de discussions limité", () => {
    let d: AiChats = { chats: [], current: null };
    for (let i = 0; i < MAX_CHATS + 5; i++) d = newChat(d, i);
    expect(d.chats.length).toBe(MAX_CHATS);
  });
  it("titre long coupé proprement", () => {
    const t = chatTitle("a".repeat(100));
    expect(t.length).toBe(48);
    expect(t.endsWith("…")).toBe(true);
  });
  it("rangées par projet et relues ; données abîmées ignorées", () => {
    const s = mem();
    let d = newChat({ chats: [], current: null }, 1);
    d = addMsg(d, d.current!, { role: "user", content: "Q" });
    saveChats("C:/p1", d, s);
    expect(loadChats("C:/p1", s)).toEqual(d);
    expect(loadChats("C:/p2", s)).toEqual({ chats: [], current: null });
    s.setItem("typhive.ai.chats:C:/bad", "{pas du json");
    expect(loadChats("C:/bad", s)).toEqual({ chats: [], current: null });
    s.setItem("typhive.ai.chats:C:/old", JSON.stringify({ chats: [{ id: "x", title: "", msgs: [], updated: 0 }, null, { id: 3 }], current: "disparu" }));
    expect(loadChats("C:/old", s)).toEqual({ chats: [{ id: "x", title: "", msgs: [], updated: 0 }], current: "x" });
  });
  it("stockage plein : pas de plantage", () => {
    expect(() => saveChats("r", { chats: [], current: null }, { setItem: () => { throw new Error("QuotaExceeded"); } })).not.toThrow();
  });
  it("envoi : sans les erreurs, les plus récents, en commençant par une question", () => {
    expect(toSend([
      { role: "assistant", content: "bonjour" },
      { role: "user", content: "q1" },
      { role: "assistant", content: "Clé refusée", error: true },
      { role: "user", content: "q2" },
    ])).toEqual([{ role: "user", content: "q1" }, { role: "user", content: "q2" }]);
    const many = Array.from({ length: 100 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: String(i) }));
    const out = toSend(many);
    expect(out.length).toBeLessThanOrEqual(SENT_MSGS);
    expect(out[0]!.role).toBe("user");
    expect(out.at(-1)!.content).toBe("99");
  });
});

describe("blocs de code dans les réponses", () => {
  it("texte, code, texte", () => {
    expect(splitCode("Voici :\n```typst\n#table(columns: 2)[a][b]\n```\nVoilà.")).toEqual([
      { type: "text", text: "Voici :" },
      { type: "code", lang: "typst", code: "#table(columns: 2)[a][b]" },
      { type: "text", text: "Voilà." },
    ]);
  });
  it("plusieurs blocs, sans langue, lignes vides gardées", () => {
    const p = splitCode("```\na\n\nb\n```\n```Typ\nc\n```");
    expect(p).toEqual([{ type: "code", lang: "", code: "a\n\nb" }, { type: "code", lang: "typ", code: "c" }]);
  });
  it("bloc non fermé (réponse coupée) : jusqu'à la fin", () => {
    expect(splitCode("Début\n```typst\n= Titre\nsuite")).toEqual([{ type: "text", text: "Début" }, { type: "code", lang: "typst", code: "= Titre\nsuite" }]);
  });
  it("pas de bloc : un seul texte ; texte vide : rien", () => {
    expect(splitCode("Juste `x` en ligne")).toEqual([{ type: "text", text: "Juste `x` en ligne" }]);
    expect(splitCode("  \n ")).toEqual([]);
  });
  it("les ``` au milieu d'une ligne ne coupent pas le texte", () => {
    expect(splitCode("Écrivez ``` puis la langue")).toEqual([{ type: "text", text: "Écrivez ``` puis la langue" }]);
  });
});

describe("traductions de l'assistant", () => {
  it("services et messages du moteur Rust traduits en anglais et en allemand", async () => {
    const { EN } = await import("../i18n/en");
    const { DE } = await import("../i18n/de");
    const { translate } = await import("../i18n");
    const fs = await import("fs");
    const rust = fs.readFileSync("crates/typhive-core/src/ai.rs", "utf8");
    // Phrases affichées : Error::msg("…") et les phrases de explain_status (=> "…").
    const fromRust = [...rust.matchAll(/(?:Error::msg\(|=> )"([^"{]+)"/g)].map((m) => m[1]!).filter((s) => /^[A-ZÉ]/.test(s));
    expect(fromRust.length).toBeGreaterThan(12);
    const keys = [...fromRust, ...AI_PRESETS.map((p) => p.note), ...AI_PRESETS.map((p) => p.label).filter((s) => /[àéèêç«]|Autre|Copier/.test(s)), ...AI_GROUPS.map((g) => g[1])];
    for (const k of keys) {
      expect(EN[k], `EN manquant : ${k}`).toBeTruthy();
      expect(DE[k], `DE manquant : ${k}`).toBeTruthy();
    }
    expect(translate("Gemini a refusé de répondre (SAFETY).", "de")).toBe("Gemini hat die Antwort verweigert (SAFETY).");
  }, 30_000); // charge les deux gros fichiers de traduction : plus de 5 s sur une machine occupée
});

describe("service par projet et modifications", () => {
  it("chaque projet peut avoir son service ; le service par défaut sinon", () => {
    let prefs: Record<string, unknown> = { aiProvider: "groq" };
    expect(aiConfig(prefs, "C:/a").preset.id).toBe("groq");
    prefs = { ...prefs, aiProjectProvider: withProjectProvider(prefs, "C:/a", "claude") };
    expect(aiConfig(prefs, "C:/a")).toMatchObject({ projectChoice: true, model: "claude-opus-5-5" });
    expect(aiConfig(prefs, "C:/b").preset.id).toBe("groq");
    expect(aiConfig(prefs).preset.id).toBe("groq");
    // Revenir au service par défaut efface le choix propre au projet.
    prefs = { ...prefs, aiProjectProvider: withProjectProvider(prefs, "C:/a", "groq") };
    expect(prefs["aiProjectProvider"]).toEqual({});
    // Choix devenu inconnu (service retiré) : service par défaut.
    expect(aiConfig({ aiProvider: "groq", aiProjectProvider: { "C:/a": "disparu" } }, "C:/a").preset.id).toBe("groq");
  });
  it("état des modifications rangé dans le message ; réessayer retire l'erreur", () => {
    let d = newChat({ chats: [], current: null }, 1);
    const id = d.current!;
    d = addMsg(d, id, { role: "user", content: "q" });
    d = addMsg(d, id, { role: "assistant", content: "r" });
    d = setEditState(d, id, 1, 1, "ok", 3);
    expect(d.chats[0]!.msgs[1]!.edits).toEqual(["todo", "ok", "todo"]);
    d = setEditState(d, id, 1, 0, "missing", 3);
    expect(d.chats[0]!.msgs[1]!.edits).toEqual(["missing", "ok", "todo"]);
    expect(setEditState(d, id, 9, 0, "ok", 1)).toEqual(d);
    expect(dropLastError(d, id)).toEqual(d);
    d = addMsg(d, id, { role: "assistant", content: "Clé refusée", error: true });
    expect(dropLastError(d, id).chats[0]!.msgs.length).toBe(2);
  });
});

import { findInstructions, INSTRUCTIONS_FILE } from "./ai";
describe("fichier de consignes pour l'IA", () => {
  it("nouveau : dans settings ; existant : trouvé où qu'il soit", () => {
    expect(INSTRUCTIONS_FILE).toBe("settings/consignes-ia.md");
    expect(findInstructions(["main.typ", "consignes-ia.md"])).toBe("consignes-ia.md");
    expect(findInstructions(["docs/notes/Consignes_IA.md"])).toBe("docs/notes/Consignes_IA.md");
    expect(findInstructions(["a/b/consignes-ia.md", "consignes-ia.md", "settings/consignes-ia.md"])).toBe("settings/consignes-ia.md");
    expect(findInstructions(["a/b/consignes-ia.md", "x/consignes-ia.md"])).toBe("x/consignes-ia.md");
    expect(findInstructions(["main.typ"])).toBeNull();
    expect(findInstructions(["settings/consigne.ia.md"])).toBe("settings/consigne.ia.md");
    expect(findInstructions(["consignes-ia.md.bak", "consignes-ia.txt"])).toBeNull();
  });
});

import { deletesInstructions, renameLosesInstructions } from "./instructions";
describe("le fichier de consignes ne peut pas être supprimé (mais peut être déplacé)", () => {
  const files = ["main.typ", "settings/consignes-ia.md", "settings/theme.typ", "chap/01.typ"];
  it("refuse de supprimer le fichier lui-même, quel que soit son nom exact", () => {
    expect(deletesInstructions("settings/consignes-ia.md", files)).toBe(true);
    expect(deletesInstructions("Consigne.IA.md", files)).toBe(true);
  });
  it("refuse de supprimer le dossier qui le contient", () => {
    expect(deletesInstructions("settings", files)).toBe(true);
    expect(deletesInstructions("settings/", files)).toBe(true);
  });
  it("laisse supprimer tout le reste", () => {
    expect(deletesInstructions("settings/theme.typ", files)).toBe(false);
    expect(deletesInstructions("chap", files)).toBe(false);
    expect(deletesInstructions("set", files)).toBe(false);
  });
});

describe("renommer le fichier de consignes", () => {
  it("le déplacer ou changer la casse : permis", () => {
    expect(renameLosesInstructions("settings/consignes-ia.md", "docs/consignes-ia.md")).toBe(false);
    expect(renameLosesInstructions("consignes-ia.md", "settings/Consignes_IA.md")).toBe(false);
  });
  it("lui donner un nom que l'IA ne reconnaît plus : refusé", () => {
    expect(renameLosesInstructions("settings/consignes-ia.md", "settings/notes.md")).toBe(true);
    expect(renameLosesInstructions("settings/consignes-ia.md", "settings/consignes-ia.txt")).toBe(true);
  });
  it("les autres fichiers : aucune restriction", () => {
    expect(renameLosesInstructions("main.typ", "notes.md")).toBe(false);
  });
});
