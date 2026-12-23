import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1'
import * as schema from './schema'

export interface Env {
  DB: D1Database
  GOOGLE_CLIENT_ID: string
  GOOGLE_CLIENT_SECRET: string
  PLACE_SEARCH_MODE?: string
  NAVER_CLIENT_ID?: string
  NAVER_CLIENT_SECRET?: string
  PUSH_MODE?: string
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  VAPID_SUBJECT?: string
  SESSION_SECRET: string
  SESSION_COOKIE_NAME?: string
  AUTH_MODE?: 'mock' | 'google'
  DRIVE_MODE?: 'mock' | 'google'
  TOKEN_ENCRYPTION_KEY?: string
  APP_BASE_URL?: string
  GOOGLE_REDIRECT_URI?: string
  GOOGLE_OAUTH_CLIENT?: GoogleOAuthClient
  AI?: Ai
  PARSE_MODE?: string
  PARSE_CHAIN?: string
  PARSE_IMAGE_CHAIN?: string
  PARSE_WORKERS_AI_MODEL?: string
  OPENROUTER_API_KEY?: string
  PARSE_OPENROUTER_MODEL?: string
  PARSE_OPENROUTER_VISION_MODEL?: string
  PARSE_OPENROUTER_ZDR?: string
  PARSE_DAILY_LIMIT?: string
  PARSE_ALLOW_EXTERNAL?: string
  PARSE_TIMEOUT_MS?: string
  TRANSCRIBE_MODE?: string
  TRANSCRIBE_WORKERS_AI_MODEL?: string
  TRANSCRIBE_TIMEOUT_MS?: string
}
export interface GoogleOAuthClient {
  authorizationUrl(input: { state: string; verifier: string; redirectUri: string; clientId: string; clientSecret: string }): URL
  exchange(input: { code: string; verifier: string; redirectUri: string; clientId: string; clientSecret: string }): Promise<{ sub: string; email: string; name: string; picture?: string }>
}
export type AppEnv = {
  Bindings: Env
  Variables: {
    user: { id: string; email: string; name: string }
    tripRole?: 'ORGANIZER' | 'MEMBER' | 'GUEST' | 'VIEWER'
    familyRole?: 'OWNER' | 'MEMBER' | 'VIEWER'
  }
}
export type Database = DrizzleD1Database<typeof schema>
export const db = (env: Env) => drizzle(env.DB, { schema })
