"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { draftJournalCard, saveJournalCard, type CardDraft } from "../cards/actions";
import { CardFieldsEditor } from "../cards/card-fields";
import { saveSelectionCard } from "../actions";
import { PAPER_LABEL, PAPER_LINK, PAPER_PRIMARY, PAPER_QUIET, PaperError } from "../ui";

interface MakeCardProps {
  entryId: string;
  /** The correction the card is made from; null for the natural version. */
  correctionId: string | null;
  /** The natural version's stored fields: the form opens prefilled from them, no model call. */
  natural?: { text: string; reading: string | null; gloss: string | null };
  /** Cards already saved from this correction (or from the natural version). */
  saved: number;
  /** False while other notes are still hints: cards open once the whole entry is revealed. */
  enabled?: boolean;
}

type State =
  | { kind: "idle" }
  | { kind: "drafting" }
  | { kind: "form"; draft: CardDraft; note: string | null; error: string | null };

/**
 * カード: an output card (English prompt → this Japanese) from one correction's corrected
 * sentence or from the natural version. A correction's form is prefilled by the `cardify`
 * model call; the natural version's from its stored reading and gloss, hint left for him.
 * Every field stays editable, and a failed call still opens the form.
 */
export function MakeCard({ entryId, correctionId, natural, saved: initialSaved, enabled = true }: MakeCardProps) {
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
      <span className="inline-flex items-center gap-2">
        <button
          type="button"
          onClick={open}
          disabled={state.kind === "drafting" || !enabled}
          title={enabled ? "Make an output card from this" : "Cards open once every note is settled"}
          className={PAPER_LINK}
        >
          {state.kind === "drafting" ? "カード…" : saved > 0 ? "もう一枚" : "カード"}
        </button>
        {saved > 0 && (
          <Link href="/journal/cards" className="text-[12px] text-moss hover:underline">
            ✓ {saved}
          </Link>
        )}
      </span>
    );
  }

  return (
    <CardForm
      key={state.draft.japanese}
      initial={state.draft}
      error={state.error}
      note={state.note}
      pending={pending}
      onSave={onSave}
      onCancel={() => setState({ kind: "idle" })}
    />
  );
}

/**
 * カード from a selection (phase B): the same form, opened straight away with the sentence he
 * selected in as the Japanese and the rest for him to fill in. Saved by saveSelectionCard,
 * which allows it while other notes are still hints.
 */
export function SelectionCard({ entryId, sentence, onDone }: { entryId: string; sentence: string; onDone: (saved: boolean) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  function onSave(draft: CardDraft) {
    setError(null);
    startTransition(async () => {
      const r = await saveSelectionCard(entryId, draft);
      if (r.ok) onDone(true);
      else setError(r.error);
    });
  }
  return (
    <CardForm
      initial={{ japanese: sentence, reading: "", promptEn: "", hint: "" }}
      error={error}
      note="From your selection: add the reading and an English prompt."
      pending={pending}
      onSave={onSave}
      onCancel={() => onDone(false)}
    />
  );
}

function CardForm({
  initial,
  error,
  note,
  pending,
  onSave,
  onCancel,
}: {
  initial: CardDraft;
  error: string | null;
  note: string | null;
  pending: boolean;
  onSave: (draft: CardDraft) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<CardDraft>(initial);
  const set = (key: keyof CardDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft((d) => ({ ...d, [key]: e.target.value }));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
      className="flex w-full basis-full flex-col gap-3 rounded-xl border border-ink/15 bg-paper-3 p-3"
    >
      <p className={PAPER_LABEL}>New output card</p>
      {error && (
        <PaperError>
          <p>{error}</p>
        </PaperError>
      )}
      {note && <p className="text-xs text-ink-soft">{note}</p>}
      <CardFieldsEditor draft={draft} set={set} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={PAPER_PRIMARY}>
          {pending ? "Saving…" : "Save card"}
        </button>
        <button type="button" onClick={onCancel} disabled={pending} className={PAPER_QUIET}>
          Cancel
        </button>
      </div>
    </form>
  );
}
