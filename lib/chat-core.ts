/**
 * The tutor's pure core (docs/plans/11-journal-v2.md, phase C): the NDJSON framing of the chat
 * stream, the system prompt, the selection quote, and the history rules that make the stored
 * content blocks replay as a valid Messages API conversation. No DB, no SDK values, relative
 * imports only, so it unit-tests under plain `node --test`.
 */
import type { BetaMessageParam, BetaTextBlockParam, BetaToolResultBlockParam, BetaToolUseBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { ChatContentBlock, ChatRole, ChatSelection, ChatStreamEvent } from "./types.ts";

/** Tools that change or delete what is already recorded: the tutor asks first (Approve / Skip). */
export const HARD_TO_UNDO: ReadonlySet<string> = new Set(["delete_insight", "update_session", "update_attempt", "relink_tags"]);

/** Model turns one request may run before it stops (a runaway tool loop ends here). */
export const MAX_TURNS_PER_REQUEST = 12;

export const TITLE_CHARS = 40;
export const MAX_MESSAGE_CHARS = 8000;

// ---- NDJSON framing ----------------------------------------------------------------------------

/** One event as one line. JSON.stringify never emits a raw newline, so a line is one event. */
export function encodeEvent(event: ChatStreamEvent): string {
  return `${JSON.stringify(event)}\n`;
}

/**
 * Splits a byte stream's decoded text back into events; chunks may end mid-line. Blank lines
 * are skipped; a line that is not JSON becomes an `error` event rather than a throw.
 */
export class NdjsonDecoder {
  private buffer = "";

  push(chunk: string): ChatStreamEvent[] {
    this.buffer += chunk;
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() ?? "";
    return lines.flatMap((line) => parseLine(line));
  }

  /** The last line when the stream ended without a trailing newline. */
  flush(): ChatStreamEvent[] {
    const rest = this.buffer;
    this.buffer = "";
    return parseLine(rest);
  }
}

function parseLine(line: string): ChatStreamEvent[] {
  const trimmed = line.trim();
  if (!trimmed) return [];
  try {
    return [JSON.parse(trimmed) as ChatStreamEvent];
  } catch {
    return [{ t: "error", message: "The stream sent a line that is not JSON." }];
  }
}

// ---- Threads and the learner's message -----------------------------------------------------------

/** A new thread's title: the first 40 characters of the first message, whitespace collapsed. */
export function titleFromMessage(message: string): string {
  const flat = message.replace(/\s+/g, " ").trim();
  if (!flat) return "New thread";
  const chars = Array.from(flat);
  return chars.length <= TITLE_CHARS ? flat : `${chars.slice(0, TITLE_CHARS).join("").trimEnd()}…`;
}

export function formatSelection(selection: ChatSelection): string {
  return `「${selection.quote}」 (chars ${selection.start}–${selection.end})`;
}

/** Longest hidden "about" line the page may attach to a message (which margin note it came from). */
export const MAX_ABOUT_CHARS = 600;

const ABOUT_PREFIX = "[Hub: about] ";

/**
 * The learner's text as stored and sent: the selection quoted on its own first line, then the
 * Hub's hidden "about" line when the page attached one (the margin note the tutor was opened
 * from), then the message. The panel never shows the about line; the model reads all three.
 */
export function userMessageText(message: string, selection?: ChatSelection | null, about?: string | null): string {
  const body = message.trim();
  const parts: string[] = [];
  if (selection) parts.push(formatSelection(selection));
  const line = about ? cleanAbout(about) : "";
  if (line) parts.push(`${ABOUT_PREFIX}${line}`);
  parts.push(body);
  return parts.join("\n\n");
}

/** An about line as stored: one line, whitespace collapsed, clipped to MAX_ABOUT_CHARS. */
export function cleanAbout(raw: string): string {
  const flat = raw.replace(/\s+/g, " ").trim();
  const chars = Array.from(flat);
  return chars.length <= MAX_ABOUT_CHARS ? flat : `${chars.slice(0, MAX_ABOUT_CHARS - 1).join("").trimEnd()}…`;
}

const SELECTION_LINE = /^「([\s\S]*)」 \(chars (\d+)–(\d+)\)$/;

/** The inverse of userMessageText, for rendering the chip on a stored message (the about line is not shown). */
export function parseUserText(text: string): { selection: ChatSelection | null; about: string | null; message: string } {
  let rest = text;
  let selection: ChatSelection | null = null;
  const split = rest.indexOf("\n\n");
  const m = SELECTION_LINE.exec(split === -1 ? rest : rest.slice(0, split));
  if (m) {
    selection = { quote: m[1], start: Number(m[2]), end: Number(m[3]) };
    rest = split === -1 ? "" : rest.slice(split + 2);
  }
  let about: string | null = null;
  if (rest.startsWith(ABOUT_PREFIX)) {
    const end = rest.indexOf("\n\n");
    about = (end === -1 ? rest : rest.slice(0, end)).slice(ABOUT_PREFIX.length);
    rest = end === -1 ? "" : rest.slice(end + 2);
  }
  return { selection, about, message: rest };
}

/** Body validation for POST /api/chat; returns the problem or null. */
export function validateSelection(v: unknown): ChatSelection | null | "invalid" {
  if (v == null) return null;
  if (typeof v !== "object") return "invalid";
  const s = v as Record<string, unknown>;
  if (typeof s.quote !== "string" || !s.quote.trim() || s.quote.length > 2000) return "invalid";
  if (!Number.isInteger(s.start) || !Number.isInteger(s.end)) return "invalid";
  const start = s.start as number;
  const end = s.end as number;
  if (start < 0 || end < start) return "invalid";
  return { quote: s.quote, start, end };
}

// ---- System prompt -------------------------------------------------------------------------------

/**
 * Block 2: what differs from the claude.ai project. Block 1 (the served instructions) is the
 * same text claude.ai gets, so the voice and the logging rules are one source of truth.
 */
export const HUB_ADDENDUM = `## You are the tutor inside the Hub

You are talking to the learner inside the JLPT Hub web app, not in claude.ai. The learner is signed in; the jlpt-hub tools above are connected and act on the same study ledger. The instructions above already are the result of get_instructions, so do not call it.

- Prefer calling a tool over telling the learner to do something themselves: queue the word, log the insight, look up the weak list, read the entry.
- Every tool call is shown to the learner as a small receipt card (what ran, a one-line summary, Undo where it can be undone). Do not restate at length what you did; one short clause is enough.
- Calls that change or delete something already recorded (delete_insight, update_session, update_attempt, relink_tags) wait for the learner to approve. If one is skipped, accept that and carry on.
- Where a tool takes a \`source\` or \`surface\` naming where the call came from, pass \`hub\`.
- Follow the hygiene rules above in everything you write and log.
- Explain in English with Japanese examples. Give readings in kana when the learner asks, or for a word above their level. Keep answers short and conversational, like a teacher at the learner's desk; use a list only when the content is a list.
- A quoted span at the start of a message, written 「…」 (chars start–end), is what the learner selected in the attached text; the offsets index into that text. Answer about that span first.
- A line starting \`[Hub: about]\` is added by the Hub, not typed by the learner: it names the margin note (a correction or a 花丸) they opened you from. Build on that note rather than explaining it again from scratch, and if it says the fix is not revealed yet, help them find it without giving it away unless they ask for the answer.`;

/** What the tutor sees of a journal entry (a structural subset of the entry page's data). */
export interface EntryContext {
  id: string;
  date: string;
  status: string;
  medium: string;
  intent: string | null;
  text: string;
  revisedText: string | null;
  overall: string | null;
  naturalText: string | null;
  naturalReading: string | null;
  gloss: string | null;
  corrections: {
    quote: string;
    start: number;
    end: number;
    fix: string;
    severity: string;
    category: string;
    explanation: string;
    outcome: string;
    attempt: string | null;
  }[];
  notes: { kind: string; author: string; quote: string; body: string; resolved: boolean }[];
}

/** Block 3: the attached entry, as plain labelled text. */
export function entryContextText(e: EntryContext): string {
  const lines: string[] = [
    "## The attached journal entry",
    "",
    "This thread is about one of the learner's journal entries. Offsets are character indices into the text below.",
    "",
    `- id: ${e.id}`,
    `- date: ${e.date}`,
    `- status: ${e.status} (${e.medium})`,
  ];
  if (e.intent) lines.push(`- what they meant (English): ${e.intent}`);
  lines.push("", "### Text", "", e.text || "(empty)");
  if (e.revisedText) lines.push("", "### Their self-corrected version", "", e.revisedText);
  if (e.overall) lines.push("", "### Teacher's overall comment", "", e.overall);
  if (e.corrections.length) {
    lines.push("", "### Corrections");
    for (const c of e.corrections) {
      const fix = c.fix === "" ? "(delete)" : c.fix;
      const attempt = c.attempt ? `; their try: 「${c.attempt}」` : "";
      lines.push(
        `- 「${c.quote}」 (chars ${c.start}–${c.end}) → 「${fix}」 [${c.severity}, ${c.category}, outcome ${c.outcome}${attempt}]: ${c.explanation}`,
      );
    }
  }
  const notes = e.notes.filter((n) => n.body.trim() || n.quote);
  if (notes.length) {
    lines.push("", "### Praise and notes");
    for (const n of notes) {
      const quote = n.quote ? `「${n.quote}」 ` : "";
      lines.push(`- ${n.kind} by ${n.author}${n.resolved ? " (resolved)" : ""}: ${quote}${n.body}`);
    }
  }
  if (e.naturalText) {
    lines.push("", "### Natural version", "", e.naturalText);
    if (e.naturalReading) lines.push(`Reading: ${e.naturalReading}`);
    if (e.gloss) lines.push(`Gloss: ${e.gloss}`);
  }
  return lines.join("\n");
}

/** The system blocks: instructions (cached), the Hub addendum, then the context when there is one. */
export function buildSystemPrompt(instructions: string, contextText: string | null): BetaTextBlockParam[] {
  const blocks: BetaTextBlockParam[] = [
    { type: "text", text: instructions, cache_control: { type: "ephemeral" } },
    { type: "text", text: HUB_ADDENDUM },
  ];
  if (contextText) blocks.push({ type: "text", text: contextText });
  return blocks;
}

// ---- History -------------------------------------------------------------------------------------

export interface StoredMessage {
  id: string;
  role: ChatRole;
  content: ChatContentBlock[];
}

/**
 * Stored rows → Messages API messages. Rows are append-only, so one logical turn may span
 * several rows (a tool result per row, an approval's result later, the learner's text after
 * skipped calls): consecutive rows of one role merge into one message, and within a user
 * message tool_result blocks go first, as the API requires.
 */
export function toApiMessages(rows: StoredMessage[]): BetaMessageParam[] {
  const out: BetaMessageParam[] = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    if (last && last.role === row.role) {
      (last.content as ChatContentBlock[]).push(...row.content);
    } else {
      out.push({ role: row.role, content: [...row.content] });
    }
  }
  for (const m of out) {
    if (m.role !== "user") continue;
    const blocks = m.content as ChatContentBlock[];
    m.content = [...blocks.filter((b) => b.type === "tool_result"), ...blocks.filter((b) => b.type !== "tool_result")];
  }
  return out;
}

/** The last assistant row's tool_use blocks that no later row answers: what still waits. */
export function pendingToolUses(rows: StoredMessage[]): BetaToolUseBlockParam[] {
  let lastAssistant = -1;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].role === "assistant") {
      lastAssistant = i;
      break;
    }
  }
  if (lastAssistant === -1) return [];
  const answered = new Set<string>();
  for (const row of rows.slice(lastAssistant + 1)) {
    for (const b of row.content) if (b.type === "tool_result") answered.add(b.tool_use_id);
  }
  return rows[lastAssistant].content.filter(
    (b): b is BetaToolUseBlockParam => b.type === "tool_use" && !answered.has(b.id),
  );
}

export function toolResultBlock(toolUseId: string, text: string, isError: boolean): BetaToolResultBlockParam {
  return { type: "tool_result", tool_use_id: toolUseId, content: text || "(no output)", ...(isError ? { is_error: true } : {}) };
}

export const SKIPPED_BY_LEARNER = "The learner skipped this call; it was not run. Do not retry it unless they ask.";
export const SUPERSEDED_BY_MESSAGE = "The learner sent a new message instead of approving this call; it was not run.";

/** The text of a tool_result block, whichever shape its content has. */
export function toolResultText(block: BetaToolResultBlockParam): string {
  const c = block.content;
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c.map((p) => (p.type === "text" ? p.text : "")).join("\n\n");
}

/**
 * A note the Hub adds to the conversation (the model sees it as the learner's turn): today only
 * an Undo. The marker names the tool call so the view can mark its receipt undone.
 */
export function hubNoteText(kind: "undid", toolUseId: string, summary: string): string {
  return `[Hub: ${kind} ${toolUseId}] The learner undid this: ${summary}.`;
}

const HUB_NOTE = /^\[Hub: (undid) ([^\]\s]+)\]/;

export function parseHubNote(text: string): { kind: "undid"; toolUseId: string } | null {
  const m = HUB_NOTE.exec(text);
  return m ? { kind: m[1] as "undid", toolUseId: m[2] } : null;
}

// ---- Request bodies ------------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export interface ChatRequestBody {
  threadId: string | null;
  message: string;
  context: { kind: "journal_entry"; id: string } | null;
  selection: ChatSelection | null;
  /** The hidden line naming the margin note the tutor was opened from (userMessageText). */
  about: string | null;
}

/** POST /api/chat's body, validated; a string is the 400 message. */
export function parseChatBody(raw: unknown): ChatRequestBody | string {
  if (!raw || typeof raw !== "object") return "Expected a JSON object.";
  const b = raw as Record<string, unknown>;
  if (typeof b.message !== "string" || !b.message.trim()) return "message is required.";
  if (b.message.length > MAX_MESSAGE_CHARS) return `message is longer than ${MAX_MESSAGE_CHARS} characters.`;
  if (b.threadId != null && !isUuid(b.threadId)) return "threadId must be a uuid.";
  let context: ChatRequestBody["context"] = null;
  if (b.context != null) {
    const c = b.context as Record<string, unknown>;
    if (typeof c !== "object" || c.kind !== "journal_entry" || !isUuid(c.id)) return "context must be {kind: \"journal_entry\", id: uuid}.";
    context = { kind: "journal_entry", id: c.id };
  }
  const selection = validateSelection(b.selection);
  if (selection === "invalid") return "selection must be {quote, start, end} with 0 ≤ start ≤ end.";
  if (b.about != null && (typeof b.about !== "string" || b.about.length > MAX_ABOUT_CHARS * 2)) return "about must be a short string.";
  const about = typeof b.about === "string" ? cleanAbout(b.about) || null : null;
  return { threadId: (b.threadId as string | undefined) ?? null, message: b.message, context, selection, about };
}

/** POST /api/chat/approve's body. */
export function parseApproveBody(raw: unknown): { threadId: string; toolUseId: string; approve: boolean } | string {
  if (!raw || typeof raw !== "object") return "Expected a JSON object.";
  const b = raw as Record<string, unknown>;
  if (!isUuid(b.threadId)) return "threadId must be a uuid.";
  if (typeof b.toolUseId !== "string" || !b.toolUseId || b.toolUseId.length > 200) return "toolUseId is required.";
  if (typeof b.approve !== "boolean") return "approve must be true or false.";
  return { threadId: b.threadId, toolUseId: b.toolUseId, approve: b.approve };
}
