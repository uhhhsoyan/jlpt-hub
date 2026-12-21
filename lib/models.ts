/**
 * The one place the app's Claude model is chosen. Every API call in `lib/` and the
 * one-off `scripts/` imports this constant; change the model here, nowhere else.
 *
 * Claude Opus 5.5 always thinks (there is no `thinking` switch to send) and its
 * `output_config.effort` defaults to "medium", so each call site sets effort explicitly.
 *
 * `scripts/generate-sprint.mjs` deliberately keeps its own cheaper default and does not
 * use this constant.
 */
export const DEFAULT_MODEL = "claude-opus-5-5";
