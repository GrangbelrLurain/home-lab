import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TIME_FORMAT,
  formatTime,
  fromHour12,
  isTimeFormat,
  parseTimeInput,
  parseTimeParts,
  periodForHour,
  resolveTimeFormat,
  toHour12,
} from './time-format'

describe('time format preference resolution', () => {
  it('defaults to 24h', () => {
    expect(DEFAULT_TIME_FORMAT).toBe('24h')
    expect(resolveTimeFormat(null)).toBe('24h')
    expect(resolveTimeFormat(undefined)).toBe('24h')
    expect(resolveTimeFormat('')).toBe('24h')
    expect(resolveTimeFormat('banana')).toBe('24h')
  })

  it('keeps a stored valid preference', () => {
    expect(resolveTimeFormat('24h')).toBe('24h')
    expect(resolveTimeFormat('12h')).toBe('12h')
    expect(isTimeFormat('12h')).toBe(true)
    expect(isTimeFormat('24h')).toBe(true)
    expect(isTimeFormat('12')).toBe(false)
    expect(isTimeFormat(null)).toBe(false)
  })
})

describe('parseTimeInput', () => {
  it('parses compact digit input', () => {
    expect(parseTimeInput('930')).toBe('09:30')
    expect(parseTimeInput('1430')).toBe('14:30')
    expect(parseTimeInput('0930')).toBe('09:30')
    expect(parseTimeInput('2359')).toBe('23:59')
    expect(parseTimeInput('0000')).toBe('00:00')
  })

  it('parses colon input with one- or two-digit parts', () => {
    expect(parseTimeInput('0:5')).toBe('00:05')
    expect(parseTimeInput('9:5')).toBe('09:05')
    expect(parseTimeInput('9:30')).toBe('09:30')
    expect(parseTimeInput('09:30')).toBe('09:30')
    expect(parseTimeInput('14:30')).toBe('14:30')
    expect(parseTimeInput('23:59')).toBe('23:59')
    expect(parseTimeInput(' 14:30 ')).toBe('14:30')
  })

  it('parses an hour-only input as :00', () => {
    expect(parseTimeInput('0')).toBe('00:00')
    expect(parseTimeInput('9')).toBe('09:00')
    expect(parseTimeInput('12')).toBe('12:00')
    expect(parseTimeInput('23')).toBe('23:00')
  })

  it('rejects out-of-range and malformed input', () => {
    expect(parseTimeInput('')).toBeNull()
    expect(parseTimeInput('   ')).toBeNull()
    expect(parseTimeInput('2400')).toBeNull()
    expect(parseTimeInput('24:00')).toBeNull()
    expect(parseTimeInput('25:00')).toBeNull()
    expect(parseTimeInput('1260')).toBeNull()
    expect(parseTimeInput('9:60')).toBeNull()
    expect(parseTimeInput('9300')).toBeNull()
    expect(parseTimeInput('12345')).toBeNull()
    expect(parseTimeInput('24')).toBeNull()
    expect(parseTimeInput('abc')).toBeNull()
    expect(parseTimeInput('9:')).toBeNull()
    expect(parseTimeInput(':30')).toBeNull()
    expect(parseTimeInput('-930')).toBeNull()
    expect(parseTimeInput('09:30:00')).toBeNull()
    expect(parseTimeInput('9:300')).toBeNull()
  })
})

describe('parseTimeParts', () => {
  it('parses stored HH:mm values', () => {
    expect(parseTimeParts('00:00')).toEqual({ hour: 0, minute: 0 })
    expect(parseTimeParts('23:59')).toEqual({ hour: 23, minute: 59 })
    expect(parseTimeParts('9:30')).toEqual({ hour: 9, minute: 30 })
  })

  it('rejects invalid values', () => {
    expect(parseTimeParts('')).toBeNull()
    expect(parseTimeParts(null)).toBeNull()
    expect(parseTimeParts('24:00')).toBeNull()
    expect(parseTimeParts('12:60')).toBeNull()
    expect(parseTimeParts('930')).toBeNull()
    expect(parseTimeParts('오전 9시')).toBeNull()
  })
})

describe('formatTime 24h', () => {
  it('keeps canonical HH:mm, normalizing single digits', () => {
    expect(formatTime('14:30')).toBe('14:30')
    expect(formatTime('09:05')).toBe('09:05')
    expect(formatTime('00:00')).toBe('00:00')
    expect(formatTime('23:59')).toBe('23:59')
    expect(formatTime('9:30')).toBe('09:30')
    expect(formatTime('14:30', '24h')).toBe('14:30')
  })

  it('returns empty for empty and the raw value for invalid input', () => {
    expect(formatTime('')).toBe('')
    expect(formatTime(null)).toBe('')
    expect(formatTime(undefined)).toBe('')
    expect(formatTime('25:00')).toBe('25:00')
    expect(formatTime('미정')).toBe('미정')
  })
})

describe('formatTime 12h', () => {
  it('renders 오전/오후 with an unpadded hour', () => {
    expect(formatTime('00:00', '12h')).toBe('오전 12:00')
    expect(formatTime('00:30', '12h')).toBe('오전 12:30')
    expect(formatTime('09:05', '12h')).toBe('오전 9:05')
    expect(formatTime('11:59', '12h')).toBe('오전 11:59')
    expect(formatTime('12:00', '12h')).toBe('오후 12:00')
    expect(formatTime('12:30', '12h')).toBe('오후 12:30')
    expect(formatTime('13:00', '12h')).toBe('오후 1:00')
    expect(formatTime('14:30', '12h')).toBe('오후 2:30')
    expect(formatTime('23:59', '12h')).toBe('오후 11:59')
  })

  it('still returns empty for empty and the raw value for invalid input', () => {
    expect(formatTime('', '12h')).toBe('')
    expect(formatTime('25:00', '12h')).toBe('25:00')
  })
})

describe('12-hour conversion helpers', () => {
  it('maps 24h hours to 12h hours and periods', () => {
    expect(toHour12(0)).toBe(12)
    expect(toHour12(12)).toBe(12)
    expect(toHour12(13)).toBe(1)
    expect(toHour12(23)).toBe(11)
    expect(periodForHour(0)).toBe('am')
    expect(periodForHour(11)).toBe('am')
    expect(periodForHour(12)).toBe('pm')
    expect(periodForHour(23)).toBe('pm')
  })

  it('maps 12h hours back to 24h hours', () => {
    expect(fromHour12(12, 'am')).toBe(0)
    expect(fromHour12(12, 'pm')).toBe(12)
    expect(fromHour12(1, 'am')).toBe(1)
    expect(fromHour12(1, 'pm')).toBe(13)
    expect(fromHour12(11, 'pm')).toBe(23)
  })

  it('round-trips every hour', () => {
    for (let hour = 0; hour < 24; hour += 1) {
      expect(fromHour12(toHour12(hour), periodForHour(hour))).toBe(hour)
    }
  })
})
