import { SettingsForm } from "../components/settings-form";

export const metadata = {
  title: "Membership Settings",
  description: "Manage your member profile and account.",
};

export default function MembershipSettingsPage() {
  return (
    <div>
      <div className="membership-settings-section mb-8">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-blue-600 dark:text-blue-400">
          Account
        </p>
        <h2 className="text-2xl font-semibold tracking-tighter">Settings</h2>
        <p className="mt-3 max-w-xl text-sm leading-6 text-neutral-600 dark:text-neutral-300">
          Keep your member profile clear and update only the account details that matter.
        </p>
      </div>
      <SettingsForm />
    </div>
  );
}
