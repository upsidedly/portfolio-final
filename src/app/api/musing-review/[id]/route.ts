import config from "@payload-config";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { getPayload } from "payload";
import { z } from "zod";

import { env } from "~/env";
import { isPortfolioOwner } from "~/lib/admin-identity.mjs";
import type { ReviewComment, ReviewDraft } from "~/lib/musing-review";
import type { Post } from "~/payload-types";
import { auth } from "~/server/better-auth";
import { db } from "~/server/db";

const maxComments = 200;
const maxRequestBytes = 12_000;

const actions = z.discriminatedUnion("action", [
  z.object({ action: z.literal("load") }),
  z.object({ action: z.literal("sync"), revision: z.string().max(64) }),
  z.object({ action: z.literal("sharing") }),
  z.object({ action: z.literal("share") }),
  z.object({ action: z.literal("revoke") }),
  z.object({
    action: z.literal("resolve"),
    id: z.string().uuid(),
    resolved: z.boolean(),
  }),
  z.object({
    action: z.literal("comment"),
    name: z.string().trim().max(60),
    body: z.string().trim().min(1).max(2000),
    revision: z.string().max(64),
    anchor: z.object({
      start: z.number().int().min(0).max(10_000_000),
      quote: z
        .string()
        .max(500)
        .refine((value) => Boolean(value.trim())),
      prefix: z.string().max(24),
      suffix: z.string().max(24),
    }),
  }),
]);

type DraftState = {
  shareId: string | null;
  status: "draft" | "published";
  revision: Date;
};

function shareToken(postId: number, shareId: string) {
  return createHmac("sha256", env.PAYLOAD_SECRET)
    .update(`portfolio-musing-review:${postId}:${shareId}`)
    .digest("base64url");
}

function respond(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
    },
  });
}

async function parseBody(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return null;
  }
  const reader = request.body?.getReader();
  if (!reader) return null;

  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > maxRequestBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(chunk.value, { stream: true });
  }

  try {
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch {
    return null;
  }
}

async function renderableDraft(
  payload: Awaited<ReturnType<typeof getPayload>>,
  draft: Pick<Post, "content" | "excerpt" | "featuredImage">,
) {
  const ids = new Set<number>();
  const featuredId = draft.featuredImage;
  if (typeof featuredId === "number") ids.add(featuredId);

  // Populate only public media. Other references may point to private drafts.
  const nodes: { value: number }[] = [];
  const inspect = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (
      "type" in node &&
      node.type === "upload" &&
      "relationTo" in node &&
      node.relationTo === "media" &&
      "value" in node &&
      typeof node.value === "number"
    ) {
      ids.add(node.value);
      nodes.push(node as { value: number });
    }
    if ("children" in node && Array.isArray(node.children)) {
      for (const child of node.children) inspect(child);
    }
  };
  const content = draft.content ? structuredClone(draft.content) : null;
  inspect(content?.root);

  const media = ids.size
    ? (
        await payload.find({
          collection: "media",
          where: { id: { in: [...ids].slice(0, 100) } },
          limit: Math.min(ids.size, 100),
          depth: 0,
          overrideAccess: false,
          select: {
            alt: true,
            url: true,
            filename: true,
            mimeType: true,
            width: true,
            height: true,
            sizes: true,
          },
        })
      ).docs
    : [];
  const byId = new Map(media.map((image) => [image.id, image]));
  for (const node of nodes) {
    const image = byId.get(node.value);
    if (image?.url && image.mimeType) Object.assign(node, { value: image });
  }
  const featuredImage = typeof featuredId === "number" && byId.get(featuredId);
  return {
    content,
    excerpt: draft.excerpt ?? "",
    featuredImage:
      featuredImage && featuredImage.url
        ? { alt: featuredImage.alt, url: featuredImage.url }
        : null,
  };
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const postId = Number(id);
  if (!/^[1-9]\d{0,9}$/.test(id) || postId > 2_147_483_647) {
    return respond({ error: "unavailable" }, 404);
  }

  const parsed = actions.safeParse(await parseBody(request));
  if (!parsed.success) return respond({ error: "invalid" }, 400);
  const input = parsed.data;
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  if (authorization !== null && !token)
    return respond({ error: "revoked" }, 404);
  if (
    token &&
    input.action !== "load" &&
    input.action !== "sync" &&
    input.action !== "comment"
  ) {
    return respond({ error: "unavailable" }, 403);
  }

  try {
    const owner =
      !token &&
      isPortfolioOwner(await auth.api.getSession({ headers: request.headers }));
    if (!owner && !token) return respond({ error: "unavailable" }, 404);

    // Match Payload's draft selection while reading only the timestamp on a
    // sync check. The editor's autosave updates the version, not the base post.
    const [state] = await db.$queryRaw<DraftState[]>`
      SELECT post._status AS status, review.share_id AS "shareId",
        COALESCE(draft.version_updated_at, post.updated_at) AS revision
      FROM payload.posts post
      LEFT JOIN musing_review.drafts review ON review.post_id = post.id
      LEFT JOIN LATERAL (
        SELECT version.version_updated_at
        FROM payload._posts_v version
        WHERE ${input.action === "sync"}
          AND version.parent_id = post.id
          AND version.version__status = 'draft'
          AND (version.updated_at > post.updated_at OR version.latest)
        ORDER BY version.updated_at DESC
        LIMIT 1
      ) draft ON true
      WHERE post.id = ${postId}
    `;
    if (!state)
      return respond({ error: token ? "revoked" : "unavailable" }, 404);
    if (token) {
      if (
        !state.shareId ||
        !timingSafeEqual(
          Buffer.from(token),
          Buffer.from(shareToken(postId, state.shareId)),
        )
      ) {
        return respond({ error: "revoked" }, 404);
      }
      if (state.status === "published")
        return respond({ error: "published" }, 404);
    }

    if (
      input.action === "sync" &&
      state.revision.toISOString() === input.revision
    ) {
      return respond({ draft: null });
    }

    if (input.action === "sharing") {
      if (state.status !== "draft") return respond({ error: "published" }, 409);
      return respond({
        shareToken: state.shareId ? shareToken(postId, state.shareId) : null,
      });
    }

    if (input.action === "revoke") {
      await db.$executeRaw`
        UPDATE musing_review.drafts SET share_id = NULL WHERE post_id = ${postId}
      `;
      return respond({ shareToken: null });
    }

    if (input.action === "resolve") {
      const updated = await db.$executeRaw`
        UPDATE musing_review.comments SET resolved = ${input.resolved}
        WHERE post_id = ${postId} AND id = ${input.id}::uuid
      `;
      return updated
        ? respond({ ok: true })
        : respond({ error: "unavailable" }, 404);
    }

    const payload = await getPayload({ config });
    const draft = await payload.findByID({
      collection: "posts",
      id: postId,
      draft: true,
      depth: 0,
      disableErrors: true,
      overrideAccess: true,
      select: {
        title: true,
        content: true,
        excerpt: true,
        featuredImage: true,
        updatedAt: true,
        _status: true,
      },
    });
    if (!draft) return respond({ error: "unavailable" }, 404);
    const isDraft = draft._status === "draft";
    const canShare = owner && isDraft && state.status === "draft";
    if (!owner && !isDraft) return respond({ error: "published" }, 404);

    if (input.action === "share") {
      if (!canShare) return respond({ error: "published" }, 409);
      const [record] = await db.$queryRaw<{ shareId: string }[]>`
        INSERT INTO musing_review.drafts (post_id, share_id)
        SELECT id, ${randomUUID()}::uuid FROM payload.posts
        WHERE id = ${postId} AND _status = 'draft'
        FOR SHARE
        ON CONFLICT (post_id) DO UPDATE
        SET share_id = COALESCE(musing_review.drafts.share_id, EXCLUDED.share_id)
        RETURNING share_id AS "shareId"
      `;
      return record
        ? respond({ shareToken: shareToken(postId, record.shareId) })
        : respond({ error: "published" }, 409);
    }

    if (input.action === "comment") {
      if (!isDraft) return respond({ error: "published" }, 409);
      if (draft.updatedAt !== input.revision)
        return respond({ error: "changed" }, 409);

      const result = await db.$transaction(async (transaction) => {
        if (owner) {
          await transaction.$executeRaw`
            INSERT INTO musing_review.drafts (post_id) VALUES (${postId})
            ON CONFLICT (post_id) DO NOTHING
          `;
        }
        const [current] = await transaction.$queryRaw<
          { shareId: string | null }[]
        >`
          SELECT share_id AS "shareId" FROM musing_review.drafts
          WHERE post_id = ${postId} FOR UPDATE
        `;
        if (
          !owner &&
          (!current?.shareId || current.shareId !== state.shareId)
        ) {
          return "revoked";
        }
        const { anchor, body, name } = input;
        const comment: ReviewComment = {
          ...anchor,
          id: randomUUID(),
          author: owner ? "You" : name || "Reviewer",
          ownerNote: owner,
          body,
          resolved: false,
        };
        const inserted = await transaction.$executeRaw`
          INSERT INTO musing_review.comments
            (id, post_id, share_id, author, body, anchor_start, quote, prefix, suffix)
          SELECT ${comment.id}::uuid, ${postId}, ${owner ? null : current?.shareId}::uuid,
            ${comment.author}, ${body}, ${anchor.start}, ${anchor.quote}, ${anchor.prefix}, ${anchor.suffix}
          WHERE (
            SELECT count(*) FROM musing_review.comments WHERE post_id = ${postId}
          ) < ${maxComments}
        `;
        return inserted ? comment : "limit";
      });
      if (result === "revoked") return respond({ error: "revoked" }, 404);
      if (result === "limit") return respond({ error: "limit" }, 409);
      return respond({ comment: result }, 201);
    }

    const comments = await db.$queryRaw<ReviewComment[]>`
      SELECT id, author, share_id IS NULL AS "ownerNote", body,
        anchor_start AS start, quote, prefix, suffix, resolved
      FROM musing_review.comments WHERE post_id = ${postId}
        AND (${owner} OR (share_id = ${state.shareId}::uuid AND NOT resolved))
      ORDER BY created_at, id LIMIT ${maxComments}
    `;
    const result: ReviewDraft = {
      title: draft.title || "Untitled",
      ...(await renderableDraft(payload, draft)),
      revision: draft.updatedAt,
      owner,
      canComment: isDraft,
      canShare,
      shareToken:
        canShare && state.shareId ? shareToken(postId, state.shareId) : null,
      comments,
    };
    return respond(input.action === "sync" ? { draft: result } : result);
  } catch (error) {
    console.error(
      "Musing review request failed",
      error instanceof Error ? error.name : "unknown",
    );
    return respond({ error: "failed" }, 500);
  }
}
