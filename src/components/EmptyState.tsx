import type { ReactNode } from "react";

export function EmptyState({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-8 pt-24 pb-16 text-center">
      <div className="mb-5 text-muted">{icon}</div>
      <h2 className="font-display text-2xl font-semibold tracking-tight">{title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-pretty text-muted">{text}</p>
      {action && <div className="mt-7">{action}</div>}
    </div>
  );
}

export function LoadingSkeleton() {
  return (
    <div className="animate-pulse space-y-10 pt-6">
      <div className="mx-4 h-[320px] rounded-[24px] bg-surface-2 sm:mx-8 sm:h-[340px] sm:rounded-[28px]" />
      <div className="flex gap-5 overflow-hidden px-4 sm:px-8">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="w-[300px] shrink-0">
            <div className="aspect-video rounded-2xl bg-surface-2" />
            <div className="mt-3 h-3 w-2/3 rounded-full bg-surface-2" />
          </div>
        ))}
      </div>
    </div>
  );
}
