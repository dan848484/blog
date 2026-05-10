import { getCurrentSession } from "app/lib/auth-session";
import Link from "next/link";
import { MembershipLanding } from "./components/membership-landing";

const membershipNavItems = [
  { href: "/membership", label: "Overview", description: "Member home" },
  { href: "/membership/settings", label: "Settings", description: "Profile & account" },
];

export default async function MembershipLayout({ children }: { children: React.ReactNode }) {
  const session = await getCurrentSession();
  if (!session) {
    return <MembershipLanding />;
  }

  return (
    <section className="mb-12">
      <div className="mb-6">
        <p className="text-sm text-neutral-500 dark:text-neutral-400">Membership</p>
        <h1 className="text-2xl font-semibold tracking-tighter">Member Area</h1>
      </div>
      <div className="overflow-hidden rounded-3xl border border-neutral-200 bg-neutral-50 shadow-sm dark:border-neutral-800 dark:bg-neutral-950">
        <div className="grid min-h-[420px] md:grid-cols-[180px_1fr]">
          <aside className="border-b border-neutral-200 bg-neutral-100/80 p-3 dark:border-neutral-800 dark:bg-neutral-900/70 md:border-b-0 md:border-r">
            <nav className="flex gap-2 md:flex-col">
              {membershipNavItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded-2xl px-3 py-2 text-sm transition hover:bg-white hover:shadow-sm dark:hover:bg-neutral-800"
                >
                  <span className="block font-medium text-neutral-900 dark:text-neutral-100">{item.label}</span>
                  <span className="hidden text-xs text-neutral-500 dark:text-neutral-400 md:block">{item.description}</span>
                </Link>
              ))}
            </nav>
          </aside>
          <div className="bg-white p-5 dark:bg-black">{children}</div>
        </div>
      </div>
    </section>
  );
}
