import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ArticleManifest } from "./reactions";

const manifest: ArticleManifest = { manifestHash: "hash-1", blocks: [{ key: "a:0", kind: "paragraph" }] };
const reactionsValue = { blocks: [], viewer: { state: "anonymous" } };

const reactions = { getArticleReactions: vi.fn(), registerManifest: vi.fn(), addReaction: vi.fn(), removeReaction: vi.fn() };
const workersEnv: Record<string, unknown> = {};

vi.mock("cloudflare:workers", () => ({ env: workersEnv }));

const loadClient = () => import("./reactions");

describe("reactions client on Cloudflare Workers", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    workersEnv.REACTIONS = reactions;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
    delete workersEnv.REACTIONS;
  });

  it("returns the reactions of a known article", async () => {
    reactions.getArticleReactions.mockResolvedValue({ ok: true, value: reactionsValue });
    const { getReactions } = await loadClient();

    await expect(getReactions(manifest, "article-1", "acc_1")).resolves.toEqual({ status: 200, body: reactionsValue });
    expect(reactions.getArticleReactions).toHaveBeenCalledWith("article-1", "hash-1", "acc_1");
    expect(reactions.registerManifest).not.toHaveBeenCalled();
  });

  it("registers the manifest once and reads again when the Worker asks for it", async () => {
    reactions.getArticleReactions
      .mockResolvedValueOnce({ ok: false, error: { code: "manifest_required" } })
      .mockResolvedValueOnce({ ok: true, value: reactionsValue });
    reactions.registerManifest.mockResolvedValue({ ok: true, value: { version: 1 } });
    const { getReactions } = await loadClient();

    await expect(getReactions(manifest, "article-1", null)).resolves.toEqual({ status: 200, body: reactionsValue });
    expect(reactions.registerManifest).toHaveBeenCalledTimes(1);
    expect(reactions.registerManifest).toHaveBeenCalledWith("article-1", "hash-1", manifest.blocks);
    expect(reactions.getArticleReactions).toHaveBeenCalledTimes(2);
  });

  it("does not loop when the Worker still asks for the manifest after registration", async () => {
    reactions.getArticleReactions.mockResolvedValue({ ok: false, error: { code: "manifest_required" } });
    reactions.registerManifest.mockResolvedValue({ ok: true, value: { version: 1 } });
    const { getReactions } = await loadClient();

    await expect(getReactions(manifest, "article-1", null)).resolves.toEqual({ status: 503, body: { error: "manifest_required" } });
    expect(reactions.getArticleReactions).toHaveBeenCalledTimes(2);
  });

  it("answers 404 for an unknown article without calling the Worker", async () => {
    const { getReactions, putReaction } = await loadClient();

    await expect(getReactions(undefined, "nope", null)).resolves.toEqual({ status: 404, body: { error: "article_not_found" } });
    await expect(putReaction(undefined, "nope", "a:0", "acc_1", "👍")).resolves.toMatchObject({ status: 404 });
    expect(reactions.getArticleReactions).not.toHaveBeenCalled();
    expect(reactions.addReaction).not.toHaveBeenCalled();
  });

  it("refuses a write when nobody is signed in, without calling the Worker", async () => {
    const { putReaction, deleteReaction } = await loadClient();

    await expect(putReaction(manifest, "article-1", "a:0", null, "👍")).resolves.toEqual({ status: 401, body: { error: "not_signed_in" } });
    await expect(deleteReaction(manifest, "article-1", "a:0", null, "👍")).resolves.toMatchObject({ status: 401 });
    expect(reactions.addReaction).not.toHaveBeenCalled();
    expect(reactions.removeReaction).not.toHaveBeenCalled();
  });

  it("passes the signed-in account to the Worker and returns the block", async () => {
    const block = { blockKey: "a:0", groups: [] };
    reactions.addReaction.mockResolvedValue({ ok: true, value: block });
    reactions.removeReaction.mockResolvedValue({ ok: true, value: block });
    const { putReaction, deleteReaction } = await loadClient();

    await expect(putReaction(manifest, "article-1", "a:0", "acc_1", "👍")).resolves.toEqual({ status: 200, body: { block } });
    expect(reactions.addReaction).toHaveBeenCalledWith("article-1", "a:0", "acc_1", "👍");
    await expect(deleteReaction(manifest, "article-1", "a:0", "acc_1", "👍")).resolves.toMatchObject({ status: 200 });
    expect(reactions.removeReaction).toHaveBeenCalledWith("article-1", "a:0", "acc_1", "👍");
  });

  it("maps the Worker's failures to HTTP statuses", async () => {
    const { putReaction } = await loadClient();
    const cases: [string, number][] = [
      ["account_not_active", 403],
      ["invalid_emoji", 400],
      ["block_not_found", 404],
      ["emoji_limit_reached", 409],
      ["rate_limited", 429],
      ["accounts_unavailable", 503],
    ];
    for (const [code, status] of cases) {
      reactions.addReaction.mockResolvedValueOnce({ ok: false, error: { code } });
      await expect(putReaction(manifest, "article-1", "a:0", "acc_1", "👍")).resolves.toEqual({ status, body: { error: code } });
    }
    await expect(putReaction(manifest, "article-1", "a:0", "acc_1", 123)).resolves.toMatchObject({ status: 400 });
  });

  it("answers 503 when the Worker throws, and fails loudly without the binding", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    reactions.getArticleReactions.mockRejectedValue(new Error("down"));
    const { getReactions } = await loadClient();
    await expect(getReactions(manifest, "article-1", null)).resolves.toEqual({ status: 503, body: { error: "reactions_unavailable" } });

    delete workersEnv.REACTIONS;
    await expect(getReactions(manifest, "article-1", null)).resolves.toMatchObject({ status: 503 });
    expect(console.error).toHaveBeenCalledTimes(2);
  });
});

describe("decodeBlockKey", () => {
  it("decodes a key and returns null for invalid percent-encoding instead of throwing", async () => {
    const { decodeBlockKey } = await loadClient();

    expect(decodeBlockKey("3fbf65673a49%3A0")).toBe("3fbf65673a49:0");
    expect(decodeBlockKey("3fbf65673a49:0")).toBe("3fbf65673a49:0");
    expect(decodeBlockKey("%E0%A4%A")).toBeNull();
  });
});

describe("isSameOriginWrite", () => {
  const url = "https://dan-dev.me/api/reactions/a/b";

  it("accepts same-origin and header-less requests and refuses cross-origin ones", async () => {
    const { isSameOriginWrite } = await loadClient();

    expect(isSameOriginWrite(url, "https://dan-dev.me", "same-origin")).toBe(true);
    expect(isSameOriginWrite(url, null, null)).toBe(true);
    expect(isSameOriginWrite(url, "https://evil.example", null)).toBe(false);
    expect(isSameOriginWrite(url, null, "cross-site")).toBe(false);
    expect(isSameOriginWrite(url, "https://dan-dev.me", "same-site")).toBe(false);
  });
});
