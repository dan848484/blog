"use client";
import { useEffect, useRef } from "react";

export type ReactionDialogKind = "sign-in" | "onboarding" | "unavailable";

const CONTENT: Record<ReactionDialogKind, { title: string; body: string; href?: string; action?: string }> = {
  "sign-in": {
    title: "Sign in to react",
    body: "Members can react to any part of an article with an emoji.",
    href: "/api/auth/login",
    action: "Sign in",
  },
  onboarding: {
    title: "Set a display name first",
    body: "Reactions are shown with your display name. Set one in your membership settings to start reacting.",
    href: "/membership/settings",
    action: "Open settings",
  },
  unavailable: {
    title: "You can't react right now",
    body: "Reactions are not available for your account at the moment.",
  },
};

// One modal at a time. Uses the native <dialog>, which traps focus and closes on Escape.
export function ReactionDialog({ kind, onClose }: { kind: ReactionDialogKind; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { title, body, href, action } = CONTENT[kind];

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
    return () => dialog?.close();
  }, []);

  return (
    <dialog ref={ref} className="reaction-dialog" aria-labelledby="reaction-dialog-title" onClose={onClose}>
      <h2 id="reaction-dialog-title">{title}</h2>
      <p>{body}</p>
      <div className="reaction-dialog-actions">
        {href ? (
          <a className="reaction-dialog-primary" href={href}>
            {action}
          </a>
        ) : null}
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
}
