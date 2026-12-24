import type { FeedFilter } from "@/lib/study-feed";

export interface FeedQuery {
  /** Newest day of the window; null = today. */
  to: string | null;
  filter: FeedFilter;
}

/** The home feed URL for a window and filter set; defaults are left out so "/" stays "/". */
export function feedHref({ to, filter }: FeedQuery): string {
  const p = new URLSearchParams();
  if (to) p.set("to", to);
  if (filter.source) p.set("source", filter.source);
  if (filter.mode !== "all") p.set("mode", filter.mode);
  if (filter.missesOnly) p.set("misses", "1");
  const s = p.toString();
  return s ? `/?${s}` : "/";
}
