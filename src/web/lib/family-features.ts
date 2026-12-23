export const TASKS_FEATURE = 'tasks'
export const CALENDAR_FEATURE = 'calendar'

export function hasFeature(features: string[], feature: string): boolean {
  return features.includes(feature)
}

/**
 * Tasks module availability. New families are created with 'tasks' enabled
 * (see the families API), while families created before the module existed
 * stay disabled until an owner turns it on in family settings — their stored
 * enabled_features are never rewritten by migration.
 */
export function hasTasksFeature(features: string[]): boolean {
  return hasFeature(features, TASKS_FEATURE)
}

/** Calendar module availability — same default-on-for-new-families policy as tasks. */
export function hasCalendarFeature(features: string[]): boolean {
  return hasFeature(features, CALENDAR_FEATURE)
}

export function toggleFeature(features: string[], feature: string, enabled: boolean): string[] {
  if (enabled) {
    return features.includes(feature) ? features : [...features, feature]
  }
  return features.filter((item) => item !== feature)
}
