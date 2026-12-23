import { Hono } from 'hono'
import type { Context } from 'hono'
import {
  clearDoneFamilyTasksSchema,
  createFamilyPollSchema,
  createFamilyTaskSchema,
  reorderFamilyTaskSchema,
  toggleFamilyTaskSchema,
  updateFamilyTaskSchema,
  voteFamilyPollSchema,
} from '../../core/schemas/tasks'
import { isFamilyTaskKind } from '../../core/lib/tasks'
import type { AppEnv } from '../db/client'
import { familyAccess } from '../middleware/family-access'
import {
  clearDoneFamilyTasks,
  closeFamilyPoll,
  createFamilyPoll,
  createFamilyTask,
  deleteFamilyPoll,
  deleteFamilyTask,
  FamilyTaskServiceError,
  getFamilyTask,
  listFamilyPolls,
  listFamilyTasks,
  reorderFamilyTask,
  toggleFamilyTask,
  updateFamilyTask,
  voteFamilyPoll,
  type FamilyTaskActor,
} from '../services/tasks'
import { bad, validateJson } from './common'
import { parseDeleteVersion } from './trips/helpers'

function taskActor(c: Context<AppEnv>): FamilyTaskActor {
  return {
    familyId: c.req.param('familyId')!,
    actorUserId: c.get('user').id,
    actorRole: c.get('familyRole') ?? null,
  }
}

function mapTaskError(c: Context<AppEnv>, error: unknown) {
  if (error instanceof FamilyTaskServiceError) {
    return bad(c, error.responseCode, error.message, error.status)
  }
  throw error
}

function parseDoneQuery(c: Context<AppEnv>): boolean | null | { error: Response } {
  const raw = c.req.query('done')
  if (raw === undefined) return null
  if (raw === 'true' || raw === '1') return true
  if (raw === 'false' || raw === '0') return false
  return { error: bad(c, 'VALIDATION_ERROR', 'done must be true or false') }
}

const tasks = new Hono<AppEnv>()
  .get('/', familyAccess('view'), async (c) => {
    try {
      const kindParam = c.req.query('kind')
      if (kindParam !== undefined && !isFamilyTaskKind(kindParam)) {
        return bad(c, 'VALIDATION_ERROR', 'kind must be SHOPPING, CHORE, or NOTICE')
      }
      const done = parseDoneQuery(c)
      if (done !== null && typeof done === 'object') return done.error
      const items = await listFamilyTasks(c.env, taskActor(c), {
        kind: kindParam ? (kindParam as 'SHOPPING' | 'CHORE' | 'NOTICE') : null,
        done,
      })
      return c.json({ items })
    } catch (error) {
      return mapTaskError(c, error)
    }
  })
  .post('/', familyAccess('edit'), validateJson(createFamilyTaskSchema), async (c) => {
    try {
      const task = await createFamilyTask(c.env, taskActor(c), c.req.valid('json'))
      return c.json({ task }, 201)
    } catch (error) {
      return mapTaskError(c, error)
    }
  })
  .post('/reorder', familyAccess('edit'), validateJson(reorderFamilyTaskSchema), async (c) => {
    try {
      const task = await reorderFamilyTask(c.env, taskActor(c), c.req.valid('json'))
      return c.json({ task })
    } catch (error) {
      return mapTaskError(c, error)
    }
  })
  .post('/clear-done', familyAccess('edit'), validateJson(clearDoneFamilyTasksSchema), async (c) => {
    try {
      return c.json(await clearDoneFamilyTasks(c.env, taskActor(c), c.req.valid('json').kind))
    } catch (error) {
      return mapTaskError(c, error)
    }
  })
  .get('/:taskId', familyAccess('view'), async (c) => {
    try {
      const task = await getFamilyTask(c.env, taskActor(c), c.req.param('taskId')!)
      return c.json({ task })
    } catch (error) {
      return mapTaskError(c, error)
    }
  })
  .patch('/:taskId', familyAccess('edit'), validateJson(updateFamilyTaskSchema), async (c) => {
    try {
      const task = await updateFamilyTask(c.env, taskActor(c), c.req.param('taskId')!, c.req.valid('json'))
      return c.json({ task })
    } catch (error) {
      return mapTaskError(c, error)
    }
  })
  .delete('/:taskId', familyAccess('edit'), async (c) => {
    const parsed = await parseDeleteVersion(c, true)
    if (!parsed.ok) return parsed.response
    try {
      return c.json(await deleteFamilyTask(c.env, taskActor(c), c.req.param('taskId')!, { version: parsed.version! }))
    } catch (error) {
      return mapTaskError(c, error)
    }
  })
  .post('/:taskId/toggle', familyAccess('edit'), validateJson(toggleFamilyTaskSchema), async (c) => {
    try {
      const task = await toggleFamilyTask(c.env, taskActor(c), c.req.param('taskId')!, c.req.valid('json'))
      return c.json({ task })
    } catch (error) {
      return mapTaskError(c, error)
    }
  })

const polls = new Hono<AppEnv>()
  .get('/', familyAccess('view'), async (c) => {
    try {
      return c.json({ polls: await listFamilyPolls(c.env, taskActor(c)) })
    } catch (error) {
      return mapTaskError(c, error)
    }
  })
  .post('/', familyAccess('edit'), validateJson(createFamilyPollSchema), async (c) => {
    try {
      const poll = await createFamilyPoll(c.env, taskActor(c), c.req.valid('json'))
      return c.json({ poll }, 201)
    } catch (error) {
      return mapTaskError(c, error)
    }
  })
  .put('/:pollId/vote', familyAccess('edit'), validateJson(voteFamilyPollSchema), async (c) => {
    try {
      const poll = await voteFamilyPoll(c.env, taskActor(c), c.req.param('pollId')!, c.req.valid('json').optionId)
      return c.json({ poll })
    } catch (error) {
      return mapTaskError(c, error)
    }
  })
  .post('/:pollId/close', familyAccess('edit'), async (c) => {
    try {
      const poll = await closeFamilyPoll(c.env, taskActor(c), c.req.param('pollId')!)
      return c.json({ poll })
    } catch (error) {
      return mapTaskError(c, error)
    }
  })
  .delete('/:pollId', familyAccess('edit'), async (c) => {
    try {
      return c.json(await deleteFamilyPoll(c.env, taskActor(c), c.req.param('pollId')!))
    } catch (error) {
      return mapTaskError(c, error)
    }
  })

export const familyTaskRoutes = new Hono<AppEnv>()
  .route('/families/:familyId/tasks', tasks)
  .route('/families/:familyId/polls', polls)
