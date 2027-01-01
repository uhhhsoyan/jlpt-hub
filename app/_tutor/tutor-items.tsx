"use client";

import Link from "next/link";
import { Fragment, useState, type ReactNode } from "react";
import { insightDraft, type ToolState, type ViewItem } from "@/lib/chat-view";
import { saveInsightAction } from "../chat/actions";

type ToolItem = Extract<ViewItem, { kind: "tool" }>;

// ---- The tutor's text: paragraphs, "- " lists, **bold** and `code`. No HTML is ever injected. --

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2)
      return (
        <code key={i} className="rounded bg-paper-2 px-1 font-mono text-[0.85em]">
          {part.slice(1, -1)}
        </code>
      );
    return <Fragment key={i}>{part}</Fragment>;
  });
}

export function TutorText({ text, live }: { text: string; live?: boolean }) {
  const blocks = text.trim().split(/\n{2,}/);
  return (
    <div lang="ja" className="j-mincho flex flex-col gap-2.5 text-[15px] leading-[1.8] text-ink">
      {blocks.map((block, i) => {
        const lines = block.split("\n");
        const last = i === blocks.length - 1;
        const caret = live && last ? <span aria-hidden="true" className="tutor-caret" /> : null;
        if (lines.every((l) => /^\s*([-*・]|\d+\.)\s+/.test(l))) {
          return (
            <ul key={i} className="flex list-none flex-col gap-1 pl-0">
              {lines.map((l, j) => (
                <li key={j} className="relative pl-4 before:absolute before:left-0 before:text-ink-soft before:content-['・']">
                  {inline(l.replace(/^\s*([-*・]|\d+\.)\s+/, ""))}
                  {j === lines.length - 1 && caret}
                </li>
              ))}
            </ul>
          );
        }
        if (/^#{1,4}\s/.test(block)) {
          return (
            <p key={i} className="font-semibold">
              {inline(block.replace(/^#{1,4}\s+/, ""))}
              {caret}
            </p>
          );
        }
        return (
          <p key={i} className="whitespace-pre-wrap">
            {inline(block)}
            {caret}
          </p>
        );
      })}
    </div>
  );
}

export function LearnerBubble({ item }: { item: Extract<ViewItem, { kind: "user" }> }) {
  return (
    <div className="flex max-w-[86%] flex-col items-end gap-1.5 self-end">
      {item.selection && (
        <span lang="ja" className="j-klee rounded-full bg-ai-ink/10 px-2.5 py-0.5 text-[13px] text-ai-ink">
          「{item.selection.quote}」
        </span>
      )}
      {item.text && (
        <div className="rounded-[16px_16px_4px_16px] bg-paper-2 px-3.5 py-2.5 text-[15px] leading-[1.55] whitespace-pre-wrap text-ink">{item.text}</div>
      )}
    </div>
  );
}

// ---- Receipts ----------------------------------------------------------------------------------

function StateIcon({ state }: { state: ToolState }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", strokeWidth: 2, "aria-hidden": true } as const;
  switch (state) {
    case "running":
      return (
        <svg {...common} stroke="currentColor" className="shrink-0 text-ink-soft motion-safe:animate-spin">
          <path d="M12 3a9 9 0 1 0 9 9" />
        </svg>
      );
    case "done":
      return (
        <svg {...common} stroke="currentColor" className="shrink-0 text-moss">
          <path d="M5 12l5 5L20 7" />
        </svg>
      );
    case "error":
      return (
        <svg {...common} stroke="currentColor" className="shrink-0 text-shu">
          <path d="M12 8v5M12 16.5v.5" />
          <circle cx="12" cy="12" r="9" />
        </svg>
      );
    case "approval":
      return (
        <svg {...common} stroke="currentColor" className="shrink-0 text-ai-ink">
          <path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6l-8-3Z" />
        </svg>
      );
    case "undone":
      return (
        <svg {...common} stroke="currentColor" className="shrink-0 text-ink-soft">
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
        </svg>
      );
    default:
      return (
        <svg {...common} stroke="currentColor" className="shrink-0 text-ink-soft">
          <path d="M6 12h12" />
        </svg>
      );
  }
}

const STATE_LABEL: Record<ToolState, string> = {
  running: "Running",
  done: "Done",
  error: "Failed",
  approval: "Waiting for you",
  skipped: "Not run",
  undone: "Undone",
  interrupted: "Interrupted",
};

function Args({ name, input }: { name: string; input: unknown }) {
  if (!name) return null;
  return (
    <details className="group mt-1 text-[12px] text-ink-soft">
      <summary className="cursor-pointer list-none select-none hover:text-ink [&::-webkit-details-marker]:hidden">
        <span className="underline decoration-ink/25 underline-offset-2">{name}</span>
        <span className="ml-1 inline-block transition-transform group-open:rotate-90 motion-reduce:transition-none">›</span>
      </summary>
      <pre className="mt-1.5 max-h-48 overflow-auto rounded-lg bg-paper-2 p-2 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap text-ink">
        {JSON.stringify(input, null, 2)}
      </pre>
    </details>
  );
}

export function ToolCard({ item, onUndo }: { item: ToolItem; onUndo: (id: string) => Promise<void> }) {
  const [undoing, setUndoing] = useState(false);
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-ink/15 bg-paper px-3 py-2.5" aria-label={`${STATE_LABEL[item.state]}: ${item.summary}`}>
      <span className="pt-0.5">
        <StateIcon state={item.state} />
      </span>
      <div className="min-w-0 flex-1">
        <p className={`text-[13px] leading-snug ${item.state === "skipped" || item.state === "undone" ? "text-ink-soft" : "text-ink"}`}>
          <span lang="ja">{item.summary}</span>
          {item.state === "interrupted" && <span className="text-ink-soft"> · interrupted</span>}
        </p>
        <Args name={item.name} input={item.input} />
      </div>
      {item.undoable && item.state === "done" && (
        <button
          type="button"
          disabled={undoing}
          onClick={async () => {
            setUndoing(true);
            try {
              await onUndo(item.id);
            } finally {
              setUndoing(false);
            }
          }}
          className="-my-1 h-8 shrink-0 rounded-lg px-2.5 text-[13px] text-ink-soft hover:bg-paper-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-ai-ink focus-visible:outline-none disabled:opacity-50"
        >
          {undoing ? "…" : "Undo"}
        </button>
      )}
    </div>
  );
}

export function ApprovalCard({ item, disabled, onAnswer }: { item: ToolItem; disabled: boolean; onAnswer: (id: string, approve: boolean) => void }) {
  return (
    <div role="group" aria-label="Approve this change" className="flex flex-col gap-2 rounded-xl border border-ai-ink/35 bg-ai-ink/[0.06] px-3 py-3">
      <div className="flex items-start gap-2.5">
        <span className="pt-0.5">
          <StateIcon state="approval" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] leading-snug text-ink">
            <span className="text-ink-soft">Asks first · </span>
            {item.summary}
          </p>
          <Args name={item.name} input={item.input} />
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onAnswer(item.id, false)}
          className="h-9 rounded-full px-4 text-[13px] text-ink-soft hover:bg-paper-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-ai-ink focus-visible:outline-none disabled:opacity-50"
        >
          Skip
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onAnswer(item.id, true)}
          className="h-9 rounded-full bg-ink px-4 text-[13px] text-paper hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ai-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper focus-visible:outline-none disabled:opacity-50"
        >
          Approve
        </button>
      </div>
    </div>
  );
}

// ---- Save back ---------------------------------------------------------------------------------

export function SaveAsInsight({ text }: { text: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  if (state === "saved") {
    return (
      <p className="flex items-center gap-1.5 px-1 text-[12px] text-moss">
        <StateIcon state="done" />
        Saved to{" "}
        <Link href="/insights" className="underline underline-offset-2">
          insights
        </Link>
      </p>
    );
  }
  if (draft === null) {
    return (
      <div className="flex">
        <button
          type="button"
          onClick={() => setDraft(insightDraft(text))}
          className="flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[12px] text-ink-soft hover:bg-paper-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-ai-ink focus-visible:outline-none"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1.1 1.3 1.1 2.2h5c0-.9.5-1.7 1.1-2.2A6 6 0 0 0 12 3Z" />
          </svg>
          Save as insight
        </button>
      </div>
    );
  }
  return (
    <form
      className="flex w-full flex-col gap-2 rounded-xl border border-ink/15 bg-paper p-2.5"
      onSubmit={async (e) => {
        e.preventDefault();
        setState("saving");
        setError(null);
        const res = await saveInsightAction(draft);
        if (res.ok) setState("saved");
        else {
          setError(res.error);
          setState("idle");
        }
      }}
    >
      <label className="text-[12px] text-ink-soft" htmlFor="tutor-insight">
        The insight, in your words
      </label>
      <textarea
        id="tutor-insight"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={4}
        className="w-full resize-y rounded-lg border border-ink/15 bg-paper-3 p-2 text-[14px] leading-relaxed text-ink outline-none focus:border-ai-ink/50"
      />
      {error && <p className="text-[12px] text-shu">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setDraft(null)} className="h-8 rounded-full px-3 text-[13px] text-ink-soft hover:bg-paper-2 hover:text-ink">
          Cancel
        </button>
        <button
          type="submit"
          disabled={state === "saving" || !draft.trim()}
          className="h-8 rounded-full bg-ink px-3.5 text-[13px] text-paper hover:opacity-90 disabled:opacity-50"
        >
          {state === "saving" ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}

/**
 * "Save as note" (entry threads): the answer, editable first, saved as a margin note on the
 * entry (anchored to the thread's selection when it has one). The page refreshes its margin.
 */
export function SaveAsNote({ text, onSave }: { text: string; onSave: (body: string) => Promise<{ ok: true } | { ok: false; error: string }> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  if (state === "saved") {
    return (
      <p className="flex h-9 items-center gap-1.5 px-1 text-[12px] text-moss">
        <StateIcon state="done" />
        Saved to the margin
      </p>
    );
  }
  if (draft === null) {
    return (
      <div className="flex">
        <button
          type="button"
          onClick={() => setDraft(text.trim())}
          aria-label="Save this answer as a margin note"
          className="flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[12px] text-ink-soft hover:bg-paper-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-ai-ink focus-visible:outline-none"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M6 4h12v17l-6-4-6 4z" />
          </svg>
          Save as note
        </button>
      </div>
    );
  }
  return (
    <form
      className="flex w-full flex-col gap-2 rounded-xl border border-ink/15 bg-paper p-2.5"
      onSubmit={async (e) => {
        e.preventDefault();
        setState("saving");
        setError(null);
        const res = await onSave(draft).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }));
        if (res.ok) setState("saved");
        else {
          setError(res.error);
          setState("idle");
        }
      }}
    >
      <label className="text-[12px] text-ink-soft" htmlFor="tutor-note">
        The margin note (edit it first if you like)
      </label>
      <textarea
        id="tutor-note"
        lang="ja"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={5}
        className="j-mincho w-full resize-y rounded-lg border border-ink/15 bg-paper-3 p-2 text-[14px] leading-relaxed text-ink outline-none focus:border-ai-ink/50"
      />
      {error && <p className="text-[12px] text-shu">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setDraft(null)} className="h-8 rounded-full px-3 text-[13px] text-ink-soft hover:bg-paper-2 hover:text-ink">
          Cancel
        </button>
        <button
          type="submit"
          disabled={state === "saving" || !draft.trim()}
          className="h-8 rounded-full bg-ink px-3.5 text-[13px] text-paper hover:opacity-90 disabled:opacity-50"
        >
          {state === "saving" ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
