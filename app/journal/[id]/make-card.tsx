"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { draftJournalCard, saveJournalCard, type CardDraft } from "../cards/actions";
import { CardFieldsEditor } from "../cards/card-fields";
import { ErrorBox, PRIMARY_BUTTON, SECONDARY_BUTTON } from "../ui";

interface MakeCardProps {
  entryId: string;
  /** The correction the card is made from; null for the natural version. */
  correctionId: string | null;
  /** The natural version's stored fields: the form opens prefilled from them, no model call. */
  natural?: { text: string; reading: string | null; gloss: string | null };
  /** Cards already saved from this correction (or from the natural version). */
  saved: number;
}

type State =
  | { kind: "idle" }
  | { kind: "drafting" }
  | { kind: "form"; draft: CardDraft; note: string | null; error: string | null };

/**
 * "Make a card": an output card (English prompt → this Japanese) from one correction's
 * corrected sentence or from the natural version. A correction's form is prefilled by the
 * `cardify` model call; the natural version's from its stored reading and gloss, hint left
 * for him. Every field stays editable, and a failed call still opens the form.
 */
export function MakeCard({ entryId, correctionId, natural, saved: initialSaved }: MakeCardProps) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [saved, setSaved] = useState(initialSaved);
  const [pending, startTransition] = useTransition();

  function open() {
    if (natural) {
      setState({
        kind: "form",
        draft: { japanese: natural.text, reading: natural.reading ?? "", promptEn: natural.gloss ?? "", hint: "" },
        note: null,
        error: null,
      });
      return;
    }
    if (!correctionId) return;
    setState({ kind: "drafting" });
    startTransition(async () => {
      const r = await draftJournalCard(correctionId);
      if (r.ok) {
        setState({ kind: "form", draft: r.draft, note: r.wholeText ? "This correction crosses a sentence boundary, so the card uses the whole entry." : null, error: null });
      } else {
        setState({ kind: "form", draft: r.draft ?? { japanese: "", reading: "", promptEn: "", hint: "" }, note: null, error: r.error });
      }
    });
  }

  function onSave(draft: CardDraft) {
    startTransition(async () => {
      const r = await saveJournalCard({ ...draft, entryId, correctionId });
      if (r.ok) {
        setSaved((n) => n + 1);
        setState({ kind: "idle" });
      } else {
        setState({ kind: "form", draft, note: null, error: r.error });
      }
    });
  }

  if (state.kind !== "form") {
    return (
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <button
          type="button"
          onClick={open}
          disabled={state.kind === "drafting"}
          className="font-semibold text-indigo-600 hover:underline disabled:opacity-60 dark:text-indigo-400"
        >
          {state.kind === "drafting" ? "Making the card…" : saved > 0 ? "Make another card" : "Make a card"}
        </button>
        {saved > 0 && (
          <Link href="/journal/cards" className="text-emerald-700 hover:underline dark:text-emerald-400">
            ✓ {saved} card{saved === 1 ? "" : "s"} saved
          </Link>
        )}
      </div>
    );
  }

  return <CardForm key={state.draft.japanese} state={state} pending={pending} onSave={onSave} onCancel={() => setState({ kind: "idle" })} />;
}

function CardForm({
  state,
  pending,
  onSave,
  onCancel,
}: {
  state: Extract<State, { kind: "form" }>;
  pending: boolean;
  onSave: (draft: CardDraft) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<CardDraft>(state.draft);
  const set = (key: keyof CardDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft((d) => ({ ...d, [key]: e.target.value }));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
      className="flex flex-col gap-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 dark:border-indigo-900/60 dark:bg-indigo-950/20"
    >
      <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">New output card</p>
      {state.error && (
        <ErrorBox>
          <p>{state.error}</p>
        </ErrorBox>
      )}
      {state.note && <p className="text-xs text-neutral-500 dark:text-neutral-400">{state.note}</p>}
      <CardFieldsEditor draft={draft} set={set} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={PRIMARY_BUTTON}>
          {pending ? "Saving…" : "Save card"}
        </button>
        <button type="button" onClick={onCancel} disabled={pending} className={SECONDARY_BUTTON}>
          Cancel
        </button>
      </div>
    </form>
  );
}
