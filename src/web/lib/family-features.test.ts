import { describe, expect, it } from 'vitest'
import { hasCalendarFeature, hasFeature, hasTasksFeature, toggleFeature } from './family-features'

describe('family-features', () => {
  it('enables trips feature without duplicates', () => {
    expect(toggleFeature([], 'trips', true)).toEqual(['trips'])
    expect(toggleFeature(['trips'], 'trips', true)).toEqual(['trips'])
  })

  it('disables trips feature while preserving other features', () => {
    expect(toggleFeature(['trips', 'budget'], 'trips', false)).toEqual(['budget'])
    expect(toggleFeature(['trips'], 'trips', false)).toEqual([])
  })

  it('checks the tasks module flag', () => {
    expect(hasTasksFeature(['tasks'])).toBe(true)
    expect(hasTasksFeature(['trips', 'tasks'])).toBe(true)
    expect(hasTasksFeature(['trips'])).toBe(false)
    expect(hasTasksFeature([])).toBe(false)
  })

  it('checks the calendar module flag', () => {
    expect(hasCalendarFeature(['calendar'])).toBe(true)
    expect(hasCalendarFeature(['tasks', 'calendar'])).toBe(true)
    expect(hasCalendarFeature(['tasks'])).toBe(false)
    expect(hasCalendarFeature([])).toBe(false)
  })

  it('checks whether a feature is enabled', () => {
    expect(hasFeature(['trips'], 'trips')).toBe(true)
    expect(hasFeature([], 'trips')).toBe(false)
  })
})
