"use client";

import { RichText } from "@payloadcms/richtext-lexical/react";
import Link from "next/link";
import { type FormEvent, useEffect, useRef, useState } from "react";

import type {
  ReviewAnchor,
  ReviewComment,
  ReviewDraft,
} from "~/lib/musing-review";

import { captureSelection, reviewRanges } from "./selection";

const syncInterval = 12_000;
const maxSyncInterval = 96_000;
const syncTimeout = 10_000;
const closedLinkErrors = new Set(["published", "revoked", "unavailable"]);

const messages: Record<string, string> = {
  changed: "The draft has changed. Reload to see the latest version.",
  limit: "This draft has reached its comment limit.",
  published: "This draft has been published. The review link no longer works.",
  revoked: "This review link is unavailable.",
  unavailable: "This draft isn't available.",
};

async function reviewRequest<T>(
  postId: string,
  action: object,
  signal?: AbortSignal,
) {
  const token = window.location.hash.slice(1);
  const response = await fetch(
    `/api/musing-review/${encodeURIComponent(postId)}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(action),
      signal,
      cache: "no-store",
    },
  );
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? "failed");
  return data;
}

export function DraftReview({ postId }: { postId: string }) {
  const [draft, setDraft] = useState<ReviewDraft | null>(null);
  const [selection, setSelection] = useState<ReviewAnchor | null>(null);
  const [composer, setComposer] = useState<ReviewAnchor | null>(null);
  const [body, setBody] = useState("");
  const [name, setName] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [missing, setMissing] = useState(new Set<string>());
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  const commentInput = useRef<HTMLTextAreaElement>(null);
  const ranges = useRef(new Map<string, Range>());
  const liveRevision = draft && !draft.owner ? draft.revision : null;

  useEffect(() => {
    const controller = new AbortController();
    void reviewRequest<ReviewDraft>(
      postId,
      { action: "load" },
      controller.signal,
    )
      .then((result) => {
        setDraft(result);
        setError("");
        setSelection(null);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        const code = failure instanceof Error ? failure.message : "";
        setDraft(null);
        setError(messages[code] ?? "Couldn't load the draft. Try again.");
      });
    return () => controller.abort();
  }, [postId, attempt]);

  useEffect(() => {
    if (!liveRevision || pending) return;

    let timer: number | undefined;
    let inFlight: AbortController | null = null;
    let delay = syncInterval;

    function stop() {
      window.clearTimeout(timer);
      inFlight?.abort();
      inFlight = null;
    }

    function schedule() {
      if (!document.hidden) timer = window.setTimeout(() => void sync(), delay);
    }

    async function sync() {
      if (document.hidden || inFlight) return;
      const controller = new AbortController();
      inFlight = controller;
      const timeout = window.setTimeout(() => controller.abort(), syncTimeout);

      try {
        const { draft: latest } = await reviewRequest<{
          draft: ReviewDraft | null;
        }>(
          postId,
          { action: "sync", revision: liveRevision },
          controller.signal,
        );
        if (inFlight !== controller) return;
        delay = syncInterval;

        if (latest && latest.revision !== liveRevision) {
          setDraft((current) =>
            current?.revision === liveRevision ? latest : current,
          );
          setError((current) => (current === messages.changed ? "" : current));
        }
      } catch (failure) {
        if (inFlight !== controller) return;
        const code = failure instanceof Error ? failure.message : "";
        if (closedLinkErrors.has(code)) {
          stop();
          setDraft(null);
          setError(messages[code] ?? messages.revoked ?? "");
          return;
        }
        delay = Math.min(delay * 2, maxSyncInterval);
      } finally {
        window.clearTimeout(timeout);
        if (inFlight === controller) {
          inFlight = null;
          schedule();
        }
      }
    }

    function checkVisibility() {
      stop();
      if (!document.hidden) void sync();
    }

    schedule();
    document.addEventListener("visibilitychange", checkVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", checkVisibility);
    };
  }, [liveRevision, pending, postId]);

  useEffect(() => {
    const readSelection = () => {
      if (!content.current) return;
      setSelection(captureSelection(content.current));
    };
    document.addEventListener("selectionchange", readSelection);
    return () => document.removeEventListener("selectionchange", readSelection);
  }, []);

  useEffect(() => {
    if (composer) commentInput.current?.focus();
  }, [composer]);

  useEffect(() => {
    if (!draft || !content.current) return;
    const rangeFor = reviewRanges(content.current);
    const map = new Map<string, Range>();
    const unplaced = new Set<string>();
    const marked: Range[] = [];
    for (const comment of draft.comments) {
      const range = rangeFor(comment);
      if (!range) {
        unplaced.add(comment.id);
        continue;
      }
      map.set(comment.id, range);
      if (!comment.resolved) marked.push(range);
    }
    ranges.current = map;
    setMissing(unplaced);

    if (typeof Highlight === "undefined" || !CSS.highlights) return;
    CSS.highlights.set("musing-review-comments", new Highlight(...marked));
    const active = activeId
      ? map.get(activeId)
      : composer
        ? rangeFor(composer)
        : null;
    if (active)
      CSS.highlights.set("musing-review-active", new Highlight(active));
    return () => {
      CSS.highlights.delete("musing-review-comments");
      CSS.highlights.delete("musing-review-active");
    };
  }, [draft, activeId, composer]);

  async function mutate<T>(
    action: object,
    update: (result: T) => void,
    failureMessage = "Couldn't save the change. Try again.",
  ) {
    if (pending) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      update(await reviewRequest<T>(postId, action));
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : "";
      setError(messages[code] ?? failureMessage);
    } finally {
      setPending(false);
    }
  }

  function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!composer || !draft || !body.trim()) return;
    const range = content.current && reviewRanges(content.current)(composer);
    if (!range || !content.current) {
      setError("Select the passage again before commenting.");
      return;
    }
    const preceding = range.cloneRange();
    preceding.selectNodeContents(content.current);
    preceding.setEnd(range.startContainer, range.startOffset);
    const start = preceding.toString().length;
    const text = content.current.textContent ?? "";
    const end = start + composer.quote.length;
    const anchor = {
      start,
      quote: composer.quote,
      prefix: text.slice(Math.max(0, start - 24), start),
      suffix: text.slice(end, end + 24),
    };
    void mutate<{ comment: ReviewComment }>(
      { action: "comment", body, name, anchor, revision: draft.revision },
      ({ comment }) => {
        setDraft(
          (current) =>
            current && { ...current, comments: [...current.comments, comment] },
        );
        setActiveId(comment.id);
        setComposer(null);
        setBody("");
      },
      "Couldn't save your comment. Try again.",
    );
  }

  function showComment(id: string) {
    setActiveId(id);
    const range = ranges.current.get(id);
    if (!range) return;
    const rect = range.getBoundingClientRect();
    window.scrollTo({
      top: window.scrollY + rect.top - window.innerHeight / 3,
    });
    if (typeof Highlight === "undefined" || !CSS.highlights) {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  }

  function changeLink(create: boolean) {
    void mutate<{ shareToken: string | null }>(
      { action: create ? "share" : "revoke" },
      ({ shareToken }) => {
        setDraft((current) => current && { ...current, shareToken });
        if (!create) setNotice("Link revoked.");
      },
    );
  }

  if (!draft) {
    return (
      <main className="review-frame">
        <h1>Draft review</h1>
        <p role="status">{error || "Loading draft…"}</p>
        {error ? (
          <button
            onClick={() => setAttempt((value) => value + 1)}
            type="button"
          >
            Try again
          </button>
        ) : null}
      </main>
    );
  }

  const link = draft.shareToken
    ? `${window.location.origin}${window.location.pathname}#${draft.shareToken}`
    : "";
  const open = draft.comments.filter((comment) => !comment.resolved);
  const resolved = draft.comments.filter((comment) => comment.resolved);

  function renderComment(comment: ReviewComment) {
    return (
      <li className="review-comment" key={comment.id}>
        <div className="review-comment-meta">
          <span>
            {comment.author}
            {comment.ownerNote ? " · Private" : ""}
          </span>
          {draft?.owner ? (
            <button
              disabled={pending}
              onClick={() =>
                void mutate(
                  {
                    action: "resolve",
                    id: comment.id,
                    resolved: !comment.resolved,
                  },
                  () =>
                    setDraft(
                      (current) =>
                        current && {
                          ...current,
                          comments: current.comments.map((item) =>
                            item.id === comment.id
                              ? { ...item, resolved: !item.resolved }
                              : item,
                          ),
                        },
                    ),
                )
              }
              type="button"
            >
              {comment.resolved ? "Reopen" : "Resolve"}
            </button>
          ) : null}
        </div>
        {missing.has(comment.id) ? (
          <>
            <blockquote>{comment.quote}</blockquote>
            <p className="review-muted">
              This passage has changed since the comment was added.
            </p>
          </>
        ) : (
          <button
            aria-pressed={activeId === comment.id}
            className="review-quote"
            onClick={() => showComment(comment.id)}
            type="button"
          >
            {comment.quote}
          </button>
        )}
        <p className="review-comment-body">{comment.body}</p>
      </li>
    );
  }

  return (
    <main className="review-frame">
      <header className="review-header">
        <span>Draft review</span>
        {draft.owner ? (
          <Link
            href={`/admin/collections/posts/${encodeURIComponent(postId)}`}
            prefetch={false}
          >
            Back to editor
          </Link>
        ) : null}
      </header>
      <div className="review-layout">
        <article className="article-layout">
          <header className="article-header">
            <h1>{draft.title}</h1>
            {draft.excerpt ? <p>{draft.excerpt}</p> : null}
          </header>
          {draft.featuredImage ? (
            <figure className="article-figure">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt={draft.featuredImage.alt}
                src={draft.featuredImage.url}
              />
              <figcaption>{draft.featuredImage.alt}</figcaption>
            </figure>
          ) : null}
          <div className="article-prose review-prose" ref={content}>
            {draft.content ? <RichText data={draft.content} /> : null}
          </div>
        </article>
        <aside aria-labelledby="review-comments-heading">
          {draft.canShare ? (
            <details className="review-share">
              <summary>Share for review</summary>
              <p>
                Anyone with this link can read this draft and comment without
                signing in. It opens the latest saved draft and stops working
                when you publish or revoke it.
              </p>
              {link ? (
                <>
                  <label>
                    Reviewer link
                    <input
                      onFocus={(event) => event.currentTarget.select()}
                      readOnly
                      value={link}
                    />
                  </label>
                  <div className="review-actions">
                    <button
                      onClick={() =>
                        void navigator.clipboard.writeText(link).then(
                          () => setNotice("Copied"),
                          () =>
                            setNotice("Couldn't copy. Copy the link manually."),
                        )
                      }
                      type="button"
                    >
                      Copy link
                    </button>
                    <button
                      disabled={pending}
                      onClick={() => changeLink(false)}
                      type="button"
                    >
                      Revoke link
                    </button>
                  </div>
                </>
              ) : (
                <button
                  disabled={pending}
                  onClick={() => changeLink(true)}
                  type="button"
                >
                  Create link
                </button>
              )}
              <span role="status">{notice}</span>
            </details>
          ) : null}
          <div className="review-comments-heading">
            <h2 id="review-comments-heading">Comments</h2>
            {selection && draft.canComment ? (
              <button
                className="review-add-comment"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (selection.quote.length > 500) {
                    setError("Select a shorter passage.");
                    return;
                  }
                  setComposer(selection);
                  setActiveId(null);
                  setError("");
                  window.getSelection()?.removeAllRanges();
                }}
                type="button"
              >
                Add comment
              </button>
            ) : null}
          </div>
          {error ? (
            <div className="review-error" role="alert">
              {error}{" "}
              <button
                disabled={pending}
                onClick={() => setAttempt((value) => value + 1)}
                type="button"
              >
                Reload
              </button>
            </div>
          ) : null}
          {composer && draft.canComment ? (
            <form className="review-composer" onSubmit={submitComment}>
              <blockquote>{composer.quote}</blockquote>
              <label>
                Comment
                <textarea
                  maxLength={2000}
                  onChange={(event) => setBody(event.target.value)}
                  ref={commentInput}
                  required
                  rows={3}
                  value={body}
                />
              </label>
              {!draft.owner ? (
                <label>
                  Your name (optional)
                  <input
                    maxLength={60}
                    onChange={(event) => setName(event.target.value)}
                    value={name}
                  />
                </label>
              ) : null}
              <div className="review-actions">
                <button disabled={pending || !body.trim()} type="submit">
                  Comment
                </button>
                <button
                  disabled={pending}
                  onClick={() => {
                    setComposer(null);
                    setBody("");
                  }}
                  type="button"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : !selection && draft.canComment ? (
            <p className="review-muted">Select text to comment on.</p>
          ) : null}
          {open.length ? (
            <ul className="review-comments">{open.map(renderComment)}</ul>
          ) : (
            <p className="review-muted">No comments yet.</p>
          )}
          {resolved.length ? (
            <details className="review-resolved">
              <summary>Resolved ({resolved.length})</summary>
              <ul className="review-comments">{resolved.map(renderComment)}</ul>
            </details>
          ) : null}
        </aside>
      </div>
    </main>
  );
}
