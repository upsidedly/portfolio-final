import { DraftReview } from "./draft-review";

export default async function ReviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <DraftReview postId={id} />;
}
