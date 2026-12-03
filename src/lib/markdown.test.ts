import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";

describe("markdown", () => {
  it("titres, gras, italique, code", () => {
    const h = renderMarkdown("# Titre\n\nUn **gras**, un *italique* et du `code`.");
    expect(h).toContain("<h1>Titre</h1>");
    expect(h).toContain("<strong>gras</strong>");
    expect(h).toContain("<em>italique</em>");
    expect(h).toContain("<code>code</code>");
  });
  it("échappe le HTML", () => {
    expect(renderMarkdown("<script>alert(1)</script>")).not.toContain("<script>");
    expect(renderMarkdown("[x](javascript:alert(1))")).not.toContain("href");
  });
  it("listes, tableaux, blocs de code", () => {
    expect(renderMarkdown("- a\n- b")).toContain("<ul><li");
    expect(renderMarkdown("1. a\n2. b")).toContain("<ol>");
    expect(renderMarkdown("| a | b |\n|---|---|\n| 1 | 2 |")).toContain("<td>1</td>");
    expect(renderMarkdown("```\n<b>\n```")).toContain("&lt;b&gt;");
  });
});
