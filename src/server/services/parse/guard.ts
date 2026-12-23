import { z } from 'zod'
import { candidate, type Candidate, type ParseGuard } from './types'

const cachedCandidatesSchema = z.array(candidate)

const CACHE_TTL_MS = 24 * 60 * 60 * 1000

export function kstToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

export class D1ParseGuard implements ParseGuard {
  constructor(
    private readonly db: D1Database,
    private readonly dailyLimit = 30,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async checkAndConsume(familyId: string): Promise<boolean> {
    if (this.dailyLimit <= 0) return false
    const usageDate = kstToday(this.now())
    const result = await this.db
      .prepare(
        `INSERT INTO parse_daily_usage (family_id, usage_date, count)
         VALUES (?, ?, 1)
         ON CONFLICT(family_id, usage_date) DO UPDATE SET count = count + 1
         WHERE parse_daily_usage.count < ?`,
      )
      .bind(familyId, usageDate, this.dailyLimit)
      .run()
    return (result.meta?.changes ?? 0) > 0
  }

  async getCache(hash: string): Promise<Candidate[] | null> {
    const row = await this.db
      .prepare('SELECT candidates_json, expires_at FROM parse_cache WHERE hash = ?')
      .bind(hash)
      .first<{ candidates_json: string; expires_at: string }>()
    if (!row) return null
    if (row.expires_at <= this.now().toISOString()) return null
    try {
      const parsed = cachedCandidatesSchema.safeParse(JSON.parse(row.candidates_json))
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }

  async setCache(hash: string, candidates: Candidate[]): Promise<void> {
    const createdAt = this.now()
    const expiresAt = new Date(createdAt.getTime() + CACHE_TTL_MS).toISOString()
    await this.db
      .prepare(
        `INSERT INTO parse_cache (hash, candidates_json, expires_at, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(hash) DO UPDATE SET
           candidates_json = excluded.candidates_json,
           expires_at = excluded.expires_at,
           created_at = excluded.created_at`,
      )
      .bind(hash, JSON.stringify(candidates), expiresAt, createdAt.toISOString())
      .run()
  }
}
