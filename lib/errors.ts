// Turns a failed save into words for people. Messages our own database rules wrote ("Pick an amount") are already
// plain, so they show as they are (Postgres marks those P0001). Everything else is technical and gets a plain line.
type Err = { message?: string; code?: string } | null | undefined;

export const isOffline = (e: unknown) => /failed to fetch|networkerror|load failed|network request|timed? ?out|connection/i.test((e as Err)?.message ?? "");

export function friendly(e: unknown): string {
  const { message = "", code = "" } = (e as Err) ?? {};
  if (code === "P0001" && message) return message;
  // Errors the app itself throws (a photo that's too large, a file it can't read) have no database code.
  if (!code && isOffline(e)) return "No connection, so that didn't save. Check your internet and try again.";
  if (code === "23505") return "That's already in the list.";
  if (code === "23503") return "Something else still uses that, so it can't be removed yet.";
  if (code.startsWith("PGRST30") || /jwt|signed out/i.test(message)) return "You've been signed out. Open the app again and sign in.";
  if (code === "42501") return "That change wasn't allowed. If it's been a while, open the app again and sign in.";
  if (e instanceof Error && !code && message) return message;
  return "Something went wrong and that didn't save. Please try again.";
}
