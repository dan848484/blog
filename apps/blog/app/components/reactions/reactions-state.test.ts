import type { BlockReactions } from "@blog/contracts/reactions";
import { describe, expect, it } from "vitest";
import { avatarColor, avatarInitial, createSerialQueue, initialState, reactionsReducer, viewerEmojiCount, viewerHasReacted } from "./reactions-state";

const participant = (accountId: string) => ({ accountId, displayName: accountId, status: "active" as const });

const block: BlockReactions = {
  blockKey: "a:0",
  groups: [
    { emoji: "👍", count: 2, reactedByViewer: false, participants: [participant("x"), participant("y")] },
    { emoji: "🎉", count: 1, reactedByViewer: true, participants: [participant("me")] },
  ],
};

const ready = reactionsReducer(initialState, { type: "loaded", blocks: [block], viewer: "active" });

describe("reactionsReducer", () => {
  it("shows the loaded blocks by key and keeps a failed first read apart from an empty article", () => {
    expect(ready).toMatchObject({ status: "ready", viewer: "active" });
    expect(reactionsReducer(initialState, { type: "loaded", blocks: [], viewer: "anonymous" })).toEqual({ status: "ready", blocks: {}, viewer: "anonymous" });
    expect(reactionsReducer(initialState, { type: "failed" })).toEqual({ status: "failed" });
    // A failed refresh keeps what is shown.
    expect(reactionsReducer(ready, { type: "failed" })).toBe(ready);
  });

  it("applies a toggle at once: count and the viewer's flag change, a new emoji appears, an empty one disappears", () => {
    const added = reactionsReducer(ready, { type: "toggled", blockKey: "a:0", emoji: "👍", adding: true });
    expect(added.status === "ready" && added.blocks["a:0"].groups[0]).toMatchObject({ emoji: "👍", count: 3, reactedByViewer: true });

    const removedLast = reactionsReducer(ready, { type: "toggled", blockKey: "a:0", emoji: "🎉", adding: false });
    expect(removedLast.status === "ready" && removedLast.blocks["a:0"].groups.map((group) => group.emoji)).toEqual(["👍"]);

    const fresh = reactionsReducer(ready, { type: "toggled", blockKey: "b:0", emoji: "🙏", adding: true });
    expect(fresh.status === "ready" && fresh.blocks["b:0"].groups).toMatchObject([{ emoji: "🙏", count: 1, reactedByViewer: true }]);
  });

  it("ignores a toggle that changes nothing", () => {
    const again = reactionsReducer(ready, { type: "toggled", blockKey: "a:0", emoji: "🎉", adding: true });
    expect(again.status === "ready" && again.blocks["a:0"]).toEqual(block);
  });

  it("replaces the optimistic block with the Worker's answer", () => {
    const optimistic = reactionsReducer(ready, { type: "toggled", blockKey: "a:0", emoji: "👍", adding: true });
    const answer: BlockReactions = { blockKey: "a:0", groups: [{ emoji: "👍", count: 5, reactedByViewer: true, participants: [] }] };
    const reconciled = reactionsReducer(optimistic, { type: "reconciled", block: answer });
    expect(reconciled.status === "ready" && reconciled.blocks["a:0"]).toEqual(answer);
  });

  it("reads what the viewer has on a block", () => {
    expect(viewerHasReacted(block, "🎉")).toBe(true);
    expect(viewerHasReacted(block, "👍")).toBe(false);
    expect(viewerHasReacted(undefined, "👍")).toBe(false);
    expect(viewerEmojiCount(block)).toBe(1);
  });
});

describe("createSerialQueue", () => {
  it("runs the tasks of one key in order, even when an earlier one is slow or fails", async () => {
    const queue = createSerialQueue();
    const log: string[] = [];
    const slow = queue("a", async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      log.push("first");
    });
    const failing = queue("a", async () => {
      log.push("second");
      throw new Error("boom");
    });
    const last = queue("a", async () => {
      log.push("third");
      return "done";
    });
    const other = queue("b", async () => {
      log.push("other");
    });

    await other;
    await expect(failing).rejects.toThrow("boom");
    await expect(last).resolves.toBe("done");
    await slow;
    expect(log).toEqual(["other", "first", "second", "third"]);
  });
});

describe("avatars", () => {
  it("keeps a color per account and shows an initial or a question mark", () => {
    expect(avatarColor("acc_1")).toBe(avatarColor("acc_1"));
    expect(avatarColor("acc_1")).toMatch(/^hsl\(\d+ 55% 45%\)$/);
    expect(avatarInitial("dan")).toBe("D");
    expect(avatarInitial("  🙂x")).toBe("🙂");
    expect(avatarInitial(null)).toBe("?");
  });
});
