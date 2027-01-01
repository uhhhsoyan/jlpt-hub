import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { getEntryPage, type JournalEntryPage } from "@/lib/journal";
import { todayEntryDate } from "@/lib/journal-core";
import { errChain, firstLine } from "@/app/workshop/db-error";
import { DbNotice } from "../../_page/db-notice";
import { EntryView } from "../../_page/entry-view";

export const dynamic = "force-dynamic";
// The transcribe, review and recheck actions run from this page and take up to a minute or two.
export const maxDuration = 300;

export const metadata: Metadata = { title: "Journal entry · JLPT Hub" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One entry's page, in the same frame as today's (the rail highlights it). */
export default async function JournalEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession(`/journal/${id}`);
  if (!UUID.test(id)) notFound();
  let page: JournalEntryPage | null;
  try {
    page = await getEntryPage(id);
  } catch (e) {
    return <DbNotice detail={firstLine(errChain(e))} raw={errChain(e)} />;
  }
  if (!page) notFound();
  return <EntryView page={page} today={todayEntryDate()} />;
}
