import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { getEntry, type JournalEntryWithCorrections } from "@/lib/journal";
import { categoryLabel, countCorrections, isQueueable, segmentText, toHint } from "@/lib/journal-core";
import { dayParts } from "@/lib/study-feed";
import type { QuestionTag } from "@/lib/types";
import { errChain, firstLine } from "@/app/workshop/db-error";
import { ComposeForm } from "../compose-form";
import { JournalStatusBadge } from "../ui";
import { DeleteEntry } from "./delete-entry";
import { HintsView, type HintItem } from "./hints-view";
import { RevealedView, type RevealedCorrection } from "./revealed-view";

export const dynamic = "force-dynamic";
// The review and recheck actions run from this page and take up to a minute or two (effort "high").
export const maxDuration = 300;

export const metadata: Metadata = { title: "Journal entry · JLPT Hub" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DbState = { status: "ok"; found: JournalEntryWithCorrections } | { status: "not_found" } | { status: "error"; detail: string };

async function load(id: string): Promise<DbState> {
  if (!UUID.test(id)) return { status: "not_found" };
  try {
    const found = await getEntry(id);
    return found ? { status: "ok", found } : { status: "not_found" };
  } catch (e) {
    const s = errChain(e);
    if (/relation .* does not exist|42P01|undefined_table/i.test(s)) {
      return { status: "error", detail: "The journal tables don't exist yet — run `npm run db:push`." };
    }
    return { status: "error", detail: firstLine(s) };
  }
}

const chips = (tags: QuestionTag[]) => tags.map((t) => ({ text: t.text, linked: !!t.itemId }));

export default async function JournalEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession(`/journal/${id}`);
  const db = await load(id);
  if (db.status === "not_found") notFound();
  if (db.status === "error") {
    return (
      <Shell>
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">Couldn&apos;t read the entry: {db.detail}</p>
      </Shell>
    );
  }

  const { entry, corrections } = db.found;
  const { weekday, date } = dayParts(entry.entryDate);

  let body: React.ReactNode;
  if (entry.status === "draft") {
    body = <ComposeForm entryId={entry.id} initialText={entry.originalText} initialIntent={entry.intent ?? ""} />;
  } else if (entry.status === "hints") {
    // Hints only: the client gets quote, offsets, severity, category and hint, never a fix or an explanation.
    const hints = corrections.map(toHint);
    const items: HintItem[] = hints.map((h) => ({ id: h.id, quote: h.quote, severity: h.severity, categoryLabel: categoryLabel(h.category), hint: h.hint }));
    body = (
      <HintsView
        id={entry.id}
        segments={segmentText(entry.originalText, hints).map((s) => ({ text: s.text, ids: s.ids, severity: s.severity }))}
        hints={items}
        revisionStart={entry.revisedText ?? entry.originalText}
        intent={entry.intent}
        dropped={entry.droppedCorrections}
      />
    );
  } else if (entry.status === "revealed" || entry.status === "closed") {
    const shown = corrections.filter((c) => c.outcome !== "dismissed");
    const counts = countCorrections(corrections);
    const list: RevealedCorrection[] = corrections.map((c) => ({
      id: c.id,
      position: c.position,
      quote: c.quote,
      fix: c.fix,
      fixReading: c.fixReading,
      severity: c.severity,
      categoryLabel: categoryLabel(c.category),
      hint: c.hint,
      explanation: c.explanation,
      tags: chips(c.tags),
      outcome: c.outcome,
      queueable: isQueueable(c),
    }));
    body = (
      <RevealedView
        id={entry.id}
        readOnly={entry.status === "closed"}
        segments={segmentText(entry.originalText, shown).map((s) => ({ text: s.text, ids: s.ids, severity: s.severity }))}
        corrections={list}
        counts={{ total: counts.total, selfFixed: counts.selfFixed, revealed: counts.revealed, dismissed: counts.dismissed }}
        dropped={entry.droppedCorrections}
        intent={entry.intent}
        revisedText={entry.revisedText}
        revisionNotes={entry.revisionNotes}
        natural={entry.naturalText ? { text: entry.naturalText, reading: entry.naturalReading, gloss: entry.gloss, notes: entry.naturalNotes } : null}
        usedWell={entry.usedWell.map((u) => ({ quote: u.quote, note: u.note, tags: chips(u.tags) }))}
      />
    );
  } else {
    body = <p className="text-sm text-neutral-500">Handwritten entries (transcription review) arrive in a later phase.</p>;
  }

  return (
    <Shell>
      <header className="flex flex-col gap-2">
        <Link href="/journal" className="self-start text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
          ← Journal
        </Link>
        <div className="flex items-start justify-between gap-3">
          <h1 className="flex flex-wrap items-baseline gap-x-2 text-xl font-bold tracking-tight">
            <span>{weekday}</span>
            <span className="font-semibold text-neutral-500 dark:text-neutral-400">{date}</span>
          </h1>
          <JournalStatusBadge status={entry.status} />
        </div>
        {entry.status === "closed" && entry.closedAt && (
          <p className="text-xs text-neutral-400">Closed {entry.closedAt.toISOString().slice(0, 10)}.</p>
        )}
      </header>
      {body}
      <div className="border-t border-neutral-200 pt-4 dark:border-neutral-800">
        <DeleteEntry id={entry.id} />
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-5 py-8 font-sans">{children}</div>;
}
