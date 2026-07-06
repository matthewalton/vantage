import { describe, expect, it } from 'vitest'

import { resolveWithinApp } from './driver'

describe('resolveWithinApp', () => {
  it('resolves an absolute path against the app origin', () => {
    expect(resolveWithinApp('http://localhost:3000', '/settings')).toBe(
      'http://localhost:3000/settings',
    )
  })

  it('resolves a relative path', () => {
    expect(resolveWithinApp('http://localhost:3000/deep/page', 'settings')).toBe(
      'http://localhost:3000/settings',
    )
  })

  it('accepts a full URL on the same origin', () => {
    expect(resolveWithinApp('http://localhost:3000', 'http://localhost:3000/a?b=1')).toBe(
      'http://localhost:3000/a?b=1',
    )
  })

  it('keeps query strings and fragments', () => {
    expect(resolveWithinApp('http://localhost:3000', '/search?q=x#top')).toBe(
      'http://localhost:3000/search?q=x#top',
    )
  })

  it('refuses another origin', () => {
    expect(() => resolveWithinApp('http://localhost:3000', 'https://example.com')).toThrow(
      /confined to the app under review/,
    )
  })

  it('refuses a different port on the same host', () => {
    expect(() => resolveWithinApp('http://localhost:3000', 'http://localhost:4000/x')).toThrow(
      /confined/,
    )
  })

  it('refuses file URLs', () => {
    expect(() => resolveWithinApp('http://localhost:3000', 'file:///etc/passwd')).toThrow(
      /confined/,
    )
  })

  it('rejects unparseable input', () => {
    expect(() => resolveWithinApp('http://localhost:3000', 'http://')).toThrow(/not a valid path/)
  })
})
