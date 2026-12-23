import * as React from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router'
import { resolveWebRouteTitle } from './lib/route-title'
import { resolveHomeRedirect } from './lib/storage-errors'
import { LoginPage } from './features/auth/LoginPage'
import { FamiliesPage } from './features/families/FamiliesPage'
import { FamilyDetailPage } from './features/families/FamilyDetailPage'
import { FamilyStoragePage } from './features/families/FamilyStoragePage'
import { InvitePage } from './features/invite/InvitePage'
import { OnboardingPage } from './features/onboarding/OnboardingPage'
import { SettingsPage } from './features/settings/SettingsPage'
import { TripBookingsPage } from './features/trips/TripBookingsPage'
import { TripChecklistsPage } from './features/trips/TripChecklistsPage'
import { TripExpensesPage } from './features/trips/TripExpensesPage'
import { TripItineraryPage } from './features/trips/TripItineraryPage'
import { TripLayout } from './features/trips/TripLayout'
import { TripPlacesPage } from './features/trips/TripPlacesPage'
import { TripsListPage } from './features/trips/TripsListPage'
import { TasksPage } from './features/tasks/TasksPage'
import { CalendarPage } from './features/calendar/CalendarPage'

function RouteTitleSync() {
  const { pathname } = useLocation()
  React.useEffect(() => {
    document.title = resolveWebRouteTitle(pathname)
  }, [pathname])
  return null
}

// `/` has no page of its own. The Drive OAuth callback sends browsers here as /?error=CODE when it cannot name a family;
// the fixed message is shown on /families and the query is dropped.
function HomeRedirect() {
  const { search } = useLocation()
  const { to, state } = resolveHomeRedirect(search)
  return <Navigate to={to} replace state={state} />
}

export function WebRoutes() {
  return (
    <>
      <RouteTitleSync />
      <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/onboarding" element={<OnboardingPage />} />
      <Route path="/invite/family/:token" element={<InvitePage kind="FAMILY" />} />
      <Route path="/invite/trip/:token" element={<InvitePage kind="TRIP" />} />
      <Route path="/invite/:token" element={<InvitePage kind="FAMILY" />} />
      <Route path="/families" element={<FamiliesPage />} />
      <Route path="/families/:familyId" element={<FamilyDetailPage />} />
      <Route path="/families/:familyId/members" element={<FamilyDetailPage />} />
      <Route path="/families/:familyId/settings" element={<FamilyDetailPage />} />
      <Route path="/families/:familyId/settings/storage" element={<FamilyStoragePage />} />

      <Route path="/trips" element={<TripsListPage />} />
      <Route path="/trips/new" element={<TripsListPage initialCreateOpen />} />
      <Route path="/trips/:tripId" element={<TripLayout />}>
        <Route path="itinerary" element={<TripItineraryPage />} />
        <Route path="places" element={<TripPlacesPage />} />
        <Route path="bookings" element={<TripBookingsPage />} />
        <Route path="checklists" element={<TripChecklistsPage />} />
        <Route path="expenses" element={<TripExpensesPage />} />
      </Route>

      <Route path="/tasks" element={<TasksPage />} />
      <Route path="/calendar" element={<CalendarPage />} />

      <Route path="/settings" element={<SettingsPage />} />
      <Route path="*" element={<Navigate to="/families" replace />} />
      </Routes>
    </>
  )
}
