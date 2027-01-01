# 11 — Journal v2: a journal you want to open (experience, margin notes, chat)

Status: proposed 2026-12-31 after plan 10 shipped through phase 3 (#52–#63). Research notes
behind it: four strands (journaling apps, anchored-feedback UIs, AI-beside-a-document UIs,
Japanese typography and notebook aesthetics), summarised in "What the research said". Chat
was plan 11's whole scope before; it is now one part of this plan because the chat and the
page are one experience.

Phase C, part 1 (2026-12-31, in review): `feat/tutor-core` (chat tables, the streaming route, the in-process MCP tools, receipts) and `feat/tutor-ui` (the reusable tutor panel, `/chat`); mounting the panel on the entry page and the "Ask" hookup follow once phase B merges.
Phase B (highlight and ask, one-shot answers) built on `feat/journal-v2-highlight`; needs `db:push` (`journal_notes.answer`).
Phase C, part 2 (`feat/tutor-on-page`, on phase B): the tutor mounted beside the entry page; Ask and 聞く open it (the one-shot answer path is kept for existing `question` rows but has no entry point); "Save as note" stores a `journal_notes` row with kind and author `tutor`.

## Why

Plan 10 built the loop: write, hints, self-correct, reveal, keep. It works, and Eric has used
it. But it reads as a web form: a textarea, a button, a wait, a stack of grey cards, a list
of corrections. Eric's brief, 2026-12-31:

- It should feel like a journal, and be a joy to use and beautiful.
- Highlight individual characters, words or sentences and leave comments or ask questions
  about them.
- See all entries more easily (a long scroll with quick titles in a sidebar, or something
  better).
- Chat about an entry inside the app, with the tutor able to act through every Hub tool, so
  the claude.ai desktop app stops being the place where journaling really happens.

## The idea in one paragraph

The journal is a **page**, not a form. Opening it lands on **today**, dated like a Hobonichi
header, on paper-toned ground, in a font that reads as handwriting. You write; it saves as you
go. When you ask the tutor to read it, the page does not turn into a report: the text stays
where it is and **vermilion marks appear in the margin**, the way a teacher marks a diary.
Each mark starts as a nudge, takes your attempt, then shows the fix. You can **mark the page
yourself** too: select a character, a word or a sentence and leave a note or ask a question.
Asking opens the **tutor beside the page**: a chat that knows this entry, quotes what you
selected, answers in the same voice as your claude.ai project, and can queue a word, make a
card, log an insight or fix a correction, with a receipt for each action. Old entries sit in a
**date-led archive** you can flip through, and they come back to you ("a month ago you wrote
…"). Same themes as the rest of the Hub, but the journal gets its own paper, ink and
vermilion on top.

## What the research said

Patterns that recur across the best journaling and writing apps (Day One, Apple Journal, Bear,
iA Writer, Ulysses, Craft, Reflect, Obsidian daily notes, Readwise Reader, Kindle):

1. One centred reading column, about 60–75 Latin characters (Bear 680pt, iA 64 chars).
2. Generous leading and a calm type scale; CJK needs more than Latin.
3. **Today is the door.** Reflect, Obsidian and Craft open on today's page; no "New entry"
   form and no title field. The date is the title.
4. The chrome recedes while you write (Bear focus, iA typewriter mode, Ulysses' fading bar);
   on a phone the tools sit above the keyboard.
5. Several doors into the archive, a calendar always among them; a sidebar plus a scroll
   works for months, a date jump takes over after that.
6. Resurfacing old entries makes people re-read (Day One "On This Day", Apple's timeline).
7. Starting points beat a blank page (prompts, suggestions), with a "save without writing"
   floor.
8. Photos as a quiet grid or one big thumbnail, never inline clutter.
9. Whole-theme switching plus reader settings; small, slow motion (0.2 s fades).
10. Streaks as a quiet calendar fill, never a nag.
Anti-patterns with evidence: a form with a submit button and a wait; one long list with no
search or date jump (Apple Journal's launch reviews); per-keystroke work that lags on long
entries; a writing canvas that is also the review canvas (iA warns focus mode fights
selection).

Anchored feedback that reads as a teacher's margin notes (Google Docs suggestions, Notion
comments, Word balloons, GitHub review, LangCorrect, Journaly, Grammarly, Hypothesis):

1. Anchor lightly in the text (thin underline or soft tint, a small margin marker) and put
   the detail in the margin on demand. Notion's "Minimal" and Word's "Simple Markup" are the
   quiet defaults.
2. Encode severity by weight within one colour family, not by a rainbow; category is a small
   label inside the note.
3. One note open at a time, attached to its span: a margin card on desktop, a single
   non-modal bottom sheet on a phone that leaves the sentence visible (NN/g).
4. Before and after inline for short spans (strike and replace), side by side for sentence
   rewrites; a whole-entry "original / with fixes" toggle.
5. The sentence is the grouping unit (LangCorrect, Lang-8); select anything, order by
   sentence.
6. Every note is a thread: it can take a reply or a question.
7. Resolve, don't delete; resolved stays findable.
8. Reading order by default; filters later.
9. One overall comment from the teacher at the top, praise marks for what went well
   (LangCorrect's "perfect" sentence).
10. Robust anchors: quote plus context plus offsets (Hypothesis), orphans shown flagged.
11. Hint first, reveal later, per note and reversible; errorful generation research says the
    attempt helps even when wrong, so keep the attempt beside the fix.
CJK specifics: underlines collide with furigana, so prefer a background tint or
`text-emphasis` marks for spans that carry ruby; offsets count base characters; split
sentences on 。！？ and newlines.

AI beside a document (Readwise Ghostreader, Notion Agent, Google Docs Gemini, Word Copilot,
Cursor, Craft, Perplexity Comet, Apple Writing Tools, AI SDK Elements):

1. The selection becomes a quoted chip above the composer; snapshot it at send time.
2. Two tiers: a small ask on the selection, then "continue in chat".
3. Presets change with the selection's scope (a word: define, example; a sentence: why is
   this wrong, say it another way; the entry: overall).
4. The entry is the default context; the selection narrows it.
5. Answers point back into the text; tapping a quote highlights the span.
6. Threads belong to the document, are auto-titled, resumable and persisted (Google Docs
   loses history on reload: the anti-pattern).
7. Answers can be saved back as a note.
8. Act: reversible actions run at once, edits to the user's own text preview first (Craft's
   Explore/Execute); each tool call gets a compact receipt with a one-line summary and Undo
   or Open; confirm only what is hard to undo (Linear); stream text and show tool states in
   order.
9. Phone: a bottom sheet at about 40 % that drags to full, the chip row above the composer,
   receipts as one-liners; mind the iOS keyboard (`visualViewport`).

Japanese typography and notebook aesthetics:

- Fonts on Google Fonts, OFL: Klee One (400/600, handwriting-like, textbook feel), Zen Old
  Mincho (400–900), Shippori Mincho (400–800), BIZ UDMincho and UDGothic (400/700,
  universal-design legibility), Zen Kaku Gothic New (300–900). `next/font/google` lists no
  `japanese` subset for any of them (Google serves Japanese as ~120 `unicode-range` slices);
  loading must be verified on a branch, with a plain Google Fonts CSS2 link as the fallback.
- CSS: `word-break: auto-phrase` (Chrome 119+, needs `lang="ja"`, harmless elsewhere),
  `line-break: strict`, `ruby-align` (Baseline 2024), `writing-mode: vertical-rl` works in all
  three engines (read-only keepsake use only), `text-emphasis` for dot/sesame marks.
- Hobonichi page anatomy: year, month number, traditional month name, weekday, a hairline,
  faint 3.7 mm grid, a quiet quote at the foot. Satori Reader's furigana setting: all, only
  unknown kanji (from WaniKani), none.
- Palette (contrast on paper in brackets): paper `#F6F0E4`, paper-2 `#EDE3CF`, ink `#2B2622`
  (13.2), ink-soft `#5B5249` (6.7), vermilion text `#B02A16` (5.8), vermilion marks
  `#C8321E` (4.7), indigo for questions `#2F4A6B` (8.0), moss for praise `#566342` (5.7).
  Dark: ground `#1B1815`, text `#E6DCC8`, vermilion `#E8705A` (`#F08A74` for small text).
  Never pure black or white behind a mincho: thin strokes shimmer.

## Design

### The page

- **`/journal` opens on today.** If today has no entry, it is a blank dated page with the
  cursor in it. No "New entry" button, no title field, no medium picker: a camera glyph in
  the toolbar adds photos (which makes the entry handwritten), a pen glyph is the default.
- **Date header** in the Hobonichi pattern: `2026年12月31日` large, `水曜日 · 師走 · Dec 31`
  small beneath, a hairline under it. Optional quiet metadata line: minutes written, a weather
  glyph if Eric wants one later (not in scope).
- **Ground**: journal tokens layered on the current theme (`--paper`, `--paper-2`, `--ink`,
  `--ink-soft`, `--shu` vermilion, `--ai` indigo, `--moss`), defined per theme so Sakura,
  Matcha, Onsen, Indigo and Dark each get their own paper. A faint 4 mm dot or rule grid at
  low opacity on the page only. No card borders inside the page.
- **Type**: the learner's text in **Klee One** (his handwriting voice, textbook warmth), 18 px,
  line-height 1.9 (2.2 with furigana on), `letter-spacing .04em`, `word-break: auto-phrase`.
  The tutor's voice (natural version, margin notes, chat) in **Zen Old Mincho** 500, which
  reads as print beside the handwriting. Latin UI stays Geist. If Klee One proves tiring for
  long entries in the manual pass, swap: mincho for the body, Klee for the date and notes.
  Decide after seeing both on the phone; the prototype shows both.
- **Writing mode**: a single column, max width about 36 em of Japanese, toolbar above the
  keyboard on the phone (photo, intent line, `[english]` convention reminder, "Read it,
  sensei"). Autosave every few seconds of idle as a draft. The two conventions appear as
  placeholder text on an empty page, never as a paragraph of instructions.
- **Reading mode** (after review): the same page, the same text, with marks. The transition
  is a short fade, not a navigation. The "wait" is a quiet state on the page itself (the
  date header's hairline draws slowly, a one-line "reading…"), not a spinner in a card.

### Margin notes

One concept replaces "corrections list": a **margin note**, anchored to a span.

| kind | author | anchored to | shows as |
|---|---|---|---|
| `correction` | ai / teacher | a span (existing `journal_corrections`) | vermilion mark, hint → attempt → fix |
| `praise` | ai | a span (from `used_well`, now anchored) | moss mark with 花丸 on the sentence |
| `note` | self | any selection | indigo mark, free text |
| `question` | self | any selection | indigo mark, opens a chat thread |
| `overall` | ai | the entry | one line at the top of the page, the teacher's 一言 |

- **In the text**: corrections get a vermilion underline, solid for `error`, dotted for
  `unnatural`; praise a thin moss underline; self notes and questions a soft indigo tint.
  When furigana is on, underlines become a tint (they collide with ruby). Overlaps collapse
  to the strongest mark plus a count badge in the margin.
- **In the margin** (desktop, ≥ md): notes sit in a right column aligned to their span's
  line, one expanded at a time, the rest as a glyph and category label. Click a span or a
  note to expand. Order is reading order.
- **On the phone**: the margin is a gutter of small glyphs on the right edge; tapping a span
  or glyph opens a **non-modal bottom sheet** that leaves the sentence visible, with
  previous/next to walk the notes in order. Never two sheets.
- **Hint → attempt → fix, per note.** A correction opens on its hint. Below it, an attempt
  field prefilled with the span. "Check" sends one `recheck` for that note (batched if
  several are pending when "Check all" is tapped) and marks it `self-fixed` or `revealed`;
  "Show me" reveals it. Reveal is per note and there is always "Reveal all" at the top.
  The attempt stays beside the fix. `revised_text` is derived by applying the attempts to
  `original_text` (keep the column; stop asking for a whole-entry rewrite).
- **Confidence tap** before reveal (sure / not sure) is optional and stored on the
  correction (`confidence`), because high-confidence misses are the ones most worth a card.
  Off by default until Eric wants it.
- **Resolve, don't delete.** Dismiss becomes "not a mistake" (outcome `dismissed`, kept,
  collapsed). Self notes resolve. Resolved notes are still listed under a "resolved" toggle.
- **Overall comment.** `review` gains `overall` (one or two sentences, the teacher's
  一言). Stored on the entry (`overall` text column). Shown under the date header in the
  reading view.
- **Praise anchored.** `review`'s `usedWell` gains `quote` anchoring like corrections, stored
  in a new `journal_notes` table (below) rather than the `used_well` jsonb, so praise can be
  a margin note; the jsonb stays for back-compat and is no longer written.

### Highlight and ask

- **Selection**: on desktop, selecting text in reading mode shows a small toolbar at the
  selection: **Note**, **Ask**, **Card**, **Queue word** (when the selection is a word).
  On the phone the native selection menu wins, so the same four live in a fixed mini-bar
  that appears while a selection exists (no custom popover over the native one).
- **Note** creates a `journal_notes` row (kind `note`, author `self`) anchored by quote +
  prefix/suffix context + offsets. **Ask** creates a `question` note and opens the tutor with
  the selection as a chip (below). **Card** opens the existing make-card form prefilled with
  the selection's sentence. **Queue word** calls the existing queue action.
- Notes anchor to `original_text`, which is frozen after review. Before review (writing
  mode) there is no selection toolbar; the page is for writing.
- Orphans: if a span cannot be found (should not happen on frozen text; guards against
  future edits), the note is listed at the end with an "unanchored" glyph.

### The tutor beside the page

- **Where**: desktop, a right panel that pushes the page (like Readwise's right panel and
  Notion's sidebar), toggled with a glyph in the page header; phone, a bottom sheet at about
  40 % that drags to full height, with the thread title and a thread switcher in its header.
  Tapping a quote in an answer collapses the sheet to a peek and highlights the span.
- **Context**: the entry (text, corrections, notes, status, natural version) is always in the
  system context for an entry thread. A selection, when present, is a quoted chip above the
  composer and is snapshotted into the message. Presets by scope: word → "what does this
  mean", "another example"; sentence → "why is this wrong", "say it another way", "is my fix
  ok"; entry → "overall, what should I work on", "quiz me on this entry".
- **Voice**: system prompt = the served instructions (`lib/served-instructions.ts`, the same
  text the claude.ai project gets) + a Hub addendum (you are inside the Hub, the entry is
  attached, prefer tools over telling the learner to do it, show Japanese with readings on
  request, match the instructions' hygiene rules). Prompt caching on the instructions block.
- **Tools, all of them**: the chat route builds the same `McpServer` the connector uses
  (`buildServer()`, now in `lib/mcp-server.ts`) and talks to it in-process over the MCP SDK's
  `InMemoryTransport`, converting `tools/list` to Messages API tool definitions and routing
  `tool_use` to `tools/call`. No HTTP hop, no token, works in local dev, and every tool the
  claude.ai project has (28 today) is available with identical behaviour. The Messages API
  MCP connector (`mcp_servers`) stays as a documented alternative; it cannot reach
  `localhost`, which decides it.
- **Acting**: reversible actions (`queue_vocab`, `log_insight`, `log_study`, make a card,
  add a note) run immediately and show a **receipt** card: state, one-line summary ("Queued
  食べる"), Undo or Open. Hard-to-undo actions (`delete_insight`, dismiss or delete an
  existing correction, `update_session`) ask first with an Approve / Skip card. A per-tool
  "always ask" override can come later.
- **Threads**: `chat_threads` (id, title, context_kind/context_id nullable, created/updated)
  and `chat_messages` (thread_id, role, content blocks jsonb, created). Auto-titled from the
  first exchange. An entry lists its threads; a global **`/chat`** lists all threads and
  starts context-free ones (the study chat that happens in the desktop app today). Threads
  persist and resume; long threads are compacted server-side.
- **Streaming**: a route handler streams text deltas and tool state events; the UI renders
  text as it arrives and tool receipts in order. `maxDuration` 300. Model `claude-opus-5-5`,
  effort `medium` for chat (high is for `review`/`recheck`).
- **Save back**: any answer has "save as note" (a `journal_notes` row kind `tutor`, author
  `tutor`, anchored to the thread's selection if any) and "log as insight" (the existing
  tool). This is how chat leaves something durable.

### The archive

- **Layout** (desktop): a left rail inside the journal listing entries newest first, grouped
  by month, each as date + first line + tiny marks (count of corrections, a 花丸 if praised),
  infinite scroll; a mini calendar at the top of the rail with filled days and a month jump;
  a search box (text search over `original_text` and `natural_text`, Postgres `ILIKE` first,
  `pg_trgm` if it gets slow). The main column shows one entry page. `j`/`k` or ←/→ move
  between entries; on the phone, the rail is a first screen and the page slides in, with
  swipe between entries.
- **Resurfacing**: a "from your journal" line on the Home feed and at the foot of today's
  page: one sentence from an entry 7 / 30 / 90 days ago, with its reading, and a tap to open.
  (Day One's "On This Day" at a learner's timescale.)
- **Flip-through view** (later): a continuous scroll of pages, Apple-Journal-like, as a
  second way in. Not in the first phases.

### Photos

Handwritten entries keep their photos as one quiet strip under the date header (thumbnail
grid, tap to open). The transcription review keeps its photo-beside-text layout and gains the
paper styling.

### Furigana

Three-way setting from Satori Reader: all, only kanji not yet known (WaniKani levels from
`wk_snapshot` decide known), none. Applies to the natural version and tutor messages; the
learner's own text never gets furigana (it is his).

### Data model changes

- `journal_entries`: `overall` text null; `furigana_mode` is a user setting, not per entry
  (goes in `integration_settings` or a new `user_settings` row; decide in the build).
- `journal_corrections`: `attempt` text null (the learner's per-note try), `confidence`
  (`sure` | `unsure` | null).
- New `journal_notes`: `id`, `entry_id` fk cascade, `kind` (`praise` | `note` | `question` |
  `tutor`), `author` (`ai` | `self` | `tutor` | `teacher`), `quote`, `prefix`, `suffix`,
  `start`, `end` (null when unanchored), `body`, `tags` jsonb, `thread_id` null (for
  `question`), `resolved_at` null, timestamps.
- New `chat_threads`, `chat_messages` as above.
- Evidence (plan 10 phase 3) is unchanged; praise rows now come from `journal_notes` kind
  `praise` instead of the jsonb.

### Model call changes

- `review` returns `overall` and anchored `usedWell` (`quote` + `occurrence`). Prompt
  version bumps.
- `recheck` accepts a subset of corrections (per-note check) and returns per-correction
  results only; `revision_notes` is computed when all are checked.
- Chat: Messages API streaming with tools from the in-process MCP server, prompt caching on
  the instructions, server-side compaction for long threads. Thinking stays on; effort
  `medium`.

## Phases

Each is shippable and reviewable alone.

- **A — The page.** Fonts (verified on a branch) and journal tokens per theme; `/journal`
  opens on today; date header; writing mode with autosave and the toolbar; reading mode with
  margin notes for the existing corrections (desktop margin, phone sheet); per-note hint →
  attempt → fix with per-note `recheck`; overall comment (review prompt change); praise as
  anchored notes (`journal_notes`); the archive rail with calendar and search. The existing
  `/journal/new` and list page are replaced; `/journal/[id]` keeps its URL.
- **B — Highlight and ask (without chat).** Selection toolbar and mini-bar; self notes;
  questions stored but opening a simple "ask" that runs a one-shot answer into the note
  (so the feature is useful before chat ships); Card and Queue word from a selection.
- **C — The tutor.** Threads and messages; streaming route; in-process MCP tools; the panel
  and sheet; selection chips and presets; receipts and approvals; `/chat` global; save back.
  "Ask" from phase B now opens a thread.
- **D — Delights.** Resurfacing line; furigana three-way with WaniKani known set; 花丸 and a
  hanko-style date seal; flip-through view; 縦書き keepsake view of a closed entry;
  confidence tap; "suggest a prompt" from the weak list (plan 10 extra 3).

Plan 10's remaining extras (teacher pass, pattern digest, rewrite from memory, listen back,
kanji by hand) stay in plan 10's list and slot in after D or whenever Eric wants one.

## Prototype

A static, clickable HTML prototype of three screens (today's page in writing mode; an entry
in reading mode with margin notes and the tutor open; the archive), each at phone and desktop
width, in the proposed fonts and palette, is published as a Claude artifact for Eric to
react to before phase A is briefed. Its purpose is to settle the font choice, the density of
marks, and the panel-versus-sheet behaviour with real Japanese text on a real phone.

## Decisions to settle with Eric

| # | Question | Proposed |
|---|---|---|
| 1 | Learner's font | Klee One (handwriting voice); mincho for the tutor. Swap if tiring |
| 2 | Archive shape | Left rail + one page, calendar and search; flip-through later |
| 3 | Chat tool scope | All 28 tools; confirm only hard-to-undo actions |
| 4 | Chat placement | Desktop right panel; phone 40 % sheet |
| 5 | Per-note attempt vs whole-entry rewrite | Per note; `revised_text` derived |
| 6 | Furigana on the learner's own text | Never |
| 7 | Global `/chat` in phase C | Yes, it is what replaces the desktop app |

## Not doing

- No grading, scores or streak pressure; the calendar fill is the only streak.
- No rich text: plain text with line breaks. Bold or headers add nothing to a diary in
  Japanese at N4.
- No real journal text in tests, fixtures, docs or the prototype (public repo).

## Checks

`npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, plus a manual pass on the
phone per phase. Unit tests: anchoring with prefix/suffix context and orphan handling; per-note
recheck merging into `revised_text`; sentence splitting for the selection toolbar; chat
message block round-trip through jsonb; tool-definition conversion from `tools/list`.
