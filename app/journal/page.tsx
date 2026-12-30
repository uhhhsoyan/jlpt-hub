import type { Metadata } from "next";
import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { listJournal, type JournalListEntry } from "@/lib/journal";
import { groupByMonth, type JournalStats } from "@/lib/journal-core";
import { countOutputCards } from "@/lib/output-cards";
import { dayParts } from "@/lib/study-feed";
import { errChain, firstLine } from "@/app/workshop/db-error";
import { JournalStatusBadge, PRIMARY_BUTTON } from "./ui";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Journal · JLPT Hub" };

type DbState =
  | { status: "ok"; entries: JournalListEntry[]; stats: JournalStats }
  | { status: "missing_url" }
  | { status: "missing_table" }
  | { status: "error"; detail: string };

async function load(): Promise<DbState> {
  try {
    const { entries, stats } = await listJournal();
    return { status: "ok", entries, stats };
  } catch (e) {
    const s = errChain(e);
    if (/DATABASE_URL/i.test(s)) return { status: "missing_url" };
    if (/relation .* does not exist|does not exist|42P01|undefined_table/i.test(s)) return { status: "missing_table" };
    return { status: "error", detail: firstLine(s) };
  }
}

function countsLine(e: JournalListEntry): string {
  if (e.status === "draft") return "not reviewed yet";
  const c = e.counts;
  if (c.total === 0) return "no corrections";
  const parts = [`${c.errors} error${c.errors === 1 ? "" : "s"}`];
  if (c.unnatural > 0) parts.push(`${c.unnatural} unnatural`);
  if (e.status !== "hints") parts.push(`${c.selfFixed} self-fixed`);
  return parts.join(" · ");
}

/** Queued output cards for the header link; null (link hidden) when the table is missing or unreadable. */
async function queuedCards(): Promise<number | null> {
  try {
    return (await countOutputCards()).queued;
  } catch {
    return null;
  }
}

export default async function JournalPage() {
  await requireSession("/journal");
  const [db, cardsQueued] = await Promise.all([load(), queuedCards()]);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-5 py-8 font-sans">
      <header className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-xl font-bold tracking-tight">Journal</h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              Write a few lines, find your own mistakes from hints, then see the fixes. <span className="text-neutral-400">日記。</span>
            </p>
            {cardsQueued !== null && (
              <Link href="/journal/cards" className="self-start text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                Cards ({cardsQueued} queued)
              </Link>
            )}
          </div>
          <Link href="/journal/new" className={`${PRIMARY_BUTTON} shrink-0`}>
            New entry
          </Link>
        </div>
        {db.status === "ok" && <StatsStrip stats={db.stats} />}
        <Link href="/journal/report" className="self-end text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
          Report →
        </Link>
      </header>

      {db.status === "missing_url" ? (
        <Notice>
          Add <code>DATABASE_URL</code> to <code>.env.local</code> and run <code>npm run db:push</code> (see SETUP.md).
        </Notice>
      ) : db.status === "missing_table" ? (
        <Notice>
          Database connected, but the journal tables don&apos;t exist yet. Run <code>npm run db:push</code>, then reload.
        </Notice>
      ) : db.status === "error" ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">Couldn&apos;t read the database: {db.detail}</p>
      ) : db.entries.length === 0 ? (
        <Notice>No entries yet. Write a few sentences about your day.</Notice>
      ) : (
        groupByMonth(db.entries).map((group) => (
          <section key={group.key} aria-labelledby={`month-${group.key}`} className="flex flex-col gap-2">
            <h2 id={`month-${group.key}`} className="text-sm font-semibold uppercase tracking-wide text-neutral-400">
              {group.label}
            </h2>
            <ul className="flex flex-col gap-2">
              {group.entries.map((e) => {
                const { weekday, date } = dayParts(e.entryDate);
                return (
                  <li key={e.id}>
                    <Link
                      href={`/journal/${e.id}`}
                      className="flex flex-col gap-1 rounded-xl border border-neutral-200 bg-white px-4 py-3 transition hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:bg-neutral-800/60"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                          {weekday.slice(0, 3)} {date}
                          <span className="font-normal text-neutral-400"> · {e.medium === "typed" ? "typed" : "handwritten"}</span>
                        </span>
                        <JournalStatusBadge status={e.status} />
                      </div>
                      <p lang="ja" className="truncate text-[16px] leading-snug text-neutral-900 dark:text-neutral-50">
                        {e.firstLine || (e.medium === "handwritten" ? "(photo, not read yet)" : "(empty)")}
                      </p>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400">{countsLine(e)}</p>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function StatsStrip({ stats }: { stats: JournalStats }) {
  return (
    <dl className="grid grid-cols-2 gap-2">
      <div className="rounded-xl bg-neutral-100 px-3 py-2 dark:bg-neutral-900">
        <dt className="text-[11px] uppercase tracking-wide text-neutral-500">This week</dt>
        <dd className="text-lg font-bold tabular-nums">
          {stats.thisWeek} <span className="text-sm font-normal text-neutral-500">entr{stats.thisWeek === 1 ? "y" : "ies"}</span>
        </dd>
      </div>
      <div className="rounded-xl bg-neutral-100 px-3 py-2 dark:bg-neutral-900">
        <dt className="text-[11px] uppercase tracking-wide text-neutral-500">Self-fix rate</dt>
        <dd className="text-lg font-bold tabular-nums">
          {stats.selfFixRate === null ? (
            <span className="text-sm font-normal text-neutral-400">none settled yet</span>
          ) : (
            <>
              {Math.round(stats.selfFixRate * 100)}%{" "}
              <span className="text-sm font-normal text-neutral-500">
                {stats.selfFixed}/{stats.settled}
              </span>
            </>
          )}
        </dd>
      </div>
    </dl>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-neutral-300 px-4 py-6 text-center text-sm text-neutral-500 dark:border-neutral-700">{children}</p>
  );
}
