"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Furigana } from "@/app/furigana";
import { OUTPUT_CARD_STATUS_LABEL, OUTPUT_CARD_STATUSES, type OutputCardStatus } from "@/lib/types";
import { ErrorBox, PRIMARY_BUTTON, SECONDARY_BUTTON } from "../ui";
import { deleteCard, setCardStatus, updateCard, type CardDraft } from "./actions";
import { CardFieldsEditor } from "./card-fields";

export interface CardView {
  id: string;
  status: OutputCardStatus;
  promptEn: string;
  hint: string | null;
  japanese: string;
  reading: string;
  entryId: string | null;
  entryDate: string | null;
  /** YYYY-MM-DD */
  created: string;
}

/** Moves a row offers depend on where it is; the current status is never offered (as on /queue). */
const NEXT: Record<OutputCardStatus, { status: OutputCardStatus; label: string }[]> = {
  queued: [
    { status: "carded", label: "Carded" },
    { status: "skipped", label: "Skip" },
  ],
  carded: [{ status: "queued", label: "Requeue" }],
  skipped: [{ status: "queued", label: "Requeue" }],
};

const SMALL_BUTTON =
  "rounded-md border border-neutral-300 px-2 py-1 text-xs font-semibold text-neutral-600 transition hover:border-neutral-500 hover:text-neutral-900 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-300 dark:hover:text-white";

/** The cards of one tab: furigana toggle, selection with bulk moves, and per-row moves, edit and delete. */
export function CardsList({ rows, showStatus }: { rows: CardView[]; showStatus: boolean }) {
  const router = useRouter();
  const [furigana, setFurigana] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const visible = new Set(rows.map((r) => r.id));
  const chosen = [...selected].filter((id) => visible.has(id));
  const chosenStatuses = new Set(rows.filter((r) => selected.has(r.id)).map((r) => r.status));

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function move(ids: string[], status: OutputCardStatus) {
    setError(null);
    startTransition(async () => {
      const r = await setCardStatus(ids, status);
      if (r.ok) {
        setSelected(new Set());
        router.refresh();
      } else setError(r.error);
    });
  }

  const allChosen = chosen.length === rows.length && rows.length > 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-500">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={allChosen}
            onChange={() => setSelected(allChosen ? new Set() : new Set(rows.map((r) => r.id)))}
            className="size-4"
          />
          Select all
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={furigana} onChange={(e) => setFurigana(e.target.checked)} className="size-4" />
          Furigana
        </label>
      </div>

      {chosen.length > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm dark:border-indigo-900 dark:bg-indigo-950/80">
          <span className="font-semibold text-indigo-800 dark:text-indigo-200">{chosen.length} selected</span>
          {OUTPUT_CARD_STATUSES.filter((s) => !(chosenStatuses.size === 1 && chosenStatuses.has(s))).map((s) => (
            <button key={s} type="button" onClick={() => move(chosen, s)} disabled={pending} className={SMALL_BUTTON}>
              {s === "queued" ? "Requeue" : s === "skipped" ? "Skip" : OUTPUT_CARD_STATUS_LABEL[s]}
            </button>
          ))}
          <button type="button" onClick={() => setSelected(new Set())} className="text-xs text-neutral-500 hover:underline">
            Clear
          </button>
        </div>
      )}

      {error && (
        <ErrorBox>
          <p>{error}</p>
        </ErrorBox>
      )}

      <ul className="flex flex-col divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
        {rows.map((r) => (
          <CardRow
            key={r.id}
            card={r}
            furigana={furigana}
            showStatus={showStatus}
            checked={selected.has(r.id)}
            onToggle={() => toggle(r.id)}
            onMove={(status) => move([r.id], status)}
            busy={pending}
          />
        ))}
      </ul>
    </div>
  );
}

function CardRow({
  card,
  furigana,
  showStatus,
  checked,
  onToggle,
  onMove,
  busy,
}: {
  card: CardView;
  furigana: boolean;
  showStatus: boolean;
  checked: boolean;
  onToggle: () => void;
  onMove: (status: OutputCardStatus) => void;
  busy: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"view" | "edit" | "confirm-delete">("view");
  const [draft, setDraft] = useState<CardDraft>({ japanese: card.japanese, reading: card.reading, promptEn: card.promptEn, hint: card.hint ?? "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const set = (key: keyof CardDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft((d) => ({ ...d, [key]: e.target.value }));

  function onSave() {
    setError(null);
    startTransition(async () => {
      const r = await updateCard(card.id, draft);
      if (r.ok) {
        setMode("view");
        router.refresh();
      } else setError(r.error);
    });
  }

  function onDelete() {
    setError(null);
    startTransition(async () => {
      const r = await deleteCard(card.id);
      if (r.ok) router.refresh();
      else setError(r.error);
    });
  }

  if (mode === "edit") {
    return (
      <li className="flex flex-col gap-3 px-4 py-3">
        <CardFieldsEditor draft={draft} set={set} />
        {error && (
          <ErrorBox>
            <p>{error}</p>
          </ErrorBox>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onSave} disabled={pending} className={PRIMARY_BUTTON}>
            {pending ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            onClick={() => {
              setDraft({ japanese: card.japanese, reading: card.reading, promptEn: card.promptEn, hint: card.hint ?? "" });
              setError(null);
              setMode("view");
            }}
            disabled={pending}
            className={SECONDARY_BUTTON}
          >
            Cancel
          </button>
        </div>
      </li>
    );
  }

  return (
    <li className="flex gap-3 px-4 py-3">
      <input type="checkbox" checked={checked} onChange={onToggle} aria-label="Select card" className="mt-1 size-4 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-col gap-0.5">
          <p className="text-[15px] font-semibold leading-snug text-neutral-900 dark:text-neutral-50">{card.promptEn}</p>
          {card.hint && <p className="text-xs text-neutral-500 dark:text-neutral-400">Hint: {card.hint}</p>}
        </div>
        <div className="flex flex-col gap-0.5 border-l-2 border-neutral-200 pl-3 dark:border-neutral-700">
          {furigana ? (
            <Furigana japanese={card.japanese} reading={card.reading} className="text-[17px] leading-[2.1] [overflow-wrap:anywhere]" />
          ) : (
            <>
              <p lang="ja" className="text-[17px] leading-relaxed [overflow-wrap:anywhere]">
                {card.japanese}
              </p>
              <p lang="ja" className="text-sm text-neutral-500 dark:text-neutral-400">
                {card.reading}
              </p>
            </>
          )}
        </div>
        <div className="text-xs text-neutral-400">
          {showStatus ? `${OUTPUT_CARD_STATUS_LABEL[card.status]} · ` : ""}
          made {card.created}
          {card.entryId && card.entryDate ? (
            <>
              {" · "}
              <Link href={`/journal/${card.entryId}`} className="hover:underline">
                journal {card.entryDate}
              </Link>
            </>
          ) : null}
        </div>
        {mode === "confirm-delete" ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-red-700 dark:text-red-300">Delete this card?</span>
            <button
              type="button"
              onClick={onDelete}
              disabled={pending}
              className="rounded-md bg-red-600 px-2 py-1 font-semibold text-white transition hover:bg-red-500 disabled:opacity-40"
            >
              {pending ? "Deleting…" : "Delete"}
            </button>
            <button type="button" onClick={() => setMode("view")} disabled={pending} className="px-2 py-1 text-neutral-500">
              Cancel
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1">
            {NEXT[card.status].map((n) => (
              <button key={n.status} type="button" onClick={() => onMove(n.status)} disabled={busy} className={SMALL_BUTTON}>
                {n.label}
              </button>
            ))}
            <button type="button" onClick={() => setMode("edit")} className={SMALL_BUTTON}>
              Edit
            </button>
            <button type="button" onClick={() => setMode("confirm-delete")} className="px-2 py-1 text-xs text-neutral-400 transition hover:text-red-600">
              Delete
            </button>
          </div>
        )}
        {error && (
          <ErrorBox>
            <p>{error}</p>
          </ErrorBox>
        )}
      </div>
    </li>
  );
}
