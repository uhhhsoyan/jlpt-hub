"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { CalendarMonth, RailEntry, RailPage } from "@/lib/journal";
import { jaMonthLabel, japaneseWeekday, mergeMonthGroups, type MonthGroup } from "@/lib/journal-core";
import { listEntriesForRail } from "../actions";
import { NibGlyph, PenGlyph, SearchGlyph } from "./glyphs";
import { MiniCalendar } from "./mini-calendar";

interface RailProps {
  initial: RailPage;
  calendar: CalendarMonth;
  /** The learner's today (YYYY-MM-DD): /journal shows today's newest entry, so the rail highlights it there. */
  today: string;
  /** `rail`: the desktop left column. `page`: /journal/archive on the phone, at the prototype's larger sizes. */
  variant: "rail" | "page";
}

/**
 * The archive (docs/plans/11-journal-v2.md, "The archive"): today button, search, mini
 * calendar, then every entry newest first in month groups. More pages load as the end of the
 * list scrolls into view; search (original and natural text) replaces the list.
 */
export function Rail({ initial, calendar, today, variant }: RailProps) {
  const pathname = usePathname();
  const [groups, setGroups] = useState<MonthGroup<RailEntry>[]>(initial.groups);
  const [cursor, setCursor] = useState<string | null>(initial.nextCursor);
  const [q, setQ] = useState("");
  const [searchOpen, setSearchOpen] = useState(variant === "rail");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const sentinel = useRef<HTMLButtonElement>(null);
  const page = variant === "page";

  // A fresh server render (router.refresh after a review) brings new counts: take them when not searching.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial && !q) {
    setSeen(initial);
    setGroups(initial.groups);
    setCursor(initial.nextCursor);
  }

  // Search, debounced; each answer only lands if it is the latest request.
  useEffect(() => {
    if (!q.trim()) return;
    const n = ++request.current;
    const t = setTimeout(async () => {
      setLoading(true);
      const r = await listEntriesForRail({ q });
      if (n !== request.current) return;
      setLoading(false);
      if (r.ok) {
        setGroups(r.groups);
        setCursor(r.nextCursor);
        setError(null);
      } else setError(r.error);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  function onQuery(value: string) {
    setQ(value);
    if (!value.trim()) {
      request.current += 1;
      setGroups(initial.groups);
      setCursor(initial.nextCursor);
      setError(null);
    }
  }

  async function loadMore() {
    if (!cursor || loading) return;
    const n = ++request.current;
    setLoading(true);
    const r = await listEntriesForRail({ cursor, q: q.trim() || null });
    if (n !== request.current) return;
    setLoading(false);
    if (r.ok) {
      setGroups((g) => mergeMonthGroups(g, r.groups));
      setCursor(r.nextCursor);
    } else setError(r.error);
  }

  // Infinite scroll: the "load more" button loads itself when it comes into view.
  const loadMoreRef = useRef(loadMore);
  useEffect(() => {
    loadMoreRef.current = loadMore;
  });
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !cursor) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && loadMoreRef.current(), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [cursor]);

  const activeId = pathname.startsWith("/journal/") ? pathname.slice("/journal/".length) : null;
  const todayId = pathname === "/journal" ? groups[0]?.entries.find((e) => e.entryDate === today)?.id : undefined;
  const current = activeId ?? todayId ?? null;
  const empty = groups.length === 0;

  return (
    <div className={`flex min-h-full flex-col ${page ? "px-5 pt-[18px] pb-8" : "pt-[18px] pb-6"}`}>
      <div className={`flex items-center justify-between ${page ? "" : "px-[18px]"}`}>
        <h1 className={`j-mincho font-medium tracking-[.06em] text-ink ${page ? "text-[22px]" : "text-[18px]"}`}>日記</h1>
        <div className="flex items-center gap-1">
          {page && (
            <button
              type="button"
              onClick={() => setSearchOpen((o) => !o)}
              aria-label="Search entries"
              aria-expanded={searchOpen}
              className="flex size-11 items-center justify-center rounded-full text-ink hover:bg-paper-2"
            >
              <SearchGlyph size={20} />
            </button>
          )}
          <Link
            href="/journal"
            aria-label="Today's page"
            title="Today's page"
            className={`flex items-center justify-center rounded-full bg-ink text-paper transition-opacity hover:opacity-90 ${page ? "size-11" : "size-9"}`}
          >
            <PenGlyph size={page ? 18 : 16} />
          </Link>
        </div>
      </div>

      {searchOpen && (
        <label className={`mt-3 flex h-9 items-center gap-2 rounded-full border border-ink/15 bg-paper px-2.5 text-ink-soft ${page ? "" : "mx-[18px]"}`}>
          <SearchGlyph size={14} />
          <span className="sr-only">Search your entries</span>
          <input
            type="search"
            value={q}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="検索"
            lang="ja"
            autoFocus={page}
            className="min-w-0 flex-1 border-0 bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-soft/70"
          />
        </label>
      )}

      <div className={`mt-3 ${page ? "" : "px-[18px]"}`}>
        <MiniCalendar initial={calendar} today={today} large={page} />
        {page && <div className="j-hairline mt-3.5 opacity-25" />}
      </div>

      <nav aria-label="Entries" className={`flex flex-col ${page ? "mt-1.5" : "mt-3.5"}`}>
        {error && <p className={`py-2 text-[12px] text-shu ${page ? "" : "px-[18px]"}`}>{error}</p>}
        {empty && !loading && (
          <p className={`py-6 text-[13px] text-ink-soft ${page ? "" : "px-[18px]"}`}>
            {q.trim() ? (
              <>
                <span lang="ja">見つかりません。</span> No entry has that.
              </>
            ) : (
              <>
                <span lang="ja">まだ何もありません。</span> Today&apos;s page is the first.
              </>
            )}
          </p>
        )}
        {groups.map((g, gi) => (
          <section key={g.key} aria-label={jaMonthLabel(g.key)}>
            {(gi > 0 || page) && (
              <h2 className={`pt-3.5 pb-1 text-[10px] tracking-[.12em] text-ink-soft uppercase ${page ? "text-[11px]" : "px-[18px]"}`}>
                {jaMonthLabel(g.key, page)}
              </h2>
            )}
            <ul>
              {g.entries.map((e) => (
                <li key={e.id}>
                  <RailRow entry={e} active={e.id === current} page={page} />
                </li>
              ))}
            </ul>
          </section>
        ))}
        {cursor && (
          <button
            ref={sentinel}
            type="button"
            onClick={loadMore}
            disabled={loading}
            className={`mt-2 self-start py-2 text-[12px] text-ink-soft hover:text-ink ${page ? "" : "mx-[18px]"}`}
          >
            {loading ? "…" : "もっと見る · Load more"}
          </button>
        )}
      </nav>
    </div>
  );
}

function RailRow({ entry: e, active, page }: { entry: RailEntry; active: boolean; page: boolean }) {
  const m = e.marks;
  const pieces: React.ReactNode[] = [];
  if (m.shu > 0) pieces.push(<span className="text-shu-small">朱 {m.shu}</span>);
  if (m.hanamaru > 0) pieces.push(<span className="text-moss">花丸 {m.hanamaru}</span>);
  if (m.fixed > 0) pieces.push(<span>直せた {m.fixed}</span>);
  if (m.clean) pieces.push(<span>間違いなし</span>);
  if (e.medium === "handwritten")
    pieces.push(
      <span className="inline-flex items-center gap-0.5">
        <NibGlyph size={page ? 11 : 10} /> 手書き
      </span>,
    );
  if (!m.reviewed) pieces.push(<span>{e.status === "transcript_review" ? "読み取り確認" : "下書き"}</span>);
  const line = e.firstLine || (e.medium === "handwritten" ? "（写真）" : "（まだ白紙）");
  const day = Number(e.entryDate.slice(8));

  if (page) {
    return (
      <Link href={`/journal/${e.id}`} aria-current={active ? "page" : undefined} className="flex gap-3.5 border-b border-ink/12 py-3.5 hover:bg-paper-2/60">
        <div className="w-11 shrink-0 text-center">
          <div className="j-klee text-[22px] leading-none text-ink">{day}</div>
          <div className="mt-1 text-[10px] text-ink-soft">{japaneseWeekday(e.entryDate, "short")}</div>
        </div>
        <div className="min-w-0 flex-1">
          <p lang="ja" className="j-klee truncate text-[15px] leading-[1.6] text-ink">
            {line}
          </p>
          <p className="mt-1 flex flex-wrap gap-x-2.5 text-[11px] text-ink-soft">
            {pieces.map((p, i) => (
              <span key={i}>{p}</span>
            ))}
          </p>
        </div>
      </Link>
    );
  }
  return (
    <Link
      href={`/journal/${e.id}`}
      aria-current={active ? "page" : undefined}
      className={`flex gap-2.5 border-l-[3px] px-[18px] py-2.5 transition-colors ${active ? "border-shu bg-paper" : "border-transparent hover:bg-paper/50"}`}
    >
      <span className="j-klee w-[26px] shrink-0 text-[18px] leading-tight text-ink" title={japaneseWeekday(e.entryDate)}>
        {day}
      </span>
      <span className="min-w-0">
        <span lang="ja" className="j-klee block truncate text-[13px] text-ink">
          {line}
        </span>
        <span className="mt-0.5 block text-[10px] text-ink-soft">
          {pieces.map((p, i) => (
            <span key={i}>
              {i > 0 && " · "}
              {p}
            </span>
          ))}
        </span>
      </span>
    </Link>
  );
}
