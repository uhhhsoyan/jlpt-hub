import { requireSession } from "@/lib/auth";
import { listRail, monthCalendar, type CalendarMonth, type RailPage } from "@/lib/journal";
import { monthKey, todayEntryDate } from "@/lib/journal-core";
import { Rail } from "../_page/rail";

/**
 * The journal's frame (docs/plans/11-journal-v2.md, "The archive"): paper ground, the rail on
 * the left when there is room for it (the frame is a container, so the app sidebar's width
 * counts), and the page. The rail lives in this layout so moving between entries keeps its
 * scroll, search and loaded pages.
 */
export default async function JournalPagesLayout({ children }: { children: React.ReactNode }) {
  await requireSession("/journal");
  const today = todayEntryDate();
  let rail: { page: RailPage; calendar: CalendarMonth } | null = null;
  try {
    const [page, calendar] = await Promise.all([listRail(), monthCalendar(monthKey(today))]);
    rail = { page, calendar };
  } catch {
    // The page shows the database error; the rail just stays away.
    rail = null;
  }
  return (
    <div className="@container/journal j-paper flex min-h-[calc(100dvh-var(--app-topbar-h))]">
      {rail && (
        <aside
          aria-label="Journal entries"
          className="sticky top-(--app-topbar-h) hidden h-[calc(100dvh-var(--app-topbar-h))] w-[280px] shrink-0 flex-col overflow-y-auto border-r border-ink/12 bg-paper-2 @min-[56rem]/journal:flex"
        >
          <Rail variant="rail" initial={rail.page} calendar={rail.calendar} today={today} />
        </aside>
      )}
      <div className="@container/page j-grid min-w-0 flex-1">{children}</div>
    </div>
  );
}
