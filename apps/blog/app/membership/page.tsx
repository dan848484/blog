export const metadata = {
  title: "Membership",
  description: "Member-only area.",
};

export default function MembershipPage() {
  return (
    <div>
      <div className="mb-8">
        <p className="mb-2 text-sm font-medium text-blue-600 dark:text-blue-400">Members only</p>
        <h2 className="text-xl font-semibold tracking-tighter">Welcome back</h2>
        <p className="mt-3 text-sm leading-6 text-neutral-600 dark:text-neutral-300">
          This is the membership top page. More member-only content can live here as the account experience grows.
        </p>
      </div>
      <div className="grid gap-3">
        <div className="rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
          <h3 className="font-medium">Account ready</h3>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Your session is active and validated through session-authority.
          </p>
        </div>
      </div>
    </div>
  );
}
