"use client";
import type { BlockReactions, Participant } from "@blog/contracts/reactions";
import { useCallback, useState } from "react";
import { EmojiPicker } from "./emoji-picker";
import { avatarColor, avatarInitial } from "./reactions-state";

const participantName = (participant: Participant) => {
  if (participant.status === "deleted") return "Deleted user";
  if (participant.status === "unavailable") return "Unknown";
  return participant.displayName ?? "Member";
};

function Avatar({ participant }: { participant: Participant }) {
  // Deleted users get a gray "?", and people whose name could not be loaded a neutral placeholder.
  const neutral = participant.status !== "active";
  return (
    <span
      className="reaction-avatar"
      style={{ backgroundColor: neutral ? "#9ca3af" : avatarColor(participant.accountId) }}
      aria-hidden="true"
    >
      {participant.status === "unavailable" ? "…" : avatarInitial(participant.displayName)}
    </span>
  );
}

// The reactions of one block: a chip per emoji (count and up to three avatars) and the add button.
export function ReactionRow({
  block,
  canReact,
  onToggle,
}: {
  block: BlockReactions | undefined;
  // False while the viewer's state is unknown (the account service could not be asked).
  canReact: boolean;
  onToggle: (emoji: string) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const closePicker = useCallback(() => setPickerOpen(false), []);
  const groups = block?.groups ?? [];

  return (
    <div className={"reaction-row" + (groups.length === 0 ? " reaction-row-empty" : "")}>
      {groups.map((group) => {
        const names = group.participants.map(participantName).join(", ");
        const others = group.count - group.participants.length;
        return (
          <button
            key={group.emoji}
            type="button"
            className="reaction-chip"
            aria-pressed={group.reactedByViewer}
            disabled={!canReact}
            title={names ? (others > 0 ? `${names} and ${others} more` : names) : undefined}
            aria-label={`${group.emoji} ${group.count} ${group.count === 1 ? "reaction" : "reactions"}${group.reactedByViewer ? ", including yours" : ""}${names ? `: ${names}` : ""}`}
            onClick={() => onToggle(group.emoji)}
          >
            <span aria-hidden="true">{group.emoji}</span>
            <span className="reaction-count" aria-hidden="true">
              {group.count}
            </span>
            <span className="reaction-avatars">
              {group.participants.map((participant) => (
                <Avatar key={participant.accountId} participant={participant} />
              ))}
            </span>
          </button>
        );
      })}
      <span className="reaction-add-wrapper">
        <button
          type="button"
          className="reaction-add"
          aria-label="Add reaction"
          aria-haspopup="true"
          aria-expanded={pickerOpen}
          disabled={!canReact}
          title={canReact ? "Add reaction" : "Reactions are unavailable right now"}
          onClick={() => setPickerOpen((open) => !open)}
        >
          <span aria-hidden="true">☺︎＋</span>
        </button>
        {pickerOpen ? (
          <EmojiPicker
            onClose={closePicker}
            onPick={(emoji) => {
              setPickerOpen(false);
              onToggle(emoji);
            }}
          />
        ) : null}
      </span>
    </div>
  );
}
