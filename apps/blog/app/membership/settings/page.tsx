import { SettingsForm } from "../components/settings-form";

export const metadata = {
  title: "Membership Settings",
  description: "Manage your member profile and account.",
};

export default function MembershipSettingsPage() {
  return (
    <div>
      <div className="mb-8">
        <h2 className="text-xl font-semibold tracking-tighter">Settings</h2>
        <p className="mt-3 text-sm leading-6 text-neutral-600 dark:text-neutral-300">
          Manage your display name and account lifecycle.
        </p>
      </div>
      <SettingsForm />
    </div>
  );
}
