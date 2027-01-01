import { cleanSelection, type TextSelection } from "@/lib/journal-core";

/**
 * A DOM selection on the reading page → offsets into `original_text` (docs/plans/11-journal-v2.md,
 * "Highlight and ask"). The page renders the text as segment elements, each carrying its
 * `data-start` offset and nothing but its own text, so a boundary point is its segment's start
 * plus the characters before it inside the segment. Null when the selection is collapsed,
 * leaves `container` at either end, or cleans to nothing (cleanSelection: trimmed, ≤ 400).
 */
export function selectionToRange(container: HTMLElement, selection: Selection | null, text: string): TextSelection | null {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return null;
  const a = pointOffset(container, range.startContainer, range.startOffset, text.length);
  const b = pointOffset(container, range.endContainer, range.endOffset, text.length);
  if (a === null || b === null) return null;
  return cleanSelection(text, a, b);
}

function segmentStart(el: Element | null): number | null {
  const raw = el instanceof HTMLElement ? el.dataset.start : undefined;
  const n = raw === undefined ? Number.NaN : Number(raw);
  return Number.isInteger(n) ? n : null;
}

/** One boundary point (node, offset) as an offset into the text, or null when it is not inside a segment. */
function pointOffset(container: HTMLElement, node: Node, offset: number, length: number): number | null {
  if (node === container) {
    // Between segments: the start of the child at `offset`, or the end of the text.
    const child = container.childNodes[offset];
    return child ? segmentStart(child instanceof Element ? child : null) : length;
  }
  const el = node instanceof Element ? node : node.parentElement;
  const seg = el?.closest("[data-start]") ?? null;
  if (!seg || !container.contains(seg)) return null;
  const start = segmentStart(seg);
  if (start === null) return null;
  const before = document.createRange();
  before.setStart(seg, 0);
  before.setEnd(node, offset);
  return start + before.toString().length;
}
