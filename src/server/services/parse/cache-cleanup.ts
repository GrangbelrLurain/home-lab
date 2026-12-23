export const PARSE_CACHE_CLEANUP_LIMIT = 500

export async function deleteExpiredParseCache(
  db: D1Database,
  now: Date = new Date(),
  limit: number = PARSE_CACHE_CLEANUP_LIMIT,
): Promise<number> {
  const maxRows = Math.max(0, Math.floor(limit))
  if (maxRows === 0) return 0
  const result = await db
    .prepare(
      `DELETE FROM parse_cache
       WHERE hash IN (
         SELECT hash FROM parse_cache
         WHERE expires_at <= ?
         ORDER BY expires_at ASC, hash ASC
         LIMIT ?
       )`,
    )
    .bind(now.toISOString(), maxRows)
    .run()
  return result.meta?.changes ?? 0
}
