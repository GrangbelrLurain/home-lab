import api from './features/sokcho/server/api';
import familyApp from './server/index';
import mcpApp from './server/mcp/app';
import { deleteExpiredParseCache } from './server/services/parse/cache-cleanup';
import { runReminders } from './server/services/reminders';
import type { Env as ServerEnv } from './server/db/client';
interface Env extends ServerEnv { ASSETS: Fetcher }
export default {
  fetch(request: Request, env: Env & Parameters<typeof api.fetch>[1], ctx: ExecutionContext) {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/mcp' || pathname === '/mcp/') return mcpApp.fetch(request, env, ctx);
    if (pathname === '/api/v1' || pathname.startsWith('/api/v1/')) return familyApp.fetch(request, env, ctx);
    return pathname.startsWith('/api/') ? api.fetch(request, env, ctx) : env.ASSETS.fetch(request);
  },
  scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      Promise.all([
        runReminders(env),
        (async () => {
          try {
            const deleted = await deleteExpiredParseCache(env.DB);
            if (deleted > 0) console.log(`Deleted ${deleted} expired parse_cache rows`);
          } catch (error) {
            console.error('Failed to delete expired parse_cache rows', error);
          }
        })(),
      ]).then(() => undefined),
    );
  },
};
