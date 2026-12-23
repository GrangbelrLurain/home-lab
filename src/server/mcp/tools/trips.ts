import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { dateSchema, moneySchema } from '../../../core/schemas/common'
import { getTrip, listTripParticipants, updateTrip } from '../../services/trips/trips'
import {
  READ_ANNOTATIONS,
  UPDATE_ANNOTATIONS,
  runTool,
  versionField,
  type McpToolContext,
} from './shared'

const updateTripToolSchema = z.object({
  version: versionField,
  title: z.string().min(1).optional().describe('여행 이름'),
  destination: z
    .string()
    .nullable()
    .optional()
    .describe('목적지. null을 주면 목적지를 지웁니다.'),
  startDate: dateSchema.optional().describe('시작일 (YYYY-MM-DD)'),
  endDate: dateSchema.optional().describe('종료일 (YYYY-MM-DD). 시작일보다 빠르면 오류입니다.'),
  budgetAmount: moneySchema
    .nullable()
    .optional()
    .describe('예산 금액 (기준 통화 정수). null을 주면 예산을 지웁니다.'),
  expectedUnassignedItemIds: z
    .array(z.string())
    .optional()
    .describe('date-change-preview에서 확인한 보관 예정 일정 id 목록. 서버 계산과 다르면 ITINERARY_CHANGED 409로 거절됩니다.'),
  status: z
    .enum(['PLANNING', 'UPCOMING', 'ONGOING', 'COMPLETED'])
    .optional()
    .describe('여행 상태. CANCELLED는 이 도구로 설정할 수 없습니다.'),
})

export function registerTripTools(server: McpServer, tctx: McpToolContext): void {
  server.registerTool(
    'get_trip',
    {
      description:
        'API 키에 고정된 여행의 기본 정보와 참가자 목록(userId, name, role)을 조회합니다. tripId는 받지 않습니다.',
      annotations: READ_ANNOTATIONS,
    },
    async () =>
      runTool(tctx, 'get_trip', 'READ', async () => {
        const [trip, participants] = await Promise.all([
          getTrip(tctx.env, tctx.actor),
          listTripParticipants(tctx.env, tctx.actor),
        ])
        return {
          value: {
            trip,
            participants: participants.map((p) => ({
              userId: p.userId,
              name: p.name,
              role: p.role,
            })),
          },
          entityId: trip.id,
          summary: `participants=${participants.length}`,
        }
      }),
  )

  if (tctx.apiKeyContext.scope !== 'WRITE') return
  server.registerTool(
    'update_trip',
    {
      description:
        'API 키에 고정된 여행 정보를 수정합니다. version 필수이며, 일정은 바꿀 필드만 보냅니다. startDate를 바꾸면 일정은 날짜 기준으로 유지되며(일차 번호만 이동) 범위 밖 일정은 미배정 보관함으로 이동하고, 응답의 unassignedItemIds/restoredItemIds/shiftedCount로 확인할 수 있습니다. status로 CANCELLED는 설정할 수 없습니다.',
      inputSchema: updateTripToolSchema,
      annotations: UPDATE_ANNOTATIONS,
    },
    async (args) =>
      runTool(
        tctx,
        'update_trip',
        'WRITE',
        async () => {
          const result = await updateTrip(tctx.env, tctx.actor, args)
          return { value: result, entityId: result.trip.id, summary: `id=${result.trip.id}` }
        },
        { entityType: 'trip', entityId: tctx.actor.tripId },
      ),
  )
}
