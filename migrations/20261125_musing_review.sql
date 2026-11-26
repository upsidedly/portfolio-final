BEGIN;

CREATE SCHEMA IF NOT EXISTS musing_review;

CREATE TABLE IF NOT EXISTS musing_review.drafts (
  post_id integer PRIMARY KEY REFERENCES payload.posts (id) ON DELETE CASCADE,
  share_id uuid
);

CREATE TABLE IF NOT EXISTS musing_review.comments (
  id uuid PRIMARY KEY,
  post_id integer NOT NULL REFERENCES musing_review.drafts (post_id) ON DELETE CASCADE,
  share_id uuid,
  author text NOT NULL CHECK (length(author) <= 60),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  anchor_start integer NOT NULL CHECK (anchor_start >= 0),
  quote text NOT NULL CHECK (length(quote) BETWEEN 1 AND 500),
  prefix text NOT NULL CHECK (length(prefix) <= 24),
  suffix text NOT NULL CHECK (length(suffix) <= 24),
  resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS musing_review_comments_post_idx
  ON musing_review.comments (post_id, created_at, id);

-- End the current invitation on publication, including if the post is
-- subsequently returned to drafts. Keep review history for the owner.
CREATE OR REPLACE FUNCTION musing_review.revoke_on_publish()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW._status = 'published' THEN
    UPDATE musing_review.drafts SET share_id = NULL WHERE post_id = NEW.id AND share_id IS NOT NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS revoke_musing_review_on_publish ON payload.posts;
CREATE TRIGGER revoke_musing_review_on_publish
  AFTER UPDATE OF _status ON payload.posts
  FOR EACH ROW EXECUTE FUNCTION musing_review.revoke_on_publish();

COMMIT;
