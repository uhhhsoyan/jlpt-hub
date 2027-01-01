import type { Metadata } from "next";
import { requireSession } from "@/lib/auth";
import { findEntryForDay, getEntryPage, type JournalEntryPage } from "@/lib/journal";
import { todayEntryDate } from "@/lib/journal-core";
import { errChain, firstLine } from "@/app/workshop/db-error";
import { EntryView } from "../_page/entry-view";
import { DbNotice } from "../_page/db-notice";

export const dynamic = "force-dynamic";
// The review, recheck and transcription actions run from this page and take up to a minute or two.
export const maxDuration = 300;

export const metadata: Metadata = { title: "Journal · JLPT Hub" };

/**
 * /journal opens on today (docs/plans/11-journal-v2.md, "The page"): today's newest entry in
 * whatever mode it is in, or a blank dated page whose row is made on the first keystroke.
 */
export default async function JournalTodayPage() {
  await requireSession("/journal");
  const today = todayEntryDate();
  let page: JournalEntryPage | null = null;
  try {
    const entry = await findEntryForDay(today);
    page = entry ? await getEntryPage(entry.id) : null;
  } catch (e) {
    return <DbNotice detail={firstLine(errChain(e))} raw={errChain(e)} />;
  }
  return <EntryView page={page} today={today} />;
}
