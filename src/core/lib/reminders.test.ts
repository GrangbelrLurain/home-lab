import { describe, expect, it } from 'vitest'
import { reminderCandidates, reminderKey } from './reminders'
describe('reminders',()=>{ it('selects day-before trips and same-day flight/stay bookings',()=>{ const list=reminderCandidates('2026-12-18',[{id:'t',startDate:'2026-12-19'}],[{id:'b',tripId:'t',category:'FLIGHT',startAt:'2026-12-18T08:00:00Z'},{id:'x',tripId:'t',category:'TICKET',startAt:'2026-12-18T09:00:00Z'}]); expect(list).toHaveLength(2); expect(new Set(list.map(reminderKey)).size).toBe(2) }) })
