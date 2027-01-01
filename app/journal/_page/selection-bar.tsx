"use client";

import { useLayoutEffect, useRef, useState } from "react";

export type SelectionAction = "note" | "ask" | "card" | "queue";

/** The selection's box, relative to the text column. */
export interface SelectionBox {
  top: number;
  bottom: number;
  left: number;
  width: number;
}

const ACTIONS: { id: SelectionAction; ja: string; en: string }[] = [
  { id: "note", ja: "メモ", en: "Note" },
  { id: "ask", ja: "聞く", en: "Ask" },
  { id: "card", ja: "カード", en: "Card" },
  { id: "queue", ja: "単語帳へ", en: "Queue word" },
];

const actionsFor = (word: boolean) => ACTIONS.filter((a) => a.id !== "queue" || word);

/** Keep the selection: a press on the bar must not move focus or collapse it. */
const keep = (e: React.MouseEvent | React.PointerEvent) => e.preventDefault();

/**
 * Desktop (pointer: fine): a small ink toolbar above the selection, centred on it and clamped
 * to the text column; below it when there is no room above.
 */
export function SelectionToolbar({ box, columnWidth, word, busy, onAction }: { box: SelectionBox; columnWidth: number; word: boolean; busy: boolean; onAction: (a: SelectionAction) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = bar.current;
    // Its own size decides where it sits; measured once per change of contents.
    if (el) setSize({ w: el.offsetWidth, h: el.offsetHeight });
  }, [word]);
  const gap = 8;
  const centre = box.left + box.width / 2;
  const left = Math.max(0, Math.min(centre - size.w / 2, columnWidth - size.w));
  const above = box.top - size.h - gap;
  const top = above >= -40 ? above : box.bottom + gap;
  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label="Selected text"
      onMouseDown={keep}
      style={{ left, top, visibility: size.w === 0 ? "hidden" : undefined }}
      className="j-fade absolute z-20 flex items-center rounded-full bg-ink p-1 text-paper shadow-[0_6px_20px_rgba(43,38,34,.22)]"
    >
      {actionsFor(word).map((a) => (
        <button
          key={a.id}
          type="button"
          disabled={busy}
          onClick={() => onAction(a.id)}
          title={a.en}
          className="h-8 rounded-full px-3 text-[13px] tracking-[.04em] whitespace-nowrap transition-colors hover:bg-paper/15 focus-visible:outline-2 focus-visible:outline-paper disabled:opacity-50"
        >
          <span lang="ja">{a.ja}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Phone (pointer: coarse): never a popover over the native selection menu; a fixed bar at the
 * foot of the screen (above the sheet when it is open) while a selection exists in the text.
 * 44px targets. `onHold` tells the page a press has started, so the selection clearing under
 * the tap does not hide the bar before the tap lands.
 */
export function SelectionMiniBar({ word, busy, bottom, frame, onAction, onHold }: { word: boolean; busy: boolean; bottom: number | string; frame: { left: number; width: number } | null; onAction: (a: SelectionAction) => void; onHold: () => void }) {
  return (
    <div
      role="toolbar"
      aria-label="Selected text"
      onPointerDown={(e) => {
        onHold();
        keep(e);
      }}
      onMouseDown={keep}
      style={{ bottom, ...(frame ? { left: frame.left, width: frame.width } : {}) }}
      className="j-fade fixed inset-x-0 z-40 flex justify-center px-3"
    >
      <div className="flex w-full max-w-[420px] items-stretch justify-between gap-1 rounded-full bg-ink p-1 text-paper shadow-[0_6px_24px_rgba(43,38,34,.28)]">
        {actionsFor(word).map((a) => (
          <button
            key={a.id}
            type="button"
            disabled={busy}
            onClick={() => onAction(a.id)}
            className="flex h-11 min-w-11 flex-1 items-center justify-center rounded-full px-2 text-[14px] tracking-[.04em] whitespace-nowrap active:bg-paper/15 disabled:opacity-50"
          >
            <span lang="ja">{a.ja}</span>
            <span className="sr-only"> · {a.en}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
