import type { Post } from "~/payload-types";

export type ReviewAnchor = {
  start: number;
  quote: string;
  prefix: string;
  suffix: string;
};

export type ReviewComment = ReviewAnchor & {
  id: string;
  author: string;
  ownerNote: boolean;
  body: string;
  resolved: boolean;
};

export type ReviewDraft = {
  title: string;
  excerpt: string;
  featuredImage: { alt: string; url: string } | null;
  content: Post["content"] | null;
  revision: string;
  owner: boolean;
  canComment: boolean;
  canShare: boolean;
  shareToken: string | null;
  comments: ReviewComment[];
};

export function locateQuote(text: string, anchor: ReviewAnchor) {
  const { quote, prefix, suffix, start } = anchor;
  if (!quote) return null;
  const matchesContext = (offset: number) =>
    (prefix
      ? text.slice(Math.max(0, offset - prefix.length), offset) === prefix
      : offset === 0) &&
    (suffix
      ? text.startsWith(suffix, offset + quote.length)
      : offset + quote.length === text.length);

  if (text.startsWith(quote, start) && matchesContext(start)) return start;

  let onlyMatch: number | null = null;
  let contextMatch: number | null = null;
  let matches = 0;
  let contextualMatches = 0;
  for (
    let offset = text.indexOf(quote);
    offset !== -1;
    offset = text.indexOf(quote, offset + 1)
  ) {
    onlyMatch = offset;
    matches++;
    if (matchesContext(offset)) {
      contextMatch = offset;
      contextualMatches++;
    }
  }

  if (contextualMatches === 1) return contextMatch;
  return matches === 1 ? onlyMatch : null;
}
