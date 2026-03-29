export function ArticleSkeleton() {
  return (
    <div className="animate-pulse space-y-6" aria-label="Loading article content">
      <div className="h-8 w-2/5 rounded bg-neutral-200 dark:bg-neutral-800" />

      <div className="h-[280px] w-full rounded-xl bg-neutral-200 dark:bg-neutral-800" />

      <div className="space-y-3">
        <div className="h-4 w-full rounded bg-neutral-200 dark:bg-neutral-800" />
        <div className="h-4 w-11/12 rounded bg-neutral-200 dark:bg-neutral-800" />
        <div className="h-4 w-10/12 rounded bg-neutral-200 dark:bg-neutral-800" />
        <div className="h-4 w-9/12 rounded bg-neutral-200 dark:bg-neutral-800" />
      </div>

      <div className="space-y-3">
        <div className="h-4 w-full rounded bg-neutral-200 dark:bg-neutral-800" />
        <div className="h-4 w-10/12 rounded bg-neutral-200 dark:bg-neutral-800" />
        <div className="h-4 w-8/12 rounded bg-neutral-200 dark:bg-neutral-800" />
      </div>
    </div>
  );
}
