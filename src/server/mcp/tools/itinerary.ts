import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  createTripItineraryItemSchema,
  updateTripItineraryItemSchema,
} from '../../../core/schemas/trip_itinerary'
import {
  createItineraryItem,
  deleteItineraryItem,
  listItinerary,
  updateItineraryItem,
} from '../../services/trips/itinerary'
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

const timeField = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .describe('시각 (HH:mm, 24시간제)')

const createItineraryItemToolSchema = z.object({
  title: createTripItineraryItemSchema.shape.title.describe('일정 제목 (필수)'),
  dayNumber: createTripItineraryItemSchema.shape.dayNumber
    .optional()
    .describe('여행 일차 (양의 정수). 미지정 시 미배정 일정으로 저장됩니다.'),
  startTime: timeField.nullable().optional().describe('시작 시각 (HH:mm) 또는 null'),
  placeName: createTripItineraryItemSchema.shape.placeName
    .optional()
    .describe('장소 이름 또는 null'),
  address: createTripItineraryItemSchema.shape.address.optional().describe('주소 또는 null'),
  lat: createTripItineraryItemSchema.shape.lat.optional().describe('위도 (-90~90) 또는 null'),
  lng: createTripItineraryItemSchema.shape.lng.optional().describe('경도 (-180~180) 또는 null'),
  mapProvider: createTripItineraryItemSchema.shape.mapProvider
    .optional()
    .describe('지도 제공자: NAVER | GOOGLE | MANUAL 또는 null'),
  mapUrl: createTripItineraryItemSchema.shape.mapUrl.optional().describe('지도 URL 또는 null'),
  memo: createTripItineraryItemSchema.shape.memo.optional().describe('메모 또는 null'),
  placeId: createTripItineraryItemSchema.shape.placeId
    .optional()
    .describe('연결할 후보 장소 ID (list_places 결과의 id) 또는 null'),
})

const updateItineraryItemToolSchema = z.object({
  id: idField,
  version: versionField,
  beforeId: beforeIdField,
  afterId: afterIdField,
  title: updateTripItineraryItemSchema.shape.title.describe('일정 제목'),
  dayNumber: updateTripItineraryItemSchema.shape.dayNumber.describe(
    '여행 일차 (양의 정수) 또는 null(미배정)',
  ),
  startTime: timeField.nullable().optional().describe('시작 시각 (HH:mm) 또는 null'),
  placeName: updateTripItineraryItemSchema.shape.placeName.describe('장소 이름 또는 null'),
  address: updateTripItineraryItemSchema.shape.address.describe('주소 또는 null'),
  lat: updateTripItineraryItemSchema.shape.lat.describe('위도 (-90~90) 또는 null'),
  lng: updateTripItineraryItemSchema.shape.lng.describe('경도 (-180~180) 또는 null'),
  mapProvider: updateTripItineraryItemSchema.shape.mapProvider.describe(
    '지도 제공자: NAVER | GOOGLE | MANUAL 또는 null',
  ),
  mapUrl: updateTripItineraryItemSchema.shape.mapUrl.describe('지도 URL 또는 null'),
  memo: updateTripItineraryItemSchema.shape.memo.describe('메모 또는 null'),
  placeId: updateTripItineraryItemSchema.shape.placeId.describe(
    '연결할 후보 장소 ID 또는 null',
  ),
})

const deleteItineraryItemToolSchema = z.object({
  id: idField,
  version: versionField,
  confirmDelete: confirmDeleteField,
})

export function registerItineraryTools(server: McpServer, tctx: McpToolContext): void {
  server.registerTool(
    'list_itinerary',
    {
      description: 'API 키에 고정된 여행의 일정 항목을 일차/순서 순으로 조회합니다.',
      inputSchema: paginationSchema,
      annotations: READ_ANNOTATIONS,
    },
    async ({ limit, offset }) =>
      runTool(tctx, 'list_itinerary', 'READ', async () => {
        const items = await listItinerary(tctx.env, tctx.actor)
        const page = paginate(items, limit, offset)
        return { value: page, summary: `count=${page.total}` }
      }),
  )

  if (tctx.apiKeyContext.scope !== 'WRITE') return
  server.registerTool(
    'create_itinerary_item',
    {
      description: '새 일정 항목을 만듭니다. 정렬 순서는 서버가 정합니다.',
      inputSchema: createItineraryItemToolSchema,
      annotations: CREATE_ANNOTATIONS,
    },
    async (args) =>
      runTool(
        tctx,
        'create_itinerary_item',
        'WRITE',
        async () => ({ value: await createItineraryItem(tctx.env, tctx.actor, args) }),
        { entityType: 'itinerary_item' },
      ),
  )

  server.registerTool(
    'update_itinerary_item',
    {
      description:
        '일정 항목을 수정합니다. version 필수이며, 바꿀 필드만 보냅니다. beforeId/afterId로 순서를 옮길 수 있습니다.',
      inputSchema: updateItineraryItemToolSchema,
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, ...input }) =>
      runTool(
        tctx,
        'update_itinerary_item',
        'WRITE',
        async () => ({ value: await updateItineraryItem(tctx.env, tctx.actor, id, input) }),
        { entityType: 'itinerary_item', entityId: id },
      ),
  )

  server.registerTool(
    'delete_itinerary_item',
    {
      description: '일정 항목을 삭제합니다. version과 confirmDelete=true가 모두 필요합니다.',
      inputSchema: deleteItineraryItemToolSchema,
      annotations: DELETE_ANNOTATIONS,
    },
    async ({ id, version }) =>
      runTool(
        tctx,
        'delete_itinerary_item',
        'DELETE',
        async () => ({
          value: await deleteItineraryItem(tctx.env, tctx.actor, id, { version }),
        }),
        { entityType: 'itinerary_item', entityId: id },
      ),
  )
}
