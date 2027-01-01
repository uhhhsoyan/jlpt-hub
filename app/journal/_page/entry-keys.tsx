"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const DESKTOP = "(min-width: 48rem)";

/**
 * Desktop only: j (down the rail) and ← (back a page) go to the older entry; k and → to the
 * newer one. Keys typed into a field, or with a modifier, are left alone.
 */
export function EntryKeys({ newer, older }: { newer: string | null; older: string | null }) {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!window.matchMedia(DESKTOP).matches) return;
      const to = e.key === "j" || e.key === "ArrowLeft" ? older : e.key === "k" || e.key === "ArrowRight" ? newer : undefined;
      if (to === undefined) return;
      e.preventDefault();
      if (to) router.push(`/journal/${to}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newer, older, router]);
  return null;
}
