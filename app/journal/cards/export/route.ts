import { listOutputCards, outputCardsExportFilename, toOutputCardTsv, type OutputCardFilter } from "@/lib/output-cards";
import { isOutputCardStatus } from "@/lib/types";
import { requireRouteSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** GET /journal/cards/export?status=queued|carded|skipped|all → an Anki-importable TSV of those cards. */
export async function GET(req: Request): Promise<Response> {
  const unauthorized = await requireRouteSession();
  if (unauthorized) return unauthorized;
  const raw = new URL(req.url).searchParams.get("status") ?? "queued";
  const status: OutputCardFilter = raw === "all" || isOutputCardStatus(raw) ? (raw as OutputCardFilter) : "queued";
  let rows;
  try {
    rows = await listOutputCards({ status, limit: 500 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return new Response(`Output cards unavailable: ${msg}\n`, {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return new Response(toOutputCardTsv(rows), {
    status: 200,
    headers: {
      "content-type": "text/tab-separated-values; charset=utf-8",
      "content-disposition": `attachment; filename="${outputCardsExportFilename(status)}"`,
      "cache-control": "no-store",
    },
  });
}
