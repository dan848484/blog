import { describe, expect, it } from "vitest";
import { collectArticleIds } from "./article-ids.mjs";

const post = (slug: string, frontmatter: string) => ({ slug, raw: `---\n${frontmatter}\n---\n\nBody` });

const ID_A = "fbbb7c1b-2d39-4e91-8a19-ae400656e0bc";
const ID_B = "008422ef-c0db-4d36-9ff7-f901d3e6bd5f";

describe("collectArticleIds", () => {
  it("maps each slug to its id, with or without quotes", () => {
    const ids = collectArticleIds([post("a", `id: "${ID_A}"\ntitle: "A"`), post("b", `title: "B"\nid: ${ID_B}`)]);
    expect(ids.get("a")).toBe(ID_A);
    expect(ids.get("b")).toBe(ID_B);
  });

  it("fails when an id is missing", () => {
    expect(() => collectArticleIds([post("a", `title: "A"`)])).toThrow(/a: frontmatter has no "id"/);
  });

  it("fails when two posts share an id", () => {
    expect(() => collectArticleIds([post("a", `id: ${ID_A}`), post("b", `id: ${ID_A}`)])).toThrow(/b: id ".*" is already used by a/);
  });

  it("fails when an id is not a UUID v4", () => {
    expect(() => collectArticleIds([post("a", `id: not-a-uuid`)])).toThrow(/not a UUID v4/);
  });
});
