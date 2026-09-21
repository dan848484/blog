"use client";

import { useState } from "react";

import { DangerZoneIcon, ProfileIcon, SignOutIcon } from "./icons/settings-icons";

export function SettingsForm() {
  const [displayName, setDisplayName] = useState("");
  const [savedDisplayName, setSavedDisplayName] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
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

  const logout = async () => {
    setStatus(null);
    setIsLoggingOut(true);

    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.message ?? payload.error ?? "Failed to log out");
      }

      window.location.assign("/membership");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Failed to log out.");
      setIsLoggingOut(false);
    }
  };

  return (
    <div className="space-y-8">
      <form
        onSubmit={updateDisplayName}
        className="membership-settings-card rounded-3xl border border-neutral-200 bg-white p-5 shadow-sm dark:border-neutral-800 dark:bg-neutral-950"
      >
        <div className="mb-5 flex items-start gap-3">
          <div className="membership-settings-card-icon" aria-hidden="true">
            <ProfileIcon />
          </div>
          <div>
            <h3 className="font-semibold tracking-tight">Profile</h3>
            <p className="mt-1 text-sm leading-6 text-neutral-500 dark:text-neutral-400">
              Set the display name shown in your member profile.
            </p>
          </div>
        </div>
        <label className="block text-sm font-medium" htmlFor="display-name">
          Display name
        </label>
        <input
          id="display-name"
          className="membership-settings-input mt-2 w-full rounded-2xl border border-neutral-200 bg-white px-4 py-3 text-sm outline-none transition dark:border-neutral-700 dark:bg-black"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          placeholder="Dan"
          type="text"
        />
        {savedDisplayName ? (
          <p className="membership-settings-saved mt-3 text-sm text-neutral-500 dark:text-neutral-400">
            Current saved name: <span className="font-medium text-neutral-900 dark:text-neutral-100">{savedDisplayName}</span>
          </p>
        ) : null}
        <button
          className="membership-settings-primary-button mt-5 rounded-full bg-neutral-900 px-5 py-2.5 text-sm font-medium text-white transition disabled:cursor-not-allowed disabled:opacity-60 dark:bg-white dark:text-black"
          disabled={isSaving}
          type="submit"
        >
          {isSaving ? "Saving..." : "Save display name"}
        </button>
      </form>

      <div className="membership-settings-card rounded-3xl border border-neutral-200 bg-white p-5 shadow-sm dark:border-neutral-800 dark:bg-neutral-950">
        <div className="flex items-start gap-3">
          <div className="membership-settings-card-icon" aria-hidden="true">
            <SignOutIcon />
          </div>
          <div>
            <h3 className="font-semibold tracking-tight">Sign out</h3>
            <p className="mt-1 text-sm leading-6 text-neutral-500 dark:text-neutral-400">
              End this browser session without deleting your membership account.
            </p>
          </div>
        </div>
        <button
          className="membership-settings-secondary-button mt-5 rounded-full border border-neutral-200 bg-white px-5 py-2.5 text-sm font-medium text-neutral-900 transition disabled:cursor-not-allowed disabled:opacity-60 dark:border-neutral-700 dark:bg-black dark:text-neutral-100"
          disabled={isLoggingOut}
          onClick={logout}
          type="button"
        >
          {isLoggingOut ? "Signing out..." : "Sign out"}
        </button>
      </div>

      <div className="membership-settings-card membership-settings-danger rounded-3xl border border-red-200 bg-red-50 p-5 dark:border-red-950 dark:bg-red-950/30">
        <div className="flex items-start gap-3">
          <div className="membership-settings-danger-icon" aria-hidden="true">
            <DangerZoneIcon />
          </div>
          <div>
            <h3 className="font-semibold tracking-tight text-red-700 dark:text-red-300">Danger zone</h3>
            <p className="mt-1 text-sm leading-6 text-red-700/80 dark:text-red-300/80">
              Delete this account and sign out of the current browser session.
            </p>
          </div>
        </div>
        <button
          className="membership-settings-danger-button mt-5 rounded-full bg-red-600 px-5 py-2.5 text-sm font-medium text-white transition disabled:cursor-not-allowed disabled:opacity-60"
          disabled={isDeleting}
          onClick={deleteAccount}
          type="button"
        >
          {isDeleting ? "Deleting..." : "Delete account"}
        </button>
      </div>

      {status ? (
        <p className="membership-settings-status rounded-2xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-neutral-700 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300" role="status">
          {status}
        </p>
      ) : null}
    </div>
  );
}
