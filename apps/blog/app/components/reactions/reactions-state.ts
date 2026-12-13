import type { BlockReactions, ReactionGroup, ViewerState } from "@blog/contracts/reactions";

// The state of an article's reactions in the browser, and the pure logic that changes it.
// The components only dispatch these actions; the optimistic update and the reconcile logic are tested here.

export type ReactionsState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; blocks: Record<string, BlockReactions>; viewer: ViewerState };

export type ReactionsAction =
  | { type: "loaded"; blocks: BlockReactions[]; viewer: ViewerState }
  | { type: "failed" }
  // The viewer pressed an emoji: show the result at once (the write is sent after).
  | { type: "toggled"; blockKey: string; emoji: string; adding: boolean }
  // The Worker answered a write: its block replaces the optimistic one.
  | { type: "reconciled"; block: BlockReactions }
  | { type: "viewerChanged"; viewer: ViewerState };

export const initialState: ReactionsState = { status: "loading" };

// Does the viewer have this emoji on the block right now (including a pending optimistic change)?
export const viewerHasReacted = (block: BlockReactions | undefined, emoji: string) =>
  block?.groups.find((group) => group.emoji === emoji)?.reactedByViewer ?? false;

// How many different emoji the viewer has on the block (the Worker allows 5).
export const viewerEmojiCount = (block: BlockReactions | undefined) => block?.groups.filter((group) => group.reactedByViewer).length ?? 0;

export const MAX_EMOJI_PER_BLOCK = 5;

// Only count and the viewer's flag change: the participants are the Worker's answer, and the viewer's own name is not known here.
const toggleGroup = (groups: ReactionGroup[], emoji: string, adding: boolean): ReactionGroup[] => {
  const existing = groups.find((group) => group.emoji === emoji);
  if (!existing) {
    return adding ? [...groups, { emoji, count: 1, reactedByViewer: true, participants: [] }] : groups;
  }
  if (existing.reactedByViewer === adding) {
    return groups;
  }
  const count = existing.count + (adding ? 1 : -1);
  if (count <= 0) {
    return groups.filter((group) => group.emoji !== emoji);
  }
  return groups.map((group) => (group.emoji === emoji ? { ...group, count, reactedByViewer: adding } : group));
};

export const reactionsReducer = (state: ReactionsState, action: ReactionsAction): ReactionsState => {
  switch (action.type) {
    case "loaded":
      return {
        status: "ready",
        blocks: Object.fromEntries(action.blocks.map((block) => [block.blockKey, block])),
        viewer: action.viewer,
      };
    case "failed":
      // A failed first read is never shown as zero reactions. A failed refresh keeps what is shown.
      return state.status === "ready" ? state : { status: "failed" };
    case "toggled": {
      if (state.status !== "ready") {
        return state;
      }
      const block = state.blocks[action.blockKey] ?? { blockKey: action.blockKey, groups: [] };
      const groups = toggleGroup(block.groups, action.emoji, action.adding);
      return { ...state, blocks: { ...state.blocks, [action.blockKey]: { ...block, groups } } };
    }
    case "reconciled":
      return state.status === "ready" ? { ...state, blocks: { ...state.blocks, [action.block.blockKey]: action.block } } : state;
    case "viewerChanged":
      return state.status === "ready" ? { ...state, viewer: action.viewer } : state;
  }
};

// Runs the tasks of one key one after another, so that the writes of a block reach the Worker in click order.
export const createSerialQueue = () => {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const run = (tails.get(key) ?? Promise.resolve()).then(task, task);
    const tail = run.catch(() => undefined);
    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) {
        tails.delete(key);
      }
    });
    return run;
  };
};

// A stable color from the account ID, so that a person keeps their avatar color everywhere.
export const avatarColor = (accountId: string) => {
  let hash = 0;
  for (let index = 0; index < accountId.length; index++) {
    hash = (hash * 31 + accountId.charCodeAt(index)) >>> 0;
  }
  return `hsl(${hash % 360} 55% 45%)`;
};

// The first letter of a display name, or "?" for people who are deleted or unknown.
export const avatarInitial = (displayName: string | null) => {
  const first = displayName ? Array.from(displayName.trim())[0] : undefined;
  return first ? first.toUpperCase() : "?";
};

// The curated picker (open question 6). A frontend list, not a server rule.
export const PICKER_EMOJI = ["👍", "❤️", "😂", "😮", "🎉", "🙏", "👀", "🤔"];
