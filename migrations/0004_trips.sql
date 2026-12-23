-- Travel MVP operational lookup indexes and reminder idempotency keys; independent of Phase 2 migration numbering.
CREATE INDEX IF NOT EXISTS idx_trip_bookings_start_category ON trip_bookings(start_at, category);
CREATE INDEX IF NOT EXISTS idx_trip_itinerary_trip_day_sort ON trip_itinerary_items(trip_id, day_number, sort_order);
CREATE INDEX IF NOT EXISTS idx_trip_checklist_trip_scope_sort ON trip_checklist_items(trip_id, scope, sort_order);
ALTER TABLE trip_itinerary_items ADD COLUMN archive_day_number INTEGER;
CREATE TABLE IF NOT EXISTS trip_reminder_sends (
  reminder_key TEXT PRIMARY KEY NOT NULL,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  sent_at TEXT NOT NULL
);
