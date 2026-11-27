export async function requestMusingReview<T>(
  postId: number | string,
  action: object,
  { signal, token }: { signal?: AbortSignal; token?: string } = {},
) {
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
