import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Env } from '../db/client'
import type { ApiKeyContext } from '../services/trip-api-keys/service'
import { makeToolContext } from './tools/shared'
import { registerTripTools } from './tools/trips'
import { registerItineraryTools } from './tools/itinerary'
import { registerPlaceTools } from './tools/places'
import { registerBookingTools } from './tools/bookings'
import { registerChecklistTools } from './tools/checklists'
import { registerExpenseTools } from './tools/expenses'

/**
 * Builds a fresh McpServer for a single HTTP request (stateless: no sessions,
 * no SSE streams). Write tools are only registered for WRITE-scope keys, so
 * they never appear in tools/list for READ keys; handlers additionally
 * double-check the scope in runTool.
 */
export function createMcpServer(env: Env, apiKeyContext: ApiKeyContext): McpServer {
  const server = new McpServer({ name: 'home-lab-trips', version: '1.0.0' })
  const tctx = makeToolContext(env, apiKeyContext)

  registerTripTools(server, tctx)
  registerItineraryTools(server, tctx)
  registerPlaceTools(server, tctx)
  registerBookingTools(server, tctx)
  registerChecklistTools(server, tctx)
  registerExpenseTools(server, tctx)

  return server
}
