import type { CardDraft } from "./actions";
import { JA_TEXTAREA, TEXT_INPUT } from "../ui";

/** The four card fields, front first. Shared by the make-a-card form and the edit on /journal/cards. */
export function CardFieldsEditor({
  draft,
  set,
}: {
  draft: CardDraft;
  set: (key: keyof CardDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-xs font-medium text-neutral-600 dark:text-neutral-300">
        English prompt (front)
        <textarea value={draft.promptEn} onChange={set("promptEn")} rows={2} className={TEXT_INPUT} required />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-neutral-600 dark:text-neutral-300">
        Hint (front, optional)
        <input value={draft.hint} onChange={set("hint")} className={TEXT_INPUT} />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-neutral-600 dark:text-neutral-300">
        Japanese (back)
        <textarea lang="ja" value={draft.japanese} onChange={set("japanese")} rows={2} className={JA_TEXTAREA} required />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-neutral-600 dark:text-neutral-300">
        Reading (back, all kana)
        <textarea lang="ja" value={draft.reading} onChange={set("reading")} rows={2} className={JA_TEXTAREA} required />
      </label>
    </div>
  );
}
