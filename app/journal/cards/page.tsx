import type { Metadata } from "next";
import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { countOutputCards, listOutputCards, type OutputCardCounts, type OutputCardFilter, type OutputCardListRow } from "@/lib/output-cards";
import { isOutputCardStatus, OUTPUT_CARD_STATUS_LABEL, OUTPUT_CARD_STATUSES } from "@/lib/types";
import { errChain, firstLine } from "@/app/workshop/db-error";
import { markAllQueuedCardsCarded } from "./actions";
import { CardsList, type CardView } from "./cards-list";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Output cards · JLPT Hub" };

type DbState =
  | { status: "ok"; rows: OutputCardListRow[]; counts: OutputCardCounts }
  | { status: "missing_url" }
  | { status: "missing_table" }
  | { status: "error"; detail: string };

async function load(filter: OutputCardFilter): Promise<DbState> {
  try {
    const [rows, counts] = await Promise.all([listOutputCards({ status: filter, limit: 500 }), countOutputCards()]);
    return { status: "ok", rows, counts };
  } catch (e) {
    const s = errChain(e);
    if (/DATABASE_URL/i.test(s)) return { status: "missing_url" };
    if (/relation .* does not exist|does not exist|42P01|undefined_table/i.test(s)) return { status: "missing_table" };
    return { status: "error", detail: firstLine(s) };
  }
}

const view = (r: OutputCardListRow): CardView => ({
  id: r.id,
  status: r.status,
  promptEn: r.promptEn,
  hint: r.hint,
  japanese: r.japanese,
  reading: r.reading,
  entryId: r.entryId,
  entryDate: r.entryDate,
  created: r.createdAt.toISOString().slice(0, 10),
});

export default async function OutputCardsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireSession("/journal/cards");
  const { status: raw } = await searchParams;
  const filter: OutputCardFilter = raw === "all" || (raw && isOutputCardStatus(raw)) ? (raw as OutputCardFilter) : "queued";
  const db = await load(filter);
  const total = db.status === "ok" ? Object.values(db.counts).reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 py-8 font-sans">
      <header className="flex flex-col gap-2">
        <Link href="/journal" className="self-start text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
          ← Journal
        </Link>
        <h1 className="text-xl font-bold tracking-tight">Output cards</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          Sentences to say from English: the prompt and hint on the front, the Japanese on the back. Export to Anki, then mark them
          carded. <span className="text-neutral-400">作文カード。</span>
        </p>
      </header>

      {db.status === "missing_url" ? (
        <Notice>
          Add <code>DATABASE_URL</code> to <code>.env.local</code>, then run <code>npm run db:push</code>.
        </Notice>
      ) : db.status === "missing_table" ? (
        <Notice>
          Database connected, but the <code>output_cards</code> table doesn&apos;t exist yet. Run <code>npm run db:push</code>.
        </Notice>
      ) : db.status === "error" ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          Couldn&apos;t read the database: {db.detail}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <nav className="flex flex-wrap gap-1 text-sm">
              {[...OUTPUT_CARD_STATUSES, "all" as const].map((s) => {
                const active = s === filter;
                const n = s === "all" ? total : db.counts[s];
                return (
                  <Link
                    key={s}
                    href={s === "queued" ? "/journal/cards" : `/journal/cards?status=${s}`}
                    className={`rounded-lg px-3 py-1.5 font-semibold transition ${
                      active
                        ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                        : "text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200"
                    }`}
                  >
                    {s === "all" ? "All" : OUTPUT_CARD_STATUS_LABEL[s]} <span className="font-normal opacity-60">{n}</span>
                  </Link>
                );
              })}
            </nav>
            {filter === "queued" && db.counts.queued > 0 ? (
              <div className="flex items-center gap-2">
                {/* A download, not a page: a plain <a> so the browser fetches the TSV (as /queue does). */}
                {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                <a
                  href="/journal/cards/export?status=queued"
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-indigo-500"
                >
                  Export queued
                </a>
                <form action={markAllQueuedCardsCarded}>
                  <button
                    type="submit"
                    className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-semibold text-neutral-700 transition hover:border-neutral-500 dark:border-neutral-700 dark:text-neutral-200"
                  >
                    Mark all carded
                  </button>
                </form>
              </div>
            ) : null}
          </div>

          {db.rows.length === 0 ? (
            <Notice muted>
              No {filter === "all" ? "" : `${OUTPUT_CARD_STATUS_LABEL[filter].toLowerCase()} `}cards yet. On a revealed journal entry, use
              &ldquo;Make a card&rdquo; on a correction or on the natural version.
            </Notice>
          ) : (
            <CardsList key={filter} rows={db.rows.map(view)} showStatus={filter === "all"} />
          )}
        </>
      )}
    </div>
  );
}

function Notice({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <p
      className={`rounded-xl border border-dashed border-neutral-300 px-4 py-6 text-center text-sm dark:border-neutral-700 ${
        muted ? "text-neutral-400" : "text-neutral-500"
      }`}
    >
      {children}
    </p>
  );
}
