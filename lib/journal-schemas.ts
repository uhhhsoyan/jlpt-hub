/**
 * JSON Schemas for the journal's structured-output calls (lib/journal-feedback.ts), kept apart
 * with no imports so lib/journal-v2.test.ts can check its fixtures against them under plain
 * `node --test`. additionalProperties:false everywhere per project convention; the API's
 * structured output does not support min/maxItems, so counts are enforced by the prompt and
 * after parsing (lib/journal-core.ts).
 */

const TAGS_SCHEMA = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["kind", "text"],
    properties: {
      kind: { type: "string", enum: ["vocab", "kanji", "grammar"] },
      text: { type: "string" },
    },
  },
} as const;

/** `review` (journal-review-v2): corrections, the natural version, anchored used-well notes and the overall comment. */
export const REVIEW_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["corrections", "naturalText", "naturalReading", "gloss", "naturalNotes", "usedWell", "overall"],
  properties: {
    corrections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["quote", "occurrence", "fix", "fixReading", "severity", "category", "hint", "explanation", "tags"],
        properties: {
          quote: { type: "string" },
          occurrence: { type: "integer" },
          fix: { type: "string" },
          fixReading: { type: "string" },
          severity: { type: "string", enum: ["error", "unnatural"] },
          category: { type: "string" },
          hint: { type: "string" },
          explanation: { type: "string" },
          tags: TAGS_SCHEMA,
        },
      },
    },
    naturalText: { type: "string" },
    naturalReading: { type: "string" },
    gloss: { type: "string" },
    naturalNotes: { type: "string" },
    usedWell: {
      // 1-3 entries; the API's structured output doesn't support min/maxItems, so the count
      // is enforced by the prompt and capped after parsing.
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["quote", "occurrence", "note", "tags"],
        properties: {
          quote: { type: "string" },
          occurrence: { type: "integer" },
          note: { type: "string" },
          tags: TAGS_SCHEMA,
        },
      },
    },
    overall: { type: "string" },
  },
} as const;

/** `recheck`: a verdict per correction asked about, and errors the attempts introduced (final check only). */
export const RECHECK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["verdicts", "newErrors"],
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["position", "verdict"],
        properties: {
          position: { type: "integer" },
          verdict: { type: "string", enum: ["fixed", "not-fixed", "changed-still-wrong"] },
        },
      },
    },
    newErrors: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["quote", "note"],
        properties: {
          quote: { type: "string" },
          note: { type: "string" },
        },
      },
    },
  },
} as const;

/** `transcribe`: the page as written, with uncertain and circled flags. */
export const TRANSCRIBE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["text", "flags"],
  properties: {
    text: { type: "string" },
    flags: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["quote", "alternatives", "note", "kind"],
        properties: {
          quote: { type: "string" },
          alternatives: { type: "array", items: { type: "string" } },
          note: { type: "string" },
          kind: { type: "string", enum: ["uncertain", "circled"] },
        },
      },
    },
  },
} as const;
