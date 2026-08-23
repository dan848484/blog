import { MembershipBadge } from "./components/membership-badge";

export const metadata = {
  title: "Membership",
  description: "Member-only area.",
};

export default function MembershipPage() {
  return (
    <div className="membership-settings-section mb-8">
      <p className="mb-2 text-sm font-medium text-blue-600 dark:text-blue-400">Members only</p>
      <h2 className="text-2xl font-semibold tracking-tighter">Welcome back</h2>
      <p className="mt-3 max-w-xl text-sm leading-6 text-neutral-600 dark:text-neutral-300">
        This is the membership top page. More member-only content can live here as the membereship experience grows.
      </p>
    </div>
  );
}
