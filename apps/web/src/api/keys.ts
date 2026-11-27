/** Every query key of the app. All document data sits under `documents`, so one invalidation refreshes it. */
export const keys = {
  documents: ["documents"] as const,
  list: ["documents", "list"] as const,
  versions: (id: string) => ["documents", id, "versions"] as const,
  document: (id: string, version: number) => ["documents", id, "detail", version] as const,
  // Parsed text never changes once written, so it lives outside `documents` and is not refetched after reviews.
  text: (id: string, version: number) => ["texts", id, version] as const,
};
