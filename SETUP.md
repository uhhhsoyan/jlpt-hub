# JLPT Hub — setup

Next.js 16 + Tailwind v4 + Drizzle/Neon + Claude (Anthropic API). First feature: the **Sentence Workshop** (English → JLPT N5/N4 Japanese + faithful version + level breakdown, with save/browse).

## 1. Environment

Secrets live in the Vercel project (`jlpt-hub`) and are pulled into `.env.local`; nothing is hand-edited.

```bash
npm i -g vercel && vercel login          # once
vercel link --yes --project jlpt-hub     # once per clone
npm run env:pull                         # writes .env.local from the Development environment
```

To add or change a value, store it on Vercel as a plain (pullable) variable in all three environments, then pull again. The script prompts for the value with hidden input so you can paste it from a browser without opening an editor:

```bash
npm run env:set -- DATABASE_URL ANTHROPIC_API_KEY      # prompts per name
npm run env:set -- CRON_SECRET=$(openssl rand -hex 32) # inline value
npm run env:pull
```

Values that were stored as **Sensitive** on Vercel can never be read back by `env:pull` (they come down as empty strings). `env:set` replaces such a variable with a plain one, so re-enter the value from its source:

- **`DATABASE_URL`** — Neon pooled connection string: [console.neon.tech](https://console.neon.tech) → project → Connect, or Vercel → Storage → the Neon database → `.env.local` tab. Generation works without this; **saving/browsing** needs it.
- **`ANTHROPIC_API_KEY`** — [console.anthropic.com](https://console.anthropic.com) → API keys (existing keys can't be viewed; create a new one). This is **API billing**, separate from any claude.ai Pro/Max subscription. Add a payment method / prepaid credits and set a spend limit while you're there. Generation uses `claude-opus-5-5` (set once in `lib/models.ts`).
- **`BLOB_READ_WRITE_TOKEN`** *(optional locally)* — Vercel → Storage → the Blob store → `.env.local` tab. See "Photo uploads" below.
- **`WANIKANI_TOKEN`** *(optional)* — [wanikani.com/settings/personal_access_tokens](https://www.wanikani.com/settings/personal_access_tokens).
- **`BUNPRO_API_KEY`** *(optional)* — from [bunpro.jp/settings/api](https://bunpro.jp/settings/api), enables the read-only Bunpro grammar sync (see `docs/plans/05-bunpro-sync.md`).
- **`BETTER_AUTH_SECRET`**, **`BETTER_AUTH_URL`**, **`HUB_OWNER_EMAIL`**, **`AUTH_TRUSTED_ORIGINS`** — the login; see "Auth" below.
- **`MCP_TOKEN`** — see "Study ledger (MCP)" below. **`CRON_SECRET`** — any random string, only used by Vercel Cron.
- **`WHISPER_MODEL` / `WHISPER_CLI`** — local only (Listening Mine); `env:pull` overwrites `.env.local`, so put these in `.env.development.local` instead.

`.env.example` documents every variable.

## 2. Database

Once `DATABASE_URL` is set, create the table:

```bash
npm run db:push       # applies lib/db/schema.ts to the database
# npm run db:studio   # optional: browse the data
```

## 3. Run

```bash
npm run dev           # http://localhost:3000
```

You can generate sentences as soon as the API key is set. Saving lights up once the DB is connected.

## 4. Checks

```bash
npx tsc --noEmit      # typecheck
npm run lint          # eslint
```

## Auth

The app has its own login: [Better Auth](https://www.better-auth.com) with email + password, for
one user. Every page, server action and `/queue/export` needs a signed-in session. `proxy.ts`
sends signed-out visitors to `/login` (it only checks that the session cookie exists), and
`requireSession()` / `requireActionSession()` / `requireRouteSession()` (`lib/auth.ts`) validate
the session against the database in every page, action and route. Sessions live in the
`session` table for 30 days, refreshed daily while you use the app, with a 5-minute signed
cookie cache in front. Sign out is at the bottom of the sidebar; it deletes that session row.

There is no sign-up: `disableSignUp` is on, and a database hook refuses any user whose email is
not `HUB_OWNER_EMAIL` (`lib/auth-instance.ts`).

**Env** (all but the last are required; with any unset nobody can sign in, and `/login` names
the missing ones):

- **`BETTER_AUTH_SECRET`** — signs Better Auth's cookies. `openssl rand -base64 32`.
- **`BETTER_AUTH_URL`** — this environment's public origin, no trailing slash:
  `http://localhost:3000` in development, the production host in production and preview.
- **`HUB_OWNER_EMAIL`** — the one account allowed to exist.
- **`AUTH_TRUSTED_ORIGINS`** *(optional)* — more origins allowed to call `/api/auth/*`, comma
  separated (the `vercel.app` host next to a custom domain). `BETTER_AUTH_URL` is always trusted.

**First time** (and on a fresh database):

```bash
npm run env:set -- BETTER_AUTH_SECRET=$(openssl rand -base64 32) HUB_OWNER_EMAIL \
  BETTER_AUTH_URL=https://nihongo.uhhhsoyan.com AUTH_TRUSTED_ORIGINS=https://nihongo.uhhhsoyan.com,https://jlpt-hub-gules.vercel.app
VERCEL_ENVS=development npm run env:set -- BETTER_AUTH_URL=http://localhost:3000
npm run env:pull
npm run db:push            # creates the user, session, account and verification tables
npm run auth:create-user   # prompts (hidden) for the owner's password, min 12 characters
```

`auth:create-user` builds the same Better Auth instance with sign-up switched on and calls
`signUpEmail` server-side; any email other than `HUB_OWNER_EMAIL` is refused. To change the
password, delete the user row (its account and sessions cascade) and run it again.

**Rotating the secret:** `npm run env:set -- BETTER_AUTH_SECRET=$(openssl rand -base64 32)`,
`npm run env:pull`, redeploy. Every browser is signed out (cookies no longer verify); the
password is unaffected. To end sessions without rotating, `delete from "session";`.

**Not behind the login:** `/mcp` (`MCP_TOKEN`) and `/api/cron/*` (`CRON_SECRET`) keep their own
bearer tokens; `/api/auth/*` are Better Auth's endpoints; static files under `public/` are
public. Vercel Deployment Protection stays **off** (claude.ai cannot pass it to reach `/mcp`).

**Later:** passkeys (Better Auth's passkey plugin) come after the move to the custom domain,
since a passkey is bound to the domain it was created on.

## Notes / next steps

- **v1.5 — vocabulary validation loop:** tokenize the N4 output (kuromoji/Sudachi) and check every word against an N4 vocab list, re-prompting on out-of-range words. Prompting alone doesn't perfectly hold the level; this makes it rigorous. Grammar-level tags stay best-effort.
- **Later:** WaniKani progress panel (server-side token pull), and an export bridge from saved sentences into the `anki-tools` pipeline (audio + Anki cards).

## Listening Mine (local only)

The **Mine** tab pulls sentence-level audio clips out of a YouTube video (yt-dlp → Whisper → ffmpeg). These binaries can't run on Vercel, so this feature only works when you run the app locally.

One-time setup:

```bash
brew install yt-dlp ffmpeg whisper-cpp        # if not already installed
# Download a Japanese-capable ggml model, e.g. large-v3-turbo (~1.5 GB):
mkdir -p ~/models && cd ~/models
curl -L -o ggml-large-v3-turbo.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
```

Then in `.env.local`:

```
WHISPER_MODEL=/Users/<you>/models/ggml-large-v3-turbo.bin
# WHISPER_CLI=whisper-cli   # only if the binary isn't named whisper-cli
```

Also run `npm run db:push` once so the `clips` table exists. Clips are written to `public/mined/` (gitignored) and served locally. A full video takes a couple of minutes to transcribe. For higher Japanese accuracy, a kotoba-whisper ggml model can be dropped in later — just point `WHISPER_MODEL` at it.

## Deploy (when ready)

```bash
npx vercel            # link + deploy; set env vars in the Vercel dashboard
```

## Study ledger (MCP)

The Hub exposes its study ledger as an MCP server at `/mcp` (Streamable HTTP, stateless,
JSON responses) so Claude can log reviewed practice pages from anywhere — the claude.ai
project, Claude Code, the mobile app — instead of appending to a CSV. Tools:
`get_instructions`, `log_attempts` (with `mode` practice|lesson), `log_insight`,
`get_insights`, `find_items`, `relink_tags`, `update_session`, `update_attempt`,
`update_insight`, `delete_insight`, `get_weakness_report`, `get_readiness`,
`get_lesson_review`, `list_sessions`, `sync_status`, `list_sources`, `log_study`,
`queue_vocab`, `get_vocab_queue`, `update_vocab_queue` (status, or per-row `edits`),
`send_feedback`, `get_feedback`, `update_feedback` (the feedback inbox, below), and the memory
tools `memory_recall` / `memory_reflect`.
Source: `lib/mcp-server.ts` (tools; `app/mcp/route.ts` is the HTTP endpoint), write path in `lib/ledger.ts`, tag matching in `lib/item-match.ts`.
`get_instructions` serves the claude.ai-side instructions from
`docs/claude-ai-project-instructions.md` (the block below its first `---`; traced into the
`/mcp` function by `outputFileTracingIncludes` in `next.config.ts`), so the project itself
holds only a short stub.

1. **Token.** `npm run env:set -- MCP_TOKEN=$(openssl rand -hex 32)` then `npm run env:pull`.
   The endpoint refuses everything while the var is unset.
2. **Schema.** `npm run db:push` adds `practice_sessions.surface/timed/mode`,
   `practice_questions.level/root_cause/note/meta`, `items.aliases`, and the `insights`
   table. Then `npm run db:seed` (aliases and hand-curated items live in
   `data/seed/grammar.json` / `vocab-extra.json`) and `npm run db:relink` to attach any
   tags that were logged before their item or alias existed.
   Study sources (`/sources`, `list_sources`, `log_study`): `npm run db:seed-sources` then `npm run db:backfill-sources`; see `docs/plans/08-study-sources.md`.
3. **claude.ai** (web, desktop, mobile share one connector): Settings → Connectors → Add
   custom connector → URL `https://<host>/mcp`. Authentication: choose **No sign-in** (the
   form may say it "detected" sign-in; ignore that). Add one request header: name
   `x-api-key`, value the bare token (no "Bearer" prefix); the form reserves the
   `Authorization` header for its own OAuth flow, which is why the endpoint accepts the
   token either way. Then enable it in the Japanese Study project.
   Project instructions: paste the stub from the header of
   `docs/claude-ai-project-instructions.md` into the project's custom instructions, once.
   It tells Claude to call `get_instructions` at the start of every conversation, so an
   edit to the instructions ships with the deploy and nothing is re-pasted.
   After a deploy that adds or changes tools, disconnect and reconnect the connector: a
   running claude.ai chat keeps the tool list it loaded and does not see new tools until
   then (observed after the deploy that added the vocab-queue tools). Bump
   `SERVER_INFO.version` in `lib/mcp-server.ts` (minor) whenever tools are added or changed.
4. **Claude Code:** `.mcp.json` at the repo root already points at production and reads the
   token from `$MCP_TOKEN` in your shell (`export MCP_TOKEN=…`). Or:
   `claude mcp add --transport http study-ledger https://<host>/mcp --header "Authorization: Bearer <token>"`.
5. **Smoke test** (replace host/token):
   ```bash
   curl -s -X POST https://<host>/mcp -H 'content-type: application/json' \
     -H 'accept: application/json, text/event-stream' -H "Authorization: Bearer $MCP_TOKEN" \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"sync_status","arguments":{}}}'
   ```
   `get_instructions` in place of `sync_status` checks that the instructions file made it
   into the deployed function (its header carries `hash` and `chars`; a missing file is an
   error result, never empty text).

Sessions logged through MCP land as `confirmed` (the review happened in the conversation
that logged them). `mode=lesson` marks open-book work (textbook examples, れんしゅう right
after the explanation): it is stored as `exposure` evidence and excluded from accuracy, the
weak list and the root-cause panel, so only closed-book `practice` moves those. Every
practice miss should carry a `root_cause` (`ROOT_CAUSES` in `lib/types.ts` is the preferred
list; any kebab-case label is kept) because the "Why you miss" panel on `/progress` groups
on it. Tags that match no item are kept with the question; add the item or an alias to the
seed data (`data/seed/grammar.json` for a pattern, with its Bunpro id paired in
`bunpro-crosswalk.json` so Bunpro reviews feed it too; `vocab-extra.json` for a word, or
its `aliases` list for an extra spelling on a scraped word, since the scraper rewrites
`vocab-n5/n4.json`), re-seed, and run `npm run db:relink` (or the `relink_tags` tool).
Two items sharing a headword (一日 いちにち／ついたち, 空く あく／すく) leave the bare spelling
unresolved; an alias of that spelling on one of them picks the default sense, because the
alias step runs after the headword step finds no unique hit.

**Importing the old CSV ledger.** Download `jlpt_500_ledger.csv` from the claude.ai project
files into `data/import/` (gitignored) and run `npm run db:import-ledger`. It creates one
confirmed session per date, links each `grammar_point` label to library items, writes Genki
refs onto matched grammar items, and prints anything it could not match. Re-running replaces
the previous import.

Labels are free text ("借りた vs 貸した", "kanji-reading:大人(おとな)"), so anything that is not
an exact headword is mapped to 1–3 items by Claude (needs `ANTHROPIC_API_KEY`; about 30k
input tokens, cached across batches). Answers land in `data/import/ledger-tags.json`; edit
an entry to correct a link, delete it to re-map, or pass `--no-claude` to use the cache only.

Deployment Protection must stay **off** for `/mcp` (claude.ai cannot pass a Vercel
password); the bearer token is the gate. Production currently has it off.

## Vocab queue

Words the learner did not know, wherever they came up, for Anki later: `/queue` in the Hub
(review, export TSV, mark carded / known / skipped). Fed by `vocab_gaps` on logged attempts and
the `queue_vocab` MCP tool. Table `vocab_queue` (`npm run db:push`); the pre-queue "→ Anki"
insights are imported once with `npm run db:backfill-queue`. See `docs/plans/09-vocab-queue.md`.

## Photo uploads

Practice sessions (and journal photos) are uploaded **from the browser**, not through a server
action: Next caps an action body at 1 MB and Vercel a function request at 4.5 MB, so phone
photos sent through an action fail. The form downscales each photo to JPEG (longest edge
2000 px), asks `POST /api/upload` (signed in only) for a short-lived Blob token, uploads
straight to Vercel Blob, and passes only the resulting URLs to the action. Paths are
`practice/<uuid>/page-N.jpg` and `journal/<uuid>/page-N.jpg` (`lib/upload-paths.ts`); the
uuid becomes the session or entry id.

- **Without `BLOB_READ_WRITE_TOKEN`** (plain `npm run dev`): the browser POSTs the bytes to
  `/api/upload?pathname=…` instead, and they are written under `public/practice/` or
  `public/journal/` (both gitignored).
- **Preview deployments have no `BLOB_READ_WRITE_TOKEN` today** (only Production does), so
  photo uploads on preview URLs fail (the fallback can't write to a deployed filesystem)
  until the token is added there:
  `VERCEL_ENVS=preview npm run env:set -- BLOB_READ_WRITE_TOKEN` (paste the token from Vercel
  → Storage → the Blob store), then redeploy the preview.
- HEIC is left out of the file picker's `accept`, so iPhone Safari hands over a JPEG; the
  server still refuses any type other than JPEG, PNG or WebP.

## Journal

Short entries written in Japanese, reviewed by Claude: hints first, one round of
self-correction ("Check my fixes"), then the fixes, a natural version and what was used well.
`/journal` in the Hub. Tables `journal_entries` and `journal_corrections` (`npm run db:push`;
additive, two new tables). Needs `ANTHROPIC_API_KEY`. Pure rules in `lib/journal-core.ts`,
DB access in `lib/journal.ts`, the `transcribe`, `review` and `recheck` calls in
`lib/journal-feedback.ts`. Entries are typed, or photos of a handwritten page (`/journal/new`
→ Photo, up to 4 pages): the photos upload from the browser (see "Photo uploads"),
`transcribe` reads them exactly as written, and he confirms the transcription before the
review runs. Words circled on paper (kana for a kanji he couldn't recall) come back as
`kanji-recall` corrections. See `docs/plans/10-journal.md`.

Journal v2 (`docs/plans/11-journal-v2.md`, phase A) adds per-note attempts: each correction
takes his fix on its own (`journal_corrections.attempt`, `confidence`), `recheck` judges any
subset, and `revised_text` is derived from the attempts. The review (`journal-review-v2`)
also returns an overall comment (`journal_entries.overall`) and anchors what was used well,
stored as margin notes in `journal_notes` (kind `praise`; the `used_well` jsonb is still
written as a mirror for the report and the connector). `npm run db:push` is additive: three
columns and the `journal_notes` table.

The page: `/journal` opens on today (a blank dated page, or today's entry in whatever mode it
is in), `/journal/<id>` is one entry in the same frame, and `/journal/archive` is the archive
(on a wide screen it is the rail on the left). `/journal/new` now only serves the photo path
(`?mode=photo`, the camera glyph on today's page). Components live in `app/journal/_page/`,
the paper tokens at the end of `app/themes.css` and the page CSS in `app/journal-paper.css`.
The prototypes the page follows are in `docs/design/journal-v2/`.

### Journal fonts

The learner's text and the dates are set in Klee One (400/600), the tutor's voice in Zen Old
Mincho (400/500/700), both from `next/font/google` in `app/layout.tsx` (`--font-klee`,
`--font-mincho`; `preload: false`, `display: swap`). No `japanese` subset is needed:
next/font keeps Google's CJK `unicode-range` slices, so a page downloads only the slices for
the characters it shows. Verified at build time (the CSS has ~200 CJK slice faces per family,
e.g. ranges with U+4E00) and in the dev server (the slice holding 日 comes back as a woff2 for
both families). If a future Next.js drops the slices, the fallback is a Google Fonts
`<link>` in the layout with `display=swap`; the classes `.j-klee` and `.j-mincho` fall back to
the system serif in the meantime.

## Feedback inbox

At the end of a study conversation the claude.ai chat compiles a feedback handoff (sessions
logged, fixes wanted, library gaps, connector behaviour, instruction gaps; the format is in
the "Feedback handoff" section of `docs/claude-ai-project-instructions.md`) and files it with
the `send_feedback` tool when asked ("send feedback"). It is stored in the Hub's own database,
table `session_feedback`, not in GitHub issues: the repo is public and this is personal study
data. Logic in `lib/feedback.ts`, pure rules in `lib/feedback-core.ts`.

- **Create the table once:** `npm run db:feedback-table` runs `scripts/sql/session-feedback.sql`
  (`CREATE TABLE IF NOT EXISTS` plus one index; additive, touches nothing else). Until then
  `send_feedback` fails with "not set up" and the chat gives the handoff as text instead.
- **Pick it up from Claude Code:** the `get_feedback` tool through the connector
  (`status` open by default, `id` for one item with its body), or from a terminal:
  ```bash
  npm run feedback -- list                       # open items; --status all|done|…  --limit N
  npm run feedback -- show <id>                  # the markdown body, raw
  npm run feedback -- start <id>                 # in_progress
  npm run feedback -- done <id> --resolution "PR #45, #46"
  npm run feedback -- dismiss <id> --resolution "why nothing is needed"
  ```
  Closing an item (`done`, `dismissed`) needs a resolution; `update_feedback` does the same
  through the connector.

## Hindsight (optional, local, with remote access)

A local [Hindsight](https://hindsight.vectorize.io) memory bank mirrored from the ledger, for
the memory/entity graphs and for `memory_recall` / `memory_reflect` in the MCP endpoint. The
Postgres ledger stays the only source of truth; if the container is down only the memory
tools notice (they answer `offline`). Design, auth and the Cloudflare setup:
`docs/plans/07-hindsight.md`.

```bash
# .env.local: ANTHROPIC_API_KEY, DATABASE_URL, plus HINDSIGHT_API_KEY and
# HINDSIGHT_UI_ACCESS_KEY (openssl rand -hex 32 each) so the container starts with auth.
npm run hindsight:up                 # docker container "hindsight": API 127.0.0.1:8888, UI 127.0.0.1:9999
bash scripts/hindsight.sh recreate   # after changing keys/ports (keeps the data volume)
npm run hindsight:mirror             # read-only against Neon; retains new insights/sessions (immediate)
npm run hindsight:schedule           # launchd agent: mirror 4x daily; also unschedule | schedule-status
npm run hindsight:ask -- recall ほど
npm run hindsight:ask -- reflect "What should I drill this week?"
npm run hindsight:down
```

`.mcp.json` also lists the bank's MCP endpoint (`hindsight`, bearer `HINDSIGHT_API_KEY`) for
Claude Code; it only works while the container is up.

Remote access (Phase B): cloudflared on the host (`brew install cloudflared`, then the
`cloudflared service install <token>` line from the Zero Trust dashboard) publishes the two
loopback ports as `hindsight.uhhhsoyan.com` / `hindsight-api.uhhhsoyan.com` behind Cloudflare Access.
The deployed Hub needs `HINDSIGHT_URL`, `HINDSIGHT_UI_URL`, `HINDSIGHT_API_KEY`,
`CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` (`npm run env:set -- …`); unset, the memory
tools answer `unconfigured` and the Progress page shows no graph link.
