import type { Metadata } from "next";
import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { categoryLabel } from "@/lib/journal-core";
import { getJournalReport, type JournalReport } from "@/lib/journal-report";
import { clampWindowDays, type ItemCount } from "@/lib/journal-report-core";
import { dayParts } from "@/lib/study-feed";
import { errChain, firstLine } from "@/app/workshop/db-error";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Journal report · JLPT Hub" };

const WINDOWS = [30, 90, 365] as const;

type DbState = { status: "ok"; report: JournalReport } | { status: "error"; detail: string };

async function load(windowDays: number): Promise<DbState> {
  try {
    return { status: "ok", report: await getJournalReport({ windowDays }) };
  } catch (e) {
    const s = errChain(e);
    if (/DATABASE_URL/i.test(s)) return { status: "error", detail: "Add DATABASE_URL to .env.local (see SETUP.md)." };
    if (/relation .* does not exist|42P01|undefined_table/i.test(s)) {
      return { status: "error", detail: "The journal tables don't exist yet — run `npm run db:push`." };
    }
    return { status: "error", detail: firstLine(s) };
  }
}

const pct = (r: number | null) => (r === null ? "—" : `${Math.round(r * 100)}%`);
const num = (n: number | null) => (n === null ? "—" : n.toFixed(1));

export default async function JournalReportPage({ searchParams }: { searchParams: Promise<{ days?: string | string[] }> }) {
  const { days } = await searchParams;
  const windowDays = clampWindowDays(Array.isArray(days) ? days[0] : days);
  await requireSession(`/journal/report?days=${windowDays}`);
  const db = await load(windowDays);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-5 py-8 font-sans">
      <header className="flex flex-col gap-2">
        <Link href="/journal" className="self-start text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
          ← Journal
        </Link>
        <h1 className="text-xl font-bold tracking-tight">Journal report</h1>
        <nav aria-label="Window" className="flex gap-2 text-sm">
          {WINDOWS.map((w) => (
            <Link
              key={w}
              href={`/journal/report?days=${w}`}
              aria-current={w === windowDays ? "page" : undefined}
              className={
                w === windowDays
                  ? "rounded-full bg-indigo-600 px-3 py-1 font-semibold text-white"
                  : "rounded-full border border-neutral-300 px-3 py-1 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
              }
            >
              {w} days
            </Link>
          ))}
        </nav>
      </header>

      {db.status === "error" ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">Couldn&apos;t read the database: {db.detail}</p>
      ) : (
        <Report report={db.report} />
      )}
    </div>
  );
}

function Report({ report }: { report: JournalReport }) {
  const t = report.totals;
  if (t.entries === 0) return <Empty>No reviewed entries in the last {report.windowDays} days.</Empty>;
  return (
    <>
      <p className="text-xs text-neutral-500">
        {report.from} to {report.to}. Dismissed corrections are left out of every number.
      </p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile label="Entries" value={String(t.entries)} sub={`${t.closed} closed`} />
        <Tile label="Corrections" value={String(t.corrections)} sub={`${t.errors} errors · ${t.unnatural} unnatural`} />
        <Tile label="Per 100 chars" value={num(t.errorsPer100)} sub={`${t.characters} characters`} />
        <Tile label="Self-fix rate" value={pct(t.selfFixRate)} sub={`${t.selfFixed}/${t.selfFixed + t.revealed} settled`} />
      </dl>

      <Section title="Misses by category" empty={report.missesByCategory.length === 0 ? "No corrections in this window." : null}>
        <Table head={["Category", "Corrections", "Errors", "Self-fixed"]}>
          {report.missesByCategory.map((c) => (
            <tr key={c.category}>
              <Td>{categoryLabel(c.category)}</Td>
              <Td num>{c.n}</Td>
              <Td num>{c.errors}</Td>
              <Td num>{c.selfFixed}</Td>
            </tr>
          ))}
        </Table>
      </Section>

      <Section title="Missed items" empty={report.missesByItem.length === 0 ? "No tagged corrections in this window." : null}>
        <ItemTable rows={report.missesByItem} />
      </Section>

      <Section title="Used well" empty={report.usedWellByItem.length === 0 ? "No tagged used-well notes in this window." : null}>
        <ItemTable rows={report.usedWellByItem} />
      </Section>

      <Section title="Corrections per 100 characters" empty={null}>
        <Table head={["Entry", "Characters", "Corrections", "Per 100"]}>
          {[...report.errorRate].reverse().map((e) => {
            const { weekday, date } = dayParts(e.entryDate);
            return (
              <tr key={e.id}>
                <Td>
                  <Link href={`/journal/${e.id}`} className="text-indigo-600 hover:underline dark:text-indigo-400">
                    {weekday.slice(0, 3)} {date}
                  </Link>
                </Td>
                <Td num>{e.characters}</Td>
                <Td num>{e.corrections}</Td>
                <Td num>{num(e.per100)}</Td>
              </tr>
            );
          })}
        </Table>
      </Section>

      <Section title="Entries per week" empty={null}>
        <Table head={["Week of", "Entries"]}>
          {[...report.entriesPerWeek].reverse().map((w) => (
            <tr key={w.weekStart}>
              <Td>{w.weekStart}</Td>
              <Td num>{w.entries}</Td>
            </tr>
          ))}
        </Table>
      </Section>
    </>
  );
}

function ItemTable({ rows }: { rows: ItemCount[] }) {
  return (
    <Table head={["Item", "Times", "Entries"]}>
      {rows.map((r) => (
        <tr key={r.itemId ?? `${r.kind}:${r.text}`}>
          <Td>
            <span lang="ja" className="text-[15px]">
              {r.text}
            </span>
            {r.reading && r.reading !== r.text && <span className="ml-1.5 text-xs text-neutral-500">{r.reading}</span>}
            <span className="ml-1.5 text-xs text-neutral-400">
              {r.kind}
              {r.itemId ? "" : ", not in library"}
            </span>
          </Td>
          <Td num>{r.n}</Td>
          <Td num>{r.entries}</Td>
        </tr>
      ))}
    </Table>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl bg-neutral-100 px-3 py-2 dark:bg-neutral-900">
      <dt className="text-[11px] uppercase tracking-wide text-neutral-500">{label}</dt>
      <dd className="text-lg font-bold tabular-nums">{value}</dd>
      <dd className="text-xs text-neutral-500">{sub}</dd>
    </div>
  );
}

function Section({ title, empty, children }: { title: string; empty: string | null; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">{title}</h2>
      {empty ? <p className="text-sm text-neutral-500">{empty}</p> : children}
    </section>
  );
}

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-neutral-200 dark:border-neutral-800">
      <table className="w-full text-sm">
        <thead className="bg-neutral-50 text-left text-xs text-neutral-500 dark:bg-neutral-900">
          <tr>
            {head.map((h, i) => (
              <th key={h} scope="col" className={`px-3 py-2 font-medium ${i > 0 ? "text-right" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">{children}</tbody>
      </table>
    </div>
  );
}

function Td({ children, num = false }: { children: React.ReactNode; num?: boolean }) {
  return <td className={`px-3 py-2 ${num ? "text-right tabular-nums" : ""}`}>{children}</td>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-neutral-300 px-4 py-6 text-center text-sm text-neutral-500 dark:border-neutral-700">{children}</p>
  );
}
