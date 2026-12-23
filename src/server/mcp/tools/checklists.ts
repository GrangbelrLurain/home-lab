import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  createTripChecklistItemSchema,
  updateTripChecklistItemSchema,
} from '../../../core/schemas/trip_checklists'
import {
  createChecklistItem,
  deleteChecklistItem,
  listChecklists,
  updateChecklistItem,
} from '../../services/trips/checklists'
import {
  CREATE_ANNOTATIONS,
  DELETE_ANNOTATIONS,
  READ_ANNOTATIONS,
  UPDATE_ANNOTATIONS,
  afterIdField,
  beforeIdField,
  confirmDeleteField,
  idField,
  paginate,
  paginationSchema,
  runTool,
  versionField,
  type McpToolContext,
} from './shared'

const createChecklistItemToolSchema = z.object({
  scope: createTripChecklistItemSchema.shape.scope.describe(
    '범위: SHARED(공유) | PERSONAL(본인 전용). PERSONAL은 키 발급자 본인에게만 저장되고 본인만 볼 수 있습니다.',
  ),
  title: createTripChecklistItemSchema.shape.title.describe('준비물 이름 (필수)'),
  assigneeUserId: createTripChecklistItemSchema.shape.assigneeUserId
    .optional()
    .describe('담당자 userId (SHARED일 때만 의미 있음) 또는 null'),
  isChecked: createTripChecklistItemSchema.shape.isChecked
    .optional()
    .describe('체크 여부 (기본 false)'),
})

const updateChecklistItemToolSchema = z.object({
  id: idField,
  version: versionField,
  beforeId: beforeIdField,
  afterId: afterIdField,
  title: updateTripChecklistItemSchema.shape.title.describe('준비물 이름'),
  isChecked: updateTripChecklistItemSchema.shape.isChecked.describe('체크 여부'),
  assigneeUserId: updateTripChecklistItemSchema.shape.assigneeUserId.describe(
    '담당자 userId 또는 null. PERSONAL 항목은 담당자를 바꿀 수 없습니다.',
  ),
})

const deleteChecklistItemToolSchema = z.object({
  id: idField,
  version: versionField,
  confirmDelete: confirmDeleteField,
})

export function registerChecklistTools(server: McpServer, tctx: McpToolContext): void {
  server.registerTool(
    'list_checklists',
    {
      description:
        'API 키에 고정된 여행의 체크리스트를 조회합니다. SHARED 항목과 키 발급자 본인의 PERSONAL 항목만 반환되며 타인의 PERSONAL 항목은 포함되지 않습니다.',
      inputSchema: paginationSchema,
      annotations: READ_ANNOTATIONS,
    },
    async ({ limit, offset }) =>
      runTool(tctx, 'list_checklists', 'READ', async () => {
        const items = await listChecklists(tctx.env, tctx.actor)
        const page = paginate(items, limit, offset)
        return { value: page, summary: `count=${page.total}` }
      }),
  )

  if (tctx.apiKeyContext.scope !== 'WRITE') return
  server.registerTool(
    'create_checklist_item',
    {
      description: '새 체크리스트 항목을 만듭니다. 정렬 순서는 서버가 정합니다.',
      inputSchema: createChecklistItemToolSchema,
      annotations: CREATE_ANNOTATIONS,
    },
    async (args) =>
      runTool(
        tctx,
        'create_checklist_item',
        'WRITE',
        async () => ({ value: await createChecklistItem(tctx.env, tctx.actor, args) }),
        { entityType: 'checklist_item' },
      ),
  )

  server.registerTool(
    'update_checklist_item',
    {
      description:
        '체크리스트 항목을 수정합니다. version 필수이며, 바꿀 필드만 보냅니다. beforeId/afterId로 순서를 옮길 수 있습니다.',
      inputSchema: updateChecklistItemToolSchema,
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, ...input }) =>
      runTool(
        tctx,
        'update_checklist_item',
        'WRITE',
        async () => ({ value: await updateChecklistItem(tctx.env, tctx.actor, id, input) }),
        { entityType: 'checklist_item', entityId: id },
      ),
  )

  server.registerTool(
    'delete_checklist_item',
    {
      description: '체크리스트 항목을 삭제합니다. version과 confirmDelete=true가 모두 필요합니다.',
      inputSchema: deleteChecklistItemToolSchema,
      annotations: DELETE_ANNOTATIONS,
    },
    async ({ id, version }) =>
      runTool(
        tctx,
        'delete_checklist_item',
        'DELETE',
        async () => ({
          value: await deleteChecklistItem(tctx.env, tctx.actor, id, { version }),
        }),
        { entityType: 'checklist_item', entityId: id },
      ),
  )
}
