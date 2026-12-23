import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  createTripPlaceSchema,
  updateTripPlaceSchema,
} from '../../../core/schemas/trip_places'
import {
  createPlace,
  deletePlace,
  listPlaces,
  promotePlace,
  updatePlace,
} from '../../services/trips/places'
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
  runTool,
  versionField,
  type McpToolContext,
} from './shared'

const listPlacesToolSchema = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .default(100)
    .describe('한 번에 가져올 항목 수 (기본 100, 최대 200)'),
  offset: z.number().int().min(0).default(0).describe('건너뛸 항목 수. 이전 응답의 nextOffset을 사용하세요.'),
  category: z.string().min(1).optional().describe('카테고리 필터. 생략 시 전체를 조회합니다.'),
})

const createPlaceToolSchema = z.object({
  category: createTripPlaceSchema.shape.category.describe('장소 카테고리 (예: FOOD, CAFE, STAY)'),
  name: createTripPlaceSchema.shape.name.describe('장소 이름 (필수)'),
  address: createTripPlaceSchema.shape.address.optional().describe('주소 또는 null'),
  lat: createTripPlaceSchema.shape.lat.optional().describe('위도 (-90~90) 또는 null'),
  lng: createTripPlaceSchema.shape.lng.optional().describe('경도 (-180~180) 또는 null'),
  mapProvider: createTripPlaceSchema.shape.mapProvider
    .optional()
    .describe('지도 제공자: NAVER | GOOGLE | MANUAL 또는 null'),
  linkUrl: createTripPlaceSchema.shape.linkUrl.optional().describe('지도 링크 URL 또는 null'),
  memo: createTripPlaceSchema.shape.memo.optional().describe('메모 또는 null'),
})

const updatePlaceToolSchema = z.object({
  id: idField,
  version: versionField,
  category: updateTripPlaceSchema.shape.category.describe('장소 카테고리'),
  name: updateTripPlaceSchema.shape.name.describe('장소 이름'),
  address: updateTripPlaceSchema.shape.address.describe('주소 또는 null'),
  lat: updateTripPlaceSchema.shape.lat.describe('위도 (-90~90) 또는 null'),
  lng: updateTripPlaceSchema.shape.lng.describe('경도 (-180~180) 또는 null'),
  mapProvider: updateTripPlaceSchema.shape.mapProvider.describe(
    '지도 제공자: NAVER | GOOGLE | MANUAL 또는 null',
  ),
  linkUrl: updateTripPlaceSchema.shape.linkUrl.describe('지도 링크 URL 또는 null'),
  memo: updateTripPlaceSchema.shape.memo.describe('메모 또는 null'),
  status: updateTripPlaceSchema.shape.status.describe('상태: CANDIDATE | SELECTED | REJECTED'),
})

const deletePlaceToolSchema = z.object({
  id: idField,
  version: versionField,
  confirmDelete: confirmDeleteField,
})

const promotePlaceToolSchema = z.object({
  placeId: idField.describe('일정으로 승격할 장소 ID (list_places 결과의 id)'),
  dayNumber: z
    .number()
    .int()
    .positive()
    .nullable()
    .optional()
    .describe('승격할 여행 일차 (양의 정수) 또는 null(미배정)'),
  beforeId: beforeIdField,
  afterId: afterIdField,
})

export function registerPlaceTools(server: McpServer, tctx: McpToolContext): void {
  server.registerTool(
    'list_places',
    {
      description: 'API 키에 고정된 여행의 후보 장소 목록을 조회합니다. 카테고리로 필터링할 수 있습니다.',
      inputSchema: listPlacesToolSchema,
      annotations: READ_ANNOTATIONS,
    },
    async ({ limit, offset, category }) =>
      runTool(tctx, 'list_places', 'READ', async () => {
        const places = await listPlaces(tctx.env, tctx.actor, category)
        const page = paginate(places, limit, offset)
        return { value: page, summary: `count=${page.total}` }
      }),
  )

  if (tctx.apiKeyContext.scope !== 'WRITE') return
  server.registerTool(
    'create_place',
    {
      description: '새 후보 장소를 만듭니다. 상태는 CANDIDATE로 저장됩니다.',
      inputSchema: createPlaceToolSchema,
      annotations: CREATE_ANNOTATIONS,
    },
    async (args) =>
      runTool(
        tctx,
        'create_place',
        'WRITE',
        async () => ({ value: await createPlace(tctx.env, tctx.actor, args) }),
        { entityType: 'place' },
      ),
  )

  server.registerTool(
    'update_place',
    {
      description: '후보 장소를 수정합니다. version 필수이며, 바꿀 필드만 보냅니다.',
      inputSchema: updatePlaceToolSchema,
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, ...input }) =>
      runTool(
        tctx,
        'update_place',
        'WRITE',
        async () => ({ value: await updatePlace(tctx.env, tctx.actor, id, input) }),
        { entityType: 'place', entityId: id },
      ),
  )

  server.registerTool(
    'delete_place',
    {
      description: '후보 장소를 삭제합니다. version과 confirmDelete=true가 모두 필요합니다.',
      inputSchema: deletePlaceToolSchema,
      annotations: DELETE_ANNOTATIONS,
    },
    async ({ id, version }) =>
      runTool(
        tctx,
        'delete_place',
        'DELETE',
        async () => ({ value: await deletePlace(tctx.env, tctx.actor, id, version) }),
        { entityType: 'place', entityId: id },
      ),
  )

  server.registerTool(
    'promote_place',
    {
      description: '후보 장소를 일정 항목으로 승격합니다. 장소 상태는 SELECTED가 됩니다.',
      inputSchema: promotePlaceToolSchema,
      annotations: CREATE_ANNOTATIONS,
    },
    async ({ placeId, ...input }) =>
      runTool(
        tctx,
        'promote_place',
        'WRITE',
        async () => ({ value: await promotePlace(tctx.env, tctx.actor, placeId, input) }),
        { entityType: 'place', entityId: placeId },
      ),
  )
}
