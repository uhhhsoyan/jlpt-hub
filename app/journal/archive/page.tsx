import type { Metadata } from "next";
import { requireSession } from "@/lib/auth";
import { listRail, monthCalendar } from "@/lib/journal";
import { monthKey, todayEntryDate } from "@/lib/journal-core";
import { errChain, firstLine } from "@/app/workshop/db-error";
import { DbNotice } from "../_page/db-notice";
import { Rail } from "../_page/rail";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Journal archive · JLPT Hub" };

/** The archive as a page (the phone's way in; the desktop has it as the rail): calendar, search, every entry. */
export default async function JournalArchivePage() {
  await requireSession("/journal/archive");
  const today = todayEntryDate();
  let data: { page: Awaited<ReturnType<typeof listRail>>; calendar: Awaited<ReturnType<typeof monthCalendar>> } | { error: string };
  try {
    const [page, calendar] = await Promise.all([listRail(), monthCalendar(monthKey(today))]);
    data = { page, calendar };
  } catch (e) {
    data = { error: errChain(e) };
  }
  return (
    <div className="j-paper min-h-[calc(100dvh-var(--app-topbar-h))]">
      {"error" in data ? (
        <DbNotice detail={firstLine(data.error)} raw={data.error} />
      ) : (
        <div className="mx-auto w-full max-w-[560px]">
          <Rail variant="page" initial={data.page} calendar={data.calendar} today={today} />
        </div>
      )}
    </div>
  );
}
