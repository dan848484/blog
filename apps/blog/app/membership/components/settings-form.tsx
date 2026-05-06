"use client";

import { useState } from "react";

export function SettingsForm() {
  const [displayName, setDisplayName] = useState("");
  const [savedDisplayName, setSavedDisplayName] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const updateDisplayName = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setStatus(null);
    setIsSaving(true);

    try {
      const response = await fetch("/api/account/display-name", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName }),
      });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.message ?? payload.error ?? "Failed to update display name");
      }

      setSavedDisplayName(payload.account?.displayName ?? null);
      setStatus("Display name updated.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Failed to update display name.");
    } finally {
      setIsSaving(false);
    }
  };

  const deleteAccount = async () => {
    const confirmed = window.confirm("Delete your account? This action cannot be undone.");
    if (!confirmed) return;

    setStatus(null);
    setIsDeleting(true);

    try {
      const response = await fetch("/api/account", { method: "DELETE" });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.message ?? payload.error ?? "Failed to delete account");
      }

      window.location.assign("/");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Failed to delete account.");
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-8">
      <form onSubmit={updateDisplayName} className="rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
        <div className="mb-4">
          <h3 className="font-medium">Profile</h3>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Set the display name shown in your member profile.
          </p>
        </div>
        <label className="block text-sm font-medium" htmlFor="display-name">
          Display name
        </label>
        <input
          id="display-name"
          className="mt-2 w-full rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100 dark:border-neutral-700 dark:bg-neutral-950 dark:focus:border-blue-500 dark:focus:ring-blue-950"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          placeholder="Dan"
          type="text"
        />
        {savedDisplayName ? (
          <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">Current saved name: {savedDisplayName}</p>
        ) : null}
        <button
          className="mt-4 rounded-full bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
          disabled={isSaving}
          type="submit"
        >
          {isSaving ? "Saving..." : "Save display name"}
        </button>
      </form>

      <div className="rounded-2xl border border-red-200 bg-red-50 p-4 dark:border-red-950 dark:bg-red-950/30">
        <h3 className="font-medium text-red-700 dark:text-red-300">Danger zone</h3>
        <p className="mt-1 text-sm text-red-700/80 dark:text-red-300/80">
          Delete this account and sign out of the current browser session.
        </p>
        <button
          className="mt-4 rounded-full bg-red-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
          disabled={isDeleting}
          onClick={deleteAccount}
          type="button"
        >
          {isDeleting ? "Deleting..." : "Delete account"}
        </button>
      </div>

      {status ? <p className="text-sm text-neutral-600 dark:text-neutral-300">{status}</p> : null}
    </div>
  );
}
