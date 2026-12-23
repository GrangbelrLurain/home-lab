import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { addDays, todayInKst } from '../../core/lib/calendar'
import { pathnames } from '../../core/constants/pathnames'
import type { Database } from '../db/client'
import { agentStatus as agentStatusTable } from '../db/schema'
import { listVisibleItineraryRows } from './calendar-feed'

export const WIDGET_TIMEZONE = 'Asia/Seoul' as const
export const WEATHER_TIMEOUT_MS = 4000
export const WEATHER_CACHE_MAX_AGE_SECONDS = 15 * 60

const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/

// ---------------------------------------------------------------------------
// Agent status payload (written by the VM reporter via a PUSH token)
// ---------------------------------------------------------------------------

export const agentBotStateSchema = z.enum(['WORKING', 'IDLE', 'NEEDS_ATTENTION', 'UNKNOWN'])
export const agentProviderSchema = z.enum(['claude', 'antigravity'])
export const agentUsageStatusSchema = z.enum(['OK', 'UNAVAILABLE'])
export const agentWindowKindSchema = z.enum(['SESSION', 'WEEKLY'])

export const agentStatusBodySchema = z
  .object({
    bots: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(40),
            state: agentBotStateSchema,
            activeWorkers: z.number().int().min(0).max(99),
          })
          .strict(),
      )
      .max(10),
    usage: z
      .array(
        z
          .object({
            provider: agentProviderSchema,
            status: agentUsageStatusSchema,
            windows: z
              .array(
                z
                  .object({
                    kind: agentWindowKindSchema,
                    usedPercent: z.number().int().min(0).max(100),
                    resetsAt: z.string().datetime({ offset: true }).nullable(),
                  })
                  .strict(),
              )
              .max(4),
          })
          .strict(),
      )
      .max(5),
  })
  .strict()

export type AgentStatusPayload = z.infer<typeof agentStatusBodySchema>
export type AgentBot = AgentStatusPayload['bots'][number]
export type AgentUsage = AgentStatusPayload['usage'][number]

export interface WidgetAgents {
  reportedAt: string
  bots: AgentBot[]
  usage: AgentUsage[]
}

/** Upserts one user's agent status. reported_at is always server time. */
export async function putAgentStatus(
  database: Database,
  userId: string,
  payload: AgentStatusPayload,
  now: Date = new Date(),
): Promise<void> {
  const reportedAt = now.toISOString()
  const serialized = JSON.stringify(payload)
  await database
    .insert(agentStatusTable)
    .values({ userId, payload: serialized, reportedAt })
    .onConflictDoUpdate({
      target: agentStatusTable.userId,
      set: { payload: serialized, reportedAt },
    })
}

/** Loads the stored agent status, or null when nothing was ever reported (or the stored payload is unreadable). */
export async function loadAgentStatus(database: Database, userId: string): Promise<WidgetAgents | null> {
  const [row] = await database
    .select({ payload: agentStatusTable.payload, reportedAt: agentStatusTable.reportedAt })
    .from(agentStatusTable)
    .where(eq(agentStatusTable.userId, userId))
    .limit(1)
  if (!row) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(row.payload)
  } catch {
    return null
  }
  const validated = agentStatusBodySchema.safeParse(parsed)
  if (!validated.success) return null
  return { reportedAt: row.reportedAt, bots: validated.data.bots, usage: validated.data.usage }
}

// ---------------------------------------------------------------------------
// Itinerary: today..today+6 in KST, same visibility as the calendar feed
// ---------------------------------------------------------------------------

export interface WidgetItineraryItem {
  id: string
  tripId: string
  tripTitle: string
  title: string
  date: string
  startTime: string | null
  placeName: string | null
  url: string
}

export async function loadWidgetItinerary(
  database: Database,
  userId: string,
  options: { now?: Date; baseUrl: string },
): Promise<WidgetItineraryItem[]> {
  const now = options.now ?? new Date()
  const baseUrl = options.baseUrl.replace(/\/+$/, '')
  const rows = await listVisibleItineraryRows(database, userId)
  const today = todayInKst(now)
  const windowEnd = addDays(today, 6)
  if (!windowEnd) return []

  interface Mapped extends WidgetItineraryItem {
    sortOrder: string
  }
  const mapped: Mapped[] = []
  for (const row of rows) {
    if (row.dayNumber === null || !Number.isSafeInteger(row.dayNumber) || row.dayNumber < 1) continue
    const date = addDays(row.tripStartDate, row.dayNumber - 1)
    if (!date || date < today || date > windowEnd) continue
    mapped.push({
      id: row.itemId,
      tripId: row.tripId,
      tripTitle: row.tripTitle,
      title: row.title,
      date,
      startTime: row.startTime && TIME_HHMM_RE.test(row.startTime) ? row.startTime : null,
      placeName: row.placeName,
      url: `${baseUrl}${pathnames.tripItinerary(row.tripId)}`,
      sortOrder: row.sortOrder,
    })
  }
  mapped.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1
    if ((a.startTime === null) !== (b.startTime === null)) return a.startTime === null ? -1 : 1
    const aTime = a.startTime ?? ''
    const bTime = b.startTime ?? ''
    if (aTime !== bTime) return aTime < bTime ? -1 : 1
    if (a.sortOrder !== b.sortOrder) return a.sortOrder < b.sortOrder ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
  return mapped.map(({ sortOrder: _sortOrder, ...item }) => item)
}

// ---------------------------------------------------------------------------
// Weather: Open-Meteo forecast + air quality, rounded location, 15 min cache
// ---------------------------------------------------------------------------

export type PmGrade = 'GOOD' | 'MODERATE' | 'BAD' | 'VERY_BAD'

export interface WidgetWeather {
  temperatureC: number
  apparentC: number | null
  code: number
  isDay: boolean
  todayMinC: number | null
  todayMaxC: number | null
  pm10: number | null
  pm25: number | null
  pm10Grade: PmGrade | null
  pm25Grade: PmGrade | null
  observedAt: string
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>

export interface WeatherCache {
  match(key: string): Promise<Response | undefined | null>
  put(key: string, response: Response): Promise<unknown>
}

export interface WeatherOptions {
  lat: number
  lon: number
  now?: Date
  fetchFn?: FetchFn
  cache?: WeatherCache | null
  timeoutMs?: number
}

/** Rounds a coordinate to 1 decimal (privacy: the precise location never leaves this service). */
export function roundTo1Decimal(value: number): number {
  const rounded = Math.round(value * 10) / 10
  return rounded === 0 ? 0 : rounded
}

function gradeFromThresholds(value: number, goodMax: number, moderateMax: number, badMax: number): PmGrade {
  if (value <= goodMax) return 'GOOD'
  if (value <= moderateMax) return 'MODERATE'
  if (value <= badMax) return 'BAD'
  return 'VERY_BAD'
}

/** Korean PM10 grades: GOOD <=30, MODERATE <=80, BAD <=150, else VERY_BAD. */
export function gradePm10(value: number | null): PmGrade | null {
  if (value === null || !Number.isFinite(value)) return null
  return gradeFromThresholds(value, 30, 80, 150)
}

/** Korean PM2.5 grades: GOOD <=15, MODERATE <=35, BAD <=75, else VERY_BAD. */
export function gradePm25(value: number | null): PmGrade | null {
  if (value === null || !Number.isFinite(value)) return null
  return gradeFromThresholds(value, 15, 35, 75)
}

function defaultCache(): WeatherCache | null {
  const container = (globalThis as { caches?: { default?: WeatherCache } }).caches
  return container?.default ?? null
}

function weatherCacheKey(latRounded: number, lonRounded: number): string {
  // Synthetic .invalid host: the key never resolves anywhere and contains no
  // token, user id or precise location — only the 1-decimal coordinates.
  return `https://widget-dashboard-cache.invalid/v1/weather/${latRounded.toFixed(1)}/${lonRounded.toFixed(1)}`
}

async function fetchJson(fetchFn: FetchFn, url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new Error('weather fetch timed out'))
      }, timeoutMs)
    })
    const response = await Promise.race([
      fetchFn(url, {
        headers: { 'User-Agent': 'home-lab-widget/1.0', Accept: 'application/json' },
        signal: controller.signal,
      }),
      timeoutPromise,
    ])
    if (!response.ok) throw new Error(`weather fetch failed with HTTP ${response.status}`)
    return await response.json()
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function numberArray(value: unknown): Array<number | null> {
  if (!Array.isArray(value)) return []
  return value.map((entry) => finiteNumber(entry))
}

/**
 * Converts an Open-Meteo local ISO timestamp ("2026-12-23T09:00", no offset)
 * to a UTC ISO string using the response's utc_offset_seconds (32400 for
 * Asia/Seoul). Timestamps that already carry an offset are parsed directly.
 */
export function openMeteoTimeToUtcIso(value: unknown, offsetSeconds: number | null): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(trimmed) && trimmed.includes('T')) {
    const parsed = Date.parse(trimmed)
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(trimmed)
  if (!match) return null
  const [, yearS, monthS, dayS, hourS, minuteS, secondS] = match
  const month = Number(monthS)
  const day = Number(dayS)
  const hour = Number(hourS)
  const minute = Number(minuteS)
  const second = secondS ? Number(secondS) : 0
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) return null
  const offsetMs = (offsetSeconds ?? 32400) * 1000
  const utcMs =
    Date.UTC(Number(yearS), month - 1, day, hour, minute, second) - offsetMs
  return new Date(utcMs).toISOString()
}

function roundedPm(value: unknown): number | null {
  const numeric = finiteNumber(value)
  if (numeric === null || numeric < 0) return null
  return Math.round(numeric)
}

function isWeatherLike(value: unknown): value is WidgetWeather {
  const record = asRecord(value)
  return (
    record !== null &&
    finiteNumber(record.temperatureC) !== null &&
    finiteNumber(record.code) !== null &&
    typeof record.observedAt === 'string'
  )
}

function buildWeather(forecast: unknown, airQuality: unknown, now: Date): WidgetWeather | null {
  const root = asRecord(forecast)
  const current = asRecord(root?.current)
  if (!root || !current) return null
  const temperatureC = finiteNumber(current.temperature_2m)
  const code = finiteNumber(current.weather_code)
  if (temperatureC === null || code === null) return null

  const daily = asRecord(root.daily)
  const dailyTimes = Array.isArray(daily?.time)
    ? daily.time.map((entry) => (typeof entry === 'string' ? entry : ''))
    : []
  const mins = numberArray(daily?.temperature_2m_min)
  const maxs = numberArray(daily?.temperature_2m_max)
  const todayIndex = dailyTimes.indexOf(todayInKst(now))
  const dailyIndex = todayIndex >= 0 ? todayIndex : 0

  const observedAt = openMeteoTimeToUtcIso(current.time, finiteNumber(root.utc_offset_seconds)) ?? now.toISOString()

  let isDay: boolean
  if (current.is_day === 1 || current.is_day === true) isDay = true
  else if (current.is_day === 0 || current.is_day === false) isDay = false
  else {
    const kstHour = (new Date(observedAt).getUTCHours() + 9) % 24
    isDay = kstHour >= 6 && kstHour < 18
  }

  const airCurrent = asRecord(asRecord(airQuality)?.current)
  const pm10 = airCurrent ? roundedPm(airCurrent.pm10) : null
  const pm25 = airCurrent ? roundedPm(airCurrent.pm2_5) : null

  return {
    temperatureC,
    apparentC: finiteNumber(current.apparent_temperature),
    code,
    isDay,
    todayMinC: mins[dailyIndex] ?? null,
    todayMaxC: maxs[dailyIndex] ?? null,
    pm10,
    pm25,
    pm10Grade: gradePm10(pm10),
    pm25Grade: gradePm25(pm25),
    observedAt,
  }
}

/**
 * Loads the combined Open-Meteo weather for a location, or null when the
 * forecast upstream fails. Air-quality failure degrades to null PM fields
 * instead of failing the weather section. Coordinates are rounded to 1
 * decimal before any upstream call or cache lookup, both endpoints are
 * fetched in parallel with a 4 s timeout each, and a successful combined
 * result is cached for 15 minutes per rounded location (Workers Cache API,
 * synthetic token-free key; works normally when `caches` is unavailable).
 */
export async function loadWidgetWeather(options: WeatherOptions): Promise<WidgetWeather | null> {
  const now = options.now ?? new Date()
  const timeoutMs = options.timeoutMs ?? WEATHER_TIMEOUT_MS
  const fetchFn: FetchFn =
    options.fetchFn ?? ((url, init) => globalThis.fetch(url, init) as Promise<Response>)
  const cache = options.cache !== undefined ? options.cache : defaultCache()
  const latRounded = roundTo1Decimal(options.lat)
  const lonRounded = roundTo1Decimal(options.lon)
  const latParam = latRounded.toFixed(1)
  const lonParam = lonRounded.toFixed(1)
  const cacheKey = weatherCacheKey(latRounded, lonRounded)

  if (cache) {
    try {
      const hit = await cache.match(cacheKey)
      if (hit) {
        const parsed: unknown = await hit.clone().json()
        if (isWeatherLike(parsed)) return parsed
      }
    } catch {
      // a broken cache must never break the dashboard
    }
  }

  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${latParam}&longitude=${lonParam}` +
    '&current=temperature_2m,apparent_temperature,weather_code,is_day' +
    '&daily=temperature_2m_min,temperature_2m_max' +
    '&timezone=Asia%2FSeoul&forecast_days=2'
  const airUrl =
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${latParam}&longitude=${lonParam}` +
    '&current=pm10,pm2_5&timezone=Asia%2FSeoul'

  const [forecastResult, airResult] = await Promise.allSettled([
    fetchJson(fetchFn, forecastUrl, timeoutMs),
    fetchJson(fetchFn, airUrl, timeoutMs),
  ])
  if (forecastResult.status !== 'fulfilled') return null
  const weather = buildWeather(
    forecastResult.value,
    airResult.status === 'fulfilled' ? airResult.value : null,
    now,
  )
  if (!weather) return null

  if (cache) {
    try {
      await cache.put(
        cacheKey,
        new Response(JSON.stringify(weather), {
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': `public, max-age=${WEATHER_CACHE_MAX_AGE_SECONDS}`,
          },
        }),
      )
    } catch {
      // ignore cache write failures
    }
  }
  return weather
}

// ---------------------------------------------------------------------------
// Dashboard composition: a failing section never fails the whole response
// ---------------------------------------------------------------------------

export interface WidgetDashboard {
  v: 1
  generatedAt: string
  timezone: typeof WIDGET_TIMEZONE
  weather: WidgetWeather | null
  itinerary: WidgetItineraryItem[]
  agents: WidgetAgents | null
}

export async function buildWidgetDashboard(
  database: Database,
  userId: string,
  options: {
    now?: Date
    baseUrl: string
    location?: { lat: number; lon: number } | null
    weather?: Omit<WeatherOptions, 'lat' | 'lon'>
  },
): Promise<WidgetDashboard> {
  const now = options.now ?? new Date()
  const location = options.location ?? null

  const itineraryPromise = loadWidgetItinerary(database, userId, { now, baseUrl: options.baseUrl }).catch(
    () => [] as WidgetItineraryItem[],
  )
  const agentsPromise = loadAgentStatus(database, userId).catch(() => null)
  const weatherPromise: Promise<WidgetWeather | null> = location
    ? loadWidgetWeather({ ...options.weather, lat: location.lat, lon: location.lon, now }).catch(() => null)
    : Promise.resolve(null)

  const [itinerary, agents, weather] = await Promise.all([itineraryPromise, agentsPromise, weatherPromise])
  return {
    v: 1,
    generatedAt: now.toISOString(),
    timezone: WIDGET_TIMEZONE,
    weather,
    itinerary,
    agents,
  }
}
