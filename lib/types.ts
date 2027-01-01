export type JlptLevel = "N5" | "N4" | "N3" | "N2" | "N1";
export type VocabLevel = JlptLevel | "other";

export interface VocabItem {
  word: string;
  reading: string;
  meaning: string;
  level: VocabLevel;
}

export interface GrammarItem {
  pattern: string;
  level: JlptLevel;
  note: string;
}

/** Canonical study-item node: one row per N5/N4 vocab word, kanji, or grammar point. */
export type ItemKind = "vocab" | "kanji" | "grammar";

export type ItemRelation = "contains_kanji" | "related" | "prerequisite";

export type PartOfSpeech = "verb" | "i-adjective" | "na-adjective";

export interface ItemDetail {
  /** Vocab only; from the source's POS lists where available. */
  pos?: PartOfSpeech | null;
  /** Kanji only. */
  onyomi?: string | null;
  kunyomi?: string | null;
  unicode?: string;
  /** Grammar only: one curated example sentence. */
  example?: string;
  exampleReading?: string;
  exampleEnglish?: string;
  /** Set by the WaniKani sync once a subject is mapped to this item. */
  wkSubjectId?: number;
  /** Set by the Bunpro sync once a grammar point is mapped to this item. */
  bpGrammarPointId?: number;
  /** Genki (3rd edition) chapter reference, e.g. "L12"; written by the ledger import. */
  genkiRef?: string | null;
  /** Coverage flag from the ledger, e.g. "NOT-IN-GENKI". */
  genkiCoverage?: string | null;
}

/**
 * Snapshot of WaniKani level state, written on every sync (wk_snapshot singleton row).
 * Level-up happens when 90% of the current level's kanji reach guru (srs_stage >= 5).
 */
export interface WkLevelSnapshot {
  level: number;
  kanjiPassed: number;
  kanjiTotal: number;
  /** ceil(0.9 * kanjiTotal) — WaniKani's level-up bar. */
  kanjiRequired: number;
  /** ISO timestamp (string so it serializes cleanly to client components). */
  syncedAt: string;
}

/** Evidence ledger: where a study signal came from and what it says. */
export type ObservationSource =
  | "wanikani"
  | "bunpro"
  | "practice"
  | "workshop"
  | "sprint"
  | "anki"
  | "manual"
  /** Journal corrections and used-well notes, written as `exposure` when an entry is closed (lib/journal.ts). */
  | "journal";

/** External services that sync evidence in; each can be disabled and purged independently. */
export type IntegrationSource = "wanikani" | "bunpro";
export type ObservationKind = "answer" | "srs_state" | "exposure";

export type MasteryStatus = "unseen" | "learning" | "solid" | "mastered";

/** Practice sessions: photos of completed workbook/exam pages, extracted and graded. */
export type PracticeSessionStatus = "review" | "confirmed";
export type PracticeSection = "kanji" | "vocab" | "grammar" | "reading" | "listening" | "other";

/** A raw item tag proposed by extraction; itemId is set once resolved against `items`. */
export interface QuestionTag {
  kind: ItemKind;
  text: string;
  itemId: string | null;
}

/** A tag as proposed by extraction, before resolution against the items table. */
export interface ExtractedTag {
  kind: ItemKind;
  text: string;
}

/** One question as read off a photographed practice page, before item-tag resolution. */
export interface ExtractedQuestion {
  number: number;
  section: PracticeSection;
  stem: string;
  choices: string[];
  /** Index into choices; null if the answer key wasn't visible/legible. */
  correctChoice: number | null;
  /** Index into choices; null if the learner's mark wasn't visible/legible. */
  userChoice: number | null;
  explanation: string;
  tags: ExtractedTag[];
}

/** Levels the learner is actively studying; every saved sentence is tagged with one. */
export type StudyLevel = "N5" | "N4";

/** One study rendition of the input, kept within its tagged JLPT level. */
export interface SentenceVersion {
  /** Highest JLPT level the version uses: "N5" when it's pure N5, else "N4". */
  level: StudyLevel;
  japanese: string;
  /** Full kana reading of the sentence (no kanji). */
  reading: string;
  /** Literal English of THIS version, so the learner sees what the simpler Japanese says. */
  gloss: string;
  /** Content words in this version, with level tags. */
  vocab: VocabItem[];
  /** Grammar patterns in this version, with level tags. */
  grammar: GrammarItem[];
}

/** The structured object Claude returns for one English input. */
export interface GeneratedSentence {
  /**
   * Study versions of the input. One entry when the faithful translation already fits
   * within N4 (tagged with the level it actually uses); two entries — N4 first, then a
   * simpler N5 rendition — when the faithful translation needs grammar/vocab above N4.
   */
  versions: SentenceVersion[];
  /** True if versions[0] fully captures the input's meaning and nuance. */
  withinLevel: boolean;
  /** The most natural Japanese that faithfully expresses the original English, whatever its level. */
  faithful: {
    japanese: string;
    reading: string;
    /** Approximate highest JLPT level of grammar/vocab used (model's best estimate). */
    levelTag: JlptLevel;
    /** True when this meaningfully differs from versions[0]. */
    differs: boolean;
  };
  /** 1-3 sentence plain-English note on levels used / what was simplified. */
  notes: string;
}

/**
 * Why a practice question was missed. The heart of the study ledger: accuracy by item
 * says *what* is weak, root cause says *why*, which is what decides the next week's drills.
 * Distilled from ~150 logged Shin Nihongo 500 Mon questions (Oct 2026).
 */
export const ROOT_CAUSES = [
  "grammar-unknown",
  "vocab-in-grammar",
  "vocab-unknown",
  "vocab-confusion",
  "reading-selection",
  "particle-cue-missed",
  "pattern-glue",
  "misparse",
  "careless",
  "time-pressure",
  "context-cue-missed",
  "distractor-bias",
  "kanji-lookalike",
  "katakana-decoding",
  "pattern-choice",
  "pattern-confusion",
  "polarity-cue-missed",
  "grammar-forgotten",
  "subject-misassigned",
] as const;
export type RootCause = (typeof ROOT_CAUSES)[number];

export const ROOT_CAUSE_LABEL: Record<RootCause, string> = {
  "grammar-unknown": "Grammar unknown",
  "vocab-in-grammar": "Vocab inside grammar",
  "vocab-unknown": "Vocab unknown",
  "vocab-confusion": "Vocab confusion",
  "reading-selection": "Reading selection",
  "particle-cue-missed": "Particle cue missed",
  "pattern-glue": "Pattern glue",
  misparse: "Misparse",
  careless: "Careless",
  "time-pressure": "Time pressure",
  "context-cue-missed": "Context cue missed",
  "distractor-bias": "Distractor bias",
  "kanji-lookalike": "Kanji lookalike",
  "katakana-decoding": "Katakana decoding",
  // Promoted 2026-11-14: picked the wrong one of several near-synonymous known patterns
  // (はず vs かもしれない, たら vs なら); read a pattern as a look-alike (ないと as ないで, the
  // grammar counterpart of vocab-confusion); missed a negative-polarity trigger (あまり, 何も, だれも).
  "pattern-choice": "Pattern choice",
  "pattern-confusion": "Pattern confusion",
  "polarity-cue-missed": "Polarity cue missed",
  // Added 2026-11-17: a pattern that was learned (often logged in a lesson) and has faded by
  // the closed-book test; distinct from grammar-unknown (never learned) and pattern-confusion
  // (read as a look-alike).
  "grammar-forgotten": "Grammar forgotten",
  // Added 2026-11-24: gave the action to the wrong person (an unstated subject read as
  // someone else, or the に-person in the wrong role); narrower than misparse.
  "subject-misassigned": "Subject misassigned",
};

export function isKnownRootCause(cause: string): cause is RootCause {
  return (ROOT_CAUSES as readonly string[]).includes(cause);
}

/**
 * Root causes are an open vocabulary: the list above is the preferred set, but anything
 * short and kebab-case is stored as given so new categories can show up in the data before
 * they are promoted to the list. This only tidies spelling ("Careless", "time pressure").
 */
export function normalizeRootCause(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const v = raw.trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return v.length > 0 ? v : null;
}

export function rootCauseLabel(cause: string): string {
  return isKnownRootCause(cause) ? ROOT_CAUSE_LABEL[cause] : cause;
}

/** Where a practice session was logged from. `hub` is the photo-upload flow; the rest write through the MCP tools or the CSV import. */
export type PracticeSurface = "hub" | "claude-ai" | "claude-code" | "import";

/** Free-form study notes (patterns, beliefs, "confuses どっち/どう under time pressure"). */
export type InsightSource = PracticeSurface;

/**
 * What a session's answers are evidence of. `practice` is closed-book work (500問 pages,
 * mock tests, chat drills): answers feed accuracy, the weak list and root-cause reports.
 * `lesson` is open-book work right after reading the explanation (textbook example
 * sentences, れんしゅう with the notes in view): it proves exposure, not ability, so its
 * answers are recorded as `exposure` observations and left out of every accuracy figure.
 */
export const SESSION_MODES = ["practice", "lesson"] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

/**
 * Study sources: the books, question banks, official workbooks and apps the learner
 * studies from (docs/plans/08-study-sources.md). A practice session can point at one, and
 * time-based activity with no graded questions is logged against one in `study_log`.
 */
export const STUDY_SOURCE_KINDS = ["textbook", "workbook", "question-bank", "official-test", "app", "reader"] as const;
export type StudySourceKind = (typeof STUDY_SOURCE_KINDS)[number];

export const STUDY_SOURCE_KIND_LABEL: Record<StudySourceKind, string> = {
  textbook: "Textbook",
  workbook: "Workbook",
  "question-bank": "Question bank",
  "official-test": "Official test",
  app: "App",
  reader: "Reader",
};

/** What a study-log entry records: activity that produced no graded answers. */
export const STUDY_ACTIVITIES = ["reading", "listening", "review", "lesson", "drill", "writing", "other"] as const;
export type StudyActivity = (typeof STUDY_ACTIVITIES)[number];

export const STUDY_ACTIVITY_LABEL: Record<StudyActivity, string> = {
  reading: "Reading",
  listening: "Listening",
  review: "Review",
  lesson: "Lesson",
  drill: "Drill",
  writing: "Writing",
  other: "Other",
};

/**
 * Vocab queue: words the learner did not know or had to look up, wherever they came up
 * (graded questions, lessons, reading, chat). Reviewed by hand at /queue and exported to
 * Anki. `known` = already in a deck or genuinely known; `skipped` = not worth a card.
 */
export const VOCAB_QUEUE_STATUSES = ["queued", "carded", "skipped", "known"] as const;
export type VocabQueueStatus = (typeof VOCAB_QUEUE_STATUSES)[number];
export const VOCAB_QUEUE_STATUS_LABEL: Record<VocabQueueStatus, string> = {
  queued: "Queued",
  carded: "Carded",
  skipped: "Skipped",
  known: "Known",
};
export function isVocabQueueStatus(v: string): v is VocabQueueStatus {
  return (VOCAB_QUEUE_STATUSES as readonly string[]).includes(v);
}

/**
 * Feedback inbox (session_feedback): the end-of-conversation handoff the claude.ai chat files
 * with send_feedback, picked up later by a Claude Code session. `open` = not looked at yet,
 * `in_progress` = being worked on, `done` = acted on (resolution says how), `dismissed` = no
 * action (resolution says why).
 */
export const FEEDBACK_STATUSES = ["open", "in_progress", "done", "dismissed"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

/** One time a queued word was met; kept on the row so repeats accumulate instead of duplicating. */
export interface VocabSighting {
  /** ISO date/time of the session or sighting. */
  at: string;
  /** The phrase or sentence it stalled in, or the note on the question. */
  context: string | null;
  sessionId: string | null;
  questionId: string | null;
  /** Session label or free text ("SKM N4 L6 れんしゅう1", "Satori Reader"). */
  label: string | null;
  /**
   * The form exactly as printed when it differs from the row's text (おおぜい for 大勢).
   * Optional: sightings written before it existed lack the key. Read through
   * effectiveAsMet (lib/vocab-queue-core.ts), never directly.
   */
  asMet?: string | null;
  /**
   * The journal entry the word came from ("queue this word", or a journal reviewed in chat).
   * Optional for the same reason as asMet: older sightings lack the key.
   */
  entryId?: string | null;
}

// ---- Journal (docs/plans/10-journal.md) ---------------------------------------------------

/** How an entry was written: typed in the app, or photos of a handwritten page (transcribed first). */
export const JOURNAL_MEDIA = ["typed", "handwritten"] as const;
export type JournalMedium = (typeof JOURNAL_MEDIA)[number];

/**
 * An entry's life: `draft` (text editable) → `transcript_review` (handwritten only) →
 * `hints` (mistakes marked, fixes hidden) → `revealed` → `closed`. See JOURNAL_TRANSITIONS
 * in lib/journal-core.ts for the legal moves.
 */
export const JOURNAL_STATUSES = ["draft", "transcript_review", "hints", "revealed", "closed"] as const;
export type JournalStatus = (typeof JOURNAL_STATUSES)[number];

/** `error`: ungrammatical, or says something he did not mean. `unnatural`: understood, but not how it is said. */
export const JOURNAL_SEVERITIES = ["error", "unnatural"] as const;
export type JournalSeverity = (typeof JOURNAL_SEVERITIES)[number];

/**
 * The preferred correction categories. Open vocabulary like ROOT_CAUSES: anything else the
 * reviewer sends is kept (normalized to kebab-case). `gap` is an `[english]` segment;
 * `kanji-recall` a circled kana word on paper.
 */
export const JOURNAL_CATEGORIES = [
  "particle",
  "conjugation",
  "word-choice",
  "word-order",
  "missing-word",
  "extra-word",
  "kanji",
  "kana-spelling",
  "register",
  "gap",
  "kanji-recall",
  "other",
] as const;
export type JournalCategory = (typeof JOURNAL_CATEGORIES)[number];

/** Who made a correction: the review call, a teacher (phase 4), or the learner. */
export const CORRECTION_SOURCES = ["ai", "teacher", "self"] as const;
export type CorrectionSource = (typeof CORRECTION_SOURCES)[number];

/**
 * `open` until the self-correction round ends; then `self-fixed` (he found it) or `revealed`.
 * `dismissed`: the reviewer was wrong; it drops out of every count and never becomes evidence.
 */
export const CORRECTION_OUTCOMES = ["open", "self-fixed", "revealed", "dismissed"] as const;
export type CorrectionOutcome = (typeof CORRECTION_OUTCOMES)[number];

/**
 * What a transcription flag marks: `uncertain`, characters the model could not read for sure
 * (a malformed kanji becomes the nearest character, flagged); `circled`, a word he wrote in
 * kana and circled because the kanji would not come (review turns it into `kanji-recall`).
 */
export const TRANSCRIPT_FLAG_KINDS = ["uncertain", "circled"] as const;
export type TranscriptFlagKind = (typeof TRANSCRIPT_FLAG_KINDS)[number];

/** Handwritten only: one note from `transcribe` about the page. `quote` is a substring of transcript_raw. */
export interface TranscriptFlag {
  quote: string;
  /** Other readings of the quoted characters, each a full replacement for `quote`; empty for circled words. */
  alternatives: string[];
  note: string;
  kind: TranscriptFlagKind;
}

/** The `transcribe` call's validated result: the page as written (mistakes kept) and its flags. */
export interface TranscribeResult {
  text: string;
  flags: TranscriptFlag[];
}

/** An error the revision introduced that was not in the original (from `recheck`). */
export interface RevisionNote {
  quote: string;
  note: string;
}

/** Something the entry got right at or above his level, with the items it shows. */
export interface JournalUsedWell {
  quote: string;
  note: string;
  tags: QuestionTag[];
}

/** One correction as the `review` call returns it, before anchoring and tag resolution. */
export interface ReviewCorrection {
  quote: string;
  /** Which occurrence of `quote` in the text (0-based) when it repeats. */
  occurrence: number;
  /** The replacement; empty string = delete. */
  fix: string;
  /** All-kana reading of `fix`, or empty when it has nothing to read (a deletion, a lone particle). */
  fixReading: string;
  severity: JournalSeverity;
  category: string;
  hint: string;
  explanation: string;
  tags: ExtractedTag[];
}

/** A used-well note as `review` returns it (journal-review-v2): anchored like a correction, by quote + occurrence. */
export interface ReviewUsedWell {
  quote: string;
  /** Which occurrence of `quote` in the text (0-based) when it repeats. */
  occurrence: number;
  note: string;
  tags: ExtractedTag[];
}

/** The `review` call's validated result. */
export interface ReviewResult {
  corrections: ReviewCorrection[];
  naturalText: string;
  /** All-kana reading of naturalText (what lib/furigana.ts needs). */
  naturalReading: string;
  gloss: string;
  /** What the natural version had to use above N4, or empty. */
  naturalNotes: string;
  usedWell: ReviewUsedWell[];
  /** The teacher's 一言: one or two sentences on the entry as a whole (journal-review-v2). */
  overall: string;
}

/** The learner's optional confidence tap before a reveal (docs/plans/11-journal-v2.md, "Margin notes"). */
export const CORRECTION_CONFIDENCES = ["sure", "unsure"] as const;
export type CorrectionConfidence = (typeof CORRECTION_CONFIDENCES)[number];

/**
 * A margin note that is not a correction (docs/plans/11-journal-v2.md, "Margin notes"):
 * `praise` (the review's used-well, anchored), `note` and `question` (the learner's own, phase
 * B), `tutor` (an answer saved back from chat, phase C).
 */
export const JOURNAL_NOTE_KINDS = ["praise", "note", "question", "tutor"] as const;
export type JournalNoteKind = (typeof JOURNAL_NOTE_KINDS)[number];

/** Who wrote a margin note. */
export const JOURNAL_NOTE_AUTHORS = ["ai", "self", "tutor", "teacher"] as const;
export type JournalNoteAuthor = (typeof JOURNAL_NOTE_AUTHORS)[number];

/** Per correction, how the revision did. `fixed` → outcome `self-fixed`; the rest → `revealed`. */
export const RECHECK_VERDICTS = ["fixed", "not-fixed", "changed-still-wrong"] as const;
export type RecheckVerdict = (typeof RECHECK_VERDICTS)[number];

/** The `recheck` call's validated result; `position` names the correction it judges. */
export interface RecheckResult {
  verdicts: { position: number; verdict: RecheckVerdict }[];
  newErrors: RevisionNote[];
}

// ---- Output cards (docs/plans/10-journal.md, phase 3) ------------------------------------------

/**
 * Output cards: production cards (English prompt → the Japanese he should say), queued from
 * the Hub and exported to Anki at /journal/cards, the same life cycle as the vocab queue.
 * `origin` says which feeder made the card; only `journal` exists so far.
 */
export const OUTPUT_CARD_ORIGINS = ["journal", "workshop", "real-world", "manual"] as const;
export type OutputCardOrigin = (typeof OUTPUT_CARD_ORIGINS)[number];
export const OUTPUT_CARD_STATUSES = ["queued", "carded", "skipped"] as const;
export type OutputCardStatus = (typeof OUTPUT_CARD_STATUSES)[number];
export const OUTPUT_CARD_STATUS_LABEL: Record<OutputCardStatus, string> = {
  queued: "Queued",
  carded: "Carded",
  skipped: "Skipped",
};
export function isOutputCardStatus(v: string): v is OutputCardStatus {
  return (OUTPUT_CARD_STATUSES as readonly string[]).includes(v);
}

// ---- The tutor (docs/plans/11-journal-v2.md, phase C) -------------------------------------------

/** What a chat thread is about; null on a context-free thread (/chat). */
export const CHAT_CONTEXT_KINDS = ["journal_entry"] as const;
export type ChatContextKind = (typeof CHAT_CONTEXT_KINDS)[number];
export function isChatContextKind(v: unknown): v is ChatContextKind {
  return typeof v === "string" && (CHAT_CONTEXT_KINDS as readonly string[]).includes(v);
}

export type ChatRole = "user" | "assistant";

/**
 * One stored content block: the Messages API (beta) block params, which is what the model's
 * response blocks are replayed as. Type-only, so client code importing lib/types stays SDK-free.
 */
export type ChatContentBlock = import("@anthropic-ai/sdk/resources/beta/messages/messages").BetaContentBlockParam;

/** A span of the attached text the learner selected; offsets are UTF-16 indices into it. */
export interface ChatSelection {
  quote: string;
  start: number;
  end: number;
}

/** A thread as the switcher and /chat list it. Dates are ISO strings (client-safe). */
export interface ThreadSummary {
  id: string;
  title: string;
  contextKind: ChatContextKind | null;
  contextId: string | null;
  lastMessageAt: string;
  createdAt: string;
}

/**
 * The chat routes' NDJSON stream (one JSON object per line). `done` closes every successful
 * response, including one that ends on `approval_required`; `error` ends a failed one.
 */
export type ChatStreamEvent =
  | { t: "thread"; threadId: string; title: string }
  | { t: "text"; delta: string }
  | { t: "tool_start"; id: string; name: string; input: unknown }
  | { t: "tool_result"; id: string; summary: string; isError: boolean; undo: boolean }
  | { t: "approval_required"; id: string; name: string; input: unknown; summary: string }
  | { t: "done"; threadId: string; messageIds: string[] }
  | { t: "error"; message: string };
