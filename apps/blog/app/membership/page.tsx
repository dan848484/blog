import { MembershipBadge } from "./components/membership-badge";

export const metadata = {
  title: "Membership",
  description: "Member-only area.",
};

export default function MembershipPage() {
  return (
    <div>
      <div className="membership-settings-section mb-8">
        <p className="mb-2 text-sm font-medium text-blue-600 dark:text-blue-400">Members only</p>
        <h2 className="text-2xl font-semibold tracking-tighter">Welcome back</h2>
        <p className="mt-3 max-w-xl text-sm leading-6 text-neutral-600 dark:text-neutral-300">
          This is the membership top page. More member-only content can live here as the account experience grows.
        </p>
      </div>

      <div className="membership-overview-grid grid gap-4 md:grid-cols-2">
        <div className="membership-settings-card membership-overview-hero rounded-3xl border border-neutral-200 bg-white p-5 shadow-sm dark:border-neutral-800 dark:bg-neutral-950 md:col-span-2">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-blue-600 dark:text-blue-400">
                Session
              </p>
              <h3 className="mt-2 text-xl font-semibold tracking-tight">Account ready</h3>
              <p className="mt-2 max-w-lg text-sm leading-6 text-neutral-500 dark:text-neutral-400">
                Your session is active and validated through session-authority.
              </p>
            </div>
            <div className="membership-overview-badge" aria-hidden="true">
              <MembershipBadge variant="stacked" size={112} decorative />
            </div>
          </div>
        </div>

        <div className="membership-settings-card rounded-3xl border border-neutral-200 bg-white p-5 shadow-sm dark:border-neutral-800 dark:bg-neutral-950">
          <div className="membership-settings-card-icon mb-4" aria-hidden="true">
            🙂
          </div>
          <h3 className="font-semibold tracking-tight">Emoji reactions</h3>
          <p className="mt-2 text-sm leading-6 text-neutral-500 dark:text-neutral-400">
            React to articles with lightweight member-only feedback once the feature is enabled.
          </p>
        </div>

        <div className="membership-settings-card rounded-3xl border border-neutral-200 bg-white p-5 shadow-sm dark:border-neutral-800 dark:bg-neutral-950">
          <div className="membership-settings-card-icon mb-4" aria-hidden="true">
            ✦
          </div>
          <h3 className="font-semibold tracking-tight">Member articles</h3>
          <p className="mt-2 text-sm leading-6 text-neutral-500 dark:text-neutral-400">
            A dedicated space for future member-only writing, notes, and experiments.
          </p>
        </div>
      </div>
    </div>
  );
}
