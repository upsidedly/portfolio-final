import { locateQuote, type ReviewAnchor } from "~/lib/musing-review";

export function captureSelection(container: HTMLElement): ReviewAnchor | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return null;

  const quote = range.toString();
  if (!quote.trim()) return null;
  const preceding = range.cloneRange();
  preceding.selectNodeContents(container);
  preceding.setEnd(range.startContainer, range.startOffset);
  const start = preceding.toString().length;
  const text = container.textContent ?? "";
  const end = start + quote.length;
  return {
    start,
    quote,
    prefix: text.slice(Math.max(0, start - 24), start),
    suffix: text.slice(end, end + 24),
  };
}

export function reviewRanges(container: HTMLElement) {
  const nodes: { node: Node; end: number }[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue) continue;
    text += node.nodeValue;
    nodes.push({ node, end: text.length });
  }

  return (anchor: ReviewAnchor) => {
    const offset = locateQuote(text, anchor);
    if (offset === null) return null;
    const end = offset + anchor.quote.length;
    const first = nodes.find(({ end }) => end > offset);
    const last = nodes.find((part) => part.end >= end);
    if (!first || !last) return null;
    const range = document.createRange();
    range.setStart(
      first.node,
      offset - first.end + (first.node.nodeValue?.length ?? 0),
    );
    range.setEnd(
      last.node,
      end - last.end + (last.node.nodeValue?.length ?? 0),
    );
    return range;
  };
}
