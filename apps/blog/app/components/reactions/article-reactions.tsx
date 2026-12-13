"use client";
import type { BlockReactions, ViewerState } from "@blog/contracts/reactions";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ReactionDialog, type ReactionDialogKind } from "./reaction-dialogs";
import { ReactionRow } from "./reaction-row";
import {
  createSerialQueue,
  initialState,
  MAX_EMOJI_PER_BLOCK,
  reactionsReducer,
  viewerEmojiCount,
  viewerHasReacted,
} from "./reactions-state";

type Slot = { blockKey: string; element: HTMLElement };

const WRITE_ERROR_MESSAGES: Record<string, string> = {
  emoji_limit_reached: `You can add up to ${MAX_EMOJI_PER_BLOCK} different emoji to a block.`,
  rate_limited: "You are reacting too fast. Try again in a minute.",
  block_not_found: "This part of the article has changed. Reload the page to react to it.",
};

// Finds the article's reactable blocks and puts an empty slot after each (inside list items, before a nested list).
// Slots are created once per block, so scanning again is harmless.
const findSlots = (existing: Map<string, HTMLElement>) => {
  document.querySelectorAll<HTMLElement>("article [data-block-key]").forEach((block) => {
    const blockKey = block.dataset.blockKey!;
    if (existing.has(blockKey)) return;

    const element = document.createElement("div");
    element.className = "reaction-slot";
    if (block.tagName === "LI") {
      block.insertBefore(element, block.querySelector(":scope > ul, :scope > ol"));
    } else {
      block.insertAdjacentElement("afterend", element);
    }
    existing.set(blockKey, element);
  });
};

// The reactions of the article, shown under each block. They are loaded after the article has rendered, so a
// reaction outage never delays or breaks the article.
export function ArticleReactions({ articleId }: { articleId: string }) {
  const [state, dispatch] = useReducer(reactionsReducer, initialState);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [dialog, setDialog] = useState<ReactionDialogKind | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const queue = useRef(createSerialQueue());
  // Writes that are sent or waiting, per block: the Worker's answer is applied only after the last one.
  const pending = useRef(new Map<string, number>());
  const stateRef = useRef(state);
  stateRef.current = state;

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/reactions/${articleId}`);
      if (!response.ok) throw new Error(`status ${response.status}`);
      const body = (await response.json()) as { blocks: BlockReactions[]; viewer: { state: ViewerState } };
      dispatch({ type: "loaded", blocks: body.blocks, viewer: body.viewer.state });
    } catch {
      dispatch({ type: "failed" });
    }
  }, [articleId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Attach a slot to every block, now and when the article streams in later.
  useEffect(() => {
    const created = new Map<string, HTMLElement>();
    const scan = () => {
      findSlots(created);
      setSlots((current) => {
        if (current.length === created.size) return current;
        const next: Slot[] = [];
        created.forEach((element, blockKey) => next.push({ blockKey, element }));
        return next;
      });
    };
    scan();
    const article = document.querySelector("article");
    const observer = article ? new MutationObserver(scan) : null;
    observer?.observe(article!, { childList: true, subtree: true });
    return () => {
      observer?.disconnect();
      created.forEach((element) => element.remove());
    };
  }, []);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 5000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const send = useCallback(
    async (blockKey: string, emoji: string, adding: boolean) => {
      const response = await fetch(`/api/reactions/${articleId}/${encodeURIComponent(blockKey)}`, {
        method: adding ? "PUT" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emoji }),
      });
      const body = (await response.json().catch(() => ({}))) as { block?: BlockReactions; error?: string };
      if (response.ok && body.block) {
        if ((pending.current.get(blockKey) ?? 0) <= 1) {
          dispatch({ type: "reconciled", block: body.block });
        }
        return;
      }

      const code = body.error ?? "reactions_unavailable";
      if (code === "not_signed_in") {
        dispatch({ type: "viewerChanged", viewer: "anonymous" });
        setDialog("sign-in");
      } else if (code === "account_not_active") {
        setDialog("unavailable");
      } else {
        setMessage(WRITE_ERROR_MESSAGES[code] ?? "Couldn't save your reaction. Please try again.");
      }
      // Whatever was shown optimistically is wrong now: read the truth again once the block's queue is empty.
      if ((pending.current.get(blockKey) ?? 0) <= 1) {
        await load();
      }
    },
    [articleId, load],
  );

  const toggle = useCallback(
    (blockKey: string, emoji: string) => {
      const current = stateRef.current;
      if (current.status !== "ready" || current.viewer === "unknown") return;

      if (current.viewer === "anonymous") return setDialog("sign-in");
      if (current.viewer === "onboarding") return setDialog("onboarding");
      if (current.viewer !== "active") return setDialog("unavailable");

      const block = current.blocks[blockKey];
      const adding = !viewerHasReacted(block, emoji);
      if (adding && viewerEmojiCount(block) >= MAX_EMOJI_PER_BLOCK) {
        return setMessage(WRITE_ERROR_MESSAGES.emoji_limit_reached);
      }

      dispatch({ type: "toggled", blockKey, emoji, adding });
      pending.current.set(blockKey, (pending.current.get(blockKey) ?? 0) + 1);
      void queue
        .current(blockKey, () => send(blockKey, emoji, adding))
        .catch(() => {
          setMessage("Couldn't save your reaction. Please try again.");
          return load();
        })
        .finally(() => {
          const left = (pending.current.get(blockKey) ?? 1) - 1;
          if (left <= 0) pending.current.delete(blockKey);
          else pending.current.set(blockKey, left);
        });
    },
    [load, send],
  );

  // A failed first read is shown as a failure, never as zero reactions.
  if (state.status === "failed") {
    return (
      <p className="reaction-load-error" role="status">
        Reactions couldn't be loaded.{" "}
        <button type="button" onClick={() => void load()}>
          Try again
        </button>
      </p>
    );
  }
  if (state.status === "loading") {
    return null;
  }

  return (
    <>
      {slots.map(({ blockKey, element }) =>
        createPortal(
          <ReactionRow
            block={state.blocks[blockKey]}
            canReact={state.viewer !== "unknown"}
            onToggle={(emoji) => toggle(blockKey, emoji)}
          />,
          element,
          blockKey,
        ),
      )}
      {dialog ? <ReactionDialog kind={dialog} onClose={() => setDialog(null)} /> : null}
      {message ? (
        <div className="reaction-toast" role="status">
          {message}
        </div>
      ) : null}
    </>
  );
}
