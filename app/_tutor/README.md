# The tutor panel

`TutorPanel` (`tutor-panel.tsx`) is the tutor from plan 11 phase C: streaming chat with every
jlpt-hub tool, receipts with Undo, Approve / Skip for hard-to-undo calls, a selection chip,
presets that depend on what is selected, and "Save as insight". The same component renders
the right panel, the phone sheet and the `/chat` page (`variant`).

## Mounting it on a journal entry

That's a one-file change in the entry page's client component. On the server, read the entry's threads:

```ts
import { listThreads } from "@/lib/chat";
const threads = await listThreads({ contextKind: "journal_entry", contextId: entry.id });
```

Pass them to the client component that owns the selection (the reading page already tracks
the selected span for its toolbar). Render the panel there:

```tsx
import { TutorPanel } from "@/app/_tutor/tutor-panel";

<TutorPanel
  variant={isDesktop ? "panel" : "sheet"}            // panel: give it a width (380px) and full height
  context={{ kind: "journal_entry", id: entry.id, label: "12月31日の日記" }}
  threads={threads}
  activeThreadId={threads[0]?.id ?? null}            // newest thread, or null for a new one
  selection={selection}                              // { quote, start, end } into original_text, or null
  onClearSelection={() => setSelection(null)}
  onClose={() => setTutorOpen(false)}
/>
```

- `selection` offsets are indices into the entry's `original_text` (the same offsets the notes
  use). The panel shows it as a chip. When the learner sends, it snapshots the selection and
  calls `onClearSelection`. The message goes to the model as `「quote」 (chars start–end)`.
- The entry (text, corrections with outcomes, notes, natural version) goes into the system prompt
  from the server on every turn, so nothing else needs passing. A new thread is created with
  this context on its first message.
- "Ask" from the selection toolbar (phase B): set the selection and open the panel. To start
  a fresh thread for the question, pass `activeThreadId={null}`.
- `onActiveThreadChange` and `onThreadsChange` are optional. Use them if the page shows the
  entry's threads anywhere else.
- In the `sheet` variant the panel positions itself (`fixed`, bottom, about 40% of the visual
  viewport, drags to full, sits above the iOS keyboard). In the `panel` variant the parent
  decides where it goes.

## Pieces

- `use-tutor.ts`: client state and the NDJSON readers for `POST /api/chat` and
  `POST /api/chat/approve`
- `tutor-items.tsx`: the tutor's text, learner bubbles, receipts, approval cards, Save as insight
- `types.ts`: `TutorPanelProps`, `TutorContext`
- Server side: `lib/chat-run.ts` (engine), `lib/chat-view.ts` (rows → items, live updates,
  presets), `app/chat/actions.ts` (threads, undo, save as insight)
