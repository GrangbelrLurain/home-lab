export enum Role { OWNER = 'OWNER', MEMBER = 'MEMBER', VIEWER = 'VIEWER', GUEST = 'GUEST' }
export enum Module { TRIPS = 'trips', CALENDAR = 'calendar', ALBUMS = 'albums', TASKS = 'tasks', VAULT = 'vault' }
export enum PushTrigger { COMMENT = 'COMMENT', CHECKLIST_ASSIGNEE = 'CHECKLIST_ASSIGNEE', INVITE_JOIN = 'INVITE_JOIN', REMINDER = 'REMINDER' }
export enum MapProvider { NAVER = 'NAVER', GOOGLE = 'GOOGLE', MANUAL = 'MANUAL' }
export const TRIP_KINDS = ['TRIP', 'GATHERING'] as const
export type TripKind = (typeof TRIP_KINDS)[number]
export const TRIP_TOOL_KEYS = ['places', 'bookings', 'checklists', 'expenses'] as const
export type TripToolKey = (typeof TRIP_TOOL_KEYS)[number]
