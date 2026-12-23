import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  createTripBookingSchema,
  updateTripBookingSchema,
} from '../../../core/schemas/trip_bookings'
import { timestampSchema } from '../../../core/schemas/common'
import {
  createBooking,
  deleteBooking,
  listBookings,
  updateBooking,
} from '../../services/trips/bookings'
import {
  CREATE_ANNOTATIONS,
  DELETE_ANNOTATIONS,
  READ_ANNOTATIONS,
  UPDATE_ANNOTATIONS,
  confirmDeleteField,
  idField,
  paginate,
  paginationSchema,
  runTool,
  versionField,
  type McpToolContext,
} from './shared'

const startAtField = timestampSchema
  .nullable()
  .describe('시작 일시 (ISO 8601, 예: 2026-12-20T09:00:00.000Z) 또는 null')
const endAtField = timestampSchema
  .nullable()
  .describe('종료 일시 (ISO 8601, 예: 2026-12-22T09:00:00.000Z) 또는 null')

const createBookingToolSchema = z.object({
  category: createTripBookingSchema.shape.category.describe(
    '예약 종류: FLIGHT | STAY | RENTAL | TICKET | ETC',
  ),
  title: createTripBookingSchema.shape.title.describe('예약 제목 (필수)'),
  confirmationCode: createTripBookingSchema.shape.confirmationCode
    .optional()
    .describe('예약 확인 코드 또는 null'),
  startAt: startAtField.optional(),
  endAt: endAtField.optional(),
  address: createTripBookingSchema.shape.address.optional().describe('주소 또는 null'),
  memo: createTripBookingSchema.shape.memo.optional().describe('메모 또는 null'),
})

const updateBookingToolSchema = z.object({
  id: idField,
  version: versionField,
  category: updateTripBookingSchema.shape.category.describe(
    '예약 종류: FLIGHT | STAY | RENTAL | TICKET | ETC',
  ),
  title: updateTripBookingSchema.shape.title.describe('예약 제목'),
  confirmationCode: updateTripBookingSchema.shape.confirmationCode.describe(
    '예약 확인 코드 또는 null',
  ),
  startAt: startAtField.optional(),
  endAt: endAtField.optional(),
  address: updateTripBookingSchema.shape.address.describe('주소 또는 null'),
  memo: updateTripBookingSchema.shape.memo.describe('메모 또는 null'),
})

const deleteBookingToolSchema = z.object({
  id: idField,
  version: versionField,
  confirmDelete: confirmDeleteField,
})

export function registerBookingTools(server: McpServer, tctx: McpToolContext): void {
  server.registerTool(
    'list_bookings',
    {
      description:
        'API 키에 고정된 여행의 예약 목록을 조회합니다. 첨부 파일은 파일명/타입 메타데이터만 포함합니다.',
      inputSchema: paginationSchema,
      annotations: READ_ANNOTATIONS,
    },
    async ({ limit, offset }) =>
      runTool(tctx, 'list_bookings', 'READ', async () => {
        const bookings = await listBookings(tctx.env, tctx.actor)
        const page = paginate(bookings, limit, offset)
        return { value: page, summary: `count=${page.total}` }
      }),
  )

  if (tctx.apiKeyContext.scope !== 'WRITE') return
  server.registerTool(
    'create_booking',
    {
      description: '새 예약을 만듭니다.',
      inputSchema: createBookingToolSchema,
      annotations: CREATE_ANNOTATIONS,
    },
    async (args) =>
      runTool(
        tctx,
        'create_booking',
        'WRITE',
        async () => ({ value: await createBooking(tctx.env, tctx.actor, args) }),
        { entityType: 'booking' },
      ),
  )

  server.registerTool(
    'update_booking',
    {
      description: '예약을 수정합니다. version 필수이며, 바꿀 필드만 보냅니다.',
      inputSchema: updateBookingToolSchema,
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, ...input }) =>
      runTool(
        tctx,
        'update_booking',
        'WRITE',
        async () => ({ value: await updateBooking(tctx.env, tctx.actor, id, input) }),
        { entityType: 'booking', entityId: id },
      ),
  )

  server.registerTool(
    'delete_booking',
    {
      description: '예약을 삭제합니다. version과 confirmDelete=true가 모두 필요합니다.',
      inputSchema: deleteBookingToolSchema,
      annotations: DELETE_ANNOTATIONS,
    },
    async ({ id, version }) =>
      runTool(
        tctx,
        'delete_booking',
        'DELETE',
        async () => ({
          value: await deleteBooking(tctx.env, tctx.actor, id, { version }),
        }),
        { entityType: 'booking', entityId: id },
      ),
  )
}
