import { sql } from 'drizzle-orm'
import { blob, check, integer, index, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

const id = (name = 'id') => text(name).primaryKey()
const version = () => integer('version').notNull().default(1)
const cascade = { onDelete: 'cascade' as const }
const setNull = { onDelete: 'set null' as const }

export const users = sqliteTable('users', {
  id: id(), googleSub: text('google_sub').notNull().unique(), email: text('email').notNull().unique(),
  name: text('name').notNull(), avatarUrl: text('avatar_url'), fontScale: text('font_scale').notNull().default('normal'),
  createdAt: text('created_at').notNull(),
})
export const sessions = sqliteTable('sessions', {
  id: id(), userId: text('user_id').notNull().references(() => users.id, cascade),
  expiresAt: text('expires_at').notNull(), createdAt: text('created_at').notNull(),
}, (t) => [index('idx_sessions_user').on(t.userId)])
export const families = sqliteTable('families', {
  id: id(), name: text('name').notNull(), type: text('type').notNull(),
  enabledFeatures: text('enabled_features', { mode: 'json' }).$type<string[]>().notNull().default([]),
  activeStorageConnectionId: text('active_storage_connection_id'), createdAt: text('created_at').notNull(), version: version(),
})
export const familyMembers = sqliteTable('family_members', {
  id: id(), familyId: text('family_id').notNull().references(() => families.id, cascade),
  userId: text('user_id').notNull().references(() => users.id, cascade), role: text('role').notNull(), joinedAt: text('joined_at').notNull(),
}, (t) => [uniqueIndex('uq_family_members_family_user').on(t.familyId, t.userId), index('idx_family_members_user').on(t.userId)])
export const familyRelations = sqliteTable('family_relations', {
  parentFamilyId: text('parent_family_id').notNull().references(() => families.id, cascade),
  childFamilyId: text('child_family_id').notNull().references(() => families.id, cascade),
}, (t) => [primaryKey({ columns: [t.parentFamilyId, t.childFamilyId] })])
export const invites = sqliteTable('invites', {
  id: id(), token: text('token').notNull().unique(), targetType: text('target_type').notNull(), targetId: text('target_id').notNull(),
  assignedRole: text('assigned_role').notNull(), createdBy: text('created_by').notNull().references(() => users.id, cascade),
  expiresAt: text('expires_at'), maxUses: integer('max_uses'), usedCount: integer('used_count').notNull().default(0), revokedAt: text('revoked_at'),
})
export const storageConnections = sqliteTable('storage_connections', {
  id: id(), familyId: text('family_id').notNull().references(() => families.id, cascade),
  ownerUserId: text('owner_user_id').notNull().references(() => users.id, cascade), provider: text('provider').notNull(),
  rootFolderId: text('root_folder_id'), encryptedRefreshToken: text('encrypted_refresh_token').notNull(),
  status: text('status').notNull(), lastVerifiedAt: text('last_verified_at'),
}, (t) => [index('idx_storage_connections_family').on(t.familyId)])
export const storageOauthStates = sqliteTable('storage_oauth_states', {
  state: text('state').primaryKey(), familyId: text('family_id').notNull().references(() => families.id, cascade),
  userId: text('user_id').notNull().references(() => users.id, cascade), expiresAt: text('expires_at').notNull(),
})
export const devDriveFolders = sqliteTable('dev_drive_folders', {
  id: text('id').primaryKey(), parentId: text('parent_id'), name: text('name').notNull(),
}, (t) => [uniqueIndex('uq_dev_drive_folder_parent_name').on(t.parentId, t.name)])
export const devDriveBlobs = sqliteTable('dev_drive_blobs', {
  id: text('id').primaryKey(), bytes: blob('bytes', { mode: 'buffer' }).notNull(), trashed: integer('trashed').notNull().default(0),
})
export const files = sqliteTable('files', {
  id: id(), storageConnectionId: text('storage_connection_id').notNull().references(() => storageConnections.id, cascade),
  driveFileId: text('drive_file_id').notNull(), uploadedBy: text('uploaded_by').notNull().references(() => users.id, cascade),
  entityType: text('entity_type').notNull(), entityId: text('entity_id').notNull(), fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(), sizeBytes: integer('size_bytes').notNull(), status: text('status').notNull(), createdAt: text('created_at').notNull(),
}, (t) => [index('idx_files_entity').on(t.entityType, t.entityId)])
export const comments = sqliteTable('family_comments', {
  id: id(), entityType: text('entity_type').notNull(), entityId: text('entity_id').notNull(),
  authorUserId: text('author_user_id').notNull().references(() => users.id, cascade), body: text('body').notNull(),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(), version: version(),
}, (t) => [index('idx_family_comments_entity_created').on(t.entityType, t.entityId, t.createdAt)])
export const notifications = sqliteTable('notifications', {
  id: id(), userId: text('user_id').notNull().references(() => users.id, cascade), type: text('type').notNull(),
  title: text('title').notNull(), body: text('body').notNull(), linkUrl: text('link_url'),
  isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false), createdAt: text('created_at').notNull(),
}, (t) => [index('idx_notifications_user_read_created').on(t.userId, t.isRead, t.createdAt)])
export const pushSubscriptions = sqliteTable('push_subscriptions', {
  id: id(), userId: text('user_id').notNull().references(() => users.id, cascade), endpoint: text('endpoint').notNull(),
  p256dh: text('p256dh').notNull(), auth: text('auth').notNull(), userAgent: text('user_agent'), createdAt: text('created_at').notNull(),
}, (t) => [uniqueIndex('uq_push_endpoint').on(t.endpoint), index('idx_push_subscriptions_user').on(t.userId)])

export const trips = sqliteTable('trips', {
  id: id(), hostFamilyId: text('host_family_id').notNull().references(() => families.id, cascade), title: text('title').notNull(),
  destination: text('destination'), startDate: text('start_date').notNull(), endDate: text('end_date').notNull(), budgetAmount: integer('budget_amount'),
  baseCurrency: text('base_currency').notNull().default('KRW'),
  defaultExchangeRates: text('default_exchange_rates', { mode: 'json' }).$type<Record<string, number>>().notNull().default({}),
  status: text('status').notNull().default('PLANNING'),
  kind: text('kind').$type<'TRIP' | 'GATHERING'>().notNull().default('TRIP'),
  enabledTools: text('enabled_tools', { mode: 'json' }).$type<string[]>().notNull().default(['places', 'bookings', 'checklists', 'expenses']),
  createdBy: text('created_by').notNull().references(() => users.id, cascade),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(), version: version(),
}, (t) => [index('idx_trips_host_family').on(t.hostFamilyId)])
export const tripParticipants = sqliteTable('trip_participants', {
  id: id(), tripId: text('trip_id').notNull().references(() => trips.id, cascade), userId: text('user_id').notNull().references(() => users.id, cascade),
  sourceFamilyId: text('source_family_id').references(() => families.id, setNull), role: text('role').notNull(), joinedAt: text('joined_at').notNull(), version: version(),
}, (t) => [uniqueIndex('uq_trip_participants_trip_user').on(t.tripId, t.userId), index('idx_trip_participants_user').on(t.userId), index('idx_trip_participants_trip').on(t.tripId)])
export const tripPlaces = sqliteTable('trip_places', {
  id: id(), tripId: text('trip_id').notNull().references(() => trips.id, cascade), category: text('category').notNull(), name: text('name').notNull(),
  address: text('address'), lat: real('lat'), lng: real('lng'), mapProvider: text('map_provider'), linkUrl: text('link_url'), memo: text('memo'),
  status: text('status').notNull().default('CANDIDATE'), version: version(),
}, (t) => [index('idx_trip_places_trip').on(t.tripId)])
export const tripItineraryItems = sqliteTable('trip_itinerary_items', {
  id: id(), tripId: text('trip_id').notNull().references(() => trips.id, cascade), dayNumber: integer('day_number'),
  archiveDayNumber: integer('archive_day_number'),
  sortOrder: text('sort_order').notNull(), startTime: text('start_time'), title: text('title').notNull(), placeName: text('place_name'),
  address: text('address'), lat: real('lat'), lng: real('lng'), mapProvider: text('map_provider'), mapUrl: text('map_url'), memo: text('memo'),
  placeId: text('place_id').references(() => tripPlaces.id, setNull), isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false), version: version(),
}, (t) => [index('idx_trip_itinerary_trip').on(t.tripId)])
export const tripPlaceVotes = sqliteTable('trip_place_votes', {
  id: id(), tripId: text('trip_id').notNull().references(() => trips.id, cascade),
  placeId: text('place_id').notNull().references(() => tripPlaces.id, cascade), userId: text('user_id').notNull().references(() => users.id, cascade),
  vote: integer('vote').notNull(), version: version(),
}, (t) => [uniqueIndex('uq_trip_place_votes_place_user').on(t.placeId, t.userId), index('idx_trip_place_votes_trip').on(t.tripId)])
export const tripBookings = sqliteTable('trip_bookings', {
  id: id(), tripId: text('trip_id').notNull().references(() => trips.id, cascade), category: text('category').notNull(), title: text('title').notNull(),
  confirmationCode: text('confirmation_code'), startAt: text('start_at'), endAt: text('end_at'), address: text('address'), memo: text('memo'), version: version(),
}, (t) => [index('idx_trip_bookings_trip').on(t.tripId)])
export const tripChecklistItems = sqliteTable('trip_checklist_items', {
  id: id(), tripId: text('trip_id').notNull().references(() => trips.id, cascade), scope: text('scope').notNull(), title: text('title').notNull(),
  assigneeUserId: text('assignee_user_id').references(() => users.id, setNull), isChecked: integer('is_checked', { mode: 'boolean' }).notNull().default(false),
  sortOrder: text('sort_order').notNull(), version: version(),
}, (t) => [index('idx_trip_checklist_trip').on(t.tripId)])
export const tripPoolContributions = sqliteTable('trip_pool_contributions', {
  id: id(), tripId: text('trip_id').notNull().references(() => trips.id, cascade), userId: text('user_id').notNull().references(() => users.id, cascade),
  sourceFamilyId: text('source_family_id').references(() => families.id, setNull), originalAmount: integer('original_amount').notNull(),
  originalCurrency: text('original_currency').notNull(), baseAmount: integer('base_amount').notNull(), version: version(),
}, (t) => [index('idx_trip_pool_contributions_trip').on(t.tripId)])
export const tripExpenses = sqliteTable('trip_expenses', {
  id: id(), tripId: text('trip_id').notNull().references(() => trips.id, cascade), paidByUserId: text('paid_by_user_id').notNull().references(() => users.id, cascade),
  category: text('category').notNull(), title: text('title').notNull(), originalAmount: integer('original_amount').notNull(),
  originalCurrency: text('original_currency').notNull(), exchangeRate: real('exchange_rate').notNull(), baseAmount: integer('base_amount').notNull(),
  poolCoveredAmount: integer('pool_covered_amount').notNull().default(0), spentAt: text('spent_at').notNull(), version: version(),
}, (t) => [index('idx_trip_expenses_trip').on(t.tripId)])
export const tripExpenseSplits = sqliteTable('trip_expense_splits', {
  id: id(), expenseId: text('expense_id').notNull().references(() => tripExpenses.id, cascade),
  userId: text('user_id').notNull().references(() => users.id, cascade), shareAmount: integer('share_amount').notNull(), version: version(),
}, (t) => [uniqueIndex('uq_trip_expense_splits_expense_user').on(t.expenseId, t.userId), index('idx_trip_expense_splits_user').on(t.userId)])
export const tripApiKeys = sqliteTable('trip_api_keys', {
  id: id(), tripId: text('trip_id').notNull().references(() => trips.id, cascade), name: text('name').notNull(),
  keyPrefix: text('key_prefix').notNull(), keyHash: text('key_hash').notNull().unique(),
  scope: text('scope').$type<'READ' | 'WRITE'>().notNull(), createdBy: text('created_by').notNull().references(() => users.id, cascade),
  expiresAt: text('expires_at'), revokedAt: text('revoked_at'), lastUsedAt: text('last_used_at'), createdAt: text('created_at').notNull(),
}, (t) => [index('idx_trip_api_keys_trip').on(t.tripId), index('idx_trip_api_keys_created_by').on(t.createdBy)])
export const tripApiAuditLogs = sqliteTable('trip_api_audit_logs', {
  id: id(), tripId: text('trip_id').notNull().references(() => trips.id, cascade),
  apiKeyId: text('api_key_id').references(() => tripApiKeys.id, setNull), actorUserId: text('actor_user_id').references(() => users.id, setNull),
  toolName: text('tool_name').notNull(), action: text('action').$type<'READ' | 'WRITE' | 'DELETE'>().notNull(),
  entityType: text('entity_type'), entityId: text('entity_id'),
  status: text('status').$type<'SUCCESS' | 'DENIED' | 'ERROR'>().notNull(), summary: text('summary'), createdAt: text('created_at').notNull(),
}, (t) => [index('idx_trip_api_audit_logs_trip_created').on(t.tripId, t.createdAt)])
export const apiKeyUsage = sqliteTable('api_key_usage', {
  apiKeyId: text('api_key_id').notNull().references(() => tripApiKeys.id, cascade), bucket: text('bucket').notNull(),
  count: integer('count').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.apiKeyId, t.bucket] })])
export const familyTasks = sqliteTable('family_tasks', {
  id: id(), familyId: text('family_id').notNull().references(() => families.id, cascade),
  kind: text('kind').$type<'SHOPPING' | 'CHORE' | 'NOTICE'>().notNull(),
  title: text('title').notNull(), note: text('note'),
  assigneeUserId: text('assignee_user_id').references(() => users.id, setNull),
  isDone: integer('is_done', { mode: 'boolean' }).notNull().default(false),
  doneBy: text('done_by').references(() => users.id, setNull),
  doneAt: text('done_at'), dueDate: text('due_date'), sortOrder: text('sort_order').notNull(),
  isPinned: integer('is_pinned', { mode: 'boolean' }).notNull().default(false),
  createdBy: text('created_by').notNull().references(() => users.id, cascade),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(), version: version(),
}, (t) => [
  index('idx_family_tasks_family_kind_done').on(t.familyId, t.kind, t.isDone),
  index('idx_family_tasks_family_kind_order').on(t.familyId, t.kind, t.sortOrder),
])
export const familyPolls = sqliteTable('family_polls', {
  id: id(), familyId: text('family_id').notNull().references(() => families.id, cascade),
  question: text('question').notNull(),
  status: text('status').$type<'OPEN' | 'CLOSED'>().notNull().default('OPEN'),
  createdBy: text('created_by').notNull().references(() => users.id, cascade),
  createdAt: text('created_at').notNull(), closedAt: text('closed_at'),
}, (t) => [index('idx_family_polls_family_created').on(t.familyId, t.createdAt)])
export const familyPollOptions = sqliteTable('family_poll_options', {
  id: id(), pollId: text('poll_id').notNull().references(() => familyPolls.id, cascade),
  label: text('label').notNull(), sortOrder: text('sort_order').notNull(),
}, (t) => [index('idx_family_poll_options_poll_order').on(t.pollId, t.sortOrder)])
export const familyPollVotes = sqliteTable('family_poll_votes', {
  pollId: text('poll_id').notNull().references(() => familyPolls.id, cascade),
  optionId: text('option_id').notNull().references(() => familyPollOptions.id, cascade),
  userId: text('user_id').notNull().references(() => users.id, cascade),
  createdAt: text('created_at').notNull(),
}, (t) => [
  uniqueIndex('uq_family_poll_votes_poll_user').on(t.pollId, t.userId),
  index('idx_family_poll_votes_poll_option').on(t.pollId, t.optionId),
])
export const familyEvents = sqliteTable('family_events', {
  id: id(), familyId: text('family_id').notNull().references(() => families.id, cascade),
  kind: text('kind').$type<'EVENT' | 'BIRTHDAY' | 'ANNIVERSARY'>().notNull(),
  title: text('title').notNull(), note: text('note'),
  startDate: text('start_date').notNull(), endDate: text('end_date').notNull(),
  startTime: text('start_time'), endTime: text('end_time'),
  isAllDay: integer('is_all_day', { mode: 'boolean' }).notNull().default(true),
  repeat: text('repeat').$type<'NONE' | 'YEARLY'>().notNull().default('NONE'),
  personUserId: text('person_user_id').references(() => users.id, setNull),
  createdBy: text('created_by').notNull().references(() => users.id, cascade),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(), version: version(),
}, (t) => [
  index('idx_family_events_family_start').on(t.familyId, t.startDate),
  index('idx_family_events_family_kind').on(t.familyId, t.kind),
])
export const calendarFeeds = sqliteTable('calendar_feeds', {
  userId: text('user_id').primaryKey().references(() => users.id, cascade), tokenHash: text('token_hash').notNull().unique(),
  createdAt: text('created_at').notNull(), lastFetchedAt: text('last_fetched_at'),
})
export const widgetTokens = sqliteTable('widget_tokens', {
  userId: text('user_id').notNull().references(() => users.id, cascade),
  scope: text('scope').$type<'READ' | 'PUSH'>().notNull(), tokenHash: text('token_hash').notNull().unique(),
  createdAt: text('created_at').notNull(), lastUsedAt: text('last_used_at'),
}, (t) => [
  primaryKey({ columns: [t.userId, t.scope] }),
  check('chk_widget_tokens_scope', sql`${t.scope} IN ('READ', 'PUSH')`),
])
export const agentStatus = sqliteTable('agent_status', {
  userId: text('user_id').primaryKey().references(() => users.id, cascade), payload: text('payload').notNull(),
  reportedAt: text('reported_at').notNull(),
})
export const savedPlaces = sqliteTable('saved_places', {
  id: id(), ownerUserId: text('owner_user_id').notNull().references(() => users.id, cascade),
  familyId: text('family_id').references(() => families.id, setNull), alias: text('alias').notNull(), name: text('name').notNull(),
  address: text('address'), lat: real('lat'), lng: real('lng'), googleMapUrl: text('google_map_url'), naverMapUrl: text('naver_map_url'),
  icon: text('icon').notNull().default('pin'), note: text('note'),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(), version: version(),
}, (t) => [
  index('idx_saved_places_owner').on(t.ownerUserId),
  index('idx_saved_places_family').on(t.familyId).where(sql`${t.familyId} IS NOT NULL`),
  uniqueIndex('uq_saved_places_owner_alias').on(t.ownerUserId, sql`${t.alias} COLLATE NOCASE`),
  check('chk_saved_places_icon', sql`${t.icon} IN ('home', 'parents', 'pin', 'star')`),
  check('chk_saved_places_alias', sql`length(${t.alias}) BETWEEN 1 AND 30`),
  check('chk_saved_places_name', sql`length(${t.name}) BETWEEN 1 AND 100`),
  check('chk_saved_places_version', sql`${t.version} >= 1`),
  check('chk_saved_places_lat_lng', sql`(${t.lat} IS NULL AND ${t.lng} IS NULL) OR (${t.lat} IS NOT NULL AND ${t.lng} IS NOT NULL AND ${t.lat} BETWEEN -90 AND 90 AND ${t.lng} BETWEEN -180 AND 180)`),
])
