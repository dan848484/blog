import Link from "next/link";
import { MembershipBadge } from "./membership-badge";

const benefits = [
  {
    title: "Emoji reactions",
    description: "Leave a quick feeling on articles with lightweight emoji reactions.",
    icon: "✨",
  },
  {
    title: "Members-only writing",
    description: "Read notes and behind-the-scenes articles reserved for members.",
    icon: "📚",
  },
];

function MembershipRoadmapNotice() {
  return (
    <p className="mt-6 rounded-2xl border border-neutral-200 bg-white/70 p-4 text-xs leading-5 text-neutral-500 shadow-sm backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/60 dark:text-neutral-400">
      Note: emoji reactions and members-only articles are not available yet. They are currently on the roadmap.
    </p>
  );
}

export function MembershipLanding() {
  return (
    <section className="membership-landing-shell mb-14">
      <div className="membership-hero-card">
        <div className="membership-sticker-stage" aria-hidden="true">
          <span className="membership-sticker membership-sticker-word">
            <MembershipBadge decorative size={106} variant="word" />
          </span>
          <span className="membership-sticker membership-sticker-star">
            <MembershipBadge decorative size={62} variant="star" />
          </span>
          <span className="membership-sticker membership-sticker-round">
            <MembershipBadge decorative size={62} variant="round" />
          </span>
          <span className="membership-sticker membership-sticker-squircle">
            <MembershipBadge decorative size={60} variant="squircle" />
          </span>
          <span className="membership-sticker membership-sticker-burst">
            <MembershipBadge decorative size={58} variant="burst" />
          </span>
          <div className="membership-sticker-main">
            <MembershipBadge
              className="membership-icon-illustration"
              decorative
              size={150}
              tilt={0}
              variant="stacked"
            />
          </div>
        </div>

        <div className="membership-copy">
          <p className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-[#638DFF]">Membership</p>
          <h1 className="membership-headline">
            <span>Enjoy even more with membership.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-md text-sm leading-7 text-neutral-600 dark:text-neutral-300">
            Sign in to get ready for upcoming member features designed for readers who want a little more from the blog.
          </p>
          <div className="mt-7 flex flex-col items-center gap-3">
            <Link
              className="membership-login-button inline-flex min-h-12 w-full max-w-xs items-center justify-center rounded-full bg-[#638DFF] px-6 py-3 text-sm font-bold text-white shadow-lg shadow-blue-500/30 transition"
              href="/api/auth/login"
            >
              Login with Yahoo! JAPAN ID
            </Link>
            <Link
              className="text-sm font-medium text-neutral-500 transition hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
              href="/blog"
            >
              Browse public articles
            </Link>
          </div>
        </div>
      </div>

      <div className="mt-8 text-center">
        <h2 className="text-base font-bold tracking-tight">Membership perks</h2>
        <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">Small extras for people who keep reading.</p>
      </div>

      <div className="membership-benefits mt-4 grid gap-3 md:grid-cols-2">
        {benefits.map((benefit) => (
          <article
            className="membership-benefit-card rounded-3xl border border-neutral-200 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/70"
            key={benefit.title}
          >
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-neutral-100 text-xl shadow-inner dark:bg-neutral-900">
              {benefit.icon}
            </div>
            <h2 className="font-semibold tracking-tight">{benefit.title}</h2>
            <p className="mt-2 text-sm leading-6 text-neutral-600 dark:text-neutral-400">{benefit.description}</p>
          </article>
        ))}
      </div>

      <MembershipRoadmapNotice />
    </section>
  );
}
