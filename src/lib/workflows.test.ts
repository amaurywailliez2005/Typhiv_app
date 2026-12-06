// Fichiers de publication GitHub (.github/workflows) : garde-fous contre les avertissements vus sur GitHub
// (« Node.js 20 is deprecated », « Unexpected input(s) 'uploadUpdaterJson' »).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(new URL(`../../.github/workflows/${f}`, import.meta.url), "utf8");
const FILES = ["release.yml", "watch-upstream.yml"];

/** Version minimale (majeure) qui tourne sous Node 24 pour chaque action utilisée. */
const NODE24: Record<string, number> = {
  "actions/checkout": 5,
  "actions/setup-node": 5,
  "peter-evans/create-pull-request": 8,
  "actions/github-script": 8,
};

describe("fichiers de publication GitHub", () => {
  it.each(FILES)("%s : aucune action encore sous Node 20", (f) => {
    const old: string[] = [];
    for (const m of read(f).matchAll(/uses:\s*([\w.-]+\/[\w.-]+)@v(\d+)/g)) {
      const min = NODE24[m[1]!];
      if (min !== undefined && Number(m[2]) < min) old.push(`${m[1]}@v${m[2]} (au moins v${min})`);
    }
    expect(old).toEqual([]);
  });

  it.each(FILES)("%s : Node 24 pour construire l'interface", (f) => {
    for (const m of read(f).matchAll(/node-version:\s*(\d+)/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(24);
  });

  it("tauri-action : seulement des réglages qui existent (sinon ignorés sans erreur)", () => {
    const y = read("release.yml");
    const start = y.indexOf("tauri-apps/tauri-action@");
    expect(start).toBeGreaterThan(0);
    const withBlock = y.slice(y.indexOf("with:", start));
    const keys = [...withBlock.matchAll(/^ {10}([A-Za-z]+):/gm)].map((m) => m[1]);
    // Réglages de tauri-action v0 (action.yml officiel, vérifié le 6 décembre 2026).
    const known = ["releaseId", "tagName", "releaseName", "releaseBody", "releaseDraft", "prerelease", "releaseCommitish", "projectPath",
      "distPath", "iconPath", "appName", "appVersion", "includeDebug", "includeRelease", "includeUpdaterJson", "updaterJsonPreferNsis",
      "updaterJsonKeepUniversal", "tauriScript", "args", "retryAttempts", "bundleIdentifier", "owner", "repo", "githubBaseUrl", "isGitea",
      "assetNamePattern", "uploadPlainBinary", "generateReleaseNotes"];
    expect(keys.length).toBeGreaterThan(4);
    expect(keys.filter((k) => !known.includes(k!))).toEqual([]);
    expect(keys).toContain("includeUpdaterJson");
  });
});
