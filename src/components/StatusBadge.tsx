"use client";

import type { SubmissionStatus } from "@/lib/types";

const STATUS_STYLES: Record<
  SubmissionStatus,
  { label: string; classes: string; dot: string }
> = {
  pending: {
    label: "Pending",
    classes: "bg-amber-500/10 text-amber-300 border-amber-500/25",
    dot: "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]",
  },
  graded: {
    label: "Graded",
    classes: "bg-sky-500/10 text-sky-300 border-sky-500/25",
    dot: "bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.7)]",
  },
  published: {
    label: "Published",
    classes: "bg-emerald-500/10 text-emerald-300 border-emerald-500/25",
    dot: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]",
  },
};

export function StatusBadge({ status }: { status: SubmissionStatus }) {
  const config = STATUS_STYLES[status] ?? STATUS_STYLES.pending;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-wide ${config.classes}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${config.dot}`} />
      {config.label}
    </span>
  );
}
