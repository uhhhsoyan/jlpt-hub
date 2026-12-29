"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { getJournalFeedback, saveJournalDraft } from "./actions";
import { Conventions, ErrorBox, JA_TEXTAREA, PRIMARY_BUTTON, SECONDARY_BUTTON, TEXT_INPUT } from "./ui";

interface ComposeFormProps {
  /** null on /journal/new until the first save creates the draft. */
  entryId: string | null;
  initialText?: string;
  initialIntent?: string;
}

/**
 * Write or edit a typed draft. "Save draft" stores it; "Get feedback" saves it first, then runs
 * the review (a minute or so). A failed review keeps the draft and offers a retry against it.
 */
export function ComposeForm({ entryId, initialText = "", initialIntent = "" }: ComposeFormProps) {
  const router = useRouter();
  const [id, setId] = useState<string | null>(entryId);
  const [text, setText] = useState(initialText);
  const [intent, setIntent] = useState(initialIntent);
  const [error, setError] = useState<{ message: string; retry: boolean } | null>(null);
  const [saved, setSaved] = useState(false);
  const [action, setAction] = useState<"save" | "feedback" | null>(null);
  const [pending, startTransition] = useTransition();
  const busy = pending || action !== null;

  function onSave() {
    setError(null);
    setSaved(false);
    setAction("save");
    startTransition(async () => {
      const r = await saveJournalDraft(id, { text, intent });
      setAction(null);
      if (!r.ok) {
        setError({ message: r.error, retry: false });
        return;
      }
      if (id === null) {
        router.push(`/journal/${r.id}`);
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  function onFeedback() {
    setError(null);
    setSaved(false);
    setAction("feedback");
    startTransition(async () => {
      const r = await getJournalFeedback(id, { text, intent });
      setAction(null);
      if (r.ok) {
        if (id === r.id) router.refresh();
        else router.push(`/journal/${r.id}`);
        return;
      }
      if (r.id) setId(r.id);
      // A retry makes sense once the draft is stored (the model call or the DB failed), not for a validation message.
      setError({ message: r.error, retry: r.id !== null });
    });
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <label htmlFor="journal-text" className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
          Write in Japanese
        </label>
        <textarea
          id="journal-text"
          lang="ja"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setSaved(false);
          }}
          rows={8}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="今日は…"
          className={JA_TEXTAREA}
          disabled={busy}
        />
        <Conventions />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="journal-intent" className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
          What you meant <span className="font-normal text-neutral-400">(optional, one line of English)</span>
        </label>
        <input
          id="journal-intent"
          type="text"
          value={intent}
          onChange={(e) => {
            setIntent(e.target.value);
            setSaved(false);
          }}
          placeholder="It rained yesterday, so I stayed in and read."
          className={TEXT_INPUT}
          disabled={busy}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onFeedback} disabled={busy || !text.trim()} className={PRIMARY_BUTTON}>
          {action === "feedback" ? "Reading your entry…" : "Get feedback"}
        </button>
        <button type="button" onClick={onSave} disabled={busy || !text.trim()} className={SECONDARY_BUTTON}>
          {action === "save" ? "Saving…" : "Save draft"}
        </button>
        {saved && <span className="text-xs text-emerald-600 dark:text-emerald-400">Draft saved.</span>}
      </div>
      {action === "feedback" && (
        <p className="text-xs text-neutral-500 dark:text-neutral-400">Your text is saved. The review usually takes under a minute.</p>
      )}

      {error && (
        <ErrorBox>
          <p>{error.message}</p>
          {error.retry && (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={onFeedback} disabled={busy} className="font-semibold underline">
                Try again
              </button>
              {entryId === null && id && (
                <Link href={`/journal/${id}`} className="text-red-600 underline dark:text-red-300">
                  Your draft is saved — open it
                </Link>
              )}
            </div>
          )}
        </ErrorBox>
      )}
    </section>
  );
}
