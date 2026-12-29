"use client";

import type { JournalSeverity } from "@/lib/types";
import { SEVERITY_MARK } from "../ui";

export interface MarkedSegment {
  text: string;
  /** Corrections covering this stretch; empty for plain text. */
  ids: string[];
  severity: JournalSeverity | null;
}

/**
 * The entry with its correction spans marked by severity. Segments come from segmentText on
 * the server (the UI never re-anchors). Tapping a span selects its correction; tapping a
 * stretch covered by two cycles between them.
 */
export function MarkedText({
  segments,
  selected,
  onSelect,
}: {
  segments: MarkedSegment[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <p lang="ja" className="whitespace-pre-wrap text-[17px] leading-[2.1] text-neutral-900 [overflow-wrap:anywhere] dark:text-neutral-50">
      {segments.map((seg, i) => {
        if (seg.ids.length === 0 || !seg.severity) return <span key={i}>{seg.text}</span>;
        const isSelected = selected !== null && seg.ids.includes(selected);
        const next = isSelected ? seg.ids[(seg.ids.indexOf(selected) + 1) % seg.ids.length] : seg.ids[0];
        return (
          <button
            key={i}
            type="button"
            onClick={() => onSelect(next)}
            aria-pressed={isSelected}
            className={`inline rounded-sm px-px underline decoration-wavy decoration-2 underline-offset-[5px] ${SEVERITY_MARK[seg.severity]} ${
              isSelected ? "outline-2 outline-offset-1 outline-indigo-500" : ""
            }`}
          >
            {seg.text}
          </button>
        );
      })}
    </p>
  );
}
