import { Hono, type Context } from 'hono'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { db, type Env } from '../db/client'
import {
  recordAudit,
  type ApiKeyAuditAction,
  type ApiKeyContext,
} from '../services/trip-api-keys/service'
import { mcpAuth, type McpBindings, type McpRateLimitOptions } from './auth'
import { createMcpServer } from './server'

export interface McpAppOptions {
  rateLimit?: McpRateLimitOptions
}

const MAX_AUDIT_TOOL_NAME_LENGTH = 64

/**
 * Normalizes an arbitrary (possibly attacker-supplied) tool name for the
 * audit log: lowercases, maps every character outside [a-z0-9_] to '_',
 * and caps the length. Unknown names are still audited, but control
 * characters, whitespace, and oversized values can never pollute the log.
 */
export function sanitizeAuditToolName(raw: unknown): string {
  if (typeof raw !== 'string') return 'unknown_tool'
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .slice(0, MAX_AUDIT_TOOL_NAME_LENGTH)
  return cleaned === '' || /^_+$/.test(cleaned) ? 'unknown_tool' : cleaned
}

function actionForToolName(toolName: string): ApiKeyAuditAction {
  if (toolName.startsWith('delete_')) return 'DELETE'
  if (toolName.startsWith('list_') || toolName.startsWith('get_')) return 'READ'
  return 'WRITE'
}

/**
 * Tool calls rejected by the SDK before the handler runs (schema validation
 * errors, or calls to tools that are not registered for this key's scope)
 * never reach runTool, so they would otherwise miss the audit log. This
 * helper records those rejections from cloned request/response bodies.
 * Handler-level failures already audited by runTool are left alone.
 */
async function auditPreHandlerRejection(
  env: Env,
  apiKeyContext: ApiKeyContext,
  requestBody: unknown,
  responseBody: unknown,
): Promise<void> {
  const request = requestBody as { method?: unknown; params?: { name?: unknown; arguments?: unknown } }
  if (request?.method !== 'tools/call') return
  // Audit calls to non-canonical tool names too, under a normalized,
  // length-capped name (see sanitizeAuditToolName).
  const toolName = sanitizeAuditToolName(request.params?.name)

  const response = responseBody as {
    error?: unknown
    result?: { isError?: unknown; content?: Array<{ text?: unknown }> }
  }
  const resultText = response?.result?.content?.[0]?.text
  const isSchemaRejection =
    response?.result?.isError === true &&
    typeof resultText === 'string' &&
    resultText.includes('Input validation error')
  const isUnknownTool =
    (response?.error !== null && typeof response?.error === 'object') ||
    (response?.result?.isError === true &&
      typeof resultText === 'string' &&
      resultText.includes(' not found'))
  if (!isSchemaRejection && !isUnknownTool) return

  const args = request.params?.arguments as { id?: unknown } | undefined
  await recordAudit(db(env), {
    tripId: apiKeyContext.tripId,
    apiKeyId: apiKeyContext.keyId,
    actorUserId: apiKeyContext.issuerUserId,
    toolName,
    action: actionForToolName(toolName),
    entityId: typeof args?.id === 'string' ? args.id : null,
    status: isUnknownTool ? 'DENIED' : 'ERROR',
    summary: isUnknownTool ? 'TOOL_NOT_FOUND' : 'VALIDATION',
  })
}

/**
 * Stateless Streamable HTTP MCP endpoint: JSON responses only (no SSE
 * streams, no Durable Objects, no sessions). A fresh McpServer is created
 * per request. Only POST is supported; GET returns 405 before auth.
 */
export function createMcpApp(options: McpAppOptions = {}): Hono<McpBindings> {
  const app = new Hono<McpBindings>()

  app.use('*', async (c, next) => {
    if (c.req.method !== 'POST') {
      return c.json(
        { error: { code: 'METHOD_NOT_ALLOWED', message: 'Only POST is supported on /mcp' } },
        405,
        { Allow: 'POST' },
      )
    }
    await next()
  })

  app.use('*', mcpAuth(options.rateLimit))

  async function handleMcpPost(c: Context<McpBindings>): Promise<Response> {
    const apiKeyContext = c.get('apiKeyContext')
    const server = createMcpServer(c.env, apiKeyContext)
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })
    await server.connect(transport)
    const requestClone = c.req.raw.clone()
    const response = await transport.handleRequest(c.req.raw)
    try {
      const [requestBody, responseText] = await Promise.all([
        requestClone.json().catch(() => null),
        response.clone().text().catch(() => ''),
      ])
      const responseBody = responseText ? JSON.parse(responseText) : null
      if (requestBody && responseBody) {
        await auditPreHandlerRejection(c.env, apiKeyContext, requestBody, responseBody)
      }
    } catch (error) {
      console.error('MCP rejection audit failed', error)
    }
    return response
  }

  app.post('/mcp', handleMcpPost)
  app.post('/mcp/', handleMcpPost)

  app.notFound((c) =>
    c.json({ error: { code: 'NOT_FOUND', message: 'MCP route not found' } }, 404),
  )

  return app
}

export const mcpApp = createMcpApp()
export default mcpApp
