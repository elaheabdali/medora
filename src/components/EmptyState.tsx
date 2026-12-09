import type { ReactNode } from "react";

/**
 * Shared empty state (Phase 10 polish): one calm, consistent shape
 * for every "nothing here yet" — doctors with no results, an empty
 * appointment list, no reviews, no waitlist entries. Icon + title +
 * optional action, all in the semantic tokens so it reads in both
 * themes.
 */
export function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-3xl border border-dashed border-border bg-surface-muted/60 px-6 py-10 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-muted text-primary">{icon}</span>
      <p className="mt-4 font-extrabold">{title}</p>
      {hint && <p className="mt-1.5 max-w-md text-sm leading-6 text-muted">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
