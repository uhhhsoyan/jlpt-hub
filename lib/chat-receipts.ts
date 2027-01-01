/**
 * Receipts for the tutor's tool calls (docs/plans/11-journal-v2.md, "Acting"): a one-line
 * human summary of what ran, and the inverse call when there is a safe one. Pure; reads the
 * tools' JSON results as lib/mcp-server.ts returns them (ok() = pretty-printed JSON).
 */

export interface UndoCall {
  tool: string;
  input: Record<string, unknown>;
}

type Input = Record<string, unknown>;

function asInput(v: unknown): Input {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Input) : {};
}

function parseResult(text: string): Input | null {
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Input) : null;
  } catch {
    return null;
  }
}

/** "get_vocab_queue" → "vocab queue"; "some_tool" → "Some tool" with `capital`. */
export function humanizeTool(name: string, capital = true): string {
  const words = name.replace(/[_-]+/g, " ").trim();
  return capital ? words.charAt(0).toUpperCase() + words.slice(1) : words;
}

function listWords(texts: string[]): string {
  if (texts.length === 0) return "";
  if (texts.length <= 3) return texts.join(", ");
  return `${texts.slice(0, 2).join(", ")} and ${texts.length - 2} more`;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

const LOOKUP_NAMES: Record<string, string> = {
  get_instructions: "Read the instructions",
  find_items: "Looked up library items",
  list_sessions: "Looked up sessions",
  list_sources: "Looked up sources",
  sync_status: "Checked sync status",
  memory_recall: "Searched memory",
  memory_reflect: "Asked memory",
  get_journal_report: "Looked up journal report",
};

/** The receipt line for a call that ran without error. */
export function summarizeToolCall(name: string, input: unknown, resultText: string): string {
  const args = asInput(input);
  const result = parseResult(resultText);
  switch (name) {
    case "queue_vocab": {
      const words = Array.isArray(args.words) ? args.words.map((w) => asInput(w).text).filter((t): t is string => typeof t === "string") : [];
      const bumpedOnly = result && result.queued === 0 && typeof result.bumped === "number" && result.bumped > 0;
      return `${bumpedOnly ? "Seen again" : "Queued"} ${listWords(words) || plural(words.length, "word")}`;
    }
    case "log_insight":
      return "Logged insight";
    case "update_insight":
      return "Updated insight";
    case "delete_insight":
      return "Deleted insight";
    case "log_study": {
      const activity = typeof args.activity === "string" ? args.activity : "study";
      const minutes = typeof args.minutes === "number" ? `${args.minutes} min ` : "";
      return `Logged ${minutes}${activity}`;
    }
    case "log_attempts": {
      const n = Array.isArray(args.attempts) ? args.attempts.length : 0;
      return `Logged ${plural(n, "attempt")}`;
    }
    case "log_journal_entry":
      return "Logged journal entry";
    case "update_vocab_queue": {
      const n = Array.isArray(args.ids) ? args.ids.length : Array.isArray(args.edits) ? args.edits.length : 0;
      const status = typeof args.status === "string" ? ` → ${args.status}` : "";
      return `Updated ${plural(n, "queue row")}${status}`;
    }
    case "update_session":
      return "Updated session";
    case "update_attempt":
      return `Updated attempt${typeof args.number === "number" ? ` ${args.number}` : ""}`;
    case "relink_tags":
      return "Relinked tags";
    case "send_feedback":
      return "Filed feedback";
    case "update_feedback":
      return "Updated feedback";
  }
  if (LOOKUP_NAMES[name]) return LOOKUP_NAMES[name];
  if (name.startsWith("get_")) return `Looked up ${humanizeTool(name.slice(4), false)}`;
  return humanizeTool(name);
}

/** The receipt line for a call that returned an error: the tool and the error's first line. */
export function summarizeToolError(name: string, resultText: string): string {
  const first = resultText.split("\n")[0].trim();
  const clipped = first.length > 90 ? `${first.slice(0, 89)}…` : first;
  return `${humanizeTool(name)} failed${clipped ? `: ${clipped}` : ""}`;
}

/** The approval card's line: what the call will do if approved. */
export function summarizeIntent(name: string, input: unknown): string {
  const args = asInput(input);
  switch (name) {
    case "delete_insight":
      return "Delete an insight permanently";
    case "update_session": {
      const fields = ["mode", "label", "taken_at", "source"].filter((k) => args[k] !== undefined);
      return `Change a logged session${fields.length ? ` (${fields.join(", ")})` : ""}`;
    }
    case "update_attempt": {
      const fields = Object.keys(args).filter((k) => !["session_id", "number", "part", "position"].includes(k));
      const n = typeof args.number === "number" ? ` ${args.number}` : "";
      return `Change logged attempt${n}${fields.length ? ` (${fields.join(", ")})` : ""}`;
    }
    case "relink_tags":
      return "Relink every unresolved tag to the library";
  }
  return humanizeTool(name);
}

/**
 * The call that reverses a receipt, or null. Only calls with an exact inverse get one:
 * queue_vocab → skip the rows it created (rows it only bumped existed before and are left);
 * log_insight → delete the insight it returned.
 */
export function undoFor(name: string, _input: unknown, resultText: string): UndoCall | null {
  const result = parseResult(resultText);
  if (!result) return null;
  if (name === "queue_vocab") {
    const words = Array.isArray(result.words) ? result.words.map(asInput) : [];
    const ids = words.filter((w) => w.created === true && typeof w.id === "string").map((w) => w.id as string);
    return ids.length ? { tool: "update_vocab_queue", input: { ids, status: "skipped" } } : null;
  }
  if (name === "log_insight") {
    return typeof result.id === "string" ? { tool: "delete_insight", input: { insight_id: result.id } } : null;
  }
  return null;
}
