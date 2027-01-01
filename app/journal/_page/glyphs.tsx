/** The journal page's line glyphs (24px grid, 1.6–2px strokes, currentColor). Decorative: label the button, not the svg. */

interface GlyphProps {
  size?: number;
  className?: string;
}

function Svg({ size = 22, className, children, strokeWidth = 1.6 }: GlyphProps & { children: React.ReactNode; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} aria-hidden="true" className={className}>
      {children}
    </svg>
  );
}

export const CalendarGlyph = (p: GlyphProps) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </Svg>
);

export const CameraGlyph = (p: GlyphProps) => (
  <Svg {...p}>
    <path d="M4 8h3l2-3h6l2 3h3v12H4z" />
    <circle cx="12" cy="13" r="3.5" />
  </Svg>
);

export const PenGlyph = (p: GlyphProps) => (
  <Svg {...p} strokeWidth={1.8}>
    <path d="M3 20l4-1 11-11-3-3L4 16z" />
  </Svg>
);

export const LinesGlyph = (p: GlyphProps) => (
  <Svg {...p}>
    <path d="M4 6h16M4 12h10M4 18h7" />
  </Svg>
);

export const SearchGlyph = (p: GlyphProps) => (
  <Svg {...p} strokeWidth={1.8}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4.5 4.5" />
  </Svg>
);

export const ChevronLeft = (p: GlyphProps) => (
  <Svg {...p} strokeWidth={2}>
    <path d="M15 5l-7 7 7 7" />
  </Svg>
);

export const ChevronRight = (p: GlyphProps) => (
  <Svg {...p} strokeWidth={2}>
    <path d="M9 5l7 7-7 7" />
  </Svg>
);

export const CloseGlyph = (p: GlyphProps) => (
  <Svg {...p} strokeWidth={1.8}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);

export const ChatGlyph = (p: GlyphProps) => (
  <Svg {...p} strokeWidth={1.8}>
    <path d="M4 5h16v11H9l-5 4z" />
  </Svg>
);

/** 手書き: a nib. */
export const NibGlyph = (p: GlyphProps) => (
  <Svg {...p} strokeWidth={2}>
    <path d="M12 3l5 9-5 9-5-9z" />
    <path d="M12 12v9" />
  </Svg>
);

/** 花丸: a double circle, in moss. */
export const HanamaruGlyph = (p: GlyphProps) => (
  <Svg {...p} strokeWidth={2}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="4" />
  </Svg>
);

/** A saved tutor answer: a small bookmark, the same mark as "Save as note" in the tutor. */
export const BookmarkGlyph = (p: GlyphProps) => (
  <Svg {...p} strokeWidth={1.8}>
    <path d="M6 4h12v17l-6-4-6 4z" />
  </Svg>
);

/** A tutor note in the margin or the gutter: the bookmark in indigo, dashed when orphaned. */
export function TutorDot({ orphan = false }: { orphan?: boolean }) {
  return <BookmarkGlyph size={13} className={`shrink-0 text-ai-ink ${orphan ? "opacity-60" : ""}`} />;
}

/** His own note (a filled indigo dot), question (an indigo speech mark) or either one orphaned (a dashed ring). */
export function SelfDot({ kind, orphan = false }: { kind: "note" | "question"; orphan?: boolean }) {
  if (orphan) return <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-full border-[1.5px] border-dashed border-ai-ink" />;
  if (kind === "question") return <ChatGlyph size={13} className="shrink-0 text-ai-ink" />;
  return <span aria-hidden="true" className="inline-block size-2 shrink-0 rounded-full bg-ai-ink" />;
}

/** A correction's margin glyph: solid for an error, a ring for unnatural, faded once settled. */
export function MarkDot({ kind, settled = false }: { kind: "error" | "unnatural" | "praise" | "dismissed"; settled?: boolean }) {
  if (kind === "praise") return <HanamaruGlyph size={14} className={`shrink-0 text-moss ${settled ? "opacity-50" : ""}`} />;
  const base = "inline-block size-2 shrink-0 rounded-full";
  if (kind === "dismissed") return <span aria-hidden="true" className={`${base} border-[1.5px] border-ink-soft/60`} />;
  return (
    <span
      aria-hidden="true"
      className={`${base} ${kind === "error" ? "bg-shu-mark" : "border-[1.5px] border-shu-mark"} ${settled ? "opacity-45" : ""}`}
    />
  );
}
