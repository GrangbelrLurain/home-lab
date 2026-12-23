export type ReminderCandidate = { tripId: string; bookingId?: string; date: string; kind: 'TRIP_D_MINUS_1' | 'BOOKING_DAY'; category?: string }
export function reminderCandidates(todayKst: string, trips: { id: string; startDate: string }[], bookings: { id: string; tripId: string; category: string; startAt: string | null }[]): ReminderCandidate[] {
 const out: ReminderCandidate[] = []
 const tomorrow = new Date(`${todayKst}T00:00:00Z`); tomorrow.setUTCDate(tomorrow.getUTCDate()+1)
 const next = `${tomorrow.getUTCFullYear()}-${String(tomorrow.getUTCMonth()+1).padStart(2,'0')}-${String(tomorrow.getUTCDate()).padStart(2,'0')}`
 for (const trip of trips) if (trip.startDate === next) out.push({tripId:trip.id,date:next,kind:'TRIP_D_MINUS_1'})
 for (const booking of bookings) if (booking.startAt && ['FLIGHT','STAY'].includes(booking.category) && booking.startAt.slice(0,10) === todayKst) out.push({tripId:booking.tripId,bookingId:booking.id,date:todayKst,kind:'BOOKING_DAY',category:booking.category})
 return out
}
export function reminderKey(item: ReminderCandidate) { return `${item.kind}:${item.tripId}:${item.bookingId ?? item.date}` }
