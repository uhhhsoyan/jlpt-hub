# 10 — Journal (written output with corrections)

Status: proposed 2026-12-18 in the claude.ai "Japanese Study" project; reviewed and settled
2026-12-19 against `main` at `a01ec6a` (server 1.10.0). Phases 0 and 0b shipped (#52–#54). The review
confirmed every file and gap named below; its amendments are folded in and marked
"(settled 2026-12-19)" where they changed a default.
Phase 1 (typed journal, end to end) is in PRs #56 (core) and #57 (UI), stacked.
Phase 2 (handwritten: browser upload, `transcribe`, transcription review) is in PRs #58 (upload) and #59 (journal), stacked.
Phase 3, ledger half (evidence on close, `/journal/report`, connector tools and instructions, the Hindsight document) shipped as PRs #61 and #63.
Phase 3 output cards (`output_cards`, make a card from a correction or the natural version, `/journal/cards`, Anki export) shipped as PR #60. Plan 10 is complete through phase 3; the experience redesign and chat are plan 11 (`11-journal-v2.md`), which supersedes the Chat outline at the end of this document.

## Why

After the N4 (2026-12-06) the work moves from recognition toward output. Eric wants to write a
short journal entry in Japanese most days, typed or on paper, get corrections, try to fix his
own mistakes before seeing the answers, and keep the whole history. He also wants more of his
studying to happen inside the Hub instead of in a claude.ai chat that leaves only insights and
queued words behind.

What the Hub already has that this builds on:

- Photo upload plus a Claude vision call with structured output: `createSession` in
  `app/practice/actions.ts`, `lib/practice-extract.ts`.
- Media storage: `lib/storage.ts` (Vercel Blob, local fallback).
- Library items and tag resolution: `lib/resolve-items.ts`; evidence in `observations`.
- Vocab queue: `lib/vocab-queue.ts`, `/queue`, Anki TSV export at `app/queue/export/route.ts`.
- The home feed: `lib/study-feed.ts`, `app/page.tsx`, `app/_journal/`.
- Furigana from a stored kana reading: `lib/furigana.ts`, `app/furigana.tsx`.

What it does not have: any chat. Every Claude call in the app is one-shot (`lib/anthropic.ts`,
`lib/practice-extract.ts`). See "Chat" at the end.

## Two things settled before building

### A. The name was taken

The home page (`/`) is called "Journal" today: the nav label and icon in `lib/nav.ts`, the
`<h1>` and page title in `app/page.tsx`, the folder `app/_journal/`, `journalHref`. It is the
study feed.

Settled 2026-12-19: the new feature takes the name **Journal** at `/journal`. The home page
becomes **Home** (nav label, heading, metadata), `app/_journal/` moves to `app/_feed/` and
`journalHref` becomes `feedHref`; a pure rename with no behaviour change, shipped as its own
small PR before phase 1. ("Study log" was rejected: `study_log` and `log_study` already mean
timed activity, and the feed labels those rows "Study log".) From here on "Journal" means the
new feature and "home" or "feed" means the home page.

### B. The app has no login

There is no app-level auth in the repo. The only gates are `MCP_TOKEN` on `/mcp` and
`CRON_SECRET` on `/api/cron/wanikani`. Vercel Deployment Protection is off in production
because claude.ai has to reach `/mcp`. Confirmed 2026-12-19: `/`, `/queue`, `/practice` and
`/insights` on the production host all answer 200 with no login, and the host is in this
public repo's `.mcp.json`. That already exposes the study data and the two actions that spend
API credits (Workshop generate, Practice extract). A journal adds personal writing and photos,
and chat would add an open-ended endpoint. So phase 0 is a login.

Login does not protect photos: Blob URLs are public by design (decision 6). The path is
unguessable, and that is the whole protection, as it is for practice photos today.

Related, decided the same day: the Hub moves to `nihongo.uhhhsoyan.com` (Cloudflare DNS,
DNS-only record pointing at Vercel; the `vercel.app` host keeps working), and the app will be
rebranded away from "JLPT Hub" toward the wider Japanese journey in a separate plan (12) once
the journal's phase 1 is in. Neither blocks this plan.

## The loop

1. **Write.** Type in the app, or upload photos of a handwritten page. Optional: one line of
   English saying what he meant, and a prompt.
2. **Confirm the transcription** (handwritten only).
3. **Hints.** Mistakes are highlighted with their type and a nudge, not the fix.
4. **Self-correct.** One round: edit the text, then "Check my fixes".
5. **Reveal.** The fix and a short explanation for each correction; a natural version of the
   whole entry with an English gloss; what he used well.
6. **Keep.** Unknown words go to the vocab queue, corrected sentences become output cards, the
   entry is closed and evidence is written.

Steps 3 and 4 are the point. Seeing the answer straight away is reading practice; having to
find the fix is output practice. Everything else can be cut before those are.

Writing conventions the UI should explain in one line each:

- `[english]` anywhere in an entry means "I did not know how to say this". Keep writing.
- On paper: when a kanji will not come, write the word in kana and circle it.

## Data model

Drizzle, in `lib/db/schema.ts`. Types in `lib/types.ts`. Single-user, like every other table.

`journal_entries`

| column | notes |
|---|---|
| `id` | uuid |
| `entry_date` | date (`YYYY-MM-DD`), the learner's calendar day (`FEED_TIME_ZONE`); several entries a day are allowed |
| `medium` | `typed` \| `handwritten` |
| `status` | `draft` → `transcript_review` (handwritten only) → `hints` → `revealed` → `closed` |
| `prompt`, `intent` | nullable text: the prompt written to; the English "what I meant" |
| `original_text` | what he wrote (typed), or the confirmed transcription. Frozen once the review runs |
| `transcript_raw`, `transcript_flags` | handwritten only: the model's transcription before his edits, and its flags `[{quote, alternatives, note, kind}]`, `kind` `uncertain` (a character it could not read for sure) \| `circled` (kana he circled; review turns it into `kanji-recall`). `kind` added in phase 2; jsonb, no migration |
| `image_paths` | jsonb `string[]`, as on `practice_sessions` |
| `revised_text` | his self-correction |
| `revision_notes` | jsonb `[{quote, note}]`: errors the revision introduced that were not in the original (settled 2026-12-19, see `recheck`). Shown in the reveal view only; never evidence, never counted |
| `natural_text`, `natural_reading`, `gloss` | the natural version, its all-kana reading (what `lib/furigana.ts` needs), and English |
| `natural_notes` | nullable text: what the natural version had to use above N4 (`review` returns it as `naturalNotes`). Added in phase 1 |
| `used_well` | jsonb `[{quote, note, tags}]` |
| `dropped_corrections` | integer, default 0: corrections the review returned that did not anchor and were discarded. Added in phase 1 |
| `minutes` | nullable |
| `surface` | `PracticeSurface`, default `hub` |
| `model`, `prompt_version` | which model and prompt produced the review, so later changes can be compared |
| `taken_at`, `created_at`, `updated_at`, `closed_at` | |

`journal_corrections`

| column | notes |
|---|---|
| `id`, `entry_id` | fk, cascade |
| `position` | order in the text |
| `quote`, `occurrence` | the exact substring of `original_text`, and which occurrence (0-based) when it repeats |
| `start`, `end` | character offsets into `original_text`, derived from `quote` + `occurrence` when the row is stored (settled 2026-12-19), so the UI never re-anchors |
| `fix` | the replacement (empty string = delete) |
| `fix_reading` | nullable text: the all-kana reading of `fix`, so a `gap` or vocab correction can be queued with its reading. Added in phase 1 |
| `severity` | `error` (ungrammatical, or says something he did not mean) \| `unnatural` (understood, but not how it is said) |
| `category` | open vocabulary like `root_cause`; preferred set: `particle`, `conjugation`, `word-choice`, `word-order`, `missing-word`, `extra-word`, `kanji`, `kana-spelling`, `register`, `gap` (an `[english]` segment), `kanji-recall` (circled kana), `other` |
| `hint` | one line that points at the problem without giving the answer |
| `explanation` | one or two sentences in English |
| `tags` | jsonb `QuestionTag[]`: the item that was needed and, when different, the one he produced (the rule the instructions already use for production misses). Resolved with `resolveTags` |
| `source` | `ai` \| `teacher` \| `self` |
| `outcome` | `open` \| `self-fixed` \| `revealed` \| `dismissed` |

`dismissed` matters: the reviewer will sometimes "fix" something that was fine, and a dismissed
correction must write no evidence and drop out of every count.

`output_cards` (phase 3): `id`, `origin` (`journal` \| `workshop` \| `real-world` \| `manual`),
nullable `entry_id` / `correction_id`, `prompt_en`, `hint`, `japanese`, `reading`, `status`
(`queued` \| `carded` \| `skipped`), timestamps. Same life cycle as `vocab_queue`.

Layout follows the house pattern: pure rules in `lib/journal-core.ts` (no path aliases, tested
with `node --test`), DB access in `lib/journal.ts`, model calls in `lib/journal-feedback.ts`,
server actions in `app/journal/actions.ts`.

## Model calls

Three calls, each with `output_config.format` JSON schema and `additionalProperties: false`,
as in `lib/practice-extract.ts`.

**1. `transcribe(images)`** (handwritten only). Returns the text and a list of uncertain
characters.

- Transcribe exactly what is on the page, mistakes included: wrong kana, a wrong particle,
  missing okurigana. A malformed kanji becomes the character it most resembles, with a flag.
- Never repair grammar or spelling. This is why transcription is its own call and its prompt
  says nothing about correcting: a reviewer that can see the photo tidies while it reads, and
  the tidied mistakes are the ones the feature exists to find.
- Keep line breaks, keep `[english]` as written, list circled words.
- He edits the result next to the photo. `original_text` is the confirmed text;
  `transcript_raw` is kept.

**2. `review(text, intent?)`**. Returns corrections, the natural version with reading and
gloss, `usedWell`, and the content words behind each `[english]` gap.

- The learner is around N4. Explanations in English. Name patterns in canonical form
  (dictionary form for verbs, `〜てしまう` for patterns) so tags resolve.
- Correct only what is wrong or clearly unnatural, with the smallest fix that keeps his
  sentence. Rewrites belong in the natural version, not in corrections.
- All errors; at most three `unnatural` notes per entry, the most useful ones.
- `quote` is copied character for character, the shortest span that holds the problem, one
  problem per correction.
- `[english]` → category `gap`: the Japanese he needed, at his level.
- With `intent`, judge meaning against it. Without it, when a sentence is ambiguous, say so in
  the explanation instead of guessing a correction.
- Natural version: his content and voice, near N4 where possible; say what it had to use above
  N4 (the same idea as Workshop's `faithful`).
- `usedWell`: one to three things he got right that are at or above his level.
- No textbook lesson references (the instructions doc's hygiene rule).

**3. `recheck(original, corrections, revised)`**. Per correction: `fixed`, `not-fixed`, or
`changed-still-wrong`, plus any new errors the revision introduced. Accept any correct fix, not
only the stored one. `fixed` sets outcome `self-fixed`; the rest become `revealed`. One round
in v1. New errors cannot become `journal_corrections` rows, because corrections anchor to the
frozen `original_text` and the new error is in `revised_text`; they are stored on the entry as
`revision_notes` and shown in the reveal view (settled 2026-12-19).

Server-side, before anything is stored: every `quote` must be found in `original_text` at its
`occurrence`. A correction that does not anchor is dropped and counted, and the count is shown
on the entry, so a hallucinated span never reaches the page.

**Model (settled 2026-12-19).** `claude-opus-5-5` for every call in the app, exported from one
new `lib/models.ts` and used by `lib/anthropic.ts`, `lib/practice-extract.ts`,
`scripts/import-ledger.mjs` and `scripts/build-bunpro-crosswalk.mjs`, which each pin
`claude-opus-4-8` today. It is cheaper than 4-8 and supports structured outputs. Two behaviour
differences to carry into every call site: thinking is always on and cannot be disabled, and
`output_config.effort` defaults to `medium`, so set it explicitly (`medium` for extraction and
transcription, `high` for `review` and `recheck`). Check `node_modules/@anthropic-ai/sdk`
supports the field before relying on it; bump the SDK if not and say so. No refusal fallback:
a refusal on a diary entry is unlikely and the retry button covers it. The sprint generator's
`claude-sonnet-5` CLI default is a deliberate cheaper choice and stays.

A failed call leaves the entry in its previous status with a retry button. Text he has typed
is saved as a draft before any model call.

## Evidence (phase 3)

Written when an entry is closed, never at review time, the same "review, then confirm" rule
as practice sessions.

- Add `journal` to `ObservationSource`.
- For each correction that is not `dismissed` and has a resolved tag: one `observations` row,
  `kind: 'exposure'`, `correct: false`, `meta: {entryId, correctionId, production: true}`.
  For each `usedWell` tag: the same with `correct: true`.
- Idempotent like `confirmSession`: delete `source = 'journal' AND meta->>'entryId' = <id>`
  first. Deleting an entry deletes its rows.

`exposure` is deliberate. Free production is much harder than multiple choice, and
`lib/weakness.ts` already scopes item accuracy to `kind = 'answer'`, so journal evidence leaves
accuracy, the weak list and readiness "ready %" untouched. What it does change: `lib/mastery.ts`
gives exposure-only items a small floor (0.05 per sighting, capped at 0.3), which moves an item
from `unseen` to `learning` and so raises readiness "touched %" (settled 2026-12-19: this is
accepted, and the plan now says so). Mastery ignores `correct` on exposure rows, so the flag on
used-well rows feeds only the journal report. The journal gets its own report
(`lib/journal-report.ts`): misses by category and by item, used-well by item, errors per 100
characters over time, self-fix rate, entries per week. A `production` observation kind can
come later, once there is enough data to decide how to score it.

## UI

- `/journal`: entries newest first, grouped by month. A header strip (entries this week,
  self-fix rate). Each row: date, medium, first line, counts (errors, self-fixed). "New entry".
- `/journal/new`: **Type** or **Photo**. Type: a textarea in the Japanese font, the optional
  intent line, the two conventions, save draft, "Get feedback". Photo: up to 4 images, then the
  transcription review (photo beside editable text, uncertain characters highlighted).
- `/journal/[id]`: one page that follows `status`. Hints view: his text with spans
  highlighted by severity; a span shows its category and hint; an edit box for the revision;
  "Check my fixes" and "Just show me". Revealed view: each correction with fix, explanation and
  outcome; dismiss; "queue this word"; the natural version with a furigana toggle and gloss;
  what he used well; `revision_notes` if any; the photo for handwritten entries; "Close entry";
  delete.
- Furigana: `alignFurigana` returns null when the reading does not line up with the text, so
  the natural version falls back to plain text with the reading shown underneath.
- Home feed: a new `FeedEntry` kind `journal` in `lib/study-feed.ts` (date, medium, first
  line, counts) linking to the entry.

It has to work on iPhone Safari first: that is where the photos come from.

## Upload path (settled 2026-12-19)

The plan's "check the limits" question is answered: Next 16 caps a server action's request
body at 1 MB by default (`serverActions.bodySizeLimit`, not set in `next.config.ts`), and
Vercel caps a function's request at 4.5 MB on top. The practice action's own 20 MB total is
therefore never reached; phone photos over 1 MB fail at the framework. So:

- **Upload from the browser to Blob**, not through a server action. Use `@vercel/blob`'s
  client upload (a small route handler issues the token; `lib/storage.ts` keeps the local
  fallback for dev by accepting a direct POST there). The action receives URLs, never bytes.
  Store under `journal/<entryId>/page-N.jpg`. Give Practice the same path in the same PR, since
  it is the same bug.
- **Downscale in the browser** before upload (canvas to JPEG, longest edge about 2000 px).
  Fewer image tokens, and no HEIC problem in browsers that can decode it. One shared client
  helper, used by Practice too.
- **HEIC.** `app/practice/new-session-form.tsx` lists `image/heic` in `accept` and the server
  then rejects it. Leave HEIC out of `accept` for the journal, keep the server-side type check
  as the fallback, and test on the phone.
- `maxDuration` on the journal actions' route (only `app/mcp/route.ts` sets one today).

Photos are stored like practice photos: public Blob URLs with an unguessable path.

## Connector and instructions (phase 3)

- `get_journal_entries {id? | from?, to?, limit?, include_text?}`: so a chat tutor can read
  recent entries and their corrections.
- `log_journal_entry {...}`: a review done in a claude.ai chat lands in the same tables
  (`surface: 'claude-ai'`), including entries he photographs for the chat.
- `get_journal_report {window_days?}`.
- Add `writing` to `STUDY_ACTIVITIES` so `log_study` accepts it.
- `VocabSighting` gains an optional `entryId`, optional for the same reason `asMet` is.
- A "Journal" section in `docs/claude-ai-project-instructions.md` (below the `---`), and a
  server version bump.
- Hindsight mirror: one document per closed entry (`journal:<id>`: date, corrections summary).

## Phases

Each is shippable alone. Phases 0 and 0b are independent and can run in parallel.

- **0 — Login (settled 2026-12-19: Better Auth).** `better-auth` with the Drizzle adapter on
  the existing Neon database (tables `user`, `session`, `account`, `verification`), email +
  password, one user, sign-up disabled and an owner-email hook as a second lock, a
  `scripts/auth-create-user.mjs` seed. Env: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`,
  `HUB_OWNER_EMAIL`, `AUTH_TRUSTED_ORIGINS`. A `proxy.ts` at the project root (this Next
  version's name for middleware) does the optimistic cookie check and redirects to `/login`
  for everything except `/login`, `/api/auth/*`, `/mcp`, `/api/cron/*` and static assets. The
  proxy is not the gate: `requireSession()` and friends in `lib/auth.ts` are called in every
  page, server action and route handler (including `/queue/export`), which is where the Next
  docs say the real check belongs. Passkeys (`@better-auth/passkey`) come after the custom
  domain, because they bind to it. Update the Auth note in `SETUP.md`.
- **0b — Rename and model.** Two small PRs: the home-page rename from A, and `lib/models.ts`
  with every call moved to `claude-opus-5-5` with explicit effort.
- **1 — Typed journal, end to end.** `journal_entries` and `journal_corrections`; the three
  pages; `review` and `recheck`; hints, self-correct, reveal; natural version with furigana;
  dismiss; queue a word; delete; the feed entry.
- **2 — Handwritten.** Client-side Blob upload with browser downscale (Practice too);
  `transcribe`; the transcription review; circled kana; the photo on the entry.
- **3 — Ledger.** Evidence on close; the journal report; `output_cards` with an export that
  mirrors `/queue/export` (front: English prompt and hint; back: Japanese and reading); the
  connector tools, instructions and version bump; the Hindsight document.
- **4 — Extras**, below, in this order unless Eric reorders them.

## Recommended extras

1. **Teacher pass.** A print view of an entry (the approach of `app/insights/print.css`) and
   corrections added by hand with `source: 'teacher'`. Cheap, and he wants to show entries to
   a teacher as well as an AI.
2. **Pattern digest.** When the same category and item turns up in three entries, offer a
   one-click insight with the text prefilled. Offered, never logged automatically.
3. **Targeted prompts.** "Suggest a prompt" takes one or two items from the weak list or from
   recently studied lesson items and asks for sentences that need them.
4. **Three feeders for output cards.** Journal sentences first; then a "make a card" button on
   Workshop's saved sentences, and on insights tagged `real-world-japanese`.
5. **Rewrite from memory.** Some days after closing, show the English gloss and ask for the
   entry again; compare with the natural version.
6. **Listen back.** Audio of the natural version for shadowing. Needs a hosted TTS: sprint
   audio is made locally with macOS `say` in `scripts/tts-sprint.mjs`, which cannot run on
   Vercel.
7. **Kanji by hand.** From handwritten entries, the kanji he circled against the ones he
   wrote: a small "cannot write yet" list.
8. **Calendar and streak** on `/journal`.

## Decisions

| # | Question | Decision |
|---|---|---|
| 1 | Name | New feature is "Journal" at `/journal`; home page becomes "Home" |
| 2 | Explanation language | English |
| 3 | Strictness | All errors; at most three naturalness notes per entry |
| 4 | Self-correction rounds | One, then reveal; new errors in the revision go to `revision_notes` |
| 5 | Evidence | `exposure` only, written on close; raises "touched %" only |
| 6 | Photos | Public, unguessable Blob URLs, as practice photos are; uploaded from the browser |
| 7 | Entries per day | Any number |
| 8 | Delete | Allowed (unlike the vocab queue): entry, corrections, photos, evidence |
| 9 | Model | `claude-opus-5-5` everywhere, from `lib/models.ts`, explicit effort |
| 10 | Login | Better Auth, email + password, single user; `proxy.ts` redirect plus `requireSession()` at every entry point; passkeys after the custom domain |

## Chat (a separate plan, 11)

There is no chat in the Hub today. The October build plan (kept in the claude.ai project as
`STUDY_LEDGER_PLAN.md`, not in this repo) lists an embedded chat as a goal; nothing for it is
in `main`.
The outline, so the journal is built ready for it:

- Tables `chat_threads` and `chat_messages` (content blocks as jsonb, so tool calls and images
  survive a reload). A thread can carry a context reference (`journal_entry:<id>`,
  `session:<id>`).
- A streaming route handler. System prompt: the served instructions
  (`lib/served-instructions.ts`) plus a short Hub addendum, so the in-app tutor follows the
  same rules as the claude.ai project.
- Tools, two ways. (a) Point the Messages API's MCP connector at the Hub's own `/mcp`: no
  refactor, and it is what the October plan chose; check the current request shape in the API
  docs. (b) Move the tool definitions out of `app/mcp/route.ts` into a shared registry that
  both `/mcp` and the chat route call in-process: more work, no HTTP hop. Start with (a).
- Persistence: thread list, resume, image input through the journal's upload helper, prompt
  caching for the instructions block, compaction of old turns.
- It needs phase 0 first.
- The journal hook: "Ask about this" on a correction opens a thread with the entry attached.

## Not doing

- No grading of entries and no score per entry. Counts only.
- No automatic insights, queue rows or cards. Each is one click, and his decision.
- No real journal text in tests, fixtures or docs. The repo is public; use invented sentences.

## Checks

`npm test`, `npx tsc --noEmit`, `npm run lint`. Unit tests for `lib/journal-core.ts`: anchoring
(`quote` + `occurrence`, repeated quotes, a quote that is not found, derived offsets), status
transitions, outcome counting with dismissed corrections left out, hint rendering that never
includes the fix. One manual pass per phase on the phone.
