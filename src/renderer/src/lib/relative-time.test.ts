import { describe, expect, it } from 'vitest'

import { relativeTime } from './relative-time'

describe('relativeTime', () => {
  const now = new Date('2026-07-06T12:00:00Z')

  it('formats sub-minute differences as just now', () => {
    expect(relativeTime('2026-07-06T11:59:30Z', now)).toBe('just now')
  })

  it('formats minutes, hours, and days', () => {
    expect(relativeTime('2026-07-06T11:45:00Z', now)).toBe('15 min. ago')
    expect(relativeTime('2026-07-06T09:00:00Z', now)).toBe('3 hr. ago')
    expect(relativeTime('2026-07-03T12:00:00Z', now)).toBe('3 days ago')
  })

  it('rolls up to weeks, months, and years', () => {
    expect(relativeTime('2026-06-20T12:00:00Z', now)).toBe('2 wk. ago')
    expect(relativeTime('2026-04-06T12:00:00Z', now)).toBe('3 mo. ago')
    expect(relativeTime('2024-07-06T12:00:00Z', now)).toBe('2 yr. ago')
  })
})
