import { Hono } from 'hono'
import type { AppEnv } from './db/client'
import { auth, redirectBrowserToLogin } from './middleware/auth'
import { authRoutes } from './routes/auth'
import { familyRoutes } from './routes/families'
import { inviteRoutes, publicInviteRoutes } from './routes/invites'
import { storageRoutes } from './routes/storage'
import { fileRoutes } from './routes/files'
import { pushRoutes } from './routes/push'
import { collaborationRoutes } from './routes/collaboration'
import { expenseRoutes } from './routes/trips/expenses'
import { tripRoutes } from './routes/trips'
import { itineraryRoutes } from './routes/trips/itinerary'
import { placeRoutes } from './routes/trips/places'
import { bookingRoutes } from './routes/trips/bookings'
import { checklistRoutes } from './routes/trips/checklists'
import { tripParseRoutes } from './routes/trips/parse'
import { tripTranscribeRoutes } from './routes/trips/transcribe'
import { tripIoRoutes } from './routes/trips/io'
import { apiKeyRoutes } from './routes/trips/api-keys'
import { savedPlaceRoutes } from './routes/saved-places'
import { familyTaskRoutes } from './routes/tasks'
import { familyCalendarRoutes } from './routes/calendar'
import { calendarFeedRoutes, publicCalendarFeedRoutes } from './routes/calendar-feed'
import { publicWidgetRoutes, widgetTokenManagementRoutes } from './routes/widget'

const api = new Hono<AppEnv>()
  .basePath('/api/v1')
  .route('/', authRoutes)
  .route('/', publicInviteRoutes)
  .route('/', publicCalendarFeedRoutes)
  .route('/', publicWidgetRoutes)
  .get('/health', (c) => c.json({ status: 'ok' as const }))
  .use('/storage/google/callback', redirectBrowserToLogin)
  .use('*', auth)
  .route('/', familyRoutes)
  .route('/', storageRoutes)
  .route('/', fileRoutes)
  .route('/', inviteRoutes)
  .route('/', tripRoutes)
  .route('/', expenseRoutes)
  .route('/', collaborationRoutes)
  .route('/', pushRoutes)
  .route('/', itineraryRoutes)
  .route('/', placeRoutes)
  .route('/', bookingRoutes)
  .route('/', checklistRoutes)
  .route('/', tripParseRoutes)
  .route('/', tripTranscribeRoutes)
  .route('/', tripIoRoutes)
  .route('/', apiKeyRoutes)
  .route('/', savedPlaceRoutes)
  .route('/', familyTaskRoutes)
  .route('/', familyCalendarRoutes)
  .route('/', calendarFeedRoutes)
  .route('/', widgetTokenManagementRoutes)
  .notFound((c) => c.json({
    error: { code: 'NOT_FOUND', message: 'API route not found' },
  }, 404))
  .onError((error, c) => {
    if (error instanceof Error && 'status' in error && error.status === 400) {
      return c.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid request body' } }, 400)
    }
    console.error('Unhandled API error', error)
    return c.json({ error: { code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error' } }, 500)
  })

export type AppType = typeof api
export default api
