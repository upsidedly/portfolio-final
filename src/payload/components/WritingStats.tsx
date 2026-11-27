"use client";

import {
  LeaveWithoutSaving,
  useDocumentInfo,
  useFormFields,
  useFormModified,
} from "@payloadcms/ui";
import Link from "next/link";
import { useMemo } from "react";

import { MusingReviewShare } from "~/components/musing-review-share";
import { getWritingStats } from "~/lib/writing";

export default function WritingStats() {
  const { hasPublishedDoc, id } = useDocumentInfo();
  const content = useFormFields(([fields]) => fields.content?.value);
  const modified = useFormModified();
  const { words, minutes } = useMemo(() => getWritingStats(content), [content]);

  return (
    <>
      <LeaveWithoutSaving disablePreventLeave={!modified} />
      <div className="musing-word-count">
        <span>
          {words.toLocaleString("en")} {words === 1 ? "word" : "words"}
          {minutes ? ` · ${minutes} min read` : ""}
        </span>
        {id && !hasPublishedDoc ? <MusingReviewShare postId={id} /> : null}
        {id ? (
          <Link href={`/review/${encodeURIComponent(id)}`} prefetch={false}>
            Draft review
          </Link>
        ) : null}
      </div>
    </>
  );
}
