"use client";

import { useEffect, useId, useRef, useState } from "react";

import { requestMusingReview } from "~/lib/musing-review-client";

import styles from "./musing-review-share.module.css";

type SharingAction = "sharing" | "share" | "revoke";

export function MusingReviewShare({ postId }: { postId: number | string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const inFlight = useRef<AbortController | null>(null);
  const titleId = useId();
  const [link, setLink] = useState<string | null>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => () => inFlight.current?.abort(), []);

  async function changeLink(action: SharingAction) {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setPending(true);
    setError("");
    setNotice("");

    try {
      const { shareToken } = await requestMusingReview<{
        shareToken: string | null;
      }>(postId, { action }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setLink(
        shareToken
          ? new URL(
              `/review/${encodeURIComponent(postId)}#${shareToken}`,
              window.location.origin,
            ).href
          : null,
      );
      if (action === "revoke") setNotice("Link revoked.");
    } catch (failure) {
      if (controller.signal.aborted) return;
      const published =
        failure instanceof Error && failure.message === "published";
      if (published) setLink(undefined);
      setError(
        published
          ? "This draft has been published. The review link no longer works."
          : "Couldn't save the change. Try again.",
      );
    } finally {
      if (!controller.signal.aborted) {
        inFlight.current = null;
        setPending(false);
      }
    }
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setNotice("Copied");
    } catch {
      setNotice("Couldn't copy. Copy the link manually.");
    }
  }

  return (
    <>
      <button
        aria-haspopup="dialog"
        className={styles.trigger}
        onClick={() => {
          setLink(undefined);
          dialog.current?.showModal();
          void changeLink("sharing");
        }}
        type="button"
      >
        Share for review
      </button>
      <dialog
        aria-labelledby={titleId}
        className={styles.dialog}
        onClose={() => {
          inFlight.current?.abort();
          inFlight.current = null;
          setPending(false);
        }}
        ref={dialog}
      >
        <div className={styles.heading}>
          <h2 id={titleId}>Share for review</h2>
          <button onClick={() => dialog.current?.close()} type="button">
            Close
          </button>
        </div>
        <p>
          Anyone with this link can read this draft and comment without signing
          in. It opens the latest saved draft and stops working when you publish
          or revoke it.
        </p>
        {link ? (
          <>
            <label className={styles.link}>
              Reviewer link
              <input
                onFocus={(event) => event.currentTarget.select()}
                readOnly
                value={link}
              />
            </label>
            <div className={styles.actions}>
              <button
                disabled={pending}
                onClick={() => void copyLink()}
                type="button"
              >
                Copy link
              </button>
              <button
                disabled={pending}
                onClick={() => void changeLink("revoke")}
                type="button"
              >
                Revoke link
              </button>
            </div>
          </>
        ) : link === null ? (
          <button
            disabled={pending}
            onClick={() => void changeLink("share")}
            type="button"
          >
            Create link
          </button>
        ) : error ? (
          <button onClick={() => void changeLink("sharing")} type="button">
            Try again
          </button>
        ) : null}
        {error ? <p role="alert">{error}</p> : null}
        <p className={styles.status} role="status">
          {pending && link === undefined ? "Loading…" : notice}
        </p>
      </dialog>
    </>
  );
}
