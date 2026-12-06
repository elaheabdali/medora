import type { HTMLAttributes, ReactNode } from "react";

export function Card({ className = "", children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={`rounded-3xl border border-border bg-surface ${className}`} {...props}>
      {children}
    </div>
  );
}

export function Badge({
  tone = "primary",
  children,
}: {
  tone?: "primary" | "accent" | "muted";
  children: ReactNode;
}) {
  const tones = {
    primary: "bg-primary-muted text-primary",
    accent: "bg-accent-muted text-accent",
    muted: "bg-surface-muted text-muted",
  } as const;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${tones[tone]}`}>
      {children}
    </span>
  );
}
